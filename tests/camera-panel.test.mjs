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
  let state = 'off', starts = 0, stops = 0, recenters = 0
  const prefs = new Map()
  const tracker = { status: () => ({ state, hands: {}, fps: 0 }), onStatus() {}, reasons: () => [], video: null,
    pointerGain: 1.4, setPointerGain(value) { this.pointerGain = value }, recenterPointers() { recenters++; return 2 },
    async enable() { starts++; state = 'on' }, disable() { stops++; state = 'off' } }
  const chip = node(), host = node()
  const panel = createCameraPanel({ tracker, chip, host, offer: null, log: { entries: () => [] },
    storage: { getItem: key => prefs.get(key) ?? null, setItem: (key, value) => prefs.set(key, value) } })
  await chip.handlers.click()
  assert.equal(host.hidden, false, 'the header opens the dedicated camera panel')
  assert.equal(starts, 0, 'opening settings must not request camera permission')
  assert.equal(chip.attrs['aria-expanded'], 'true')
  const gain = host.querySelector('.camera-pointer-gain')
  gain.value = '1.8'; gain.handlers.input()
  assert.equal(tracker.pointerGain, 1.8)
  await host.handlers.click({ target: { closest: () => ({ dataset: { act: 'camera-recenter' } }) } })
  assert.equal(recenters, 1, 'the framing panel can center pointers in a comfortable hand position')
  const toggle = () => host.handlers.click({ target: { closest: () => ({ dataset: { act: 'camera-toggle' } }) } })
  await toggle()
  assert.equal(starts, 1)
  await chip.handlers.click()
  assert.equal(host.hidden, true)
  assert.equal(stops, 0, 'closing settings keeps tracking active')
  assert.equal(chip.attrs['aria-expanded'], 'false')
  await chip.handlers.click()
  await toggle()
  assert.equal(stops, 1, 'camera power is controlled inside its own panel')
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
