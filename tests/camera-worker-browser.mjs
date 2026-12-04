// Optional real-browser smoke: requires Chrome and local loopback access, no real camera.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { WebSocket } from 'ws'
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const profile = await mkdtemp(resolve('../output/chrome-camera-'))
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--enable-unsafe-swiftshader', 'about:blank',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
], { windowsHide: true, stdio: 'ignore' })
let ws
try {
  let port
  for (let i = 0; i < 100; i++) {
    try { port = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break } catch {}
    await new Promise(r => setTimeout(r, 100))
  }
  assert.ok(port, 'Chrome starts')
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((r, reject) => { ws.on('open', r); ws.on('error', reject) })
  let sequence = 0
  const waiting = new Map()
  ws.on('message', raw => { const message = JSON.parse(raw); waiting.get(message.id)?.(message); waiting.delete(message.id) })
  const call = (method, params) => new Promise(resolve => {
    const id = ++sequence; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params }))
  })
  await call('Page.navigate', { url: server.resolvedUrls.local[0] + 'tests/fixtures/camera-worker.html' })
  await new Promise(r => setTimeout(r, 1000))
  const response = await call('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
    const { createWorkerLandmarker } = await import('/src/camera/worker-client.js')
    const client = await createWorkerLandmarker({ modelPath: '/models/hand_landmarker.task', wasmPath: '/mediapipe' })
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480
    canvas.getContext('2d').fillRect(0, 0, 640, 480)
    let ticks = 0; const timer = setInterval(() => ticks++, 1)
    let inferenceTicks
    try {
      for (let i = 0; i < 3; i++) await client.detectForVideo(canvas, performance.now())
      inferenceTicks = ticks
    } finally { clearInterval(timer); client.close() }
    const { createCameraTracker } = await import('/src/camera/tracker.js')
    const tracker = createCameraTracker()
    if (!await tracker.enable()) throw new Error(tracker.status().error || 'Tracker failed to start')
    let workerStatus
    try {
      const deadline = performance.now() + 10000
      while (tracker.status().fps < 2 && performance.now() < deadline) await new Promise(r => setTimeout(r, 50))
      workerStatus = { frames: 3, mainThreadTicks: inferenceTicks, execution: tracker.status().execution, videoFrames: tracker.status().fps }
    } finally { tracker.disable() }
    const slow = createCameraTracker({ createWorker: null, loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      HandLandmarker: { createFromOptions: async () => ({
        async detectForVideo() {
          await new Promise(r => setTimeout(r, 220))
          return { handedness: [[{ categoryName: 'Right', score: 0.95 }]],
            landmarks: [Array.from({ length: 21 }, () => ({ x: 0.3, y: 0.5, z: 0 }))] }
        }, close() {},
      }) },
    }) })
    if (!await slow.enable()) throw new Error('Slow-camera fixture failed to start')
    let acquired = false, disappeared = 0, samples = 0, recentered = false
    try {
      const deadline = performance.now() + 3500
      while (performance.now() < deadline) {
        recentered = slow.updatePointerCentering(true)
        const point = slow.pointer('right')
        if (point) { acquired = true; samples++ }
        else if (acquired) disappeared++
        await new Promise(requestAnimationFrame)
      }
      return { ...workerStatus, slowCamera: { acquired, disappeared, samples }, recentered }
    } finally { slow.disable() }
  })()` })
  assert.equal(response.result?.exceptionDetails, undefined, JSON.stringify(response.result?.exceptionDetails))
  assert.equal(response.result.result.value.frames, 3)
  assert.ok(response.result.result.value.mainThreadTicks > 0, 'the main thread remains responsive during inference')
  assert.equal(response.result.result.value.execution, 'worker', 'the default tracker actually uses its Worker')
  assert.ok(response.result.result.value.videoFrames >= 2, 'the fake video stream flows through the tracker')
  assert.equal(response.result.result.value.slowCamera.acquired, true, 'a 220 ms inference result can acquire the pointer')
  assert.equal(response.result.result.value.slowCamera.disappeared, 0, 'the pointer cannot blink between slow video results')
  assert.equal(response.result.result.value.recentered, true, 'a steady position can be centered with slow inference')
  console.log('Real Chrome + MediaPipe Worker:', response.result.result.value)
} finally {
  ws?.close(); chrome.kill(); await server.close()
}
