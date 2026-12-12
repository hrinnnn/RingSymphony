// Watches both hands through the webcam and answers what direction a stroke went.
//
// The only file in the camera layer that touches the DOM, MediaPipe or the network. Everything it
// learns goes through camera/direction.js, which is pure — so the verdict logic is testable under
// Node and this file is not imported by the tests except for the two pure helpers below.
//
// MediaPipe is imported lazily inside enable(), for two reasons: importing it eagerly would pull
// 14MB of wasm into the page for players who never turn the camera on, and it would make this
// module unimportable under Node, which the helper tests need.
import { cameraDirection } from "./direction.js"
import { createFrameBudget } from "./frame-budget.js"
import { createWorkerLandmarker } from "./worker-client.js"
import { createCameraPointer } from "./pointer.js"
import { createPointerPresence } from "./pointer-presence.js"

// MediaPipe landmark indices. The wrist and the base of the middle finger straddle the palm, so
// their midpoint tracks the hand as a whole rather than a finger that happens to be extended.
const WRIST = 0
const MIDDLE_MCP = 9

// How much history to keep per hand. The verdict window is 300ms; a second leaves room for a late
// beat to still find its frames without the buffer growing without bound.
const BUFFER_SECONDS = 1

// Frames of sustained contradiction before the role mismatch is reported. One frame is a tracking
// blip, especially when hands cross; a run of them is a setup problem.
const MISMATCH_FRAMES = 30

export function cameraErrorText(error, context = "摄像头启动失败") {
  const message = typeof error === "string" ? error : error?.message
  if (message && message !== "[object Event]") return message
  const source = error?.target?.src || error?.filename
  if (source) return `${context}：无法加载 ${source}`
  return `${context}（${error?.type || error?.name || "资源加载错误"}）。请确认打开的是指环指挥页面。`
}

// MediaPipe reports the *subject's* anatomical hand. The game's roles are separate and mutable —
// setRole, 交换左右 and silent auto-allocation can all put the "right" role on the ring worn on
// the left hand — so these are two different questions and this only answers the first.
export function handedToRole(label) {
  if (label === "Right") return "right"
  if (label === "Left") return "left"
  return null
}

// Facing the camera unmirrored, the subject's right hand appears on the left of the image. If the
// hand we believe is "right" is consistently on the right of the image instead, either the pixels
// are mirrored (handedness inverts, so every verdict would be attributed to the wrong hand) or the
// rings are worn opposite to their roles. Both are real setup problems worth surfacing.
export function rolesContradicted(positions) {
  const right = positions?.right
  const left = positions?.left
  if (!right || !left) return false
  return right.x > left.x
}

