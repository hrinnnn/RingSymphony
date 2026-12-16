import { PERFECT } from "../judge.js"

// Scores what each sensor said against what the chart actually asked for.
//
// This exists because of a gap phase1-baseline.md is blunt about: the repo has no labelled dataset
// for direction accuracy, and the 24 recordings carry no video so they cannot validate the camera
// at all. But a rhythm level *is* a labelled dataset, as long as the player is conducting the
// gestures the chart asked for — the cue says "down at 3.00s", so a stroke matched to that cue is
// a sample labelled `down`. That assumption is the whole method and it is recorded with every
// session rather than left implicit, because a session where the player fumbled is not evidence
// about the sensors.
//
// Pure: no DOM, no storage. The page feeds it strokes; tests feed it synthetic ones.

// Wider than the Good window (400ms) on purpose: a late stroke is a timing error, not a different
// gesture, and counting it as unmatched would hide the timing data this log is meant to expose.
export const MATCH_WINDOW = 0.5

const DIRECTIONS = ["up", "down", "left", "right"]

const emptyMatrix = () => Object.fromEntries(DIRECTIONS.map((want) => [want, Object.fromEntries(DIRECTIONS.map((got) => [got, 0]))]))

export function createGestureLog() {
  let strokes = []
  let latencyEvents = []
  let level = null
  let gestures = []
  const winners = new Map()
  // Which classifier produced this session's strokes. Set from the first stroke that reports one,
  // since the mode cannot change mid-level (switching it resets gesture state).
  let mode = null

  return {
    begin(study, cues) {
      level = { title: study?.title ?? "?", bpm: study?.bpm ?? null, meter: study?.meter ?? null, startedAt: new Date().toISOString() }
      strokes = []
      latencyEvents = []
      winners.clear()
      mode = null
      this.cues = []
      gestures = cues.filter(cue => cue.kind !== "beat")
      const previous = {}
      for (const [index, cue] of cues.entries()) {
        if (cue.kind !== "beat") continue
        for (const hand of cue.hand === "both" ? ["left", "right"] : [cue.hand]) {
          this.cues.push({ index, hand, time: cue.time, direction: cue.direction, from: previous[hand] ?? null })
          previous[hand] = cue.direction
        }
      }
    },

    cues: [],

    recordLatency({ type, hand, detectionDelayMs, transportAgeMs }, at) {
      if (!level || !Number.isFinite(detectionDelayMs) || !Number.isFinite(transportAgeMs)) return
      latencyEvents.push({ type, hand, at: Number(at.toFixed(3)), detectionDelayMs, transportAgeMs })
    },

    // Called for every beat that reached the game, whether or not it scored. `at` is on
    // the song clock, the same clock the cues use.
    record({ at, hand = "right", fused, ring, ringReason, camera, cameraReason, displacement, angle, margin, source, tier, yaw, vertical, mode: modeName, peakSpeed, timing }) {
      if (!level) return
      if (mode === null && modeName) mode = modeName
      // Compete only for the nearest same-hand slot. A return beside an occupied
      // beat must never fill an adjacent missed beat. Direction cannot break ties.
      let best = null
      for (const cue of this.cues) {
        if (cue.hand !== hand) continue
        const gap = Math.abs(at - cue.time)
        if (gap <= MATCH_WINDOW && (!best || gap < best.gap)) best = { cue, gap }
      }
      const stroke = {
        hand,
        at: Number(at.toFixed(3)),
        cueIndex: best?.cue.index ?? null,
        match: best ? "extra" : "outside",
        want: null, from: null, offset: null,
        fused: fused ?? null,
        ring: ring ?? null,
        ringReason: ringReason ?? null,
        camera: camera ?? null,
        cameraReason: cameraReason ?? null,
        displacement: displacement == null ? null : Number(displacement.toFixed(3)),
        angle: angle ?? null,
        margin: margin ?? null,
        source: source ?? null,
        tier: tier ?? null,
        // The absolute classifier's two measurements, rounded to the precision that is meaningful
        // for a unit projection. These are what the verdict was actually made from: `yaw` is how
        // much of the rotation was about the vertical axis (+left/−right) and `vertical` how much
        // of the hand's drive was along gravity (+up/−down). A stroke that failed is only
        // diagnosable with them — "declined at 0.28" and "called right at −0.71" are different
        // problems. Null in template mode, which produces no such numbers.
        yaw: yaw == null ? null : Number(yaw.toFixed(3)),
        vertical: vertical == null ? null : Number(vertical.toFixed(3)),
        peakSpeed: peakSpeed == null ? null : Number(peakSpeed.toFixed(2)),
        ...(timing && { timing: { ...timing } }),
      }
      strokes.push(stroke)
      if (!best) return
      const { cue, gap } = best
      const prior = winners.get(cue)
      if (prior && prior.gap <= gap + 1e-9) return
      if (prior) Object.assign(prior.stroke, { match: "extra", want: null, from: null, offset: null })
      Object.assign(stroke, { match: "matched", want: cue.direction, from: cue.from, offset: Number((at - cue.time).toFixed(3)) })
      winners.set(cue, { gap, stroke })
    },

    strokes: () => strokes.map((stroke) => ({ ...stroke })),

    // Per-sensor accuracy over the strokes that matched a cue, plus the timing distribution. Each
    // sensor is scored only on the strokes where it offered an answer, and the count is reported
    // alongside — a sensor that answers twice and is right both times is not more accurate than
    // one that answers forty times and is right thirty-five.
    summary() {
      const matched = strokes.filter(stroke => stroke.match === "matched")
      const byHand = {}
      for (const hand of ["left", "right"]) {
        const targets = this.cues.filter(cue => cue.hand === hand)
        const hits = matched.filter(stroke => stroke.hand === hand)
        const directions = Object.fromEntries(DIRECTIONS.map(dir => {
          const group = hits.filter(hit => hit.want === dir)
          const total = targets.filter(cue => cue.direction === dir).length
          return [dir, { total, matched: group.length, correct: group.filter(hit => hit.fused === dir).length,
            ringCorrect: group.filter(hit => hit.ring === dir).length }]
        }))
        byHand[hand] = {
          directions,
          cues: targets.length, matched: hits.length, missing: targets.length - hits.length,
          correct: hits.filter(s => s.fused === s.want).length,
          wrong: hits.filter(s => s.fused && s.fused !== s.want).length,
          unclear: hits.filter(s => !s.fused).length,
          early: hits.filter(s => s.offset < -PERFECT).length,
          late: hits.filter(s => s.offset > PERFECT).length,
          extra: strokes.filter(s => s.hand === hand && s.match === "extra").length,
          outside: strokes.filter(s => s.hand === hand && s.match === "outside").length,
        }
      }
      // Swells can be completed by continuous motion without a discrete palm event.
      // Report chart outcomes separately from the detector's event matches.
      const outcomes = {}
      for (const cue of gestures) {
        const key = cue.kind === "dynamics" ? cue.direction === "up" ? "crescendo" : "decrescendo" : cue.kind
        const row = outcomes[key] ??= { total: 0, perfect: 0, good: 0, miss: 0 }
        row.total++
        if (cue.result) row[cue.result]++
      }
      const latencyMedian = values => {
        const sorted = [...values].sort((a, b) => a - b)
        return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
      }
      const latency = {}
      for (const type of new Set(latencyEvents.map(event => event.type))) {
        const events = latencyEvents.filter(event => event.type === type)
        latency[type] = { count: events.length,
          detectionDelayMs: latencyMedian(events.map(event => event.detectionDelayMs)),
          transportAgeMs: latencyMedian(events.map(event => event.transportAgeMs)) }
      }
      const score = (key) => {
        const answered = matched.filter((stroke) => stroke[key])
        const right = answered.filter((stroke) => stroke[key] === stroke.want).length
        return { answered: answered.length, right, silent: matched.length - answered.length }
      }
      const offsets = matched.map((stroke) => stroke.offset).sort((a, b) => a - b)
      const confusion = emptyMatrix()
      for (const stroke of matched) if (stroke.ring) confusion[stroke.want][stroke.ring] += 1
      // Why the camera stayed silent, which is the difference between "move back from the camera"
      // and "the room is too dark".
      const silence = {}
      for (const stroke of matched) if (!stroke.camera && stroke.cameraReason) silence[stroke.cameraReason] = (silence[stroke.cameraReason] ?? 0) + 1
      // The same for the ring. Measured so far, every stroke it declined was early — mean -124ms
      // against +6ms for the ones it classified — so the reason is what distinguishes a detector
      // warmup from a direction window that could not be filled.
      const ringSilence = {}
      for (const stroke of matched) if (!stroke.ring && stroke.ringReason) ringSilence[stroke.ringReason] = (ringSilence[stroke.ringReason] ?? 0) + 1
      // Accuracy per transition: what the previous cue asked for, then what this one did. A
      // conductor shapes each stroke from where the last one left their hand, so an `up` after a
      // `left` is a different motion from an `up` after an `up` - the first tends to cut back
      // toward centre and arrive diagonal. If detection is failing on specific pairs rather than
      // uniformly, that is the shape of the problem and no per-direction total will show it.
      const transitions = {}
      for (const stroke of matched) {
        if (!stroke.from) continue
        const key = `${stroke.from}->${stroke.want}`
        const row = transitions[key] ??= { n: 0, ringRight: 0, ringSilent: 0, cameraRight: 0, cameraSilent: 0, angles: [], margins: [] }
        row.n += 1
        if (!stroke.ring) row.ringSilent += 1
        else if (stroke.ring === stroke.want) row.ringRight += 1
        if (!stroke.camera) row.cameraSilent += 1
        else if (stroke.camera === stroke.want) row.cameraRight += 1
        if (stroke.angle != null) row.angles.push(stroke.angle)
        if (stroke.margin != null) row.margins.push(stroke.margin)
      }
      for (const row of Object.values(transitions)) {
        // The mean of a set of angles is meaningless across the +-180 wrap, so average the unit
        // vectors instead and read the direction back off the result.
        if (row.angles.length) {
          const x = row.angles.reduce((sum, a) => sum + Math.cos((a * Math.PI) / 180), 0)
          const y = row.angles.reduce((sum, a) => sum + Math.sin((a * Math.PI) / 180), 0)
          row.meanAngle = Math.round((Math.atan2(y, x) * 180) / Math.PI)
          // How tightly the strokes agree, 0 to 1. A low value means the player shaped that
          // transition differently each time, which no threshold can rescue.
          row.consistency = Number((Math.hypot(x, y) / row.angles.length).toFixed(2))
        }
        if (row.margins.length) row.meanMargin = Number((row.margins.reduce((a, b) => a + b, 0) / row.margins.length).toFixed(2))
        delete row.angles
        delete row.margins
      }

      // Strokes the camera called within 15 degrees of the 45-degree boundary between two
      // directions: a few degrees either way flips the verdict with no change in intent.
      const nearBoundary = matched.filter((s) => s.margin != null && s.margin < 0.26)
      // What the classifier measured, grouped by what the chart asked for. This is the view that
      // says *why* a direction is failing rather than just how often: a direction whose strokes
      // cluster just under the accept bar needs a different fix from one whose strokes point
      // confidently the wrong way, and the per-direction accuracy alone cannot tell them apart.
      //
      // `axis` is whichever measurement decided the verdict — yaw for a horizontal call, vertical
      // for a vertical one — so "how close was this to being read correctly" is one number.
      const axes = {}
      for (const stroke of matched) {
        if (stroke.yaw == null && stroke.vertical == null) continue
        const row = axes[stroke.want] ??= { n: 0, yaw: [], vertical: [], nearMiss: 0, confident: 0 }
        row.n += 1
        if (stroke.yaw != null) row.yaw.push(stroke.yaw)
        if (stroke.vertical != null) row.vertical.push(stroke.vertical)
        if (stroke.ring === stroke.want) continue
        // The decisive measurement for the direction the chart wanted. A left/right cue is decided
        // on yaw, an up/down cue on vertical.
        const decisive = stroke.want === "left" || stroke.want === "right" ? stroke.yaw : stroke.vertical
        if (decisive == null) continue
        const wanted = stroke.want === "left" || stroke.want === "up" ? 1 : -1
        // Right sign, too small to clear the bar: the stroke was read correctly but faintly, and a
        // lower threshold would have scored it.
        if (Math.sign(decisive) === wanted && Math.abs(decisive) < 0.3) row.nearMiss += 1
        // Wrong sign and not faint: the measurement genuinely pointed the other way, which no
        // threshold can fix — that is the motion or the frame, not the bar.
        else if (Math.sign(decisive) !== wanted && Math.abs(decisive) >= 0.3) row.confident += 1
      }
      const median = (list) => {
        if (!list.length) return null
        const sorted = [...list].sort((a, b) => a - b)
        return Number(sorted[Math.floor(sorted.length / 2)].toFixed(3))
      }
      for (const [want, row] of Object.entries(axes)) {
        axes[want] = {
          n: row.n,
          medianYaw: median(row.yaw),
          medianVertical: median(row.vertical),
          // Failures that a lower accept bar would have rescued.
          nearMiss: row.nearMiss,
          // Failures where the measurement pointed the wrong way outright.
          confidentlyWrong: row.confident,
        }
      }

      return {
        level,
        latency,
        // Which classifier produced these numbers. A session's accuracy is uninterpretable without
        // it, since the two paths fail in entirely different ways.
        mode: mode ?? null,
        cues: this.cues.length,
        transitions,
        axes,
        nearBoundary: {
          count: nearBoundary.length,
          cameraRight: nearBoundary.filter((s) => s.camera === s.want).length,
          cameraAnswered: nearBoundary.filter((s) => s.camera).length,
        },
        strokes: strokes.length,
        matched: matched.length,
        unmatched: strokes.length - matched.length,
        missedCues: this.cues.length - matched.length,
        byHand,
        outcomes,
        missing: this.cues.filter(cue => !winners.has(cue)),
        ring: score("ring"),
        camera: score("camera"),
        fused: score("fused"),
        confusion,
        cameraSilence: silence,
        ringSilence,
        timing: offsets.length ? {
          median: Number(offsets[Math.floor(offsets.length / 2)].toFixed(3)),
          mean: Number((offsets.reduce((sum, value) => sum + value, 0) / offsets.length).toFixed(3)),
          earliest: offsets[0],
          latest: offsets[offsets.length - 1],
          // Spread matters more than the mean: a consistent lateness is one compensation slider
          // away from fixed, while a wide spread is not correctable by any single offset.
          spread: Number((offsets[offsets.length - 1] - offsets[0]).toFixed(3)),
        } : null,
      }
    },

    toJSON() {
      return JSON.stringify({
        version: 1,
        exported: new Date().toISOString(),
        // Stated with the data, not just in the docs: every conclusion drawn from this assumes the
        // player conducted what the chart asked for. A fumbled run looks exactly like a sensor
        // failure here, and only the player knows which it was.
        assumption: "按同手最近谱面拍点配对，双手拍各算一次。同一目标只保留时间最接近的一次。方向一致率无法区分传感器误判和动作失误。",
        summary: this.summary(),
        latencyEvents,
        strokes,
      }, null, 2)
    },
  }
}
