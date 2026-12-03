// Guards the WebGL backing-store resolution: the scene must render at the
// display's device pixel ratio (up to 2x), matching src/lane.js and src/stage.js.
// A lower ratio renders fewer pixels and upscales, which reads as a blurry UI.
import * as Three from 'three'
import { createRenderBatches } from '../src/render-batches.js'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { laneLayout, beatFlight, beatLanding, stageHalfFovTangent } from '../src/lane.js'
import { QUALITY } from '../src/settings.js'

const noop = () => {}
let appliedRatio
class TestRenderer {
  shadowMap = {}; capabilities = { getMaxAnisotropy: () => 1 }
  setPixelRatio(ratio) { appliedRatio = ratio }
  setSize() {}
  render() {}
}
globalThis.__THREE = { ...Three, WebGLRenderer: TestRenderer }
globalThis.__renderBatches = createRenderBatches
globalThis.__lane = { laneLayout, beatFlight, beatLanding, stageHalfFovTangent }
globalThis.document = {
  createElement: () => ({ getContext: () => new Proxy({}, { get: () => noop, set: () => true }) }),
}

const source = (await readFile(new URL('../src/world.js', import.meta.url), 'utf8'))
  .replace('import * as THREE from "three"', 'const THREE = globalThis.__THREE')
  .replace('import { createRenderBatches } from "./render-batches.js"', 'const createRenderBatches = globalThis.__renderBatches')
  .replace('import { beatFlight, laneLayout, stageHalfFovTangent } from "./lane.js"', 'const { beatFlight, laneLayout, stageHalfFovTangent } = globalThis.__lane')
const { createWorld } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))

const canvas = () => ({ getBoundingClientRect: () => ({ width: 1440, height: 900, left: 0, top: 0 }) })
const laneCanvas = () => ({ width: 1440, height: 900 })

for (const [dpr, expected, label] of [
  [2, 2, 'retina laptop renders at 2x'],
  [3, 2, 'very high dpr is capped at 2x'],
  [1, 1, 'standard display renders at 1x'],
  [1.5, 1.5, 'fractional dpr is honoured'],
  [undefined, 1, 'missing dpr falls back to 1x'],
  [0, 1, 'zero dpr falls back to 1x'],
]) {
  globalThis.window = { devicePixelRatio: dpr }
  appliedRatio = undefined
  createWorld(canvas(), laneCanvas())
  assert.equal(appliedRatio, expected, `${label} (devicePixelRatio=${dpr})`)
}

console.log('WebGL backing-store resolution matches the display pixel ratio')

// Live quality switching: the settings panel drives world.setQuality(cap).
globalThis.window = { devicePixelRatio: 2 }
const world = createWorld(canvas(), laneCanvas())
assert.equal(appliedRatio, 2, 'defaults to 高清 (2x)')
for (const [cap, expected] of [[0.75, 0.75], [1, 1], [2, 2], [3, 2], [0.25, 0.5]]) {
  world.setQuality(cap)
  assert.equal(appliedRatio, expected, `quality cap ${cap} -> ${expected}x at dpr 2`)
}
world.setQuality(Number.NaN)
assert.equal(appliedRatio, 0.5, 'invalid quality leaves the current ratio in place')

// Keep a full-size stage within budget without changing its layout or hit areas.
let width = 1600, height = 950
const stage = createWorld({ getBoundingClientRect: () => ({ width, height, left: 0, top: 0 }) }, laneCanvas())
stage.resize()
const positions = stage.screenPositions()
for (const dpr of [1, 1.5, 2]) {
  globalThis.window.devicePixelRatio = dpr
  for (const preset of [QUALITY.balanced, QUALITY.performance]) {
    stage.setQuality(preset.cap, preset.maxPixels)
    assert.ok(width * height * appliedRatio ** 2 <= preset.maxPixels + 1e-6, 'preset limits total rendered pixels')
    assert.ok(appliedRatio <= preset.cap && appliedRatio <= dpr)
    assert.deepEqual(stage.screenPositions(), positions, 'quality does not move CSS hit areas')
  }
}
width = 3840; height = 2160; stage.resize()
assert.ok(width * height * appliedRatio ** 2 <= QUALITY.performance.maxPixels + 1e-6, 'resize preserves the pixel budget')
width = 800; height = 500; stage.resize()
assert.equal(appliedRatio, QUALITY.performance.cap, 'smaller windows recover the chosen pixel density')
globalThis.window.devicePixelRatio = 1; stage.resize()
assert.equal(appliedRatio, QUALITY.performance.cap, 'resize refreshes display pixel density')
stage.setQuality(QUALITY.high.cap, QUALITY.high.maxPixels)
assert.equal(appliedRatio, 1, 'switching to high restores native density')
console.log('Quality switching and resize respect pixel budgets and preserve stage layout')
