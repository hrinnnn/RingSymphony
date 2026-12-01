import assert from 'node:assert/strict'
import { createWorkerLandmarker } from '../src/camera/worker-client.js'

let worker, bitmapClosed = 0
const bitmap = () => ({ close() { bitmapClosed++ } })
class FakeWorker {
  messages = []; terminated = false
  postMessage(message) { this.messages.push(message) }
  reply(result, error) { this.onmessage({ data: { id: this.messages.at(-1).id, result, error } }) }
  terminate() { this.terminated = true }
}
const options = { modelPath: '/models/model.task', wasmPath: '/mediapipe', baseUrl: 'http://localhost:5173/',
  workerFactory: () => worker = new FakeWorker(), bitmapFactory: async () => bitmap() }
const starting = createWorkerLandmarker(options)
assert.equal(worker.messages[0].modelPath, 'http://localhost:5173/models/model.task')
worker.reply(null)
const client = await starting
const frame = client.detectForVideo({}, 123)
await Promise.resolve()
assert.equal(worker.messages.at(-1).timestamp, 123)
worker.reply({ handedness: [], landmarks: [] })
assert.deepEqual(await frame, { handedness: [], landmarks: [] })
const pending = client.detectForVideo({}, 124)
await Promise.resolve()
client.close()
await assert.rejects(pending, /closed/)
assert.equal(worker.terminated, true)
const afterClose = client.detectForVideo({}, 125)
await assert.rejects(afterClose, /closed/)
assert.equal(bitmapClosed, 2, 'failed and cancelled image bitmaps are released')

const controller = new AbortController()
const cancelled = createWorkerLandmarker({ ...options, signal: controller.signal })
controller.abort()
await assert.rejects(cancelled, /closed/)
assert.equal(worker.terminated, true, 'disabling during startup terminates the worker')
const failed = createWorkerLandmarker(options)
worker.reply(null, 'model failed')
await assert.rejects(failed, /model failed/)
assert.equal(worker.terminated, true)
console.log('Camera worker: result routing, frame timestamps, cancellation, model failure and bitmap cleanup pass')
