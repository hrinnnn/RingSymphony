// Map the wall clock to samples reaching the output device, without Tone's scheduling look-ahead.
export function audibleContextTime(raw, wallMs = performance.now()) {
  const current = raw.currentTime
  try {
    const stamp = raw.getOutputTimestamp?.()
    const age = stamp && (wallMs - stamp.performanceTime) / 1000
    if (stamp?.contextTime > 0 && stamp.performanceTime > 0 && age >= 0 && age < 1) {
      const elapsed = raw.state === "running" ? age : 0
      return Math.max(0, Math.min(current, stamp.contextTime + elapsed))
    }
  } catch { /* Older audio backends may expose the method without supporting it. */ }
  const latency = value => Number.isFinite(value) && value > 0 ? value : 0
  // baseLatency is graph -> host; outputLatency is host -> device. They are separate stages.
  return Math.max(0, current - latency(raw.baseLatency) - latency(raw.outputLatency))
}
