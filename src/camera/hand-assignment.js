// Positions here are in the unmirrored camera image: an uncrossed left hand is at high x.
const TRACK_MEMORY = 0.5

function matchCost(detection, role, history, t) {
  const { frame, label, confidence } = detection
  const labelCost = label === role ? 0 : 0.24 * Math.max(0, 2 * (confidence ?? 0.85) - 1)
  const last = history.at(-1)
  const age = last ? t - last.t : Infinity
  if (age >= 0 && age < TRACK_MEMORY) {
    let x = last.x, y = last.y
    const previous = history.at(-2)
    const dt = previous ? last.t - previous.t : 0
    if (dt > 0 && dt <= 0.18) {
      // Short motion history breaks ties when hands cross. Only measured positions reach the cursor.
      const dx = last.x - previous.x, dy = last.y - previous.y
      const step = Math.min(age / dt, 0.10 / Math.max(0.10, Math.hypot(dx, dy)))
      x += dx * step
      y += dy * step
    }
    const distance = Math.hypot(frame.x - x, frame.y - y)
    const reach = 0.14 + Math.min(age, 0.25) * 0.6
    if (distance < reach) return distance - reach + 0.18 * labelCost
  }
  // With no nearby track, a weak model vote can be outweighed by the natural starting side.
  const acrossCenter = role === "left" ? 0.5 - frame.x : frame.x - 0.5
  return labelCost + Math.min(0.25, Math.max(0, acrossCenter) * 1.2)
}

function sameDetection(a, b) {
  if (a.label !== b.label) return false
  return ["w", "m"].every(key => Math.hypot(a.frame[key][0] - b.frame[key][0], a.frame[key][1] - b.frame[key][1]) < 0.015)
    && ["x0", "x1", "y0", "y1"].every(key => Math.abs(a.box[key] - b.box[key]) < 0.025)
}

function singleRole(detection, buffers, t) {
  const left = matchCost(detection, "left", buffers.left, t)
  const right = matchCost(detection, "right", buffers.right, t)
  if (left === right) return detection.label
  return left < right ? "left" : "right"
}

// MediaPipe returns at most two hands, in no guaranteed order.
export function assignCameraHands(detections, buffers, t, centeringBothHands) {
  if (!detections.length) return {}
  const [a, b] = detections
  if (!b) return { [singleRole(a, buffers, t)]: a }
  if (a.frame.inFrame !== b.frame.inFrame) {
    const visible = a.frame.inFrame ? a : b
    const edge = a.frame.inFrame ? b : a
    const role = singleRole(visible, buffers, t)
    const other = role === "left" ? "right" : "left"
    const assigned = { [role]: visible }
    // An extrapolated landmark can continue its lasso, but cannot claim the visible palm's role.
    if (edge.label === other || matchCost(edge, other, buffers[other], t) < 0) assigned[other] = edge
    return assigned
  }
  if (sameDetection(a, b)) {
    const best = b.confidence > a.confidence ? b : a
    return { [singleRole(best, buffers, t)]: best }
  }
  // The prompted two-hand hold is an opportunity to correct a bad initial identity.
  // During play a hand can cross the center or the other hand without changing roles.
  if (centeringBothHands && a.frame.inFrame && Math.abs(a.frame.x - b.frame.x) > 0.12) {
    return a.frame.x > b.frame.x ? { left: a, right: b } : { left: b, right: a }
  }
  const leftRight = matchCost(a, "left", buffers.left, t) + matchCost(b, "right", buffers.right, t)
  const rightLeft = matchCost(a, "right", buffers.right, t) + matchCost(b, "left", buffers.left, t)
  const leftFirst = leftRight < rightLeft || (leftRight === rightLeft && a.frame.x >= b.frame.x)
  return leftFirst ? { left: a, right: b } : { left: b, right: a }
}
