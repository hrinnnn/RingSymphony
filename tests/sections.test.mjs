import assert from 'node:assert/strict'
import { createMixer, DUCK } from '../src/mixer.js'
import { createTempo } from '../src/tempo.js'
import { createCameraLasso, lassoParts } from '../src/lasso.js'

const mixer = createMixer()
assert.deepEqual(mixer.request(['violin', 'cello'], true), ['violin', 'cello'])
assert.deepEqual(mixer.request(['violin'], true), [], 'a pending entry is not queued twice')
assert.equal(mixer.gainOf('violin'), 0, 'not audible until the entry lands')
mixer.commit('violin'); mixer.commit('cello')
assert.equal(mixer.gainOf('violin'), 1)
mixer.toggleSolo(['violin'])
assert.equal(mixer.gainOf('violin'), 1)
assert.ok(Math.abs(mixer.gainOf('cello') - (1 - DUCK)) < 1e-9)
mixer.request(['violin'], false); mixer.commit('violin')
assert.equal(mixer.solo, null, 'solo ends when the soloist stops')
assert.equal(mixer.gainOf('cello'), 1)
mixer.nudge(['cello'], 'up'); mixer.nudge(['cello'], 'up'); mixer.nudge(['cello'], 'up')
assert.equal(mixer.parts.cello.local, 1.6, 'local gain is capped')
console.log('Section mixer: queued entries, solo ducking, release on exit, capped local gain: pass')

const tempo = createTempo(96)
for (let i = 0; i < 12; i++) tempo.tap(i * 0.5)
assert.ok(Math.abs(tempo.bpm - 120) < 1)
tempo.tap(5.6)
assert.ok(Math.abs(tempo.bpm - 120) < 1, 'taps inside the 0.22 s refractory gap are ignored')
tempo.tap(8)
assert.ok(Math.abs(tempo.bpm - 120) < 1, 'outlier intervals do not move the tempo')
console.log('Tempo follower: converges to the beat, ignores double taps and outliers: pass')

const loop = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]
const seats = [{ part: 'violin', x: 50, y: 50 }, { part: 'violin', x: 300, y: 50 }, { part: 'flute', x: 150, y: 50 }, { part: 'cello', x: 10, y: 90 }]
assert.deepEqual(lassoParts(loop, seats), ['violin', 'cello'])
console.log('Lasso: circles sections by their players inside the loop: pass')

function cameraTrail(path, time = i => i * 0.045, stageWidth = 1200) {
  const detector = createCameraLasso()
  for (let i = 0; i <= 36; i++) {
    const [x, y] = path(i / 36 * Math.PI * 2)
    const recognized = detector.push({ x, y, t: time(i) }, 55, stageWidth)
    if (recognized) return recognized
  }
  return null
}
for (const direction of [1, -1]) {
  const region = cameraTrail(theta => [70 + 60 * Math.cos(theta * direction), 65 + 42 * Math.sin(theta * direction)])
  assert.ok(region, 'a deliberate elliptical loop works in either direction')
  assert.deepEqual(lassoParts(region, seats), ['violin'])
}
const delayedFrameLoop = createCameraLasso()
let recognizedLoop
for (let i = 0; i <= 36 && !recognizedLoop; i++) {
  const theta = i / 36 * 2 * Math.PI
  if (i === 20) delayedFrameLoop.push({ x: 300, y: 300, t: 0.2 }, 55)
  recognizedLoop = delayedFrameLoop.push({ x: 65 * Math.cos(theta), y: 55 * Math.sin(theta), t: i * 0.04 }, 55)
}
assert.ok(recognizedLoop, 'an older camera sample cannot break a loop in progress')
const circlePath = theta => [80 * Math.cos(theta), 65 * Math.sin(theta)]
assert.equal(cameraTrail(theta => circlePath(theta * 0.72)), null, 'an open arc cannot select')
assert.equal(cameraTrail(theta => [6 * Math.cos(theta), 8 * Math.sin(theta)]), null, 'small wrist motions cannot select')
assert.equal(cameraTrail(theta => [8 * Math.cos(theta), 100 * Math.sin(theta)]), null, 'palm lifts and vertical beat rebounds cannot select')
assert.equal(cameraTrail(theta => [80 * Math.cos(theta), 90 * Math.sin(theta * 2)]), null, 'a two-lobed conducting pattern cannot select')
assert.equal(cameraTrail(circlePath, i => i * 0.045 + (i >= 18 ? 0.5 : 0)), null, 'lost camera frames cannot bridge a loop')

const slowSweep = i => i * 4.8 / 36
const stageOval = theta => [480 * Math.cos(theta), 155 * Math.sin(theta)]
assert.ok(cameraTrail(stageOval, slowSweep), 'a slow stage-wide 3:1 oval closes')
assert.equal(cameraTrail(theta => stageOval(theta * 0.75), slowSweep), null, 'an open stage-wide sweep cannot select')
assert.equal(cameraTrail(theta => [480 * Math.cos(theta), 30 * Math.sin(theta)], slowSweep), null, 'a flat side-to-side sweep cannot select')
assert.equal(cameraTrail(circlePath, slowSweep), null, 'a small loop keeps its existing recognition window')

// The same rounded motion can be a quick cue or a slow, deliberate selection.
for (const duration of [0.49, 3.1]) {
  assert.ok(cameraTrail(circlePath, i => i * duration / 36), 'recognize a complete loop at ' + duration + ' seconds')
}

// Repeat angular conducting patterns across the entire recognition window.
for (const beats of [[[0, -75], [0, 70], [75, 15]], [[0, -75], [0, 70], [-60, 5], [70, 5]]]) {
  const detector = createCameraLasso()
  for (let i = 0; i < 180; i++) {
    const beat = Math.floor(i / 12) % beats.length
    const from = beats[beat], to = beats[(beat + 1) % beats.length]
    const fraction = (i % 12) / 12
    const x = from[0] + (to[0] - from[0]) * fraction
    const y = from[1] + (to[1] - from[1]) * fraction
    assert.equal(detector.push({ x, y, t: i * 0.04 }, 55), null, 'conducting beats must not select')
  }
}

function drawAtEdge(gapEdge, arc = 1) {
  const detector = createCameraLasso()
  for (let i = 0; i <= 48; i++) {
    const angle = Math.PI + i / 48 * 2 * Math.PI * arc
    const x = 1120 + 99 * Math.cos(angle), y = 360 + 92 * Math.sin(angle)
    if (x > 1200) continue
    const trail = detector.push({ x, y, t: i * 0.04, edge: x > 1160 ? gapEdge : null }, 55)
    if (trail) return trail
  }
  return null
}
const edgeRegion = drawAtEdge('right')
assert.ok(edgeRegion, 'an otherwise round loop can reconnect after a brief gap along one edge')
assert.deepEqual(lassoParts(edgeRegion, [{ part: 'piano', x: 1160, y: 360 }]), ['piano'])
assert.equal(drawAtEdge(null), null, 'a comparably long interior gap does not bridge')
assert.equal(drawAtEdge('right', 0.75), null, 'an edge gap cannot turn an open arc into a circle')
