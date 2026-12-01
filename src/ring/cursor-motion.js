// Cursor-only integration; gesture timing and direction detectors keep their own signals.
export function createCursorMotion() {
  let level = null, ready = false, velocity = 0, restNoise = 0.04
  let time = 0, stableTime = 0, samples = []
  let verticalActive = false, pending = [], pendingSign = 0
  let idleTime = 0, impact = false
  function clearVertical() {
    velocity = 0; verticalActive = false; pending = []; pendingSign = 0; idleTime = 0
  }
  return {
    stop: clearVertical,
    reset(recalibrate = false) {
      clearVertical(); stableTime = 0; samples = []; impact = false
      if (recalibrate) { level = null; ready = false }
    },
    push(acc, gyr, up, dt, integrate = true) {
      time += dt
      const magnitude = Math.hypot(...acc), speed = Math.hypot(...gyr)
      samples.push({ t: time, magnitude, gyr })
      while (samples.length > 1 && samples[0].t < time - 0.18) samples.shift()
      const count = samples.length
      const mean = samples.reduce((sum, s) => sum + s.magnitude, 0) / count
      const deviation = Math.sqrt(samples.reduce((sum, s) => sum + (s.magnitude - mean) ** 2, 0) / count)
      const gyroMean = [0, 1, 2].map(axis => samples.reduce((sum, s) => sum + s.gyr[axis], 0) / count)
      const gyroNoise = Math.sqrt(samples.reduce((sum, s) => sum + s.gyr.reduce((v, g, axis) => v + (g - gyroMean[axis]) ** 2, 0), 0) / count)
      const half = Math.floor(count / 2)
      const first = half ? samples.slice(0, half).reduce((sum, s) => sum + s.magnitude, 0) / half : mean
      const second = samples.slice(half).reduce((sum, s) => sum + s.magnitude, 0) / (count - half)
      const trendLimit = Math.max(0.04, 2 * deviation / Math.sqrt(Math.max(1, half)))
      // Variance tolerates isolated sensor noise; half-window means still reject
      // a smooth acceleration trend through the middle of a real stroke.
      const onset = Math.abs(magnitude - mean) > Math.max(0.15, 3 * restNoise) || speed > 0.35
      const stable = !onset && deviation < 0.15 && Math.hypot(...gyroMean) < 0.18 && gyroNoise < 0.35 && Math.abs(second - first) < trendLimit
      stableTime = stable ? stableTime + dt : 0
      const span = samples.at(-1).t - samples[0].t + dt
      const nearRest = !integrate || level === null || Math.abs(mean - level) < 0.25
      // Require a stable window, not a quiet sample in the middle of a stroke.
      // Freeze the baseline during movement so braking stays signed correctly.
      if ((stable && span >= 0.15 && nearRest) || stableTime >= 0.6) {
        level = mean; ready = true; clearVertical(); impact = false
        restNoise += (deviation - restNoise) * 0.05
        return { wYaw: 0, vUp: 0, speed, stationary: true }
      }
      if (!integrate) clearVertical()
      if (!ready || !integrate) return { wYaw: 0, vUp: 0, speed, stationary: true }
      const normSignal = magnitude - level
      const threshold = Math.max(0.35, restNoise * 4)
      // Test the mean and trend, not individual samples: scatter around a steady
      // vertical baseline is rest even while the wrist keeps turning sideways.
      const verticalQuiet = span >= 0.15 && Math.abs(mean - level) < threshold &&
        deviation / Math.sqrt(count) < 0.12 && Math.abs(second - first) < trendLimit
      const vertical = acc[0] * up[0] + acc[1] * up[1] + acc[2] * up[2] - level
      if (Math.abs(vertical) > 20 || Math.abs(normSignal) > 20) {
        clearVertical(); impact = true
      }
      if (impact) {
        // Reject the complete impact and its ringing, not just its positive peak:
        // integrating only the later negative lobe would itself create drift.
        idleTime = verticalQuiet ? idleTime + dt : 0
        if (idleTime >= 0.06) { clearVertical(); level = mean; impact = false }
        return { wYaw: gyr[0] * up[0] + gyr[1] * up[1] + gyr[2] * up[2], vUp: 0, speed, stationary: false }
      }
      if (!verticalActive) {
        const credible = Math.sign(vertical) === Math.sign(normSignal) && Math.abs(normSignal) > threshold * 0.75
        if (credible && Math.abs(vertical) >= threshold) {
          if (pendingSign !== Math.sign(vertical)) pending = []
          pendingSign = Math.sign(vertical)
          pending.push({ a: vertical, dt })
          // Confirm an onset briefly, retaining those samples so its impulse is
          // not lost. Apply this gate only at onset, never to the braking phase.
          if (pending.reduce((sum, s) => sum + s.dt, 0) >= 0.025 - 1e-9) {
            verticalActive = true
            velocity = pending.reduce((sum, s) => sum + s.a * s.dt, 0)
            pending = []
          }
        } else { pending = []; pendingSign = 0 }
      } else {
        // Once a real stroke starts, retain its whole signed braking waveform.
        velocity += vertical * dt
        idleTime = verticalQuiet ? idleTime + dt : 0
        // Vertical motion ends independently of ongoing horizontal rotation.
        if (idleTime >= 0.06) { clearVertical(); level = mean }
      }
      if (Math.abs(velocity) < 1e-10) velocity = 0
      return { wYaw: gyr[0] * up[0] + gyr[1] * up[1] + gyr[2] * up[2], vUp: velocity, speed, stationary: false }
    },
  }
}
