import assert from 'node:assert/strict'
import { createCameraTracker, cameraErrorText } from '../src/camera/tracker.js'

assert.match(cameraErrorText({ type: 'error', target: { src: '/mediapipe/vision_wasm_internal.js' } }), /vision_wasm_internal\.js/)
assert.doesNotMatch(cameraErrorText(new Event('error')), /\[object Event\]/)
assert.equal(cameraErrorText(new Error('camera busy')), 'camera busy')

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

let workerRequested
const requestedWorker = new Promise(resolve => { workerRequested = resolve })
const workerLoading = createCameraTracker({ getUserMedia: async () => stream,
  createWorker: ({ signal }) => { workerRequested(); return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')))
  }) },
  loadVision: () => { throw new Error('cancelled worker must not fall back to the main thread') },
})
const workerStartup = workerLoading.enable()
await requestedWorker
workerLoading.disable()
assert.equal(await workerStartup, false)
assert.equal(workerLoading.status().state, 'off')
