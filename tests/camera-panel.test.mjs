import assert from 'node:assert/strict'
import { createCameraPanel } from '../src/camera/panel.js'

const node = () => ({ hidden: false, dataset: {}, attrs: {}, handlers: {}, children: new Map(),
  addEventListener(type, handler) { this.handlers[type] = handler },
  querySelector(selector) { if (!this.children.has(selector)) this.children.set(selector, node()); return this.children.get(selector) },
  setAttribute(name, value) { this.attrs[name] = value }, contains() { return false }, append() {}, closest() { return true },
})
const realFrame = globalThis.requestAnimationFrame
const realInterval = globalThis.setInterval
const realDocument = globalThis.document
const documentEvents = {}
globalThis.requestAnimationFrame = () => 0
globalThis.setInterval = () => 0
globalThis.document = { addEventListener: (type, handler) => { documentEvents[type] = handler } }
try {
  let state = 'off', starts = 0, stops = 0
  const stream = {}
  const prefs = new Map()
  const tracker = { status: () => ({ state, hands: {}, fps: 0 }), onStatus() {}, reasons: () => [], video: { srcObject: stream },
    pointerGain: 1.4, setPointerGain(value) { this.pointerGain = value },
    async enable() { starts++; state = 'on' }, disable() { stops++; state = 'off' } }
  const chip = node(), host = node(), freePreview = node()
  const panel = createCameraPanel({ tracker, chip, host, offer: null, log: { entries: () => [] },
    freePreview,
    storage: { getItem: key => prefs.get(key) ?? null, setItem: (key, value) => prefs.set(key, value) } })
  await chip.handlers.click()
  assert.equal(host.hidden, false, 'the header opens the dedicated camera panel')
  assert.equal(starts, 0, 'opening settings must not request camera permission')
  assert.equal(chip.attrs['aria-expanded'], 'true')
  const gain = host.querySelector('.camera-pointer-gain')
  gain.value = '1.8'; gain.handlers.input()
  assert.equal(tracker.pointerGain, 1.8)
  assert.doesNotMatch(host.innerHTML, /data-act="camera-recenter"/, 'centering is automatic')
  const toggle = () => host.handlers.click({ target: { closest: () => ({ dataset: { act: 'camera-toggle' } }) } })
  await toggle()
  assert.equal(starts, 1)
  assert.equal(freePreview.hidden, true, 'the miniature stays out of levels')
  panel.setFreeMode(true)
  assert.equal(freePreview.hidden, false)
  const compare = host.querySelector('.camera-compare-toggle')
  assert.ok(!panel.compareCursor, 'the palm comparison starts off')
  assert.equal(host.querySelector('.camera-compare').hidden, false)
  compare.checked = true
  assert.equal(freePreview.querySelector('video').srcObject, stream)
  await chip.handlers.click()
  assert.equal(host.hidden, true)
  assert.equal(freePreview.hidden, false, 'closing settings leaves the miniature visible')
  assert.equal(panel.compareCursor, true, 'the comparison works with settings closed')
  panel.setFreeMode(false)
  assert.equal(host.querySelector('.camera-compare').hidden, true)
  assert.equal(panel.compareCursor, false)
  panel.setFreeMode(true)
  assert.equal(stops, 0, 'closing settings keeps tracking active')
  assert.equal(chip.attrs['aria-expanded'], 'false')
  await chip.handlers.click()
  await toggle()
  assert.equal(stops, 1, 'camera power is controlled inside its own panel')
  assert.equal(freePreview.hidden, true)
  assert.equal(freePreview.querySelector('video').srcObject, null)
  await toggle()
  assert.equal(starts, 2)
  state = 'starting'
  await toggle()
  assert.equal(stops, 2, 'the panel can cancel startup')
  assert.equal(prefs.get('ringsymphony.camera.v1'), 'off')
  await host.handlers.click({ target: { closest: () => ({ dataset: { act: 'camera-close' } }) } })
  assert.equal(host.hidden, true)
  await chip.handlers.click()
  documentEvents.pointerdown({ target: {} })
  assert.equal(host.hidden, true, 'outside clicks close the panel')
  await chip.handlers.click()
  documentEvents.keydown({ key: 'Escape' })
  assert.equal(host.hidden, true, 'Escape closes the panel')
  await chip.handlers.click()
  panel.close()
  assert.equal(host.hidden, true, 'entering a level can close settings without disabling tracking')
} finally {
  globalThis.requestAnimationFrame = realFrame
  globalThis.setInterval = realInterval
  globalThis.document = realDocument
}
console.log('Camera panel: dedicated settings, power toggle, saved preference, close, outside clicks and Escape pass')
