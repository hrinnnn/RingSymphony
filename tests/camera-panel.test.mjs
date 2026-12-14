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
let nextFrame
globalThis.requestAnimationFrame = callback => { nextFrame = callback }
globalThis.setInterval = () => 0
globalThis.document = { addEventListener: (type, handler) => { documentEvents[type] = handler } }
try {
  let state = 'off', starts = 0, stops = 0
  const stream = {}
  const prefs = new Map()
  let boxes = []
  const tracker = { status: () => ({ state, hands: {}, fps: 0, boxes }), onStatus() {}, reasons: () => [],
    video: { srcObject: stream, videoWidth: 640, videoHeight: 480 },
    pointerGain: 1.4, setPointerGain(value) { this.pointerGain = value },
    async enable() { starts++; state = 'on' }, disable() { stops++; state = 'off' } }
  const chip = node(), host = node(), stage = node()
  const storage = { getItem: key => prefs.get(key) ?? null, setItem: (key, value) => prefs.set(key, value) }
  const panel = createCameraPanel({ tracker, chip, host, stage, offer: null, log: { entries: () => [] }, storage })
  const stageSwitch = stage.querySelector('button')
  const stageFrame = stage.querySelector('.camera-frame')
  const video = stage.querySelector('video')
  const levelPref = host.querySelector('[name="preview-level"]')
  const freePref = host.querySelector('[name="preview-free"]')
  assert.equal(levelPref.checked, false)
  assert.equal(freePref.checked, true)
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
  assert.equal(stage.hidden, true, 'home only has the settings preview')
  panel.setMode('count-in')
  assert.equal(host.hidden, true)
  assert.equal(stage.hidden, false, 'the switch is available during count-in')
  assert.equal(stageFrame.hidden, true, 'level preview is opt-in')
  assert.equal(video.srcObject, null)
  stageSwitch.handlers.click()
  assert.equal(levelPref.checked, true)
  assert.equal(stageSwitch.attrs['aria-checked'], 'true')
  assert.equal(stageFrame.hidden, false)
  assert.equal(video.srcObject, stream)
  panel.setMode('playing')
  assert.equal(video.srcObject, stream)

  // A 4:3 feed is mirrored and centred in a wider stage frame.
  const labels = [], outlines = []
  const context = { setTransform() {}, clearRect() { labels.length = outlines.length = 0 },
    setLineDash() {}, strokeRect(...args) { outlines.push(args) }, fillRect() {},
    measureText: () => ({ width: 60 }), fillText(...args) { labels.push(args) } }
  const canvas = stage.querySelector('.camera-overlay')
  Object.assign(canvas, { clientWidth: 260, clientHeight: 150, getContext: () => context })
  boxes = [{ role: 'left', x0: .65, x1: .75, y0: .25, y1: .5, inFrame: true, confidence: .97 },
    { role: 'right', x0: .05, x1: .25, y0: .25, y1: .5, inFrame: true }]
  nextFrame()
  assert.equal(outlines[0][0], 80)
  assert.equal(outlines[1][0], 180)
  assert.deepEqual(labels.map(([name]) => name), ['左手 LEFT', '右手 RIGHT'])
  boxes = boxes.map(box => ({ ...box, x0: -.1, x1: .01, y0: -.1 }))
  nextFrame()
  assert.ok(labels.every(([, x, y]) => x >= 0 && x + 60 <= 260 && y >= 0 && y < 150))
  assert.ok(Math.abs(labels[0][2] - labels[1][2]) >= 18, 'edge labels stay separate')
  boxes = []
  nextFrame()
  assert.equal(labels.length, 0, 'no stale tags after tracking loss')

  panel.setMode('result')
  assert.equal(stage.hidden, true)
  assert.equal(video.srcObject, null)
  panel.setMode('free')
  assert.equal(stageFrame.hidden, false)
  const compare = host.querySelector('.camera-compare-toggle')
  assert.ok(!panel.compareCursor, 'the palm comparison starts off')
  assert.equal(host.querySelector('.camera-compare').hidden, false)
  compare.checked = true
  assert.equal(video.srcObject, stream)
  stageSwitch.handlers.click()
  assert.equal(video.srcObject, null)
  assert.equal(stageSwitch.attrs['aria-checked'], 'false')
  assert.equal(freePref.checked, false)
  assert.equal(levelPref.checked, true, 'free and level choices are independent')
  assert.equal(tracker.video.srcObject, stream, 'hiding the preview keeps the tracker running')
  panel.setMode('count-in')
  assert.equal(video.srcObject, stream)
  assert.equal(host.querySelector('.camera-compare').hidden, true)
  assert.equal(panel.compareCursor, false)
  panel.setMode('free')
  assert.equal(video.srcObject, null)
  await chip.handlers.click()
  freePref.checked = true
  freePref.handlers.change()
  assert.equal(stage.hidden, true, 'the settings panel has the only visible preview while open')
  assert.equal(host.querySelector('.camera-preview').hidden, false)
  await chip.handlers.click()
  assert.equal(host.hidden, true)
  assert.equal(video.srcObject, stream, 'closing settings restores the stage preview')
  assert.equal(panel.compareCursor, true, 'the comparison works with settings closed')
  assert.equal(stops, 0, 'closing settings keeps tracking active')
  assert.equal(chip.attrs['aria-expanded'], 'false')
  await chip.handlers.click()
  await toggle()
  assert.equal(stops, 1, 'camera power is controlled inside its own panel')
  panel.close()
  assert.equal(stage.hidden, true)
  assert.equal(video.srcObject, null)
  await chip.handlers.click()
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
  const reopened = node()
  createCameraPanel({ tracker, chip: node(), host: reopened, stage: node(), log: { entries: () => [] }, storage })
  assert.equal(reopened.querySelector('[name="preview-level"]').checked, true, 'saved level choice survives a reload')
  assert.equal(starts, 2, 'restoring a preview preference cannot start the camera')
} finally {
  globalThis.requestAnimationFrame = realFrame
  globalThis.setInterval = realInterval
  globalThis.document = realDocument
}
console.log('Camera panel: dedicated settings, power toggle, saved preference, close, outside clicks and Escape pass')
