import assert from 'node:assert/strict'
import { createCameraPointer } from '../src/camera/pointer.js'
const saved = new Map()
const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
const pointer = createCameraPointer(storage)
assert.equal(pointer.gain, 1.4)
pointer.setGain(1.8)
assert.equal(createCameraPointer(storage).gain, 1.8, 'comfortable movement scale persists')
pointer.recenter({ left: { x: 0.72, y: 0.6 }, right: { x: 0.3, y: 0.55 } })
assert.equal(pointer.sample('left', { x: 0.72, y: 0.6 }).x, 0.5)
assert.equal(pointer.sample('right', { x: 0.3, y: 0.55 }).y, 0.5)
assert.ok(Math.abs(pointer.sample('right', { x: 0.35, y: 0.5 }).x - 0.55) < 1e-9)
assert.equal(pointer.sample('left', null), null)
pointer.reset()
assert.equal(pointer.sample('left', { x: 0.7, y: 0.6 }).x, 0.7)
console.log('Camera pointer: movement scale, independent neutral positions, persistence and reset pass')
