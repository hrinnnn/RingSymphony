// Guards the WebGL backing-store resolution: the scene must render at the
// display's device pixel ratio (up to 2x), matching src/lane.js and src/stage.js.
// A lower ratio renders fewer pixels and upscales, which reads as a blurry UI.
import * as Three from 'three'
import { createRenderBatches } from '../src/render-batches.js'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { laneLayout, beatFlight, beatLanding, stageHalfFovTangent } from '../src/lane.js'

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
for (const [cap, expected] of [[1.25, 1.25], [1.5, 1.5], [2, 2], [3, 2], [0.5, 1]]) {
  world.setQuality(cap)
  assert.equal(appliedRatio, expected, `quality cap ${cap} -> ${expected}x at dpr 2`)
}
world.setQuality(Number.NaN)
assert.equal(appliedRatio, 1, 'invalid quality leaves the current (clamped 1x) ratio in place')
console.log('Quality presets apply live and stay within 1x..2x')
