// The settings panel's 清晰度 control: presets map to a pixel-ratio cap, capped at 2x.
import assert from 'node:assert/strict'
import { QUALITY, DEFAULT_QUALITY, pixelRatioFor } from '../src/settings.js'

assert.equal(DEFAULT_QUALITY, 'high', 'default is the sharp preset')
assert.deepEqual(Object.keys(QUALITY), ['high', 'balanced', 'performance'], 'three options, easiest first')
assert.deepEqual(QUALITY.high, { label: '高清', cap: 2, maxPixels: Infinity })
assert.deepEqual(QUALITY.balanced, { label: '均衡', cap: 1, maxPixels: 1280 * 720 })
assert.deepEqual(QUALITY.performance, { label: '流畅', cap: 0.75, maxPixels: 960 * 600 })

for (const quality of Object.keys(QUALITY)) {
  assert.ok(QUALITY[quality].label, `${quality} has a label for the panel`)
  assert.ok(QUALITY[quality].cap >= 0.5 && QUALITY[quality].cap <= 2, `${quality} stays within 0.5x..2x`)
}

const cases = [
  ['high', 2, 2], ['high', 3, 2], ['high', 1, 1], ['high', 1.5, 1.5],
  ['balanced', 2, 1], ['balanced', 3, 1], ['balanced', 1, 1],
  ['performance', 2, 0.75], ['performance', 3, 0.75], ['performance', 1, 0.75],
  ['nonsense', 2, 2], ['nonsense', 3, 2],
  ['high', undefined, 1], ['balanced', 0, 1], ['performance', null, 0.75],
]
for (const [quality, dpr, expected] of cases) {
  assert.equal(pixelRatioFor(quality, dpr), expected, `${quality} at dpr=${dpr}`)
}

console.log('Quality presets: 3 clear options, sensible caps, safe fallbacks')
