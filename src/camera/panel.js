// The settings panel and the optional stage preview share one tracker and camera stream.
export const CAMERA_PREF_KEY = "ringsymphony.camera.v1"

const STATE_LABEL = {
  off: "摄像头 · 未开启",
  starting: "摄像头 · 启动中",
  on: "摄像头 · 已开启",
  denied: "摄像头 · 已拒绝",
  error: "摄像头 · 无法启动",
}

function readPref(storage, key = CAMERA_PREF_KEY) {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writePref(storage, value, key = CAMERA_PREF_KEY) {
  try {
    storage?.setItem(key, value)
  } catch {
    // Without storage the choice lasts for the session, as with roles and compensation.
  }
}

export function createCameraPanel({ tracker, log, chip, host, offer, stage, storage = globalThis.localStorage }) {
  let open = false
  let previewMode = null
  host.innerHTML = `
    <div class="panel-head"><h3>摄像头</h3><button type="button" class="panel-close" data-act="camera-close" aria-label="关闭摄像头设置">×</button></div>
    <div class="ring-calibration ring-camera">
      <strong>摄像头（可选）</strong>
      <p>摄像头可辅助关卡中的手势识别，也能在自由模式中控制光标。</p>
      <button type="button" data-act="camera-toggle">开启摄像头</button>
      <p class="ring-camera-status" aria-live="polite"></p>
      <div class="preview-options" role="group" aria-label="演奏时显示手部预览">
        <span>手部预览</span>
        <label><input type="checkbox" name="preview-level">关卡模式</label>
        <label><input type="checkbox" name="preview-free">自由模式</label>
      </div>
      <div class="camera-preview" hidden>
        <div class="camera-frame"><canvas class="camera-overlay"></canvas></div>
        <p class="camera-hint">自由指挥起奏前，双手自然分开，左手放左边、右手放右边，静止约 2 秒以确认左右手并让光标回中。小幅移动即可圈选；容易碰到边缘时调大移动倍率。灰色光标表示跟丢并停在原处，恢复后松开按钮重试。</p>
      </div>
      <label class="setting-row"><span>光标移动倍率</span><b class="camera-pointer-value"></b></label>
      <input class="camera-pointer-gain" type="range" min="1" max="2.4" step="0.1" aria-label="光标移动倍率">
      <div class="camera-compare" hidden>
        <label><input type="checkbox" class="camera-compare-toggle" aria-describedby="camera-compare-hint"> 对比掌心与光标</label>
        <p id="camera-compare-hint">金色十字是摄像头测得的掌心位置，青色圆圈是游戏光标。关闭面板后，用一只手上下挥动一次。</p>
      </div>
      <p class="camera-mismatch" hidden>画面中双手的位置交叉了。请把双手放回各自一侧，再查看左右手标签。</p>
      <details class="camera-debug">
        <summary>摄像头判断统计</summary>
        <p class="camera-reasons">还没有击拍</p>
        <button type="button" data-act="camera-clear-reasons">清零</button>
      </details>
      <div class="camera-log-actions">
        <button type="button" data-act="camera-export">导出对比记录</button>
        <button type="button" data-act="camera-clear">清除记录</button>
      </div>
      <p class="camera-log-note"></p>
    </div>`

  const toggle = host.querySelector("[data-act='camera-toggle']")
  const statusEl = host.querySelector(".ring-camera-status")
  const preview = host.querySelector(".camera-preview")
  const frame = host.querySelector(".camera-frame")
  const mismatchEl = host.querySelector(".camera-mismatch")
  const reasonsEl = host.querySelector(".camera-reasons")
  const overlay = host.querySelector(".camera-overlay")
  const logNote = host.querySelector(".camera-log-note")
  const pointerGain = host.querySelector(".camera-pointer-gain")
  const pointerValue = host.querySelector(".camera-pointer-value")
  const comparison = host.querySelector(".camera-compare")
  const comparisonToggle = host.querySelector(".camera-compare-toggle")
  const stageSwitch = stage.querySelector("button")
  const stageFrame = stage.querySelector(".camera-frame")
  const stageVideo = stage.querySelector("video")
  const stageOverlay = stage.querySelector(".camera-overlay")
  const options = {
    level: host.querySelector('[name="preview-level"]'),
    free: host.querySelector('[name="preview-free"]'),
  }
  const previewKey = mode => `${CAMERA_PREF_KEY}.preview.${mode}`
  function setPreview(mode, enabled) {
    options[mode].checked = enabled
    writePref(storage, enabled ? "on" : "off", previewKey(mode))
    renderStage(tracker.status())
  }
  for (const [mode, option] of Object.entries(options)) {
    const saved = readPref(storage, previewKey(mode))
    option.checked = saved === null ? mode === "free" : saved === "on"
    option.addEventListener("change", () => setPreview(mode, option.checked))
  }
  stageSwitch.addEventListener("click", () => setPreview(previewMode, !options[previewMode].checked))

  // Only the display video is detached. Tracking continues even with both previews hidden.
  function renderStage(status) {
    const enabled = options[previewMode]?.checked ?? false
    stage.hidden = !previewMode || open || status.state !== "on"
    stageSwitch.setAttribute("aria-checked", String(enabled))
    const stream = !stage.hidden && enabled ? tracker.video?.srcObject ?? null : null
    if (stageVideo.srcObject !== stream) stageVideo.srcObject = stream
    stageFrame.hidden = !stream
  }

  pointerGain.addEventListener("input", () => {
    tracker.setPointerGain?.(Number(pointerGain.value))
    pointerValue.textContent = `${(tracker.pointerGain ?? 1.4).toFixed(1)}×`
  })

  function render() {
    const status = tracker.status()
    renderStage(status)
    pointerGain.value = String(tracker.pointerGain ?? 1.4)
    pointerValue.textContent = `${(tracker.pointerGain ?? 1.4).toFixed(1)}×`
    const count = (status.hands.left ? 1 : 0) + (status.hands.right ? 1 : 0)
    // The chip reports what the camera can see, not what the ring roles expect. A player with one
    // hand up is being tracked, and saying otherwise would send them hunting for a problem that is
    // not there.
    chip.dataset.state = status.state === "on" ? (count ? "on" : "wait") : "off"
    chip.textContent = status.state === "on"
      ? (count ? `摄像头 · 看到 ${count} 只手` : "摄像头 · 没看到手")
      : STATE_LABEL[status.state]
    chip.hidden = false
    chip.setAttribute("aria-expanded", String(open))
    chip.setAttribute("aria-controls", host.id || "camera-panel")
    chip.title = "打开摄像头设置"
    toggle.textContent = status.state === "on" || status.state === "starting" ? "关闭摄像头" : "开启摄像头"
    toggle.setAttribute("aria-pressed", String(status.state === "on" || status.state === "starting"))
    const hands = count === 2 ? "双手都在画面内" : status.hands.right ? "只看到右手" : status.hands.left ? "只看到左手" : "没看到手，请把手抬进画面"
    statusEl.textContent = status.state === "on"
      ? `已开启 · ${status.fps} fps · ${hands}`
      : status.state === "denied" ? "浏览器拒绝了摄像头权限。游戏仍可正常进行。"
      : status.state === "error" ? `无法启动：${status.error ?? "未知错误"}。游戏仍可正常进行。`
      : status.state === "starting" ? "正在启动…" : "未开启。开启后上下挥拍的识别会更准。"
    preview.hidden = status.state !== "on"
    mismatchEl.hidden = !status.mismatch
    // What the camera concluded on recent beats. A declining camera looks exactly like no camera
    // from the outside, so without this the player has nothing to act on: 手在画面边缘 means move
    // back, 画面帧数不足 means more light, and a direction name means it is working.
    const reasons = tracker.reasons?.() ?? []
    reasonsEl.textContent = reasons.length ? reasons.map(([k, n]) => `${k} ${n}`).join(" · ") : "还没有击拍"
    logNote.textContent = log.entries().length ? `已记录 ${log.entries().length} 次戒指与摄像头判断不一致` : ""
    // Mirroring is CSS only, and must stay that way: MediaPipe inverts its handedness output on a
    // horizontally mirrored image, so mirroring the pixels fed to inference would silently swap
    // the hands while everything still appeared to work.
    if (status.state === "on" && tracker.video && !frame.contains(tracker.video)) frame.append(tracker.video)
  }

  async function enable() {
    writePref(storage, "on")
    await tracker.enable()
    render()
  }

  function disable() {
    writePref(storage, "off")
    tracker.disable()
    render()
  }

  async function toggleCamera() {
    const status = tracker.status()
    if (status.state === "on" || status.state === "starting") disable()
    else await enable()
  }

  function setOpen(value) {
    open = value
    host.hidden = !value
    render()
  }
  chip.addEventListener("click", () => setOpen(!open))
  document.addEventListener("pointerdown", event => {
    if (open && !host.contains(event.target) && !chip.contains(event.target)) setOpen(false)
  })
  document.addEventListener("keydown", event => {
    if (open && event.key === "Escape") setOpen(false)
  })

  host.addEventListener("click", async (event) => {
    const act = event.target.closest("[data-act]")?.dataset.act
    if (act === "camera-close") setOpen(false)
    else if (act === "camera-toggle") {
      await toggleCamera()
    } else if (act === "camera-export") {
      const entries = log.entries().length
      if (!entries) { logNote.textContent = "还没有可导出的记录：需要戒指和摄像头判断不一致时才会记录"; return }
      const url = URL.createObjectURL(new Blob([log.toJSON()], { type: "application/json" }))
      const link = document.createElement("a")
      link.href = url
      link.download = `camera-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`
      // The link has to be in the document for the download attribute to be honoured, and the
      // object URL has to outlive the click. Revoking it immediately — which is what this did at
      // first — leaves the browser saving a UUID-named empty file, since by the time it reads the
      // blob the blob is gone.
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      logNote.textContent = `已导出 ${entries} 条记录`
    } else if (act === "camera-clear") {
      log.clear()
      render()
    } else if (act === "camera-clear-reasons") {
      tracker.clearReasons?.()
      render()
    }
  })

  // Boxes over the preview, so the player can see which hand the tracker thinks is which.
  //
  // This is not decoration. The tracker maps MediaPipe's anatomical label onto the game's ring
  // roles, and when that mapping is wrong one hand's strokes land in the other's buffer - which
  // showed up in the logs as a camera answering "down" nine times in a row on a chart cycling
  // through four directions. A label the player can read catches that in a second.
  const ROLE_TEXT = { right: "右手 RIGHT", left: "左手 LEFT" }
  const ROLE_COLOUR = { right: "#35e0ff", left: "#ffd98a" }

  function drawOverlay(canvas, boxes) {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const density = Math.min(globalThis.devicePixelRatio || 1, 2)
    const pixelsX = Math.round(width * density), pixelsY = Math.round(height * density)
    if (canvas.width !== pixelsX || canvas.height !== pixelsY) {
      canvas.width = pixelsX
      canvas.height = pixelsY
    }
    const context = canvas.getContext("2d")
    context.setTransform(pixelsX / width, 0, 0, pixelsY / height, 0, 0)
    context.clearRect(0, 0, width, height)
    const videoWidth = tracker.video.videoWidth || width
    const videoHeight = tracker.video.videoHeight || height
    const scale = Math.min(width / videoWidth, height / videoHeight)
    const imageWidth = videoWidth * scale, imageHeight = videoHeight * scale
    const offsetX = (width - imageWidth) / 2, offsetY = (height - imageHeight) / 2
    const tags = []
    const inGame = canvas === stageOverlay
    context.font = inGame ? "700 12px system-ui, sans-serif" : "600 11px system-ui, sans-serif"
    for (const box of boxes) {
      // The video is mirrored by CSS for display while inference runs on unmirrored pixels, so the
      // box has to be mirrored here to land on the hand the player sees. Mirroring the pixels
      // instead would invert MediaPipe's handedness and cause the very bug this is meant to show.
      const left = offsetX + (1 - box.x1) * imageWidth
      const top = offsetY + box.y0 * imageHeight
      const w = (box.x1 - box.x0) * imageWidth
      const h = (box.y1 - box.y0) * imageHeight
      const colour = ROLE_COLOUR[box.role] ?? "#ffffff"
      context.strokeStyle = colour
      context.lineWidth = 2
      context.setLineDash(box.inFrame ? [] : [4, 3])
      context.strokeRect(left, top, w, h)
      const name = ROLE_TEXT[box.role] ?? box.role
      const confidence = !inGame && box.confidence ? ` ${Math.round(box.confidence * 100)}%` : ""
      const label = (inGame && width < 165 ? name.split(" ")[0] : name) + confidence
      const size = context.measureText(label).width + 10
      const x = Math.max(0, Math.min(width - size, left))
      let y = Math.max(0, Math.min(height - 18, top - 18))
      // Keep both labels legible when the hands cross or reach an edge.
      const first = tags[0]
      if (first && x < first.x + first.size && x + size > first.x && Math.abs(first.y - y) < 18) {
        y = first.y + 36 <= height ? first.y + 18 : first.y - 18
      }
      tags.push({ x, y, size, colour, label })
    }
    for (const tag of tags) {
      context.fillStyle = tag.colour
      context.fillRect(tag.x, tag.y, tag.size, 18)
      context.fillStyle = "#05070f"
      context.fillText(tag.label, tag.x + 5, tag.y + 13)
    }
  }

  // Driven on its own frame loop rather than from onStatus: boxes move every frame, while status
  // changes only when a hand appears or leaves.
  function overlayLoop() {
    const canvas = open && !preview.hidden ? overlay : !stageFrame.hidden ? stageOverlay : null
    if (canvas && tracker.video) drawOverlay(canvas, tracker.status().boxes ?? [])
    requestAnimationFrame(overlayLoop)
  }

  tracker.onStatus(render)
  // Verdicts happen on beats, which produce no status change, so the counts would otherwise sit
  // stale while the player watched them. Cheap: text in an open panel, twice a second.
  setInterval(() => { if (!host.closest("[hidden]")) render() }, 500)

  setOpen(false)
  overlayLoop()
  return {
    render,
    get compareCursor() { return previewMode === "free" && comparisonToggle.checked },
    close: () => setOpen(false),
    setMode(mode) {
      previewMode = mode === "free" ? "free" : mode === "count-in" || mode === "playing" ? "level" : null
      comparison.hidden = previewMode !== "free"
      setOpen(false)
    },
    // Shown once, on the home screen, because a camera that is "recommended" but only reachable
    // through a panel is not discoverable. getUserMedia is never called before this is answered:
    // asking the browser for permission before explaining why is the nagging the design forbids.
    offerIfUnasked() {
      if (!offer || readPref(storage) !== null) return
      offer.hidden = false
      offer.innerHTML = `
        <div class="camera-offer-card">
          <strong>要用摄像头吗？（可选）</strong>
          <p>自由模式用摄像头定位光标，配合指环按钮圈选；关卡和鼠标圈选可不开摄像头。<br>只在本机运行，画面不会离开这台电脑，随时可以在「摄像头」面板里关掉。</p>
          <div class="camera-offer-actions">
            <button type="button" data-act="camera-yes" class="candy mint">开启摄像头</button>
            <button type="button" data-act="camera-no" class="candy plain">先不用</button>
          </div>
        </div>`
      offer.addEventListener("click", async (event) => {
        const act = event.target.closest("[data-act]")?.dataset.act
        if (act === "camera-yes") { offer.hidden = true; await enable() }
        else if (act === "camera-no") { offer.hidden = true; writePref(storage, "off"); render() }
      })
    },
    // On a later visit the stored choice is honoured without asking again.
    async resume() {
      if (readPref(storage) === "on") await tracker.enable()
      render()
    },
  }
}