export function createCameraTracker({
  now = () => performance.now() / 1000,
  modelPath = "/models/hand_landmarker.task",
  wasmPath = "/mediapipe",
  getUserMedia = (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  loadVision = () => import("@mediapipe/tasks-vision"),
  storage = globalThis.localStorage,
  createWorker = typeof Worker === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function"
    ? createWorkerLandmarker : null,
} = {}) {
  const buffers = { left: [], right: [] }
  const pointer = createCameraPointer(storage)
  const pointerPresence = createPointerPresence()
  const listeners = new Set()
  const state = { state: "off", fps: 0, hands: { left: false, right: false }, mismatch: false, error: null, boxes: [], execution: null }

  let video = null
  let stream = null
  let landmarker = null
  let modelAbort = null
  let running = false
  let generation = 0
  let frameTimes = []
  let contradicted = 0
  let lastSignature = ""
  let lastEmit = 0
  let failures = 0
  let frameBudget = createFrameBudget()
  const reasons = new Map()

  function emit() {
    for (const listener of listeners) listener({ ...state, hands: { ...state.hands } })
  }

  function setState(next, error = null) {
    if (state.state === next && state.error === error) return
    state.state = next
    state.error = error
    emit()
  }

  // Every failure path ends here: the buffers empty, so cameraDirection declines on frame count
  // and the ring decides, exactly as it would with no camera at all.
  function forget() {
    pointer.reset()
    pointerPresence.reset()
    buffers.left = []
    buffers.right = []
    state.hands.left = false
    state.hands.right = false
    state.boxes = []
    state.mismatch = false
    contradicted = 0
    frameTimes = []
    state.fps = 0
    frameBudget = createFrameBudget({ maxFps: state.execution === "worker" ? 24 : 20 })
  }

  function observe(result, t) {
    const seen = { left: null, right: null }
    const hands = result?.handedness ?? []
    const boxes = []
    const candidates = {}
    for (let i = 0; i < hands.length; i += 1) {
      const label = hands[i][0]?.categoryName
      const role = handedToRole(label)
      const points = result.landmarks?.[i]
      if (!role || !points) continue
      const wrist = points[WRIST]
      const middle = points[MIDDLE_MCP]
      if (!wrist || !middle) continue
      if (![wrist.x, wrist.y, middle.x, middle.y].every(Number.isFinite)) continue
      const x = (wrist.x + middle.x) / 2
      const y = (wrist.y + middle.y) / 2
      // MediaPipe extrapolates landmarks beyond the image rather than clamping them, so a hand
      // half out of frame reports coordinates outside 0-1. That is the signal, not an error.
      const inFrame = x >= 0 && x <= 1 && y >= 0 && y <= 1
      // The full landmark extent, for the overlay. Drawn from every point rather than the two the
      // verdict uses, so the box traces the whole hand the player can see.
      const xs = points.map((p) => p.x)
      const ys = points.map((p) => p.y)
      boxes.push({
        role,
        confidence: hands[i][0]?.score ?? null,
        x0: Math.min(...xs), x1: Math.max(...xs),
        y0: Math.min(...ys), y1: Math.max(...ys),
        inFrame,
      })
      // A duplicate label must contribute only one sample per frame. Prefer the
      // in-frame, higher-confidence hand instead of whichever detection comes last.
      const confidence = hands[i][0]?.score ?? 0
      const previous = candidates[role]
      if (!previous || (inFrame && !previous.inFrame) || (inFrame === previous.inFrame && confidence > previous.confidence)) {
        candidates[role] = { t, x, y, inFrame, confidence, w: [wrist.x, wrist.y], m: [middle.x, middle.y] }
      }
    }
    const pointerFrames = {}
    for (const role of ["left", "right"]) {
      const candidate = candidates[role]
      if (!candidate) continue
      const { confidence, ...frame } = candidate
      seen[role] = { x: frame.x, y: frame.y }
      buffers[role].push(frame)
      if (frame.inFrame) pointerFrames[role] = { x: frame.x, y: frame.y, t: frame.t }
    }
    pointerPresence.observe(pointerFrames, now())
    // Only the newest frame is kept: the overlay draws live and never replays.
    state.boxes = boxes

    for (const role of ["left", "right"]) {
      const buffer = buffers[role]
      while (buffer.length && buffer[0].t < t - BUFFER_SECONDS) buffer.shift()
      state.hands[role] = Boolean(seen[role])
    }

    contradicted = rolesContradicted(seen) ? contradicted + 1 : 0
    state.mismatch = contradicted >= MISMATCH_FRAMES

    frameTimes.push(t)
    while (frameTimes.length && frameTimes[0] < t - 1) frameTimes.shift()
    state.fps = frameTimes.length

    // Tell the page when a hand appears or disappears, and otherwise about twice a second so the
    // frame rate reading stays honest. Emitting on every frame would re-render the panel 30 times
    // a second for nothing; emitting only on the mismatch flag — which is what this did at first —
    // left the chip frozen on whatever it said when the camera was switched on, so a player with
    // their hands up in plain view still read 手不在画面内.
    const signature = `${state.hands.left}|${state.hands.right}|${state.mismatch}`
    if (signature !== lastSignature || t - lastEmit > 0.5) {
      lastSignature = signature
      lastEmit = t
      emit()
    }
  }

  async function loop(session) {
    if (session !== generation || !running || !video || !landmarker) return
    const schedule = () => {
      if (session !== generation || !running) return
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => loop(session))
      else requestAnimationFrame(() => loop(session))
    }
    // A hidden tab stops delivering frames; whatever is buffered goes stale, and
    // cameraDirection's own staleness check is what stops a stale verdict being trusted.
    if (video.readyState < 2) return schedule()
    const started = now()
    if (globalThis.document?.hidden || !frameBudget.take(video.currentTime, started)) return schedule()
    try {
      const t = now()
      // detectForVideo wants a monotonically increasing millisecond timestamp of its own; the
      // page-clock time is what the buffers are stamped with, since that is the clock ring events
      // are comparable on.
      const result = await landmarker.detectForVideo(video, performance.now())
      if (session !== generation || !running) return
      observe(result, t)
      failures = 0
    } catch (error) {
      if (session !== generation || !running) return
      // A single bad frame is not worth tearing the tracker down for. A persistent failure is a
      // different thing and must not stay silent: swallowing it would look identical to "your
      // hands are not in frame", and send the player hunting for a problem that is not theirs.
      failures += 1
      if (failures === 30) setState("error", cameraErrorText(error, "识别失败"))
    }
    frameBudget.finish(Math.max(0, now() - started) * (state.execution === "worker" ? 0.75 : 1))
    schedule()
  }

  return {
    get enabled() { return running || state.state === "starting" },
    get pointerGain() { return pointer.gain },
    setPointerGain: value => pointer.setGain(value),
    recenterPointers() {
      return pointer.recenter(Object.fromEntries(['left', 'right'].map(hand => {
        const frame = pointerPresence.read(hand, now())
        return [hand, frame?.tracking === 'tracking' ? frame : null]
      })))
    },
    resetPointerCentering: () => pointer.reset(),
    updatePointerCentering(active, requireBoth = false) {
      const time = now()
      const aspect = video?.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1
      const frames = ['left', 'right'].map(hand => active ? pointerPresence.read(hand, time) : null)
      const bothVisible = frames.every(frame => frame?.tracking === 'tracking')
      const settled = ['left', 'right'].map((hand, i) =>
        pointer.settle(hand, requireBoth && !bothVisible ? null : frames[i], aspect))
      return requireBoth ? bothVisible && settled.every(Boolean) : settled.some(Boolean)
    },
    pointer(role) {
      return pointer.sample(role, pointerPresence.read(role, now()))
    },
    lassoPointer(role) {
      const frame = buffers[role]?.at(-1)
      if (!frame || now() - frame.t > 0.24) return null
      // Edge landmarks can remain usable after the hand leaves the preview.
      // Do not feed them into the visible cursor, calibration, or point aiming.
      const distances = [frame.x, 1 - frame.x, frame.y, 1 - frame.y]
      const distance = Math.min(...distances)
      const edge = distance < 0.12 ? ['left', 'right', 'top', 'bottom'][distances.indexOf(distance)] : null
      return { ...pointer.sample(role, frame), edge }
    },
    get video() { return video },
    status: () => ({ ...state, hands: { ...state.hands }, boxes: state.boxes.map((b) => ({ ...b })) }),
    onStatus(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async enable() {
      if (running) return true
      if (state.state === "starting") return false
      const session = ++generation
      setState("starting")
      try {
        const opened = await getUserMedia({ video: {
          width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 },
        } })
        if (session !== generation) {
          opened.getTracks().forEach(track => track.stop())
          return false
        }
        stream = opened
      } catch (error) {
        if (session !== generation) return false
        setState(error?.name === "NotAllowedError" ? "denied" : "error", cameraErrorText(error))
        return false
      }
      try {
        modelAbort = new AbortController()
        if (createWorker) {
          try {
            const created = await createWorker({ modelPath, wasmPath, signal: modelAbort.signal })
            if (session !== generation) { created.close(); return false }
            landmarker = created
            state.execution = "worker"
          } catch (error) {
            if (session !== generation) return false
            // Browsers without a working worker/WebGL path retain camera support.
          }
        }
        if (!landmarker) {
          const { FilesetResolver, HandLandmarker } = await loadVision()
          if (session !== generation) return false
          const fileset = await FilesetResolver.forVisionTasks(wasmPath)
          if (session !== generation) return false
          const created = await HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: modelPath, delegate: "GPU" },
            runningMode: "VIDEO",
            numHands: 2,
            // Below MediaPipe's 0.5 defaults. A conducting hand is moving, often motion-blurred,
            // and lit by whatever the room has, so the default thresholds drop it on exactly the
            // frames that matter. A false hand costs little here — cameraDirection still demands
            // real displacement before it will overrule anything — while a missed hand costs the
            // verdict entirely.
            minHandDetectionConfidence: 0.3,
            minHandPresenceConfidence: 0.3,
            minTrackingConfidence: 0.3,
          })
          if (session !== generation) {
            created.close()
            return false
          }
          landmarker = created
          state.execution = "main"
        }
      } catch (error) {
        if (session !== generation) return false
        stream?.getTracks().forEach((track) => track.stop())
        stream = null
        setState("error", cameraErrorText(error, "识别资源加载失败"))
        return false
      }

      video = document.createElement("video")
      video.playsInline = true
      video.muted = true
      video.srcObject = stream
      await video.play().catch(() => {})
      if (session !== generation) return false
      // Permission can be revoked from the browser UI mid-level. The track ending is how that
      // arrives, and it must land as "no camera" rather than as an exception during a beat.
      for (const track of stream.getTracks()) track.addEventListener("ended", () => {
        if (session === generation) this.disable("denied")
      })

      running = true
      forget()
      setState("on")
      loop(session)
      return true
    },

    disable(reason = "off") {
      generation += 1
      running = false
      modelAbort?.abort()
      modelAbort = null
      state.execution = null
      stream?.getTracks().forEach((track) => track.stop())
      stream = null
      landmarker?.close?.()
      landmarker = null
      if (video) {
        video.pause?.()
        video.srcObject = null
        video.remove?.()
      }
      video = null
      forget()
      setState(reason)
    },

    // The one method the ring pipeline calls, on every right-hand beat and left-hand palm event.
    // Synchronous and cheap: nothing in the beat path may wait for a frame.
    // Latest palm position in the camera image, 0..1, or null if the hand has left.
    hand(role) {
      const frame = buffers[role]?.at(-1)
      if (!state.hands[role] || !frame?.inFrame || now() - frame.t > 0.4) return null
      return { x: frame.x, y: frame.y, t: frame.t }
    },

    verdict(hand, pageTime) {
      if (!running) return null
      const result = cameraDirection(buffers[hand], pageTime)
      // Why the camera did or did not answer, for the panel. Without this, a declining camera is
      // indistinguishable from no camera at all, and the player has nothing to act on.
      const key = result.dir ? result.dir : result.reason
      reasons.set(key, (reasons.get(key) ?? 0) + 1)
      return result
    },

    // Counts of what the camera concluded, newest-first, for 诊断信息.
    reasons: () => [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    clearReasons: () => reasons.clear(),

    // Test seam: the frame loop needs a camera, but what it does with a result does not. This is
    // how the "a hand appeared" notification is exercised without hardware.
    __observe: observe,

    // The frames behind a verdict, trimmed to what the log stores.
    framesFor(hand, pageTime, window = 0.3) {
      return buffers[hand]
        .filter((frame) => frame.t > pageTime - window && frame.t <= pageTime)
        .map((frame) => ({ t: Number(frame.t.toFixed(3)), w: frame.w.map((v) => Number(v.toFixed(3))), m: frame.m.map((v) => Number(v.toFixed(3))) }))
    },
  }
}
