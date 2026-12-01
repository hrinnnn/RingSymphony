// Never infer twice on the same video frame. Slow inference gets breathing room for rendering.
export function createFrameBudget({ maxFps = 30 } = {}) {
  let videoTime = -1
  let lastStart = -Infinity
  let cost = 0
  return {
    take(frameTime, wallSeconds) {
      const interval = Math.max(1 / maxFps, cost * 2)
      if (frameTime === videoTime || wallSeconds - lastStart < interval - 0.002) return false
      videoTime = frameTime
      lastStart = wallSeconds
      return true
    },
    finish(seconds) { cost = cost ? cost * 0.7 + seconds * 0.3 : seconds },
  }
}
