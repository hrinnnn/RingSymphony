// Each page votes independently. Only the BLE bridge can lower the hardware rate.
export function createPowerPolicy(send, busy, page = document, now = () => performance.now()) {
  let lastInput = now()
  let mode
  let pinned = false
  function refresh(force = false) {
    const active = Boolean(busy())
    if (pinned && !active) lastInput = now()
    pinned = active
    const idle = now() - lastInput
    const next = active ? "active" : page.hidden || idle >= 60000 ? "sleep" : idle >= 20000 ? "menu" : "active"
    if (force || next !== mode) {
      mode = next
      send(mode)
    }
  }
  function wake() {
    lastInput = now()
    refresh()
  }
  const events = ["pointerdown", "keydown", "wheel", "visibilitychange"]
  for (const name of events) page.addEventListener(name, wake, true)
  const timer = setInterval(refresh, 1000)
  refresh()
  return {
    wake, refresh,
    dispose() {
      clearInterval(timer)
      for (const name of events) page.removeEventListener(name, wake, true)
    },
  }
}

// Measure across multiple BLE packets. A requested rate or 5 ms interpolation
// inside one packet alone is not evidence of a live 200 Hz stream.
export function createRateCheck() {
  const size = 161
  const times = new Float64Array(size)
  const arrivals = new Float64Array(size)
  let count = 0, last, received
  function reset() { count = 0 }
  return {
    reset,
    push(frame, nowMs) {
      const t = frame.timestamp ?? frame.local_timestamp
      if (!Number.isFinite(t)) return reset()
      if (count && (t <= last || t - last > 0.06 || nowMs - received > 350)) reset()
      times[count % size] = last = t
      arrivals[count % size] = received = nowMs
      count++
    },
    ready(nowMs) {
      if (count < size || nowMs - received > 350 || received - arrivals[count % size] < 500) return false
      const hz = (size - 1) / (last - times[count % size])
      return hz >= 195 && hz <= 205
    },
  }
}
