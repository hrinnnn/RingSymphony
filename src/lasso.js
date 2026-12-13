export function inside(point, polygon) {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

// Clip a stroke segment to the horizontal and vertical spans of the instrument.
function touchesInstrument(a, b, box) {
  let enter = 0, leave = 1
  for (const [start, end, low, high] of [[a.x, b.x, box.left, box.right], [a.y, b.y, box.top, box.bottom]]) {
    if (start === end) {
      if (start < low || start > high) return false
      continue
    }
    const first = (low - start) / (end - start), last = (high - start) / (end - start)
    enter = Math.max(enter, Math.min(first, last))
    leave = Math.min(leave, Math.max(first, last))
    if (enter > leave) return false
  }
  return true
}

export function lassoParts(polygon, positions) {
  if (polygon.length < 3) return []
  const parts = []
  for (const { part, x, y, instrumentBox } of positions) {
    if (parts.includes(part)) continue
    if (inside({ x, y }, polygon) || (instrumentBox && (
      inside({ x: instrumentBox.left, y: instrumentBox.top }, polygon) ||
      polygon.some((p, i) => touchesInstrument(p, polygon[(i + 1) % polygon.length], instrumentBox))
    ))) parts.push(part)
  }
  return parts
}

export function pathLength(points) {
  let total = 0
  for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  return total
}

// Open strokes define a region by joining their last point back to their first.
export function hasLassoArea(points) {
  if (points.length < 3) return false
  const length = pathLength(points)
  if (length < 36) return false
  let twiceArea = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    twiceArea += a.x * b.y - b.x * a.y
  }
  return Math.abs(twiceArea) >= 1200
}

// Camera circles require a real loop. Button and mouse trails keep their more
// forgiving open-path rules because holding the input already expresses intent.
export function createCameraLasso() {
  let points = []
  let lastFrame = -Infinity
  let epoch
  return {
    reset() { points = []; lastFrame = -Infinity },
    push(point, minDiameter, stageWidth = Infinity) {
      if (point.epoch !== epoch) { points = []; lastFrame = -Infinity; epoch = point.epoch }
      if (point.t <= lastFrame) return null
      const gap = point.t - lastFrame
      const last = points.at(-1)
      const edgeGap = gap > 0.16 && gap <= 0.6 && point.edge && last?.edge === point.edge
      if (gap > 0.28 && !edgeGap) points = []
      lastFrame = point.t
      while (points.length && point.t - points[0].t > 5) points.shift()
      const previous = points.at(-1)
      if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 2) return null
      // Judge the hand's shape before edge gain; use its screen path for selection.
      const end = { ...point, linearX: point.linearX ?? point.x, linearY: point.linearY ?? point.y, edgeGap }
      points.push(end)

      // Test recent starting positions near the end. This allows a player to
      // reach the loop's starting point without including that approach in it.
      let left = end, right = end, minY = end.linearY, maxY = end.linearY
      for (let i = points.length - 1; i >= 0; i--) {
        const first = points[i]
        if (first.x < left.x) left = first
        if (first.x > right.x) right = first
        minY = Math.min(minY, first.linearY); maxY = Math.max(maxY, first.linearY)
        const duration = point.t - first.t
        if (points.length - i < 10 || duration < 0.42) continue
        const width = right.linearX - left.linearX, height = maxY - minY
        if (Math.min(width, height) < minDiameter || width < height * 0.5) continue
        const dx = end.linearX - first.linearX, dy = end.linearY - first.linearY
        if (right.x - left.x >= stageWidth * 0.55) {
          // A wide sweep can return a little further away horizontally than vertically.
          if (height < width * 0.3 || Math.hypot(dx / width, dy / height) > 0.32) continue
        } else {
          const closeRadius = Math.min(minDiameter * 1.25, Math.min(width, height) * 0.32)
          if (duration > 3.3 || height < width * 0.5 || Math.hypot(dx, dy) > closeRadius) continue
        }
        const trail = points.slice(i)
        if (isCameraLoop(trail, left.linearX, width, minY, height)) return trail
      }
      return null
    },
  }
}

function isCameraLoop(trail, minX, width, minY, height) {
  const cx = minX + width / 2, cy = minY + height / 2
  let twiceArea = 0, turn = 0, travel = 0, nearEllipse = 0
  let previous = null
  for (let i = 0; i < trail.length; i++) {
    const { linearX: x, linearY: y } = trail[i]
    const next = trail[(i + 1) % trail.length]
    twiceArea += (x - cx) * (next.linearY - cy) - (y - cy) * (next.linearX - cx)
    const nx = 2 * (x - cx) / width, ny = 2 * (y - cy) / height
    const radius = Math.hypot(nx, ny)
    if (radius >= 0.72 && radius <= 1.29) nearEllipse++
    const angle = Math.atan2(ny, nx)
    if (previous !== null) {
      const diff = angle - previous
      const step = Math.atan2(Math.sin(diff), Math.cos(diff))
      if (Math.abs(step) > (trail[i].edgeGap ? 1.8 : 1.2)) return false
      turn += step
      travel += Math.abs(step)
    }
    previous = angle
  }
  const fill = Math.abs(twiceArea) / (2 * width * height)
  return fill >= 0.56 && fill <= 0.91 && nearEllipse >= trail.length * 0.84 &&
    Math.abs(turn) >= Math.PI * 1.76 && Math.abs(turn) <= Math.PI * 2.22 && Math.abs(turn) >= travel * 0.87
}
