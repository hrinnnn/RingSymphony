import assert from 'node:assert/strict'
import { createCameraPointer } from '../src/camera/pointer.js'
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
