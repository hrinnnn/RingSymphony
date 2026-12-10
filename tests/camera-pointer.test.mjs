import assert from 'node:assert/strict'
import { createCameraPointer } from '../src/camera/pointer.js'
import { createFreeCameraMotion, cursorLead, trackPatch } from '../src/camera/free-cursor.js'
import { createCameraLasso, lassoParts } from '../src/lasso.js'
const saved = new Map()
const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
const pointer = createCameraPointer(storage)
assert.equal(pointer.gain, 1.4)
pointer.setGain(1.8)
assert.equal(createCameraPointer(storage).gain, 1.8, 'comfortable movement scale persists')
const stable = (hand, x, y, start, end) => {
  let complete
  for (let frame = start; frame <= end; frame++) complete = pointer.settle(hand, { x, y, t: frame / 10, tracking: 'tracking' })
  return complete
}
assert.equal(stable('left', 0.72, 0.6, 0, 19), false)
assert.equal(pointer.settle('left', { x: 0.72, y: 0.6, t: 1.9, tracking: 'tracking' }), false, 'repeated reads do not advance the hold')
assert.equal(stable('left', 0.72, 0.6, 20, 20), true)
assert.equal(stable('right', 0.5, 0.55, 0, 15), false)
assert.equal(stable('right', 0.3, 0.55, 16, 25), false, 'moving resets the hold')
pointer.settle('right', null)
assert.equal(stable('right', 0.3, 0.55, 30, 49), false, 'a tracking gap resets the hold')
assert.equal(stable('right', 0.3, 0.55, 50, 50), true)
assert.equal(pointer.sample('left', { x: 0.72, y: 0.6 }).x, 0.5)
assert.equal(pointer.sample('right', { x: 0.3, y: 0.55 }).y, 0.5)
assert.ok(Math.abs(pointer.sample('right', { x: 0.35, y: 0.5 }).x - 0.55) < 1e-9)
assert.equal(pointer.sample('left', null), null)
pointer.reset()
assert.equal(pointer.sample('left', { x: 0.7, y: 0.6 }).x, 0.7)
console.log('Camera pointer: movement scale, independent neutral positions, persistence and reset pass')

const width = 128
const height = 96
const texture = new Uint8Array(width * height)
let seed = 37
for (let i = 0; i < texture.length; i++) {
  seed = (seed * 1664525 + 1013904223) >>> 0
  texture[i] = seed >>> 24
}
const shifted = (dx, dy) => Uint8Array.from(texture, (_, i) =>
  texture[((Math.floor(i / width) - dy + height) % height) * width + (i % width - dx + width) % width])
assert.deepEqual(trackPatch(texture, shifted(-3, 4), width, height, 75, 42), { dx: -3, dy: 4 })
assert.deepEqual(trackPatch(texture, shifted(4, -2), width, height, 75, 42), { dx: 4, dy: -2 })
assert.deepEqual(trackPatch(texture, texture, width, height, 75, 42), { dx: 0, dy: 0 })
assert.equal(trackPatch(new Uint8Array(texture.length), texture, width, height, 75, 42), null)
assert.deepEqual(cursorLead({ x: -1, y: 1 }, 0.02, 0), { x: -0, y: 0 })

{
  let image = texture
  const canvas = {
    getContext: () => ({
      canvas, drawImage() {},
      getImageData: () => ({ data: Uint8Array.from({ length: image.length * 4 }, (_, i) => image[i >> 2]) }),
    }),
  }
  const previousDocument = globalThis.document
  globalThis.document = { createElement: () => canvas }
  try {
    const motion = createFreeCameraMotion()
    const video = { videoWidth: width, videoHeight: height, readyState: 2, currentTime: 0 }
    const detector = createCameraLasso()
    const anchors = {}
    let opticalError = 0, landmarksError = 0, loop = null
    const frame = (i, dx, dy, strength) => {
      const at = i / 30
      image = shifted(dx, dy)
      video.currentTime = at
      const x = (76 + dx) / width
      const y = (43 + dy) / height
      if (i % 4 === 0) anchors.right = { x, y, rawX: x, rawY: y, t: at, pointerEpoch: 0, tracking: 'tracking' }
      motion.activity('right', at, strength)
      motion.update(video, anchors, at)
      return { x, y, at }
    }
    // A small circle at 30 video frames/s, with landmark updates at 7.5/s.
    for (let i = 0; i <= 36; i++) {
      const angle = i * 2 * Math.PI / 36
      const { x, y, at } = frame(i, Math.round(5 * Math.cos(angle)), Math.round(5 * Math.sin(angle)), 1)
      const sample = motion.sample('right', { ...anchors.right }, at) ?? anchors.right
      opticalError += Math.hypot(sample.x - x, sample.y - y)
      landmarksError += Math.hypot(anchors.right.x - x, anchors.right.y - y)
      const trail = detector.push({ x: sample.x * width * 6, y: sample.y * height * 6, t: at, epoch: 0 }, 44)
      loop ??= trail
    }
    assert.ok(opticalError < landmarksError / 2, 'local camera tracking fills in the small circle between landmark frames')
    assert.ok(loop, 'the resulting small circle passes the full lasso checks')
    assert.deepEqual(lassoParts(loop, [{ x: 76 * 6, y: 43 * 6, part: 'violin' }]), ['violin'])
    // Sweep right, turn down, then stop with some residual ring activity.
    frame(37, 7, 0, 1)
    assert.ok(motion.sample('right', anchors.right, 37 / 30 + 0.016).x > 83 / width)
    motion.activity('right', 37 / 30 + 0.016, 0)
    assert.equal(motion.sample('right', anchors.right, 37 / 30 + 0.016).x, 83 / width,
      'without ring activity the cursor uses the measured position without a lead')
    frame(38, 7, 3, 1)
    const turn = motion.sample('right', anchors.right, 38 / 30 + 0.016)
    assert.equal(turn.x, 83 / width, 'the cursor does not keep moving right after the turn')
    assert.ok(turn.y > 46 / height, 'both axes use the same motion prediction')
    frame(39, 7, 3, 1)
    const stopped = motion.sample('right', anchors.right, 39 / 30 + 0.016)
    assert.ok(Math.abs(stopped.x - 83 / width) < 1e-9 && Math.abs(stopped.y - 46 / height) < 1e-9,
      'a stationary video frame stops prediction even while the ring still senses motion')
    motion.update(video, {}, 1.5)
    assert.equal(motion.sample('right', anchors.right, 1.5), null, 'the ring cannot continue tracking a lost hand')
    assert.equal(motion.sample('left', anchors.right, 1.5), null, 'ring motion is scoped to its own hand')
  } finally {
    globalThis.document = previousDocument
  }
}
console.log('Free camera cursor: small lasso, turn, stop, and camera loss pass')
