import assert from 'node:assert/strict'
import { createCameraTracker } from '../src/camera/tracker.js'

// Disabling while permissions or the model are loading must never re-enable the camera later.
let permission, stops = 0
const stream = { getTracks: () => [{ stop() { stops++ } }] }
const tracker = createCameraTracker({ getUserMedia: () => new Promise(resolve => { permission = resolve }) })
const starting = tracker.enable()
assert.equal(await tracker.enable(), false, 'duplicate enable calls do not open another stream')
tracker.disable()
permission(stream)
assert.equal(await starting, false)
assert.equal(stops, 1)
assert.equal(tracker.status().state, 'off')

let finishModel, modelRequested
let closed = 0
const requested = new Promise(resolve => { modelRequested = resolve })
const loading = createCameraTracker({ getUserMedia: async () => stream, loadVision: async () => ({
  FilesetResolver: { forVisionTasks: async () => ({}) },
  HandLandmarker: { createFromOptions: () => { modelRequested(); return new Promise(resolve => { finishModel = resolve }) } },
}) })
const modelStartup = loading.enable()
await requested
loading.disable()
finishModel({ close() { closed++ } })
assert.equal(await modelStartup, false)
assert.equal(closed, 1, 'a cancelled model is disposed rather than started')
assert.equal(loading.status().state, 'off')
console.log('Camera lifecycle: duplicate startup, permission cancellation and model cancellation pass')
