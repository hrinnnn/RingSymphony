const KEY = 'ringsymphony.camera-pointer-gain.v1'
const HOLD_SECONDS = 2
export function createCameraPointer(storage) {
  let gain = 1.4, epoch = 0, origins = {}
  let holds = {}
  try {
    const saved = storage?.getItem(KEY)
    if (saved !== null && saved !== undefined && Number.isFinite(Number(saved))) gain = Math.max(1, Math.min(2.4, Number(saved)))
  } catch {}
  return {
    get gain() { return gain },
    setGain(value) {
      if (!Number.isFinite(value)) return
      gain = Math.max(1, Math.min(2.4, value)); epoch++
      try { storage?.setItem(KEY, String(gain)) } catch {}
    },
    reset() { origins = {}; holds = {}; epoch++ },
    recenter(frames) {
      let count = 0
      for (const hand of ['left', 'right']) if (frames[hand]) {
        origins[hand] = { x: frames[hand].x, y: frames[hand].y }; count++
      }
      if (count) epoch++
      return count
    },
    settle(hand, frame, aspect = 1) {
      if (origins[hand]) return true
      if (frame?.tracking !== 'tracking') { delete holds[hand]; return false }
      const { x, y, t } = frame
      const hold = holds[hand]
      if (!hold || t < hold.last || t - hold.last > 0.55 || Math.hypot((x - hold.x) * aspect, y - hold.y) > 0.035) {
        holds[hand] = { x, y, start: t, last: t }
      } else if (t - hold.start >= HOLD_SECONDS) {
        origins[hand] = { x, y }
        delete holds[hand]
        epoch++
        return true
      } else hold.last = t
      return false
    },
    sample(hand, frame) {
      if (!frame) return null
      const origin = origins[hand] ?? { x: 0.5, y: 0.5 }
      return { ...frame, x: 0.5 + (frame.x - origin.x), y: 0.5 + (frame.y - origin.y), pointerEpoch: epoch }
    },
  }
}
