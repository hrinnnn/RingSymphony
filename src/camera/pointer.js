const KEY = 'ringsymphony.camera-pointer-gain.v1'
export function createCameraPointer(storage) {
  let gain = 1.4, epoch = 0, origins = {}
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
    reset() { origins = {}; epoch++ },
    recenter(frames) {
      let count = 0
      for (const hand of ['left', 'right']) if (frames[hand]) {
        origins[hand] = { x: frames[hand].x, y: frames[hand].y }; count++
      }
      if (count) epoch++
      return count
    },
    sample(hand, frame) {
      if (!frame) return null
      const origin = origins[hand] ?? { x: 0.5, y: 0.5 }
      return { ...frame, x: 0.5 + (frame.x - origin.x), y: 0.5 + (frame.y - origin.y), pointerEpoch: epoch }
    },
  }
}
