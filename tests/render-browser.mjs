// Render-cost diagnostic in headless Chrome; software GPU timing is not a hardware FPS measurement.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { WebSocket } from 'ws'
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const profile = await mkdtemp(resolve('../output/chrome-render-'))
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
    const { createWorld } = await import('/src/world.js')
    const canvas = document.createElement('canvas'); canvas.style.cssText = 'width:1200px;height:800px'; document.body.append(canvas)
    const lane = document.createElement('canvas'); lane.width = 1200; lane.height = 800
    const world = createWorld(canvas, lane); world.resize()
    const results = []
    for (const chamber of [false, true]) {
      world.showChamber(chamber)
      for (let i = 0; i < 5; i++) { world.update(i / 60, new Set()); await new Promise(requestAnimationFrame) }
      const elapsed = []
      for (let i = 0; i < 20; i++) {
        const start = performance.now(); world.update(i / 60, new Set())
        elapsed.push(performance.now() - start); await new Promise(requestAnimationFrame)
      }
      elapsed.sort((a,b) => a-b)
      results.push({ chamber, ...world.renderStats(), renderMedianMs: elapsed[10], renderP95Ms: elapsed[18] })
    }
    return results
  })()` })
  assert.equal(response.result?.exceptionDetails, undefined, JSON.stringify(response.result?.exceptionDetails))
  console.log(JSON.stringify(response.result.result.value, null, 2))
} finally {
  ws?.close(); chrome.kill(); await server.close()
}
