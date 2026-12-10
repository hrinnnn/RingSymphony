// Match a small patch on consecutive video frames. The full hand detector
// supplies identity and position; this only measures local 2D displacement.
export function trackPatch(previous, current, width, height, x, y) {
  const radius = 7
  x = Math.round(x)
  y = Math.round(y)
  if (x < 11 || y < 11 || x >= width - 11 || y >= height - 11) return null
  const patch = []
  for (let row = -4; row <= 4; row += 2) {
    for (let col = -4; col <= 4; col += 2) {
      const offset = row * width + col
      patch.push([offset, previous[y * width + x + offset]])
    }
  }
  const values = patch.map(([, value]) => value)
  if (Math.max(...values) - Math.min(...values) < 24) return null
  function errorAt(u, v) {
    const start = (y + v) * width + x + u
    let error = 0
    for (const [offset, value] of patch) error += Math.abs(current[start + offset] - value)
    return error / patch.length
  }
  let best = Infinity, runnerUp = Infinity, dx = 0, dy = 0
  for (let v = -radius; v <= radius; v++) {
    for (let u = -radius; u <= radius; u++) {
      const error = errorAt(u, v)
      if (error < best) {
        runnerUp = best
        best = error
        dx = u
        dy = v
      } else if (error < runnerUp) runnerUp = error
    }
  }
  if (best >= 20 || runnerUp - best < 2) return null
  if (best === 0 || Math.max(Math.abs(dx), Math.abs(dy)) === radius) return { dx, dy }
  const refine = (before, after) => 0.5 * (before - after) / (before + after - 2 * best)
  return { dx: dx + refine(errorAt(dx - 1, dy), errorAt(dx + 1, dy)),
    dy: dy + refine(errorAt(dx, dy - 1), errorAt(dx, dy + 1)) }
}

// A bounded prediction in image coordinates. Ring activity controls the extra
// lead along the latest visual direction; it never supplies position or axes.
export function cursorLead(velocity, age, activity) {
  const lead = Math.min(Math.max(age, 0), 0.045) * activity
  const dx = velocity.x * lead
  const dy = velocity.y * lead
  const scale = Math.min(1, 0.012 / (Math.hypot(dx, dy) || 1))
  return { x: dx * scale, y: dy * scale }
}

export function createFreeCameraMotion() {
  const hands = ['left', 'right']
  const state = { left: {}, right: {} }
  const ring = {}
  let context, previous, lastVideo, lastAt, width, height
  const resetHand = hand => { state[hand] = {}; delete ring[hand] }
  return {
    reset() {
      hands.forEach(resetHand)
      previous = lastVideo = lastAt = undefined
    },
    activity(hand, at, strength) { ring[hand] = { at, strength } },
    update(video, anchors, now) {
      if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) return
      for (const hand of hands) {
        const anchor = anchors[hand]
        const current = state[hand]
        if (!anchor || !Number.isFinite(anchor.rawX) || (anchor.tracking && anchor.tracking !== 'tracking') ||
          now - anchor.t > 0.3 || anchor.rawX < 0 || anchor.rawY < 0 || anchor.rawX > 1 || anchor.rawY > 1) {
          state[hand] = {}
        } else if (current.anchor?.t !== anchor.t || current.anchor.pointerEpoch !== anchor.pointerEpoch) {
          const sameEpoch = current.anchor?.pointerEpoch === anchor.pointerEpoch
          const flow = sameEpoch
            ? (current.flow ?? []).filter(step => step.at > anchor.t) : []
          state[hand] = { anchor, flow, velocity: flow.length ? current.velocity : null,
            previousPosition: sameEpoch ? current.previousPosition : null }
        }
      }
      if (!hands.some(hand => state[hand].anchor)) {
        previous = lastVideo = lastAt = undefined
        return
      }
      if (video.currentTime === lastVideo || now - (lastAt ?? -Infinity) < 0.024) return
      if (!context) {
        const canvas = document.createElement('canvas')
        context = canvas.getContext?.('2d', { willReadFrequently: true })
        if (!context) return
      }
      const h = Math.round(128 * video.videoHeight / video.videoWidth)
      if (width !== 128 || height !== h) {
        width = context.canvas.width = 128
        height = context.canvas.height = h
        previous = undefined
      }
      context.drawImage(video, 0, 0, width, height)
      const bytes = context.getImageData(0, 0, width, height).data
      const current = new Uint8Array(width * height)
      for (let i = 0; i < current.length; i++) {
        current[i] = (bytes[i * 4] * 2 + bytes[i * 4 + 1] * 5 + bytes[i * 4 + 2]) >> 3
      }
      const dt = now - lastAt
      for (const hand of hands) {
        const entry = state[hand]
        if (!entry.anchor || entry.blocked) continue
        const x = entry.anchor.rawX + entry.flow.reduce((sum, step) => sum + step.x, 0)
        const y = entry.anchor.rawY + entry.flow.reduce((sum, step) => sum + step.y, 0)
        const start = entry.previousPosition
        const measuredAt = now - dt / 2
        const step = previous && start && dt < 0.09 &&
          trackPatch(previous, current, width, height, start.x * width, start.y * height)
        entry.previousPosition = { x, y }
        if (step) {
          const dx = step.dx / width, dy = step.dy / height
          entry.velocity = { x: dx / dt, y: dy / dt }
          if (measuredAt > entry.anchor.t) {
            entry.flow.push({ x: dx, y: dy, at: measuredAt })
            entry.previousPosition = { x: x + dx, y: y + dy }
          }
        } else {
          entry.velocity = null
          entry.blocked = Boolean(start && previous)
        }
      }
      previous = current
      lastVideo = video.currentTime
      lastAt = now
    },
    sample(hand, anchor, now) {
      const entry = state[hand]
      if (!entry.anchor || (!entry.flow.length && !entry.velocity) || anchor?.t !== entry.anchor.t ||
        anchor.pointerEpoch !== entry.anchor.pointerEpoch || now - lastAt > 0.12) return null
      const activity = ring[hand] && now - ring[hand].at < 0.09 ? ring[hand].strength : 0
      const lead = entry.velocity ? cursorLead(entry.velocity, now - lastAt, activity) : { x: 0, y: 0 }
      const x = entry.flow.reduce((sum, step) => sum + step.x, lead.x)
      const y = entry.flow.reduce((sum, step) => sum + step.y, lead.y)
      const scale = Math.min(1, 0.085 / (Math.hypot(x, y) || 1))
      return { ...anchor, x: anchor.x + x * scale, y: anchor.y + y * scale, t: now }
    },
  }
}
