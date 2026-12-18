// A deliberate vertical stroke accelerates, brakes in the opposite direction,
// then settles. A conducting beat usually flows straight into the next stroke.
export function createFreePalm() {
  const frames = []
  let still = 0, armed = false, last = -Infinity
  let lock = -Infinity
  return ({ t, acc, gyr, up }, candidate) => {
    if (!up) return
    const gap = t - last
    last = t
    if (gap > 0.1 || gap <= 0) {
      lock = -Infinity
      frames.length = 0
      still = 0
      armed = false
    }
    const dt = Math.min(0.02, Math.max(0, gap))
    const a = acc.reduce((s, x, i) => s + x * up[i], 0) - 9.81
    const spin = Math.hypot(...gyr)
    frames.push({ t, a, dt, spin, mag: Math.hypot(...acc.map((x, i) => x - up[i] * 9.81)) })
    while (frames[0].t < t - 1.45) frames.shift()
    // Preserve the low-latency detector for mostly vertical gestures from rest.
    // Use device time, since BLE notifications can arrive in bursts.
    if (candidate && t > lock) {
      let vertical = 0, total = 0, quiet = 0
      for (const f of frames) {
        const age = candidate.t - f.t
        if (age >= -0.04 && age <= 0.32) {
          vertical += Math.abs(f.a)
          total += f.mag
        }
        if (age > 0.32 && age < 0.95 && f.spin < 2 && f.mag < 3) quiet += f.dt
      }
      if (quiet >= 0.44 && vertical > total * 0.69) {
        lock = t + 1.45
        return candidate
      }
    }
    if (Math.abs(a) > 3) armed = true
    still = Math.abs(a) < 2 && spin < 2 ? still + dt : 0
    if (!armed || still < 0.4) return
    armed = false
    // After a beat sequence the integrated velocity may drift. Split the
    // recent acceleration into opposing impulses and use the weaker side
    // as confidence. Strong wrist rotations are usually pointing or flicks.
    let sum = 0, best = 0, peak, speed = 0
    for (const f of frames) {
      sum += f.a * f.dt
      speed = Math.max(speed, f.spin)
    }
    let first = 0
    for (const f of frames) {
      first += f.a * f.dt
      const second = sum - first
      if (first * second >= 0) continue
      const impulse = Math.sign(first) * Math.min(Math.abs(first), Math.abs(second))
      if (Math.abs(impulse) > Math.abs(best)) { best = impulse; peak = f.t }
    }
    frames.length = 0
    if (peak > lock && speed < 12 && Math.abs(best) >= 1.1) {
      return { type: "palm", dir: best > 0 ? "up" : "down", t: peak, speed: Math.abs(best), settled: true }
    }
  }
}
