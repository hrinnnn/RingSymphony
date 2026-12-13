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
    push(point, minDiameter) {
      if (point.epoch !== epoch) { points = []; lastFrame = -Infinity; epoch = point.epoch }
      if (point.t <= lastFrame) return null
      const gap = point.t - lastFrame
      const last = points.at(-1)
      const edgeGap = gap > 0.16 && gap <= 0.6 && point.edge && last?.edge === point.edge
      if (gap > 0.28 && !edgeGap) points = []
      lastFrame = point.t
      while (points.length && point.t - points[0].t > 3.3) points.shift()
      const previous = points.at(-1)
      if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 2) return null
      points.push({ ...point, edgeGap })

      // Test recent starting positions near the end. This allows a player to
      // reach the loop's starting point without including that approach in it.
      for (let i = points.length - 10; i >= 0; i--) {
        const first = points[i]
        const duration = point.t - first.t
        if (duration < 0.42 || Math.hypot(point.x - first.x, point.y - first.y) > minDiameter * 1.25) continue
        const trail = points.slice(i)
        if (isCameraLoop(trail, minDiameter)) return trail
      }
      return null
    },
  }
}

function isCameraLoop(trail, minDiameter) {
  const xs = trail.map(point => point.x)
  const ys = trail.map(point => point.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs)
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  const width = maxX - minX, height = maxY - minY
  const shortSide = Math.min(width, height)
  if (shortSide < minDiameter || shortSide < Math.max(width, height) * 0.5) return false
  const first = trail[0], last = trail.at(-1)
  if (Math.hypot(first.x - last.x, first.y - last.y) > shortSide * 0.32) return false

  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
  let twiceArea = 0, turn = 0, travel = 0, nearEllipse = 0
  let previous = null
  for (let i = 0; i < trail.length; i++) {
    const { x, y } = trail[i]
    const next = trail[(i + 1) % trail.length]
    twiceArea += (x - cx) * (next.y - cy) - (y - cy) * (next.x - cx)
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
