// Desktop-control and full-level integration without a browser or audio device.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { buildChart, STUDIES } from '../src/chart.js'
import { createConductor, FREE_BARS, FREE_BPM, FREE_METER, FREE_SCORE } from '../src/free-music.js'
import { buildPieceChart, PIECES } from '../src/repertoire.js'
import { PART_INFO, PARTS } from '../src/mixer.js'
import { createGestureLog } from '../src/ring/gesture-log.js'
import { createLesson } from '../src/lesson.js'
import { displayEffect } from '../src/effects.js'
import { createFistDetector } from '../src/ring/detectors.js'
import { createRingInput } from '../src/ring/input.js'
import { createSwell } from '../src/swell.js'
import { GOOD } from '../src/judge.js'
import { createCameraLasso, hasLassoArea, lassoParts, pathLength } from '../src/lasso.js'
import { LOOP_BARS } from '../src/score.js'
const nodes = new Map()
const makeNode = () => ({
  hidden: false, textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { toggle() {} }, children: [],
  handlers: {}, attrs: {}, addEventListener(name, fn) { this.handlers[name] = fn },
  append(...items) { this.children.push(...items) }, setPointerCapture() {}, setAttribute(name, value) { this.attrs[name] = value }, clientWidth: 1200, clientHeight: 800,
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
})
const node = id => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id) }
const keys = {}, audio = { now: 0, parts: new Set(), dynamics: 1, tempo: 60, ended: null, freeStarts: 0, freeStops: 0 }
let nextFrame, pickedPart, aimedPart, ringGesture, ringMotion, ringPreview, ringCueDue, cutoffDue, pointDue, levelDone
let calibrationReady = true
let palmCalibrationReady = true
let palmCalibrationActive = false
let panelOpened = false
const ringLive = new Set()
const trackedHands = {}
let cameraEnabled = false
let cameraVideo = null
let compareCursor = false
let updatePointerCentering
const ringErrors = []
const poses = []
let screenPositions = []
const world = { resize() {}, update(_time, _playing, visual) { this.visual = visual }, spawn() {}, emit() {}, reset() {}, setLevelHands() {}, pose(...args) { poses.push(args) }, pick() { return pickedPart }, sectionAt() { return aimedPart }, screenPositions: () => screenPositions }
const pageHits = []
const lane = { resize() {}, update() {}, reset() {}, hit: (...args) => pageHits.push(args) }
const settings = { latency: 0, close() {}, suggest(bias) { settings.bias = bias } }
globalThis.document = { body: makeNode(), querySelector: node, querySelectorAll: () => Array.from({length:4},makeNode), createElement: makeNode }
globalThis.window = { addEventListener: (name,fn) => keys[name]=fn, setTimeout() {}, clearTimeout() {} }
globalThis.requestAnimationFrame = fn => { nextFrame = fn }
globalThis.__controller = {
  createLesson, displayEffect, startLesson: async () => true, ensembleResponse() {}, releaseFinale() {},
  createSwell,
  setDynamics: (value, duration) => { audio.dynamics = value; audio.dynamicsDuration = duration },
  currentDynamics: () => audio.dynamics, setFreeExpression: value => { audio.expression = value },
  setPart: (part,on) => { if(on)audio.parts.add(part) },
  startLevel: async (chart, hooks) => { audio.now=0; audio.parts=new Set(['piano','cello']); levelDone = hooks.onDone }, stopLevel() {},
  startFree: async (hooks) => {
    audio.ended = () => { audio.freeRun = null; hooks.onEnded() }
    return true
  },
  playFree: (selected) => {
    audio.freeRun = { open: new Set(selected), pending: new Map() }
    audio.freeStarts += 1
    audio.dynamics = 1
    return true
  },
  freeMix: () => audio.freeRun,
  queueFreeSections: (list, open, immediate) => {
    audio.sectionCommand = { list, open }
    audio.sectionCommands ??= []
    audio.sectionCommands.push(audio.sectionCommand)
    if (!open && immediate) for (const part of list) {
      audio.freeRun.open.delete(part)
      audio.freeRun.pending.delete(part)
    }
    return open ? list.filter(part => !audio.freeRun.open.has(part)) : list
  },
  queueFreeSolo: (part) => { audio.soloCommand = part; return true },
  setFreeSectionDynamics: (list, direction, duration) => {
    audio.sectionDynamics = { parts: [...list], direction, duration }
  },
  endFree: () => { audio.freeStops += 1 },
  createConductor, FREE_BARS, FREE_BPM, FREE_METER, FREE_SCORE,
  createSwingEar: () => ({ hear: () => ({ accept: true }), reset() {} }),
  setTempo: (bpm, age) => { audio.tempo = bpm; audio.strokeAge = age },
  partLevels: () => ({}), transportBeats: () => audio.beat ?? 0,
  transportSeconds: () => audio.now, songSeconds: () => audio.now, buildChart, STUDIES, GOOD: .4, PERFECT: .15, createWorld: () => world, createLane: () => lane, createSettings: () => settings, startPiece: async chart => { audio.now = 0; return chart }, buildPieceChart, PIECES,
  startRing: ({ onGesture, onMotion, onPreview, cueDue, cutoffDue: confirmCutoff, pointDue: confirmPoint }) => { assert.equal(onMotion, undefined, 'the game must not subscribe to integrated IMU cursor movement'); ringGesture = onGesture; ringMotion = () => {}; ringPreview = onPreview; ringCueDue = cueDue; cutoffDue = confirmCutoff; pointDue = confirmPoint; return { reportError: error => ringErrors.push(error), clearTiming() {}, openPanel() { panelOpened = true }, input: { live: hand => ringLive.has(hand), snapshot: () => ({ direction: { ready: calibrationReady }, palmCalibration: { ready: palmCalibrationReady, active: palmCalibrationActive } }) } } },
  createMixerHud: () => ({ update() {} }), createCameraLasso, hasLassoArea, lassoParts, pathLength, PART_INFO, PARTS, LOOP_BARS,
  // The camera is optional and the controller must work with it absent, which is what these
  // inert stubs represent: a tracker that never has a verdict is the no-camera path.
  createCameraTracker: () => ({ verdict: () => null, hand: (hand) => trackedHands[hand] ?? null, framesFor: () => [], status: () => ({ state: 'off', fps: 0, hands: { left: false, right: false }, mismatch: false }), onStatus() {}, enable: async () => false, disable() {}, get pointerGain() { return 1.4 }, lassoPointer: hand => cameraVideo ? trackedHands[hand] : null, get video() { return cameraVideo }, get enabled() { return cameraEnabled }, get updatePointerCentering() { return updatePointerCentering } }),
  createCameraLog: () => ({ record() {}, entries: () => [], clear() {}, toJSON: () => '{}' }),
  createCameraPanel: () => ({ render() {}, setMode() {}, offerIfUnasked() {}, resume: async () => {}, get compareCursor() { return compareCursor } }),
  createGestureLog,
}
const names = Object.keys(globalThis.__controller).join(',')
const source=(await readFile(new URL('../src/main.js',import.meta.url),'utf8')).replace(/^import .* from .*\r?\n/gm,'')
await import('data:text/javascript;base64,'+Buffer.from(`const {${names}}=globalThis.__controller;\n`+source).toString('base64'))
const chart=buildChart()
const practiceSwell = chart.cues.find(cue => cue.kind === 'dynamics')
assert.ok(practiceSwell.until > practiceSwell.time, 'a practice swell stays open across its fade like a song swell')
assert.equal(practiceSwell.until - practiceSwell.time, chart.beat * 3, 'it stays open for the three-beat fade')
assert.equal(practiceSwell.parts, 'all', 'a practice swell targets the whole orchestra like the songs')
const key = name => keys.keydown({key:name,preventDefault(){}})
const tick = time => { audio.now=time; nextFrame() }
const clickPart = part => {
  pickedPart=part
  node('#view').handlers.pointerdown({clientX:200,clientY:300,offsetX:200,pointerId:1})
  node('#view').handlers.pointerup({clientX:200,clientY:300,pointerId:1})
}
const [levelButton, threeButton, , freeButton] = node('#level-list').children
const studyButtons = node('#level-list').children
await levelButton.handlers.click()
assert.doesNotMatch(node('#hint').innerHTML, /画圈/)
assert.match(node('#hint').innerHTML, /方向键/)
ringLive.add('right')
tick(0.1)
assert.match(node('#hint').innerHTML, /右手指环/)
ringLive.clear()
tick(0.2)
assert.match(node('#hint').innerHTML, /方向键/)
assert.equal(typeof ringPreview, 'function', 'the stage can preview without scoring')
node('.ring-rerecord').open = true
tick(chart.cues[0].time); key('ArrowDown')
assert.equal(node('#tally').textContent, '0000', 'keyboard input in the supplemental dialog does not score a beat')
node('.ring-rerecord').open = false
for(const cue of chart.cues){
 tick(cue.time)
 if(cue.kind==='beat') key({down:'ArrowDown',up:'ArrowUp',left:'ArrowLeft',right:'ArrowRight'}[cue.direction])
 else if(cue.kind==='cue') clickPart(cue.part)
 else key(cue.direction==='up'?'E':'D')
}
tick(chart.duration)
const counts = () => node('#counts').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
assert.equal(node('#accuracy').textContent,'100%')
assert.equal(node('#hit-rate').textContent, '36/36')
assert.equal(node('#perfect-rate').textContent, '100%')
assert.match(node('#achievement').textContent, /完美演出/)
assert.equal(counts(),'Perfect 36 Good 0 Miss 0')
assert.match(node('#dynamics-results').innerHTML, /渐强 · PERFECT.*渐弱 · PERFECT/)
assert.equal(node('#tally').textContent,'3600')
assert.equal((node('#stars').innerHTML.match(/lit/g) || []).length, 3)
assert.ok(audio.parts.has('violin') && audio.parts.has('flute'))
assert.equal(audio.dynamics,.7)
assert.equal(audio.dynamicsDuration, chart.beat * 3, 'practice dynamics ramp over three beats')
assert.ok(poses.some(p=>p[0]==='left'&&p[1]==='point'&&p[2]==='violin'))
console.log('Full 36-event level via arrow keys, musician clicks and E/D: 100%, three stars, both parts enabled, dynamics applied')
await node('#retry').handlers.click()
assert.equal(audio.dynamics,1)
tick(chart.cues[0].time+.1199); key('ArrowDown')
tick(chart.cues[1].time+.2499); key('ArrowLeft')
tick(chart.cues[2].time); key('ArrowLeft') // wrong direction, but the time is exact
assert.equal(pageHits.at(-1)[3], '方向不符', 'a wrong direction has distinct feedback')
tick(chart.duration)
assert.equal(counts(),'Perfect 1 Good 1 部分得分 1 Miss 33')
assert.equal(node('#hit-rate').textContent, '2/36')
assert.equal(node('#perfect-rate').textContent, '3%')
assert.equal(node('#accuracy').textContent, '6%')
assert.equal(node('#achievement').hidden, true)
assert.match(node('#beat-review').textContent, /方向不符 1.*150 ms 1/)
assert.match(node('#timing').innerHTML, /偏晚 2/, 'the result screen counts late hits')
assert.match(node('#timing').innerHTML, /全部得分动作.*±30 ms/, 'timing spread uses a tighter window than the grade')
assert.equal(settings.bias, null, 'two hits are too few to suggest a delay')
assert.deepEqual(pageHits.at(-1).slice(1, 2), ['miss'])
console.log('Replay resets dynamics; 120/250 ms boundaries, wrong directions, expired events and late-hit summary: pass')
await node('#retry').handlers.click()
settings.latency = 0.2
tick(chart.cues[0].time + 0.2); key('ArrowDown')
assert.equal(node('#tally').textContent, '0100', 'a 200 ms input delay setting puts a late hit back on the beat')
assert.ok(Math.abs(pageHits.at(-1)[2]) < 1e-9)
settings.latency = 0
await node('#retry').handlers.click()
const swipe=(x,y,dx,dy)=>{
 node('#view').handlers.pointerdown({clientX:x,clientY:y,offsetX:x,pointerId:2})
 node('#view').handlers.pointerup({clientX:x+dx,clientY:y+dy,pointerId:2})
}
tick(chart.cues[0].time); swipe(900,300,0,70)
assert.equal(node('#tally').textContent,'0100')
tick(chart.cues[1].time); swipe(200,300,-70,0)
assert.equal(node('#tally').textContent,'0100')
swipe(900,300,-70,0)
assert.equal(node('#tally').textContent,'0200')
console.log('Right-half swipes score directional beats; left-half horizontal swipes do not: pass')
tick(chart.cues[2].time)
node('#view').handlers.pointerdown({clientX:900,clientY:300,offsetX:900,pointerId:3})
node('#view').handlers.pointermove({clientX:900,clientY:300,pointerId:3})
assert.equal(node('#tally').textContent,'0200', 'a pointer that has not moved far enough is not a beat yet')
node('#view').handlers.pointermove({clientX:950,clientY:300,pointerId:3})
assert.equal(node('#tally').textContent,'0300', 'a swipe scores as soon as it is clearly a stroke')
node('#view').handlers.pointerup({clientX:1000,clientY:300,pointerId:3})
assert.equal(node('#tally').textContent,'0300', 'lifting the finger does not score the same swipe twice')
console.log('Swipes land on the stroke, not on release: pass')

// Rings: beats must match the cue direction; left-hand strikes answer the due entrance.
const gesture = (type, hand, extra = {}) => ringGesture({ type, hand, age: 0, ...extra })
const stopGesture = hand => gesture('fist', hand)
const ringCounts = () => node('#counts').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
await node('#back').handlers.click()
ringLive.add('right')
calibrationReady = false
await levelButton.handlers.click()
assert.equal(panelOpened, true, 'an uncalibrated right ring opens the calibration panel')
assert.equal(document.body.dataset.mode, 'home', 'an uncalibrated ring cannot start a level')
ringLive.clear()
calibrationReady = true
ringLive.add('left')
palmCalibrationReady = false
await levelButton.handlers.click()
assert.equal(panelOpened, true, 'an uncalibrated left ring opens the calibration panel without requiring a right ring')
assert.equal(document.body.dataset.mode, 'home', 'an uncalibrated left ring cannot start a level')
ringLive.clear()
palmCalibrationReady = true
for (const study of STUDIES) {
  await studyButtons[STUDIES.indexOf(study)].handlers.click()
  const ringChart = buildChart(study)
  assert.equal(ringChart.meter, study.meter)
  const rests = Object.values(study.hits ?? {}).reduce((n, hits) => n + study.meter - hits.length, 0)
  assert.equal(ringChart.cues.filter(c => c.kind === 'beat').length, study.bars * study.meter - rests)
  audio.now = 0; nextFrame()
  for (const cue of ringChart.cues) {
    tick(cue.time)
    if (cue.kind === 'beat') gesture('beat', 'right', { dir: cue.direction })
    else if (cue.kind === 'cue') gesture('strike', 'left')
    else gesture('palm', 'left', { dir: cue.direction })
  }
  tick(ringChart.duration)
  assert.equal(node('#accuracy').textContent, '100%', `${study.id}: every ring cue lands`)
  assert.equal(ringCounts(), `Perfect ${ringChart.cues.length} Good 0 Miss 0`)
  assert.ok(audio.parts.has('violin') && audio.parts.has('flute'))
  await node('#back').handlers.click()
}
await studyButtons[1].handlers.click()
const ringStudy = buildChart(STUDIES[1])
const firstRingCue = ringStudy.cues[0]
tick(firstRingCue.time + 0.22)
assert.equal(ringCueDue('right', 0.22, firstRingCue.direction), true, 'reversal rescue uses the back-dated song clock')
assert.equal(ringCueDue('left', 0.22, firstRingCue.direction), false, 'reversal rescue checks the correct hand')
assert.equal(ringCueDue('right', 0, firstRingCue.direction), false, 'an ordinary Good window does not rescue a return')
const previousPoseCount = poses.length
ringPreview({ hand: 'right', dir: 'up', age: 0.22 })
assert.equal(poses.length, previousPoseCount, 'an unrelated prediction does not move the hand')
ringPreview({ hand: 'right', dir: firstRingCue.direction, age: 0.22 })
assert.deepEqual(poses.at(-1), ['right', 'beatPreview', firstRingCue.direction])
assert.equal(node('#tally').textContent, '0000', 'a preview does not consume the cue or score')
gesture('beat', 'right', { age: 0.22, dir: firstRingCue.direction })
assert.equal(node('#tally').textContent, '0100', 'event age back-dates the beat onto the cue')
assert.ok(Math.abs(ringErrors.at(-1)) < 1e-9)
tick(ringStudy.cues[1].time); gesture('palm', 'left', { dir: 'up' })
assert.equal(node('#tally').textContent, '0100', 'a palm outside a dynamics cue is ignored')
gesture('beat', 'right', { age: 0.2, dir: ringStudy.cues[1].direction })
assert.equal(node('#tally').textContent, '0150', 'a beat 0.2 s early is Good')
tick(ringStudy.cues[2].time); gesture('fist', 'left')
assert.equal(node('#result').hidden, true, 'a fist must not end a rhythm level')
gesture('fist', 'right')
assert.equal(node('#result').hidden, true, 'a fist from the right hand must not end it either')
assert.equal(node('#tally').textContent, '0150', 'a fist scores nothing')
console.log('Rings: 3/4 and 4/4 levels via ring beats/strikes/palms, latency back-dating, ignored stray palms, fist ignored: pass')

await node('#back').handlers.click()
ringLive.add('left')
await threeButton.handlers.click()
const delayedPalm = ringStudy.cues.find(cue => cue.kind === 'dynamics')
const firstPoint = ringStudy.cues.find(cue => cue.kind === 'cue')
tick(firstPoint.time - 3)
assert.doesNotMatch(node('#cue-hint').textContent, /点名|前指/)
tick(firstPoint.time - 1)
assert.match(node('#cue-hint').textContent, /准备点名/)
tick(firstPoint.time - .1)
assert.match(node('#cue-hint').textContent, /现在前指/)
tick(delayedPalm.time + 0.45)
gesture('palm', 'left', { dir: delayedPalm.direction, age: 0.45 })
assert.equal(node('#tally').textContent, '0100', 'a delayed left-ring palm is judged at its original time before the cue expires')
ringLive.clear()

await node('#retry').handlers.click()
ringLive.add('left'); ringLive.add('right')
tick(delayedPalm.time)
const beforePalm = pageHits.length
gesture('palm', 'right', { dir: 'down' })
assert.match(node('#toast').textContent, /方向不符/)
assert.equal(pageHits.length, beforePalm, 'a wrong direction lets the player retry')
tick(delayedPalm.time + 0.28)
gesture('palm', 'right', { dir: 'up' })
assert.equal(pageHits.at(-1)[0].kind, 'dynamics')
assert.equal(pageHits.at(-1)[1], 'good', 'the right hand can complete a practice swell after the Perfect window')
const afterSwell = pageHits.length
gesture('palm', 'left', { dir: 'up' })
assert.equal(pageHits.length, afterSwell, 'two hands responding to the same swell score once')
tick(ringStudy.duration + 1)
assert.match(node('#dynamics-results').innerHTML, /渐强 · GOOD.*渐弱 · MISS/)
await node('#retry').handlers.click()
const descendingPalm = ringStudy.cues.find(cue => cue.kind === 'dynamics' && cue.direction === 'down')
tick(descendingPalm.time)
gesture('palm', 'right', { dir: 'down' })
assert.equal(pageHits.at(-1)[0].direction, 'down')
assert.equal(pageHits.at(-1)[1], 'perfect', 'the right hand can also score a downward palm')

// A measured volume cue follows travel, independent of speed and starting height.
await node('#retry').handlers.click()
const swellHits = () => pageHits.filter(([cue]) => cue.kind === 'dynamics')
const beforeTravel = swellHits().length
const raiseAt = delayedPalm.time
trackedHands.left = { x: 0.7, y: 0.56 }
trackedHands.right = { x: 0.3, y: 0.85 }
tick(raiseAt)
assert.equal(world.visual.prompt.lift, 0)
assert.match(node('#cue-hint').textContent, /建议左手/)
gesture('beat', 'right', { dir: 'down' })
trackedHands.right.y = 0.3
tick(raiseAt + 0.08)
gesture('palm', 'right', { dir: 'up', age: 0.08 })
assert.equal(swellHits().length, beforeTravel, 'a scored beat cannot also complete a swell')
trackedHands.left.y = 0.53
tick(raiseAt + 0.12)
assert.ok(world.visual.prompt.lift > 0 && world.visual.prompt.lift < 0.2)
trackedHands.left.y = 0.47
tick(raiseAt + 0.6)
const shortLift = world.visual.prompt.lift
assert.ok(shortLift > 0.4 && shortLift < 0.5)
gesture('palm', 'left', { dir: 'up' })
assert.equal(swellHits().length, beforeTravel, 'an early palm event cannot finish a short stroke')
assert.equal(audio.dynamics, 1)
trackedHands.left.y = 0.54
tick(raiseAt + 0.75)
assert.equal(world.visual.prompt.lift, shortLift, 'a reversal cannot pull the wall down')
trackedHands.left.y = 0.47
tick(raiseAt + 0.95)
assert.equal(world.visual.prompt.lift, shortLift, 'repeating a stroke below halfway cannot earn a finish')
trackedHands.left.y = 0.36
tick(raiseAt + 1.4)
assert.equal(world.visual.prompt.lift, 1)
assert.equal(swellHits().at(-1)[1], 'perfect', 'timing uses the start even on a slow stroke')
assert.equal(audio.dynamics, 1.6)
trackedHands.left.y = 0.72
tick(raiseAt + 1.56)
assert.equal(world.visual.prompt.lift, 1, 'the endpoint stays locked briefly after hitting the target')
tick(raiseAt + 1.9)
assert.notEqual(world.visual.prompt?.kind, 'swell')
assert.equal(swellHits().length, beforeTravel + 1)
assert.doesNotThrow(() => structuredClone(swellHits().at(-1)[0]), 'a swell can be posted to the recorder')

const lowerAt = descendingPalm.time
trackedHands.left.y = 0.31
tick(lowerAt)
assert.equal(world.visual.prompt.lift, 1)
trackedHands.left.y = 0.41
tick(lowerAt + 0.05)
const halfDown = world.visual.prompt.lift
assert.ok(halfDown > 0.4 && halfDown < 0.6)
trackedHands.left.y = 0.33
tick(lowerAt + 0.08)
assert.equal(world.visual.prompt.lift, halfDown, 'a down cue can only shrink')
trackedHands.left.y = 0.52
tick(lowerAt + 0.13)
assert.equal(world.visual.prompt.lift, 0)
assert.equal(audio.dynamics, 0.7)
assert.equal(swellHits().length, beforeTravel + 2, 'a fast push needs no hold or palm event')

await node('#retry').handlers.click()
trackedHands.left.y = 0.76
tick(raiseAt)
trackedHands.left.y = 0.65
tick(raiseAt + 0.35)
const partial = world.visual.prompt.lift
delete trackedHands.left
tick(raiseAt + 1)
assert.equal(world.visual.prompt.lift, partial, 'a missing hand never hands the wall to a timer')
trackedHands.left = { x: 0.72, y: 0.2 }
tick(raiseAt + 1.25)
assert.equal(world.visual.prompt.lift, partial, 'reacquiring a hand elsewhere is not travel')
trackedHands.left.y = 0.03
tick(delayedPalm.until + 0.01)
assert.notEqual(world.visual.prompt?.kind, 'swell', 'new motion after the deadline is ignored')
tick(delayedPalm.until + 0.8)
assert.equal(swellHits().at(-1)[1], 'miss')
assert.equal(audio.dynamics, 1, 'an incomplete stroke does not change volume')
delete trackedHands.left
delete trackedHands.right

// Hand ownership covers both camera travel and delayed discrete gestures.
await node('#retry').handlers.click()
const beforeAssist = swellHits().length
trackedHands.left = { x: 0.7, y: 0.7, t: 0 }
trackedHands.right = { x: 0.3, y: 0.6, t: 0 }
tick(raiseAt)
trackedHands.left = { x: 0.7, y: 0.574, t: 0.1 } // 60% of the visible range
tick(raiseAt + 0.1)
const heldLift = world.visual.prompt.lift
assert.ok(Math.abs(heldLift - 0.6) < 1e-8)
trackedHands.right = { x: 0.3, y: 0.1, t: 0.16 }
tick(raiseAt + 0.16)
gesture('palm', 'right', { dir: 'up' })
gesture('palm', 'right', { dir: 'down' })
tick(raiseAt + 0.45)
assert.equal(world.visual.prompt.lift, heldLift, 'neither the other hand nor a frozen camera feed can finish the cue')
assert.equal(swellHits().length, beforeAssist)
trackedHands.left.t = 0.18
tick(raiseAt + 0.48)
trackedHands.left.t = 0.25
tick(raiseAt + 0.55)
tick(raiseAt + 0.61)
assert.ok(Math.abs(world.visual.prompt.lift - 0.8) < 1e-8, '150 ms of stillness starts a 120 ms finish')
assert.equal(swellHits().length, beforeAssist, 'the score waits for the endpoint')
delete trackedHands.left
tick(raiseAt + 0.67)
assert.equal(world.visual.prompt.lift, 1, 'an earned finish survives loss of tracking')
assert.equal(swellHits().length, beforeAssist + 1)
assert.equal(swellHits().at(-1)[1], 'perfect', 'the assisted stroke is graded on its original onset')
assert.equal(audio.dynamics, 1.6)
delete trackedHands.right

// A return from halfway is enough, even if the hand goes right back to its start.
trackedHands.left = { x: 0.7, y: 0.3 }
tick(lowerAt)
trackedHands.left.y = 0.4075
tick(lowerAt + 0.1)
assert.ok(Math.abs(world.visual.prompt.lift - 0.5) < 1e-8)
trackedHands.left.y = 0.405
tick(lowerAt + 0.14)
assert.ok(Math.abs(world.visual.prompt.lift - 0.5) < 1e-8, 'small jitter is not a return')
trackedHands.left.y = 0.3
tick(lowerAt + 0.2)
tick(lowerAt + 0.26)
assert.ok(Math.abs(world.visual.prompt.lift - 0.25) < 1e-8)
assert.equal(swellHits().length, beforeAssist + 1)
tick(lowerAt + 0.32)
assert.equal(world.visual.prompt.lift, 0)
assert.equal(swellHits().length, beforeAssist + 2)
assert.equal(audio.dynamics, 0.7)

// Earning a finish before the deadline reserves it until the wall arrives.
await node('#retry').handlers.click()
tick(lowerAt)
tick(lowerAt + 0.2) // let the preceding unplayed raise expire through its ring grace
const beforeEdge = swellHits().length
trackedHands.left.y = 0.463 // 80% of the visible range
tick(descendingPalm.until - 0.02)
assert.ok(Math.abs(world.visual.prompt.lift - 0.2) < 1e-8)
tick(descendingPalm.until + 0.04)
assert.ok(Math.abs(world.visual.prompt.lift - 0.1) < 1e-8)
assert.equal(swellHits().length, beforeEdge)
tick(descendingPalm.until + 0.10)
assert.equal(world.visual.prompt.lift, 0)
assert.equal(swellHits().at(-1)[1], 'good')
tick(descendingPalm.until + 0.9)
assert.equal(swellHits().length, beforeEdge + 1, 'no second judgement on late expiry')
delete trackedHands.left
ringLive.clear()

await node('#back').handlers.click()
ringLive.add('right')
await levelButton.handlers.click()
const lastBeat = chart.cues.filter(cue => cue.kind === 'beat').at(-1)
tick(chart.duration)
levelDone()
assert.equal(node('#result').hidden, true, 'the last ring beat stays open for its late detection grace')
gesture('beat', 'right', { dir: lastBeat.direction, age: chart.duration - lastBeat.time })
tick(chart.duration + 0.1)
assert.equal(node('#result').hidden, false, 'the level ends when every cue has been judged')
assert.match(ringCounts(), /Perfect 1 Good 0 Miss 35/, 'all cues are included in the results')
ringLive.clear()

// A hand with a streaming ring ignores the keyboard and mouse in the levels; the other hand still uses them.
await node('#back').handlers.click()
await threeButton.handlers.click()
ringLive.add('right')
tick(ringStudy.cues[0].time); key('ArrowDown')
assert.equal(node('#tally').textContent, '0000', 'right-hand keys are ignored while the right ring is live')
swipe(900, 300, 0, 70)
assert.equal(node('#tally').textContent, '0000', 'right-half swipes are ignored too')
gesture('beat', 'right', { dir: ringStudy.cues[0].direction })
assert.equal(node('#tally').textContent, '0100', 'the ring still scores')
const leftCue = ringStudy.cues.find(c => c.kind === 'dynamics')
tick(leftCue.time); key(leftCue.direction === 'up' ? 'E' : 'D')
assert.equal(node('#tally').textContent, '0200', 'left hand has no ring yet: keyboard still works')
ringLive.clear()
console.log('Live ring takes over its hand from keyboard and mouse; the other hand keeps them: pass')
await node('#retry').handlers.click()
ringLive.add('right')
tick(ringStudy.cues[0].time)
gesture('beat', 'right', { dir: null })
assert.equal(node('#tally').textContent, '0050', 'an unclear direction earns only timing credit')
assert.equal(pageHits.at(-1)[3], '方向未识别')
const previousErrors = ringErrors.length
await node('#retry').handlers.click()
ringLive.add('right')
tick(ringStudy.cues[0].time)
gesture('beat', 'right', { dir: 'up' })
assert.equal(ringErrors.length, previousErrors, 'a wrong-direction beat must not be used for latency compensation')
assert.equal(node('#tally').textContent, '0050', 'a wrong direction on time is Good, not a miss')
assert.equal(pageHits.at(-1)[3], '方向不符')
await node('#retry').handlers.click()
const openingRingBeat = ringStudy.cues[0]
const hitCountBeforeStray = pageHits.length
tick(openingRingBeat.time - GOOD - 0.01)
gesture('beat', 'right', { dir: openingRingBeat.direction })
assert.equal(pageHits.length, hitCountBeforeStray)
assert.equal(node('#tally').textContent, '0000', 'an early ring movement cannot use up a note')
tick(openingRingBeat.time)
gesture('beat', 'right', { dir: 'up', tier: 'weak' })
assert.equal(node('#tally').textContent, '0000', 'a weak wrong direction leaves the cue open')
gesture('beat', 'right', { dir: openingRingBeat.direction })
assert.equal(node('#tally').textContent, '0100', 'the intended beat can score after the stray input')
ringLive.clear()
await node('#back').handlers.click()

// The first beat starts the ensemble; later beats and gesture shape affect separate controls.
await node('#back').handlers.click()
await freeButton.handlers.click()
assert.equal(audio.freeStarts, 0, 'the ensemble waits for the conductor')
nextFrame()
assert.equal(node('#status').textContent, '等待起奏')

let now = 1000
const realNow = performance.now.bind(performance)
performance.now = () => now
key('ArrowDown')
assert.equal(audio.freeStarts, 1)
for (let i = 0; i < 6; i++) {
  now += 600
  key('ArrowDown')
}
assert.ok(Math.abs(audio.tempo - 100) < 2, 'keyboard conducting changes the ensemble tempo')
assert.deepEqual([...audio.freeRun.open], PARTS, 'the first beat opens all five written parts')
ringLive.add('right')
now += 600
gesture('beat', 'right', { dir: 'down', age: 0.08, angularTravel: 0.5, peakSpeed: 5, rise: 35 })
assert.deepEqual(poses.at(-1), ['right', 'beat', 'down'], 'a ring beat starts its hand animation immediately, without waiting for camera or cursor sampling')
now += 300; tick(0)
assert.ok(Math.abs(audio.strokeAge - 0.38) < 1e-8, 'tempo still uses the original stroke time after waiting for palm confirmation')
assert.ok(audio.expression.articulation > 0.9)
now += 300
gesture('beat', 'right', { dir: 'down', age: 0.08, angularTravel: 0.65, peakSpeed: 5, rise: 85 })
now += 300; tick(0)
assert.ok(audio.expression.articulation < 0.85)
assert.ok(audio.expression.velocity > 1)
const beforePalmTempo = audio.tempo
const beforePalmExpression = audio.expression
now += 600
gesture('beat', 'right', { dir: 'up', age: 0.08, peakSpeed: 5 })
now += 160
gesture('palm', 'right', { dir: 'up', age: 0.07, timing: { onsetToPeakMs: 240 } })
now += 200; tick(0)
assert.equal(audio.dynamics, 1.2, 'a delayed right-hand palm wins over the overlapping beat')
assert.equal(audio.tempo, beforePalmTempo)
assert.equal(audio.expression, beforePalmExpression, 'the palm does not feed the swing follower')
now += 500
gesture('palm', 'right', { dir: 'down' })

ringLive.add('left')
palmCalibrationReady = false
gesture('palm', 'left', { dir: 'up' })
assert.equal(audio.dynamics, 1, 'uncalibrated palms do not change dynamics in free mode')
palmCalibrationReady = true
gesture('palm', 'left', { dir: 'up' })
assert.equal(audio.dynamics, 1.2, 'calibrated palms change overall dynamics over a phrase')
assert.ok(Math.abs(audio.dynamicsDuration - 180 / audio.tempo) < 1e-9)
key('1')
stopGesture('left')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: false })
now += 1200
key('1')
gesture('strike', 'left')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: true })
key('Escape')
key('4')
key('s')
assert.equal(audio.soloCommand, 'cello', 'cello can take the lead')
tick(0)
assert.ok(!world.visual.selected.has('cello'), 'solo consumes the command selection')
key('Escape')
key('3')
key('d')
assert.equal(audio.sectionDynamics.direction, 'down')
assert.deepEqual(audio.sectionDynamics.parts, ['horn'])
key('Escape')
now += 1200
key('a')
stopGesture('left')
assert.equal(audio.freeStops, 0, 'stopping all sections leaves the score clock running')
assert.deepEqual(audio.sectionCommand, { list: PARTS, open: false })
audio.ended()
nextFrame()
assert.equal(node('#status').textContent, '等待起奏')
key('f')
assert.equal(audio.freeStarts, 2, 'F starts a fresh performance after the score ends')
ringLive.clear()
performance.now = realNow
console.log('Free ensemble: timing, expression, section cues, lead selection, and restart pass')

// Only a stroke that starts after both hands settle may start camera conducting.
{
  let stableSince = null
  let bothHandsVisible = false
  now += 2000
  performance.now = () => now
  cameraEnabled = true
  updatePointerCentering = (active, requireBoth) => {
    if (!active || !bothHandsVisible) { stableSince = null; return false }
    assert.equal(requireBoth, true)
    stableSince ??= now
    return now - stableSince >= 2000
  }
  await freeButton.handlers.click()
  tick(0)
  const starts = audio.freeStarts
  assert.match(node('#cue-hint').textContent, /双手.*保持不动/)
  gesture('beat', 'right', { dir: 'down' })
  key('f')
  key('ArrowDown')
  now += 3000; tick(0)
  assert.equal(audio.freeStarts, starts)
  assert.equal(node('#status').textContent, '校准双手', 'the timer alone cannot release the start lock')
  bothHandsVisible = true
  now += 10; tick(0)
  now += 1999; tick(0)
  assert.equal(node('#status').textContent, '校准双手')
  now += 1; tick(0)
  assert.equal(node('#status').textContent, '可以起奏')
  now += 80
  gesture('beat', 'right', { dir: 'down', age: 0.02, timing: { onsetToPeakMs: 120 } })
  assert.equal(audio.freeStarts, starts, 'late confirmation of an earlier stroke is ignored')
  now += 200
  gesture('beat', 'right', { dir: 'down', age: 0.02, timing: { onsetToPeakMs: 120 } })
  assert.equal(audio.freeStarts, starts + 1)
  node('#exit').handlers.click()
  cameraEnabled = false
  updatePointerCentering = undefined
  performance.now = realNow
}

// Auto-compensation converges on the player's offset without oscillating, and a partial step is
// what prevents it: reportError only samples beats that landed within GOOD, so the measured mean
// understates a large offset and a full correction would overshoot.
{
  const MIN = 6, DEADZONE = 0.02, STEP = 0.6, MAX_MOVE = 0.08
  const settle = (trueBias) => {
    let comp = 0
    const seen = []
    for (let level = 0; level < 8; level += 1) {
      const residual = trueBias - comp
      const samples = []
      for (let i = 0; i < 20; i += 1) {
        const jitter = (Math.sin(i * 2.3) + Math.sin(i * 0.7)) / 2 * 0.06
        const e = residual + jitter
        if (Math.abs(e) <= 0.25) samples.push(e)
      }
      if (samples.length >= MIN) {
        const mean = samples.reduce((s, x) => s + x, 0) / samples.length
        if (Math.abs(mean) >= DEADZONE) comp += Math.max(-MAX_MOVE, Math.min(MAX_MOVE, mean * STEP))
      }
      seen.push(trueBias - comp)
    }
    return seen
  }
  const early = settle(-0.130)
  assert.ok(Math.abs(early.at(-1)) < 0.02, `a 130ms early bias must settle inside the dead zone, got ${Math.round(early.at(-1) * 1000)}ms`)
  assert.ok(Math.abs(early[3]) <= Math.abs(early[0]), 'it must improve, not diverge')
  const late = settle(0.090)
  assert.ok(Math.abs(late.at(-1)) < 0.02, `a 90ms late bias must settle too, got ${Math.round(late.at(-1) * 1000)}ms`)
  const none = settle(0.005)
  assert.equal(none.every((e) => Math.abs(e) < 0.02), true, 'a player already on time is left alone')
}

console.log('Auto-compensation: converges on the ring offset without oscillating')

const canonButton = node('#level-list').children.find(button => button.innerHTML.includes('卡农'))
await canonButton.handlers.click()
const canon = buildPieceChart(PIECES[0])
const horn = canon.cues.find(cue => cue.kind === 'cue' && cue.part === 'horn')
tick(horn.time); key('ArrowDown'); clickPart('flute'); tick(horn.time)
assert.equal(world.visual.pointHit, null, 'pointing at the wrong section does not flash success')
clickPart('horn'); tick(horn.time)
assert.equal(pageHits.at(-1)[1], 'perfect')
assert.equal(world.visual.pointHit.part, 'horn', 'the right-hand beat and left-hand point both fit the entry')
const reprise = canon.cues.filter(cue => cue.kind === 'cue').at(-1)
tick(reprise.time - 1)
assert.ok(world.visual.pointCues.get('violin') > 0 && world.visual.pointCues.get('violin') < 1)
tick(reprise.time)
assert.equal(world.visual.prompt.kind, 'point')
assert.equal(node('#effect').hidden, true)
const swell = canon.cues.find(cue => cue.kind === 'dynamics')
const previousRightBeat = canon.cues.findLast(cue =>
  cue.kind === 'beat' && cue.hand !== 'left' && cue.time < swell.time)
tick(swell.time)
const lateRightBeat = Math.min(swell.time - 0.1, previousRightBeat.time + GOOD * 0.9)
gesture('beat', 'right', { dir: previousRightBeat.direction, age: swell.time - lateRightBeat })
assert.equal(pageHits.at(-1)[0].time, previousRightBeat.time, 'the right hand scored a beat just before the swell')
assert.match(node('#cue-hint').textContent, /^抬掌/)
gesture('palm', 'right', { dir: swell.direction })
assert.deepEqual(poses.at(-1), ['right', 'palm', 'up'], 'the right ring can answer a swell while the left hand conducts')
assert.ok(Math.abs(audio.dynamicsDuration - (swell.until - swell.time)) < 1e-9, 'a written swell follows the full phrase')
const cut = canon.cues.find(cue => cue.kind === 'cut')
tick(cut.time - canon.beat)
assert.equal(cutoffDue('right', 0), false)
tick(cut.time)
assert.equal(cutoffDue('right', 0), true)
gesture('fist', 'right')
assert.deepEqual(poses.at(-1), ['right', 'fist'], 'the hand that closes plays the cutoff')
assert.equal(pageHits.at(-1)[0].kind, 'cut')
assert.equal(cutoffDue('right', 0), false)
tick(canon.duration)
await node('#retry').handlers.click()
assert.equal(node('#session-title').textContent, PIECES[0].title, 'retry reopens the same classical excerpt')
ringLive.add('left')
tick(canon.countIn + 8 * canon.meter * canon.beat)
const beforeCircle = pageHits.length
gesture('circle', 'right')
assert.equal(pageHits.length, beforeCircle)
assert.match(node('#cue-hint').textContent, /现在前指.*小提琴/)
gesture('circle', 'left')
assert.equal(pageHits.length, beforeCircle)
gesture('strike', 'left')
assert.equal(pageHits.at(-1)[0].kind, 'cue')
assert.equal(pageHits.at(-1)[1], 'perfect')
ringLive.clear()
ringLive.add('right')
tick(cut.time - 1.05)
assert.match(node('#cue-hint').textContent, /^准备/)
const matchedCutoffs = pageHits.filter(([cue]) => cue.kind === 'cut').length
gesture('fist', 'right')
assert.equal(pageHits.filter(([cue]) => cue.kind === 'cut').length, matchedCutoffs)
tick(cut.time - 0.766)
assert.equal(node('#cue-hint').textContent, '握拳 · 收束')
assert.equal(cutoffDue('right', 0), false, 'an ambiguous short impulse still needs the tighter timing window')
gesture('fist', 'right')
assert.equal(pageHits.at(-1)[0].kind, 'cut')
assert.equal(pageHits.at(-1)[1], 'good', 'a confirmed right fist can answer within one beat of the ending')
ringLive.clear()
console.log('Classical modes: point feedback, independent right-hand beat, right palm, cutoff and retry pass')

await node('#retry').handlers.click()
trackedHands.left = { x: 0.7, y: 0.6 }
trackedHands.right = { x: 0.3, y: 0.6 }
tick(swell.time)
assert.match(node('#cue-hint').textContent, /建议右手/, 'Canon asks the left hand to keep time')
gesture('beat', 'left', { dir: 'down' })
trackedHands.left.y = 0.29
tick(swell.time + 0.2)
assert.equal(world.visual.prompt.lift, 0, 'the return of the left-hand beat cannot raise the wall')
trackedHands.right.y = 0.4
tick(swell.time + 1)
assert.equal(world.visual.prompt.lift, 1, 'the other hand can still complete a swell')
delete trackedHands.right

await node('#retry').handlers.click()
trackedHands.left.y = 0.6
tick(swell.time)
trackedHands.left.y = 0.5
tick(swell.time + 0.8)
assert.ok(world.visual.prompt.lift > 0 && world.visual.prompt.lift < 1)
trackedHands.left.y = 0.4
tick(swell.time + 1.6)
assert.equal(world.visual.prompt.lift, 1, 'a slow left-hand raise still works when it is not beating')
const nextSwell = canon.cues.find(cue => cue.kind === 'dynamics' && cue.direction === 'down')
tick(nextSwell.time)
assert.equal(world.visual.prompt.dir, 'down')
assert.equal(world.visual.prompt.lift, 1)
assert.equal(world.visual.prompt.progress, 0, 'the next cue gets its own baseline')
trackedHands.left.y = 0.475
tick(nextSwell.time + 0.1)
trackedHands.left.y = 0.57
tick(nextSwell.until - 0.3)
assert.match(node('#cue-hint').textContent, /收束/, 'the upcoming cutoff is still announced')
assert.equal(world.visual.prompt.kind, 'swell', 'the cutoff does not hide a gesture already in progress')
tick(nextSwell.until - 0.18)
assert.equal(world.visual.prompt.lift, 0)
assert.equal(swellHits().at(-1)[1], 'perfect')
tick(nextSwell.until - 0.15)
assert.equal(world.visual.prompt.kind, 'cut', 'the cutoff takes over after the wall reaches its target')
delete trackedHands.left

node('#exit').handlers.click()
await freeButton.handlers.click()
aimedPart = 'flute'
node('#view').handlers.pointermove({ offsetX: 400 })
gesture('circle', 'left', { age: 2 })
tick(0)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'an unbuttoned IMU loop must not select in free mode')
clickPart('flute')
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*长笛/)

const ringButton = (action, hand, age = 0) => gesture('button', hand, { action, age })
const starts = audio.freeStarts
ringButton('click', 'right')
assert.equal(audio.freeStarts, starts, 'right click leaves free conducting alone')
ringButton('click', 'left')
assert.equal(audio.freeStarts, starts, 'the firmware click cannot start or retoggle after an up')
gesture('strike', 'left')
assert.equal(audio.freeStarts, starts + 1)
assert.deepEqual([...audio.freeRun.open], ['flute'])
audio.soloCommand = undefined
key('Escape')
ringButton('double', 'left')
assert.equal(audio.soloCommand, undefined, 'solo needs exactly one selected section')
clickPart('flute')
ringButton('double', 'right')
assert.equal(audio.soloCommand, undefined)
ringButton('double', 'left')
assert.equal(audio.soloCommand, 'flute')
const stops = audio.freeStops
ringButton('long', 'right')
assert.equal(audio.freeStops, stops)

node('#exit').handlers.click()
await freeButton.handlers.click()
const cursor = node('#hand-cursor')
const rightCursor = node('#hand-cursor-right')
const lasso = node('#lasso path')
const rightLasso = node('#lasso .right-hand')
ringLive.add('left')
trackedHands.right = { x: 0.8, y: 0.5 }
screenPositions = [{ part: 'flute', x: 240, y: 400 }]
tick(0)
assert.equal(cursor.hidden, true, 'a ring without its same-hand camera position has no fallback cursor')
assert.equal(rightCursor.hidden, false)
assert.ok(Math.abs(parseFloat(rightCursor.style.left) - 240) < 1e-9, 'right cursor follows its own mirrored hand')
assert.ok(world.visual.hovered.has('flute'), 'hover highlights the nearby section')
assert.ok(!world.visual.selected.has('flute'), 'hover alone leaves the selection empty for that section')
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'hover alone does not select a section')
trackedHands.left = { x: 0.5, y: 0.75 }
tick(0)
assert.ok(Math.abs(parseFloat(cursor.style.left) - 600) < 1e-9)
assert.ok(Math.abs(parseFloat(cursor.style.top) - 600) < 1e-9)
assert.ok(Math.abs(parseFloat(rightCursor.style.left) - 240) < 1e-9, 'left movement does not move the right cursor')

let cameraFrame = 0
const cameraTo = (x, y, hand = 'left') => {
  for (let i = 0; i < 24; i++) {
    trackedHands[hand] = { x: 1 - x / 1200, y: y / 800, t: ++cameraFrame }
    tick(0)
  }
}
for (const part of ['violin', 'piano']) {
  screenPositions = [{ part, x: 500, y: 300, feetY: 520 }]
  cameraTo(520, 510)
  assert.ok(world.visual.hovered.has(part), 'aiming near the feet highlights ' + part)
  cameraTo(520, 560)
  assert.ok(!world.visual.hovered.has(part), 'the floor below the player stays clear')
}
screenPositions = [{ part: 'piano', x: 900, y: 300, feetY: 500,
  instrumentBox: { left: 760, right: 980, top: 385, bottom: 460 } }]
cameraTo(770, 450)
assert.ok(world.visual.hovered.has('piano'), 'hovering the inward edge of the grand piano targets the pianist')
screenPositions = [{ part: 'violin', x: 420, y: 305 }, { part: 'flute', x: 575, y: 345 },
  { part: 'cello', x: 850, y: 500 }]
cameraTo(300, 180)
ringButton('down', 'left')
assert.equal(cursor.dataset.drawing, 'true')
const atDown = cursor.style.left
ringMotion({ hand: 'left', dt: 0.02, wYaw: 0.5, vUp: 0, speed: 0.5 })
tick(0)
assert.equal(cursor.style.left, atDown, 'tracked camera position is not disturbed by integrated ring motion')
cameraTo(300, 180)
gesture('strike', 'left')
assert.equal(audio.freeStarts, starts + 1, 'the clutch hand cannot start the orchestra mid-lasso')
key('f')
assert.equal(audio.freeStarts, starts + 2, 'keyboard controls are still available while drawing')
cameraTo(720, 180)
ringButton('long', 'left')
cameraTo(720, 525)
cameraTo(300, 525)
cameraTo(300, 180)
assert.match(lasso.attrs.d, /^M.* L/)
ringButton('up', 'left')
assert.equal(lasso.attrs.d, '')
assert.equal(cursor.dataset.drawing, undefined)
assert.deepEqual(poses.at(-1), ['left', 'circle'])
ringButton('click', 'left')
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*小提琴.*长笛|已选.*长笛.*小提琴/)
assert.equal(audio.freeStops, stops, 'holding a drawing past the long event did not stop the orchestra')

cameraTo(850, 500)
ringButton('down', 'left')
ringButton('up', 'left')
ringButton('click', 'left')
tick(0)
assert.match(node('#cue-hint').textContent, /大提琴/)
ringButton('down', 'left')
ringButton('up', 'left')
ringButton('click', 'left')
tick(0)
assert.doesNotMatch(node('#cue-hint').textContent, /大提琴/)
ringButton('down', 'left', 0.8)
ringButton('up', 'left')
ringButton('long', 'left')
assert.deepEqual(new Set(audio.sectionCommand.list), new Set(['flute', 'violin']),
  'a long event after releasing still stops the original selection')
assert.equal(audio.sectionCommand.open, false)

node('#exit').handlers.click()
assert.equal(cursor.hidden, true)
assert.equal(lasso.attrs.d, '')
delete trackedHands.left
delete trackedHands.right
screenPositions = []
await freeButton.handlers.click()
tick(0)
assert.equal(cursor.hidden, true, 'an online ring alone cannot create an inertial cursor')
ringButton('down', 'left')
tick(0)
assert.equal(cursor.dataset.drawing, undefined, 'pressing without camera tracking cannot start an invisible lasso')
assert.match(node('#toast').textContent, /开启定位/)
assert.match(node('#cue-hint').textContent, /开启摄像头/)
ringButton('up', 'left')
cameraEnabled = true
cameraTo(600, 400)
assert.equal(cursor.hidden, false, 'camera movement shows a cursor without holding the ring button')
ringButton('down', 'left')
cameraTo(800, 500)
tick(0)
assert.match(lasso.attrs.d, /^M.* L/, 'holding the ring button records and displays camera movement')
assert.match(node('#cue-hint').textContent, /左手圈选中.*松开按钮确认/)
ringLive.clear()
tick(0)
assert.equal(cursor.hidden, false, 'ring disconnection does not remove a tracked camera cursor')
assert.equal(lasso.attrs.d, '', 'a lost button release cannot leave a trail')
ringLive.add('right')
ringLive.add('left')
cameraTo(600, 400, 'right')
ringButton('down', 'right')
ringButton('down', 'left')
ringButton('up', 'right')
assert.equal(cursor.dataset.drawing, 'true', 'left and right can hold independent drags')
assert.equal(rightCursor.dataset.drawing, undefined, 'right release ends only the right drag')
ringButton('up', 'left')
assert.equal(cursor.dataset.drawing, undefined)
delete trackedHands.left
delete trackedHands.right
cameraEnabled = false
ringLive.clear()
screenPositions = [{ part: 'flute', x: 70, y: 50 }, { part: 'violin', x: 40, y: 50 }]
node('#view').handlers.pointerdown({ clientX: 0, clientY: 0, offsetX: 0, pointerId: 7 })
for (const [clientX, clientY] of [[100, 0], [100, 100], [0, 100], [0, 0]]) {
  node('#view').handlers.pointermove({ clientX, clientY, pointerId: 7 })
}
node('#view').handlers.pointerup({ clientX: 0, clientY: 0, pointerId: 7 })
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*长笛.*小提琴|已选.*小提琴.*长笛/)
console.log('Free hand cursor: camera-only positioning, ring-button regions, live trail, tap, missing camera and disconnect pass')

// Both camera hands remain independent even while both ring buttons are held.
node('#exit').handlers.click()
await freeButton.handlers.click()
ringLive.add('left')
ringLive.add('right')
screenPositions = [{ part: 'violin', x: 220, y: 350 }, { part: 'flute', x: 550, y: 350 }]
cameraTo(100, 250)
cameraTo(450, 250, 'right')
ringButton('down', 'left')
ringButton('down', 'right')
assert.equal(cursor.dataset.drawing, 'true')
assert.equal(rightCursor.dataset.drawing, 'true')
const leftStart = cursor.style.left
const startsBeforeDrawing = audio.freeStarts
gesture('strike', 'right')
assert.equal(audio.freeStarts, startsBeforeDrawing, 'held right-hand strikes cannot start during drawing')
for (const [x, y] of [[650, 250], [650, 450], [450, 450], [450, 250]]) cameraTo(x, y, 'right')
assert.equal(cursor.style.left, leftStart, 'right drawing must not move the left cursor')
assert.match(rightLasso.attrs.d, /^M.* L/)
ringButton('up', 'right')
assert.equal(rightLasso.attrs.d, '')
assert.equal(cursor.dataset.drawing, 'true', 'right release does not end left drawing')
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*长笛/)
assert.doesNotMatch(node('#cue-hint').textContent, /小提琴/, 'right button records only right-camera positions')
key('Escape')
const poseCount = poses.length
gesture('beat', 'right', { dir: 'down', age: 0 })
assert.ok(poses.length > poseCount, 'the released right hand can conduct while the left draws')
gesture('beat', 'left', { dir: 'down', age: 0 })
assert.equal(poses.length, poseCount + 1, 'the drawing hand cannot conduct')
for (const [x, y] of [[350, 250], [350, 450], [100, 450], [100, 250]]) cameraTo(x, y)
ringButton('up', 'left')
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*小提琴/)
assert.doesNotMatch(node('#cue-hint').textContent, /长笛/)
now += 1000
gesture('strike', 'left')
assert.deepEqual([...audio.freeRun.open], ['violin'], 'unbuttoned left strike starts its own selection')
assert.deepEqual(poses.at(-1), ['left', 'point', 'violin'])
now += 1000
cameraTo(550, 350, 'right')
const beforeHover = audio.sectionCommands.length
gesture('strike', 'right')
assert.equal(audio.sectionCommands.length, beforeHover, 'passing a musician cannot start it')
let dwellClock = performance.now() + 500
performance.now = () => dwellClock
for (let i = 0; i < 10; i++) {
  dwellClock += 100
  if (i % 3 === 0) gesture('beat', 'right', { dir: 'down' })
  cameraTo(550, 350, 'right')
}
assert.equal(pointDue('right'), false, 'conducting over a musician cannot select it')
for (let i = 0; i < 12; i++) {
  dwellClock += 100
  cameraTo(550, 350, 'right')
  if (i === 6) assert.ok(world.visual.dwellProgress.get('flute') > 0)
}
assert.equal(pointDue('right'), true)
for (let i = 0; i < 9; i++) {
  dwellClock += 100
  cameraTo(220, 350, 'left')
  cameraTo(550, 350, 'right')
}
assert.deepEqual(world.visual.selected, new Set(['violin','flute']))
cameraTo(220, 350, 'right')
gesture('strike', 'right')
assert.deepEqual(audio.sectionCommand, { list: ['flute'], open: true }, 'pointing after drift starts the locked musician')
tick(0)
assert.deepEqual(world.visual.selected, new Set(['violin']))
gesture('palm', 'left', { dir: 'up' })
for (let i = 0; i < 10; i++) {
  dwellClock += 100
  cameraTo(220, 350, 'left')
}
assert.equal(world.visual.selected.size, 0, 'holding after a command cannot select twice')
performance.now = realNow

// Open drags must not select, and a lost hand cancels a loop until its button is released.
key('Escape')
cameraTo(100, 250)
ringButton('down', 'left')
for (const [x, y] of [[350, 250], [350, 450], [100, 450]]) cameraTo(x, y)
assert.ok(world.visual.selected.has('violin'), 'the open outlined region highlights musicians before release')
ringButton('up', 'left')
tick(0)
assert.match(node('#cue-hint').textContent, /已选.*小提琴/, 'an open sweep selects the region joined back to its start')
key('Escape')
cameraTo(100, 250)
ringButton('down', 'left')
cameraTo(350, 250)
delete trackedHands.left
tick(0)
assert.equal(cursor.hidden, true)
assert.equal(lasso.attrs.d, '')
const lostStops = audio.freeStops
ringButton('long', 'left')
cameraTo(100, 250)
assert.equal(cursor.hidden, true, 'reacquisition does not resume a cancelled stroke')
ringButton('up', 'left')
ringButton('long', 'left')
assert.equal(audio.freeStops, lostStops, 'lost tracking and late long events must not stop the orchestra')
tick(0)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/)
assert.equal(cursor.hidden, false, 'cursor resumes after release')
node('#exit').handlers.click()
assert.equal(cursor.hidden, true)
assert.equal(rightCursor.hidden, true)
assert.equal(lasso.attrs.d, '')
assert.equal(rightLasso.attrs.d, '')
delete trackedHands.left
delete trackedHands.right
ringLive.clear()
console.log('Free dual hands: same-hand regions, live previews, independent releases, right strike and tracking loss pass')

// Feed the actual bridge button format through the real input parser, then draw
// using camera positions. Calibration must not swallow down/up or a late click.
await freeButton.handlers.click()
ringLive.add('right')
cameraEnabled = true
screenPositions = [{ part: 'flute', x: 550, y: 350 }]
cameraTo(450, 250, 'right')
const wireInput = createRingInput({ now: () => performance.now() / 1000, WebSocketImpl: null,
  boundHands: { right: 'camera-button-ring' }, onEvent: event => ringGesture(event) })
wireInput.feed({ type: 'status', rings: [{ address: 'camera-button-ring', connected: true }] })
wireInput.feed({ type: 'imu', address: 'camera-button-ring', timestamp: 10, sequence: 0,
  acc: [0, 0, 9.81], gyr: [0, 0, 0] })
const wireButton = event => wireInput.feed({ type: 'button', address: 'camera-button-ring',
  timestamp: 10 + event * 0.01, seq: event, event,
  action: ['down', 'up', 'click'][event], label: ['按下', '松开', '单击'][event] })
palmCalibrationActive = true
wireButton(0)
assert.equal(rightCursor.dataset.drawing, 'true', 'a raw bridge down reaches lasso control even during palm calibration')
for (const [x, y] of [[650, 250], [650, 450], [450, 450], [450, 250]]) cameraTo(x, y, 'right')
assert.match(rightLasso.attrs.d, /^M.* L/, 'raw button events draw the same camera cursor seen on screen')
wireButton(1)
wireButton(2)
tick(0)
assert.equal(rightCursor.dataset.drawing, undefined)
assert.equal(rightLasso.attrs.d, '')
assert.match(node('#cue-hint').textContent, /已选.*长笛/, 'raw up commits the region and the following click does not undo it')
palmCalibrationActive = false
node('#exit').handlers.click()
delete trackedHands.right
cameraEnabled = false
ringLive.clear()
console.log('Free camera lasso: bridge down, camera trail, calibration independence, up commit and late click pass')

// A lasso targets the next entrance, and later commands can select a new target
// while the score keeps playing.
const priorFreeClock = performance.now
let commandNow = priorFreeClock()
performance.now = () => commandNow
await freeButton.handlers.click()
cameraEnabled = true
ringLive.add('left'); ringLive.add('right')
screenPositions = [{ part: 'violin', x: 220, y: 350 }, { part: 'flute', x: 550, y: 350 }]
cameraTo(100, 250, 'right')
ringButton('down', 'right')
for (const [x, y] of [[350, 250], [350, 450], [100, 450], [100, 250]]) cameraTo(x, y, 'right')
ringButton('up', 'right')
commandNow += 100
const selectedStarts = audio.freeStarts
assert.equal(pointDue('left'), false, 'an empty hand cannot point at the other hand’s selection')
assert.equal(pointDue('right'), true, 'a pending entrance enables gentle pointing for its owner')
gesture('beat', 'right', { dir: 'down' })
assert.equal(audio.freeStarts, selectedStarts + 1, 'the first beat starts the lasso selection')
assert.deepEqual([...audio.freeRun.open], ['violin'])
assert.equal(audio.freeStarts, selectedStarts + 1)
tick(10)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'the point clears the lasso selection after the entrance')
cameraTo(550, 350, 'right')
ringButton('down', 'right'); ringButton('up', 'right')
tick(10)
assert.match(node('#cue-hint').textContent, /已选.*长笛/)
assert.doesNotMatch(node('#cue-hint').textContent, /小提琴/, 'the next selection starts with just the newly selected player')
key('Escape')
key('1')
commandNow += 100
gesture('strike', 'right')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: true }, 'a new explicit selection takes priority over the cursor')
tick(10)
assert.match(node('#cue-hint').textContent, /已选.*小提琴/, 'a point with no audible change keeps the selection available for a cutoff')
gesture('palm', 'left', { dir: 'up' })
assert.deepEqual(audio.sectionDynamics.parts, ['violin'], 'raising the left hand controls the newly selected section')
assert.equal(audio.sectionDynamics.direction, 'up')
const localSwell = audio.sectionDynamics
gesture('palm', 'left', { dir: 'down' })
assert.equal(audio.sectionDynamics, localSwell, 'a second palm does not inherit the selected player')
assert.equal(audio.dynamics, 0.8, 'a palm without targets changes the whole ensemble')
const selectedDynamics = audio.sectionDynamics
gesture('palm', 'right', { dir: 'up' })
assert.equal(audio.sectionDynamics, selectedDynamics, 'a palm from the same beat does not also change dynamics')
commandNow += 300
key('1')
gesture('palm', 'right', { dir: 'up' })
assert.deepEqual(audio.sectionDynamics.parts, ['violin'])
assert.equal(audio.sectionDynamics.direction, 'up', 'a separate right-hand palm changes the selected section')
key('1')
gesture('palm', 'right', { dir: 'down' })
assert.equal(audio.sectionDynamics.direction, 'down')
audio.beat = 23
commandNow += 150
const selectedStops = audio.freeStops
const beforeGrip = audio.sectionCommands.length
key('1')
gesture('fist', 'left')
assert.equal(audio.sectionCommands.length, beforeGrip + 1, 'a fist alone immediately stops the selection without a circle')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: false })
const afterGrip = audio.sectionCommands.length
gesture('strike', 'left')
assert.equal(audio.sectionCommands.length, afterGrip, 'the stop impulse cannot immediately reopen the player')
gesture('strike', 'right')
assert.equal(audio.sectionCommands.length, afterGrip, 'an overlapping impulse from the other hand cannot undo the stop')
gesture('fist', 'left')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: false }, 'a repeated stop stays scoped to the selection')
gesture('beat', 'right', { dir: 'down' })
assert.equal(pointDue('right'), false, 'the stop impulse is blocked on both hands')
commandNow += 300
key('1')
assert.equal(pointDue('right'), true, 'a gentle point may re-cue the player soon after a stop')
gesture('strike', 'right')
tick(11)
assert.equal(audio.freeStarts, selectedStarts + 1, 're-entry reuses the performance rather than restarting at bar one')
assert.equal(audio.freeStops, selectedStops, 'section commands never finish the performance')
assert.match(node('#status').textContent, /第 8 /)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'a queued re-entry clears its selection')
key('1')
commandNow += 1200
const beforeFreeCircle = audio.sectionCommands.length
gesture('circle', 'right', { address: 'right-stop', duration: 1.2 })
assert.equal(audio.sectionCommands.length, beforeFreeCircle, 'a circle alone does not stop the selection')
gesture('fist', 'right', { address: 'right-stop' })
assert.equal(audio.sectionCommands.length, beforeFreeCircle + 1, 'the right fist also triggers stop directly')
assert.deepEqual(audio.sectionCommand, { list: ['violin'], open: false })
tick(12)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'stopping clears the selected group')
commandNow += 1200
key('1')
key('s')
tick(12)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'solo clears the selected group')
key('1')
audio.ended()
tick(12)
assert.ok(world.visual.selected.has('violin'), 'completion retains selection until the user changes it')
key('f')
tick(12)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'keyboard start clears the selection after starting a fresh performance')
commandNow += 1200
key('Escape')
key('a')
stopGesture('left')
assert.deepEqual(audio.sectionCommand, { list: PARTS, open: false }, 'stopping all voices also keeps the clock alive')
key('Escape')
audio.freeRun.open.clear()
gesture('strike', 'right')
assert.deepEqual(audio.sectionCommand, { list: PARTS, open: false }, 'a point with no selection or camera target cannot reopen the ensemble')
key('f')
assert.deepEqual(audio.sectionCommand, { list: [], open: true }, 'an empty mix never implicitly expands an empty selection to everyone')
for (const hand of ['left', 'right']) {
  const drawRegion = () => {
    cameraTo(100, 250, hand)
    ringButton('down', hand)
    for (const [x, y] of [[650, 250], [650, 450], [100, 450], [100, 250]]) cameraTo(x, y, hand)
    ringButton('up', hand)
    ringButton('click', hand)
    tick(12)
  }
  drawRegion()
  assert.match(node('#cue-hint').textContent, /已选.*小提琴.*长笛|已选.*长笛.*小提琴/, `${hand} region selects both sections`)
  drawRegion()
  assert.match(node('#cue-hint').textContent, /已选.*小提琴.*长笛|已选.*长笛.*小提琴/, `${hand} repeating the region keeps the same selection`)
  drawRegion()
  cameraTo(220, 350, hand)
  ringButton('down', hand); ringButton('up', hand); ringButton('click', hand)
  tick(12)
  assert.doesNotMatch(node('#cue-hint').textContent, /小提琴/, `${hand} tapping a selected player deselects it`)
  assert.match(node('#cue-hint').textContent, /已选.*长笛/, 'deselecting one leaves the other selected')
  cameraTo(1000, 700, hand)
  ringButton('down', hand); ringButton('up', hand); ringButton('click', hand)
  tick(12)
  assert.doesNotMatch(node('#cue-hint').textContent, /已选/, `${hand} tapping empty stage clears selection without a late click toggling it back`)
}
node('#exit').handlers.click()
await freeButton.handlers.click()
key('f')
assert.equal(cutoffDue('right', 0), false, 'a soft fist needs an explicit cutoff target in free mode')
key('a')
gesture('strike', 'left')
tick(12)
assert.match(node('#cue-hint').textContent, /已选.*小提琴.*长笛/, 'a stray point leaves the already playing ensemble selected')
const softFist = createFistDetector()
for (const [index, speed] of [1, 1, 4, 8, 3, 1].entries()) {
  commandNow += 5
  const at = index * 0.005
  const event = softFist.push(at, [speed, 0, 0], time => cutoffDue('right', at - time))
  if (event) gesture(event.type, 'right', { age: at - event.t, tier: event.tier })
}
assert.deepEqual(audio.sectionCommand, { list: PARTS, open: false }, 'a soft fist stops the full selected ensemble')
assert.equal(audio.freeRun.open.size, 0)
node('#exit').handlers.click()
await freeButton.handlers.click()
key('f')
cameraTo(220, 350, 'left')
cameraTo(550, 350, 'right')
assert.equal(cutoffDue('right', 0), false)
gesture('fist', 'right')
assert.ok(audio.freeRun.open.has('flute'))
for (let i = 0; i < 8; i++) {
  commandNow += 100
  cameraTo(550, 350, 'right')
}
assert.equal(cutoffDue('right', 0), true, 'a dwell enables a gentle fist')
commandNow += 80
cameraTo(220, 350, 'right')
gesture('fist', 'right', { age: 0.08, tier: 'short' })
assert.deepEqual(audio.sectionCommand, { list: ['flute'], open: false }, 'the delayed fist stops the right-hand hover from the time of the gesture')
assert.equal(audio.freeRun.open.has('violin'), true, 'another player under either cursor stays playing')
tick(12)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'a hover cutoff does not add a persistent selection')
commandNow += 300
cameraTo(1000, 700, 'right')
commandNow += 300
const beforeExpiredHover = audio.sectionCommands.length
assert.equal(cutoffDue('right', 0), false, 'a hover expires after the hand moves away')
gesture('fist', 'right')
assert.equal(audio.sectionCommands.length, beforeExpiredHover, 'an expired hover cannot stop a player under the other hand')
cameraTo(220, 350, 'right')
key('4')
gesture('fist', 'right')
assert.deepEqual(audio.sectionCommand, { list: ['cello'], open: false }, 'an explicit selection takes priority over hovering another player')
node('#exit').handlers.click()
// Start everybody, clear using the ring, select one, then grip with either hand.
// Check the surviving voices as well as the command list.
for (const hand of ['left', 'right']) {
  await freeButton.handlers.click()
  key('f')
  assert.deepEqual([...audio.freeRun.open], PARTS)
  key('a')
  cameraTo(1000, 700, hand)
  ringButton('down', hand)
  const beforeEditingStop = audio.sectionCommands.length
  const otherHand = hand === 'left' ? 'right' : 'left'
  commandNow += 100
  assert.equal(cutoffDue(otherHand, 0), false, 'a soft cutoff is disabled during a selection edit')
  gesture('fist', otherHand)
  assert.equal(audio.sectionCommands.length, beforeEditingStop, 'the other hand cannot stop the old all-selected group while deselection is in progress')
  ringButton('up', hand); ringButton('click', hand)
  commandNow += 100
  gesture('fist', otherHand, { age: 0.15 })
  assert.equal(audio.sectionCommands.length, beforeEditingStop, 'a delayed fist from the selection edit cannot stop the ensemble after release')
  const tap = (x, y) => {
    cameraTo(x, y, hand)
    ringButton('down', hand); ringButton('up', hand); ringButton('click', hand)
    commandNow += 100
    tick(12)
  }
  tap(1000, 700)
  const beforeEmptyStop = audio.sectionCommands.length
  gesture('fist', hand)
  assert.equal(audio.sectionCommands.length, beforeEmptyStop, 'empty selection cannot become a global cutoff')
  assert.deepEqual([...audio.freeRun.open], PARTS)
  cameraTo(550, 350, hand)
  ringButton('down', hand)
  cameraTo(570, 350, hand)
  ringButton('up', hand)
  tick(12)
  assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'an abandoned short drag must not tap the player')
  tap(550, 350)
  assert.match(node('#cue-hint').textContent, /已选.*长笛/)
  assert.doesNotMatch(node('#cue-hint').textContent, /小提琴/)
  assert.equal(cutoffDue(hand, 0), true, 'a soft fist can target the freshly selected player')
  gesture('fist', hand)
  assert.deepEqual(audio.sectionCommand, { list: ['flute'], open: false })
  const remaining = PARTS.filter(part => part !== 'flute')
  assert.deepEqual([...audio.freeRun.open], remaining, `${hand} fist stops only the freshly selected player`)
  tap(1000, 700)
  commandNow += 1200
  gesture('fist', otherHand)
  assert.deepEqual([...audio.freeRun.open], remaining, 'a second fist after deselection leaves all remaining players running')
  assert.match(node('#status').textContent, /第 8 /)
  node('#exit').handlers.click()
}
await freeButton.handlers.click()
const idleStarts = audio.freeStarts
assert.equal(pointDue('right'), false, 'an idle ring without a target does not enable gentle pointing')
gesture('strike', 'right')
gesture('beat', 'right', { dir: 'down' })
assert.equal(audio.freeStarts, idleStarts + 1, 'the first beat starts the ensemble without a selection')
assert.deepEqual([...audio.freeRun.open], PARTS)
tick(12)
assert.doesNotMatch(node('#cue-hint').textContent, /已选/)
node('#exit').handlers.click()
audio.beat = 0
performance.now = priorFreeClock
delete trackedHands.left
delete trackedHands.right
cameraEnabled = false
ringLive.clear()
console.log('Free selection commands: lasso, point, repeat, left volume, stop, current-bar re-entry and no implicit ensemble start pass')

// Equal camera-pixel movements cover equal stage distances on both axes.
await freeButton.handlers.click()
cameraVideo = { videoWidth: 640, videoHeight: 480 }
for (const x of [360, 600, 840]) {
  cameraTo(x, 400, 'right')
  const start = parseFloat(rightCursor.style.left)
  cameraTo(x + 30, 400, 'right') // 16 camera pixels at each position
  const travel = parseFloat(rightCursor.style.left) - start
  assert.ok(Math.abs(travel - 48.5) < 3, 'the same hand movement travels about 49 stage pixels at x=' + x)
}
cameraTo(600, 400, 'right')
assert.ok(Math.abs(parseFloat(rightCursor.style.left) - 600) < 3 && Math.abs(parseFloat(rightCursor.style.top) - 400) < 3, 'returning the camera hand returns its cursor')
cameraTo(900, 400, 'right')
const pianoSideX = parseFloat(rightCursor.style.left)
assert.ok(pianoSideX > 1080 && pianoSideX < 1100, 'the same three-quarter sweep still reaches the pianist')
cameraTo(975, 400, 'right')
assert.ok(parseFloat(rightCursor.style.left) > 1195, 'the full right edge is still reachable inside the camera frame')
cameraTo(225, 400, 'right')
assert.ok(parseFloat(rightCursor.style.left) < 5, 'the full left edge is reachable with the same hand travel')
for (const y of [260, 400, 540]) {
  delete trackedHands.right
  tick(0)
  cameraTo(600, y, 'right')
  const start = parseFloat(rightCursor.style.top)
  cameraTo(600, y + 16 * 800 / 480, 'right')
  const travel = parseFloat(rightCursor.style.top) - start
  assert.ok(Math.abs(travel - 48.5) < 3, 'the same 16 camera pixels travel about 49 stage pixels at y=' + y)
}
cameraTo(600, 624, 'right')
assert.ok(parseFloat(rightCursor.style.top) > 795, 'the bottom edge is reachable inside the camera frame')
cameraTo(600, 176, 'right')
assert.ok(parseFloat(rightCursor.style.top) < 5, 'the top edge is reachable with the same hand travel')
const palm = node('#palm-right')
assert.equal(palm.hidden, true)
cameraTo(600, 400, 'right')
compareCursor = true
trackedHands.right = { x: 0.5, y: 0.425, t: ++cameraFrame, tracking: 'tracking' }
tick(0)
assert.equal(palm.hidden, false)
assert.equal(parseFloat(palm.style.left), 600)
assert.ok(Math.abs(parseFloat(palm.style.top) - 290.8) < 0.01, 'the cross shows the mapped palm measurement on this frame')
assert.ok(parseFloat(rightCursor.style.top) > parseFloat(palm.style.top) + 15, 'the regular cursor still applies its smoothing on that same frame')
// Apply identical lateral jitter twice. A vertical stroke must not amplify it.
function sidewaysTravelDuringStroke(verticalStep) {
  delete trackedHands.right
  tick(0)
  const positions = []
  for (let i = 0; i < 24; i++) {
    const side = i === 0 ? 0 : i % 2 ? 2 : -2
    const row = i < 12 ? i : 24 - i
    trackedHands.right = { x: 0.5 + side / 640, y: 0.4 + row * verticalStep / 480, t: ++cameraFrame, tracking: 'tracking' }
    tick(0)
    positions.push(parseFloat(rightCursor.style.left))
  }
  return positions
}
assert.deepEqual(sidewaysTravelDuringStroke(8), sidewaysTravelDuringStroke(0), 'vertical motion does not change the sideways filter')
trackedHands.right.tracking = 'holding'
tick(0)
assert.equal(palm.hidden, true, 'a held position is not a new palm measurement')
trackedHands.right.tracking = 'tracking'
tick(0)
assert.equal(palm.hidden, false)
node('#exit').handlers.click()
assert.equal(palm.hidden, true, 'leaving free mode clears the marker')
compareCursor = false
cameraVideo = null
delete trackedHands.right
await freeButton.handlers.click()
ringLive.add('right')
cameraEnabled = true
tick(0)
assert.equal(rightCursor.hidden, true, 'camera mode never falls back to inertial movement while a hand is missing')
ringMotion({ hand: 'right', dt: 0.02, wYaw: 10, vUp: 2 }); tick(0)
assert.equal(rightCursor.hidden, true)
ringButton('down', 'right'); tick(0)
assert.equal(rightCursor.dataset.drawing, undefined, 'missing camera position cannot start an inertial lasso')
trackedHands.right = { x: 0.5, y: 0.5, t: 900, tracking: 'tracking' }
tick(0)
ringButton('down', 'right')
const trackedX = rightCursor.style.left
trackedHands.right.tracking = 'holding'
tick(0)
assert.equal(rightCursor.hidden, false, 'a short camera dropout never hides the cursor')
assert.equal(rightCursor.style.left, trackedX)
assert.equal(rightCursor.dataset.drawing, 'true')
trackedHands.right.tracking = 'lost'
tick(0)
assert.equal(rightCursor.hidden, false, 'confirmed loss leaves a visible parked cursor')
assert.equal(rightCursor.dataset.stale, 'true')
assert.equal(rightCursor.dataset.drawing, undefined, 'a parked cursor cannot keep selecting')
ringButton('up', 'right'); tick(0)
ringButton('down', 'right')
assert.equal(rightCursor.dataset.drawing, undefined, 'a stale marker cannot start a new selection')
trackedHands.right = { x: 0.45, y: 0.5, t: 901, tracking: 'tracking' }
tick(0)
assert.equal(rightCursor.hidden, false)
assert.equal(rightCursor.dataset.stale, undefined, 'valid tracking restores the same cursor')
delete trackedHands.right
cameraEnabled = false
node('#exit').handlers.click()
ringLive.clear()

assert.equal(hasLassoArea([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}]), true)
assert.equal(hasLassoArea([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}]), true)
assert.equal(hasLassoArea([{x:0,y:0},{x:100,y:0},{x:200,y:0},{x:0,y:0}]), false)
assert.equal(hasLassoArea([{x:0,y:0},{x:5,y:0},{x:5,y:5},{x:0,y:0}]), false)

// Use one position source at a time so stable camera tracking cannot fight IMU integration.
node('#exit').handlers.click()
await freeButton.handlers.click()
ringLive.add('right')
trackedHands.right = { x: 0.5, y: 0.5, t: 1 }
tick(0)
const rightBeforeMotion = parseFloat(rightCursor.style.left)
const posesBeforeMotion = poses.length
ringMotion({ hand: 'right', dt: 0.02, wYaw: 1, vUp: 0, speed: 1 })
tick(0)
assert.equal(poses.length, posesBeforeMotion, 'cursor motion does not trigger a 3D hand gesture')
assert.equal(world.visual.handAims, undefined, 'cursor coordinates do not override the 3D hand animation')
assert.equal(parseFloat(rightCursor.style.left), rightBeforeMotion, 'camera position remains steady despite IMU movement')
const betweenFrames = rightCursor.style.left
tick(0)
assert.equal(rightCursor.style.left, betweenFrames, 'the old camera frame must not add extra movement')
trackedHands.right = { x: 0.5, y: 0.5, t: 2 }
tick(0)
assert.equal(parseFloat(rightCursor.style.left), rightBeforeMotion, 'a new camera frame anchors absolute position')
trackedHands.right = { x: 0.5005, y: 0.5005, t: 3 }
tick(0)
assert.equal(parseFloat(rightCursor.style.left), rightBeforeMotion, 'subpixel camera noise does not jiggle the cursor')
trackedHands.right = { x: 0.4, y: 0.5, t: 4 }
tick(0)
assert.ok(parseFloat(rightCursor.style.left) > rightBeforeMotion + 80, 'deliberate camera movement responds within the first frame')
delete trackedHands.right
tick(0)
assert.equal(rightCursor.hidden, true, 'missing camera tracking cannot leave an inertial cursor at a screen edge')
ringButton('down', 'right')
assert.equal(rightCursor.dataset.drawing, undefined, 'a missing hand cannot begin a lasso')
const leftFixed = cursor.style.left
trackedHands.right = { x: 0.1, y: 0.1, t: 10 }
tick(0)
assert.equal(rightCursor.dataset.drawing, undefined, 'camera recovery does not silently start a previously rejected drag')
ringButton('up', 'right')
ringButton('down', 'right')
for (const [x, y] of [[1100, 0], [1100, 800], [800, 800], [800, 0]]) cameraTo(x, y, 'right')
assert.match(rightLasso.attrs.d, /^M.* L/, 'button selection still records camera positions at screen edges')
ringButton('up', 'right')
assert.equal(rightLasso.attrs.d, '', 'release confirms selection and clears the visible trail')
cameraTo(600, 400, 'right')
assert.ok(Math.abs(parseFloat(rightCursor.style.top) - 400) < 3, 'a camera cursor returns from the top edge without accumulated off-screen displacement')
assert.ok(Math.abs(parseFloat(rightCursor.style.left) - 600) < 3)
assert.equal(cursor.style.left, leftFixed, 'right movement does not move the left cursor')
node('#exit').handlers.click()
delete trackedHands.right
ringLive.clear()

node('#exit').handlers.click()
await canonButton.handlers.click()
const opening = canon.cues.find(cue => cue.kind === 'beat')
const entrance = canon.cues.find(cue => cue.kind === 'cue')
tick(opening.time)
const levelHits = pageHits.length
ringButton('click', 'right')
ringButton('long', 'left')
assert.equal(pageHits.length, levelHits, 'buttons cannot score an ordinary beat')
tick(entrance.time)
const entranceHits = pageHits.length
ringButton('down', 'left')
assert.equal(pageHits.length, entranceHits)
ringButton('click', 'left')
assert.equal(pageHits.at(-1)[0].kind, 'cue')
assert.equal(pageHits.at(-1)[0].part, entrance.part)
const earlyCut = Math.min(1, canon.beat)
tick(cut.time - earlyCut - 0.03)
const cutHits = pageHits.filter(([cue, grade]) => cue.kind === 'cut' && grade !== 'miss').length
ringButton('long', 'left')
ringButton('double', 'right')
assert.equal(pageHits.filter(([cue, grade]) => cue.kind === 'cut' && grade !== 'miss').length, cutHits)
tick(cut.time - earlyCut + 0.02)
ringButton('double', 'right')
assert.equal(pageHits.at(-1)[0].kind, 'cut')
assert.equal(pageHits.at(-1)[1], 'good', 'double click can close one beat early')
tick(canon.duration)
await node('#retry').handlers.click()
tick(cut.time - earlyCut + 0.02)
ringButton('long', 'left')
assert.equal(pageHits.at(-1)[0].kind, 'cut')
assert.equal(pageHits.at(-1)[1], 'good', 'long press can close one beat early')
console.log('Ring buttons: level entrances, cutoff timing and free conducting pass')

node('#exit').handlers.click()
await freeButton.handlers.click()
screenPositions = [{ part: 'violin', x: 240, y: 360 }, { part: 'flute', x: 540, y: 360 }]
let circleClock = 100
performance.now = () => circleClock * 1000
const drawCameraLoop = (hand, cx, cy, sample) => {
  for (let i = 0; i <= 36; i++) {
    circleClock += 0.04
    const [x, y] = sample(i / 36 * Math.PI * 2)
    trackedHands[hand] = { x: 1 - (cx + x) / 1200, y: (cy + y) / 800, t: circleClock, tracking: 'tracking' }
    tick(0)
  }
  delete trackedHands[hand]
  circleClock += 0.54
  tick(0)
}
drawCameraLoop('left', 240, 360, theta => [15 * Math.cos(theta), 90 * Math.sin(theta)])
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'an ordinary vertical stroke leaves selection alone')
drawCameraLoop('right', 920, 360, theta => [72 * Math.cos(theta), 54 * Math.sin(theta)])
assert.doesNotMatch(node('#cue-hint').textContent, /已选/, 'a loop outside the musicians leaves selection alone')
drawCameraLoop('right', 540, 360, theta => [72 * Math.cos(theta), 54 * Math.sin(theta)])
assert.match(node('#cue-hint').textContent, /已选 长笛/, 'the right camera cursor can select without a button')
drawCameraLoop('left', 240, 360, theta => [72 * Math.cos(-theta), 54 * Math.sin(-theta)])
assert.deepEqual(world.visual.selected, new Set(['violin', 'flute']), 'the two camera circles persist independently')
drawCameraLoop('right', 240, 360, theta => [72 * Math.cos(theta), 54 * Math.sin(theta)])
assert.deepEqual(world.visual.selected, new Set(['violin']), 'overlapping hand groups highlight a player once')
assert.ok(world.visual.handSelections.left.has('violin') && world.visual.handSelections.right.has('violin'),
  'the stage receives both owners for the shared ring badge')
drawCameraLoop('right', 540, 360, theta => [72 * Math.cos(theta), 54 * Math.sin(theta)])
assert.deepEqual(world.visual.selected, new Set(['violin', 'flute']), 'redrawing one hand preserves the other hand’s claim')
gesture('strike', 'left')
circleClock += 0.1; tick(0)
assert.deepEqual([...audio.freeRun.open], ['violin'])
assert.deepEqual(world.visual.selected, new Set(['flute']), 'starting the left group keeps the right selection')
gesture('strike', 'right')
tick(0)
assert.deepEqual(audio.sectionCommand, { list: ['flute'], open: true })
assert.equal(world.visual.selected.size, 0)
node('#exit').handlers.click()
await freeButton.handlers.click()
const roundArc = theta => [72 * Math.cos(theta), 54 * Math.sin(theta)]
drawCameraLoop('left', 240, 360, roundArc)
drawCameraLoop('right', 540, 360, roundArc)
const beforeOpening = audio.freeStarts
gesture('strike', 'right')
circleClock += 0.035
gesture('strike', 'left')
tick(0)
assert.equal(audio.freeStarts, beforeOpening + 1, 'two opening points start a single performance')
assert.deepEqual(audio.freeRun.open, new Set(['violin', 'flute']), 'both pointed groups share the first downbeat')
assert.equal(world.visual.selected.size, 0)

drawCameraLoop('right', 540, 360, roundArc)
trackedHands.left = { x: 0.8, y: 0.45, t: circleClock, tracking: 'tracking' }
tick(0)
gesture('fist', 'left')
tick(0)
assert.ok(audio.freeRun.open.has('violin'), 'hover alone cannot stop a musician')
assert.deepEqual(world.visual.selected, new Set(['flute']))
const beforeEmptyPoint = audio.sectionCommands.length
circleClock += 0.3
gesture('strike', 'left')
assert.equal(audio.sectionCommands.length, beforeEmptyPoint, 'an empty hand cannot start a hovered musician')
const ensembleDynamicsBefore = audio.dynamics
gesture('palm', 'left', { dir: 'up' })
tick(0)
assert.ok(audio.dynamics > ensembleDynamicsBefore, 'an empty hand raises ensemble volume')
assert.deepEqual(world.visual.selected, new Set(['flute']), 'an ensemble volume change keeps the other hand ready')
drawCameraLoop('left', 240, 360, roundArc)
gesture('palm', 'right', { dir: 'up' })
tick(0)
assert.deepEqual(audio.sectionDynamics.parts, ['flute'])
assert.deepEqual(world.visual.selected, new Set(['violin']), 'volume consumes only the acting hand’s group')
drawCameraLoop('right', 540, 360, roundArc)
gesture('fist', 'right')
tick(0)
assert.deepEqual(audio.sectionCommand, { list: ['flute'], open: false })
assert.deepEqual(world.visual.selected, new Set(['violin']), 'stopping the right group leaves the left group selected')

node('#exit').handlers.click()
await freeButton.handlers.click()
drawCameraLoop('left', 240, 360, roundArc)
gesture('beat', 'right', { dir: 'down' })
tick(0)
assert.deepEqual([...audio.freeRun.open], PARTS, 'an empty-hand first beat retains its ensemble start')
assert.deepEqual(world.visual.selected, new Set(['violin']), 'the ensemble start preserves the other hand’s selection')
// Use real video dimensions and one hand, 15 tracked frames per second.
// All five seats fit inside a sweep through only the middle half of the camera.
cameraVideo = { videoWidth: 640, videoHeight: 480 }
screenPositions = PARTS.map((part, i) => ({ part, x: 150 + 225 * i, y: 400 }))
for (const hand of ['left', 'right']) {
  key('Escape')
  for (let i = 0; i <= 72; i++) {
    const angle = i / 72 * 2 * Math.PI
    circleClock += 1 / 15
    trackedHands[hand] = { x: 0.5 + 0.25 * Math.cos(angle), y: 0.5 + 0.16 * Math.sin(angle), t: circleClock, tracking: 'tracking' }
    tick(0)
    if (i === 36) {
      assert.equal(world.visual.selected.size, 0, 'half an ensemble sweep cannot commit')
      assert.equal((hand === 'left' ? lasso : rightLasso).attrs.d || '', '', 'a partial camera oval stays invisible')
    }
  }
  assert.deepEqual([...world.visual.selected], PARTS, 'a wide oval selects the whole ensemble on return')
  delete trackedHands[hand]
  circleClock += 0.6
  tick(0)
}
key('Escape')
screenPositions = [{ part: 'violin', x: 560, y: 400 }, { part: 'flute', x: 640, y: 400 }, { part: 'piano', x: 1050, y: 400 }]
drawCameraLoop('left', 600, 400, theta => [74 * Math.cos(theta), 52 * Math.sin(theta)])
assert.deepEqual([...world.visual.selected], ['violin', 'flute'], 'a small circle still replaces the group with just the enclosed pair')
// A physically round wrist circle at the side still works under the higher cursor gain.
screenPositions = [{ part: 'piano', x: 1030, y: 400 }]
drawCameraLoop('right', 865, 400, theta => [48 * Math.cos(theta), 43 * Math.sin(theta)])
assert.deepEqual(world.visual.selected, new Set(['violin', 'flute', 'piano']), 'the other hand can add the outer player with a small circle')
screenPositions = [{ part: 'violin', x: 600, y: 715 }]
drawCameraLoop('right', 600, 560, theta => [48 * Math.cos(theta), 43 * Math.sin(theta)])
assert.deepEqual(world.visual.selected, new Set(['violin', 'flute']), 'a small low loop replaces only the right-hand group')
cameraVideo = null
node('#exit').handlers.click()
performance.now = realNow

// Run the real controller in its embedded capture mode, including a null chart in free mode.
nodes.clear()
ringLive.clear()
const captureMessages = []
const captureParent = { postMessage: (message, origin) => captureMessages.push({ ...structuredClone(message), origin }) }
window.parent = captureParent
window.location = { search: '?capture=1&left=left-device&right=right-device', origin: 'http://127.0.0.1:5173' }
await import('data:text/javascript;base64,' + Buffer.from(`const {${names}}=globalThis.__controller;\n${source}\n// embedded capture`).toString('base64'))
const capturedFreeButton = node('#level-list').children.find(button => button.innerHTML.includes('自由指挥'))
assert.ok(capturedFreeButton, 'free mode must be available in the capture iframe')
const messages = action => captureMessages.filter(message => message.type === `ringsymphony-capture:${action}`)
await capturedFreeButton.handlers.click()
assert.equal(messages('start').length, 0, 'free recording waits for the selected rings')
ringLive.add('left'); ringLive.add('right')
now = 50000
performance.now = () => now
await capturedFreeButton.handlers.click()
assert.equal(messages('start').length, 1)
assert.equal(messages('start')[0].level.mode, 'free')
assert.equal(messages('start')[0].origin, window.location.origin)
screenPositions = [{ part: 'flute', x: 550, y: 350 }]
cameraTo(100, 250)
cameraTo(450, 250, 'right')
now += 100
tick(0)
const captureButton = action => gesture('button', 'right', { action, address: 'right-device' })
const captureView = node('#view').handlers
captureView.pointerdown({ clientX: 450, clientY: 250, pointerId: 1 })
for (const [clientX, clientY] of [[650, 250], [650, 450], [450, 450]]) captureView.pointermove({ clientX, clientY })
captureView.pointerup({ clientX: 450, clientY: 450, pointerId: 1 })
captureButton('down')
for (const [x, y] of [[650, 250], [650, 450], [450, 450], [450, 250]]) {
  now += 150
  cameraTo(x, y, 'right')
}
captureButton('up')
now += 300
gesture('strike', 'right', { address: 'right-device' })
tick(0)
audio.ended()
const completedFree = messages('finish').at(-1)
assert.equal(completedFree.reason, 'complete')
assert.equal(completedFree.id, messages('start')[0].id)
assert.equal(completedFree.game.chart, undefined, 'free capture has no stale rhythm chart or scoring report')
assert.equal(completedFree.game.counts, undefined)
assert.equal(completedFree.game.report, undefined)
assert.deepEqual(completedFree.game.events.map(event => event.type), ['button', 'button', 'strike'])
assert.ok(completedFree.game.free.actions.some(action => action.source === 'mouse' && action.trail.length === 4 && action.parts.includes('flute')))
assert.ok(completedFree.game.free.actions.some(action => action.type === 'lasso-select' && action.hand === 'right' && action.parts.includes('flute')))
assert.ok(completedFree.game.free.actions.some(action => action.type === 'performance-start' && action.parts.includes('flute')))
assert.ok(completedFree.game.free.samples.some(sample => sample.hands.left && sample.hands.right))
assert.ok(completedFree.game.free.samples.some(sample => sample.hands.right?.drawing))
assert.equal(completedFree.game.free.samples.at(-1).playing, false)
const finishedCount = messages('finish').length
node('#exit').handlers.click()
assert.equal(messages('finish').length, finishedCount, 'returning after completion must not save twice')
await capturedFreeButton.handlers.click()
key('f')
key('g')
audio.ended()
assert.equal(messages('finish').at(-1).reason, 'complete')
key('f')
assert.equal(messages('start').length, 3, 'a new performance gets its own capture ID')
keys.message({ source: captureParent, origin: window.location.origin, data: { type: 'ringsymphony-capture:stop' } })
assert.equal(messages('finish').at(-1).reason, 'stopped')
assert.equal(messages('closed').length, 1)
await capturedFreeButton.handlers.click()
node('#exit').handlers.click()
assert.equal(messages('finish').at(-1).reason, 'returned', 'returning before playing also saves without a chart')
assert.equal(node('#toast').textContent, '', 'free-mode prompts do not follow the player into a level')
assert.equal(new Set(messages('start').map(message => message.id)).size, messages('start').length)
performance.now = realNow
console.log('Embedded free capture: availability, ring gating, both cursors, lasso decisions, raw events, completion, restart and return pass')

let trialSequence = 0
async function openGuided(task) {
  nodes.clear()
  ringLive.add('left')
  ringLive.add('right')
  window.location.search = '?capture=1&left=left-device&right=right-device&task=' + task
  const code = `const {${names}}=globalThis.__controller;\n${source}\n// guided ${task} ${++trialSequence}`
  await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  assert.equal(node('#level-list').children.length, 1)
  await node('#level-list').children[0].handlers.click()
}

const pair = []
// The preceding free-mode tests left synthetic camera positions in the tracker.
delete trackedHands.left
delete trackedHands.right
for (const task of ['pre', 'post']) {
  await openGuided(task)
  const prompts = []
  assert.equal(node('#session-title').textContent, '卡农')
  for (const cue of canon.cues) {
    tick(cue.time)
    prompts.push(node('#cue-hint').textContent)
    assert.ok(!world.visual.hideHands)
    if (cue.kind === 'beat') {
      for (const hand of cue.hand === 'both' ? ['left','right'] : [cue.hand]) {
        gesture('beat', hand, { dir: cue.direction, tier: 'strong' })
      }
    } else if (cue.kind === 'cue') gesture('strike', 'left')
    else if (cue.kind === 'dynamics') gesture('palm', cue.direction === 'up' ? 'right' : 'left', { dir: cue.direction })
    else if (cue.kind === 'cut') gesture('fist', 'right')
  }
  tick(canon.duration + 1)
  const game = messages('finish').at(-1).game
  assert.equal(game.settings.pairedRun, task)
  assert.equal(game.settings.rule, 'direction')
  assert.equal(game.settings.prompts, 'game')
  for (const word of ['沿箭头方向挥拍', '现在前指', '抬掌', '压掌', '握拳']) {
    assert.ok(prompts.some(hint => hint.includes(word)), word)
  }
  const signature = ({ kind, hand, time, direction, until, part, parts }) => ({ kind, hand, time, direction, until, part, parts })
  assert.deepEqual(game.cues.map(signature), canon.cues.map(signature))
  assert.deepEqual(game.cues.filter(c => c.result === "miss" || c.reason).map(c => [c.kind,c.time,c.reason]), [])
  assert.equal(game.performance.fullHits, canon.cues.length)
  pair.push(prompts)
}
assert.deepEqual(pair[0], pair[1])

await openGuided('right')
for (const cue of chart.cues.filter(cue => cue.kind === 'beat')) {
  tick(cue.time)
  gesture('beat', 'right', { dir: cue.time === chart.countIn ? 'up' : cue.direction, tier: 'strong' })
}
tick(chart.duration + 1)
assert.equal(messages('finish').at(-1).game.cues.length, 32)
assert.equal(node('#hit-rate').textContent, '31/32')
assert.equal(node('#accuracy').textContent, '98%')
assert.equal(node('#achievement').hidden, true, 'a wrong direction cannot win a flawless badge')
assert.equal(messages('finish').at(-1).game.report.summary.byHand.right.directions.down.total, 8)
assert.equal(messages('finish').at(-1).game.performance.partial, 1)

for (const rule of ['right', 'rhythm']) {
  await openGuided(rule)
  for (const cue of chart.cues.filter(c => c.kind === 'beat')) {
    tick(cue.time)
    gesture('beat', 'right', { dir: null, tier: 'strong' })
  }
  tick(chart.duration + 1)
  const score = messages('finish').at(-1).game.performance
  assert.equal(score.directionBonus, 0)
  assert.equal(score.unclear, 32)
  assert.equal(score.bestStreak, rule === 'right' ? 0 : 32)
  assert.equal(score.fullHits, rule === 'right' ? 0 : 32)
  assert.equal(score.weightedPercent, rule === 'right' ? 50 : 100)
  assert.equal(score.timingGood, 0)
  assert.equal(node('#achievement').hidden, rule === 'right')
}

await openGuided('left')
const point = chart.cues.find(cue => cue.kind === 'cue')
tick(point.time)
gesture('button', 'left', { action: 'click' })
gesture('strike', 'right')
assert.equal(node('#tally').textContent, '0000')
gesture('strike', 'left')
assert.equal(node('#tally').textContent, '0100')
tick(chart.duration + 1)
const leftTrial = messages('finish').at(-1).game
assert.equal(leftTrial.cues.length, 4)
assert.equal(leftTrial.events.length, 3, 'keep the other hand and button for analysis')
assert.equal(leftTrial.report.summary.outcomes.cue.perfect, 1)
assert.equal(leftTrial.report.summary.outcomes.cue.miss, 1)
assert.doesNotMatch(node('#gesture-report').innerHTML, /0\/0 拍/)

await openGuided('both')
tick(chart.duration + 1)
assert.equal(messages('finish').at(-1).game.cues.length, 36)

await openGuided('joy')
tick(40.2)
gesture('fist', 'left')
assert.equal(node('#tally').textContent, '0000')
gesture('fist', 'right')
assert.equal(node('#tally').textContent, '0100')
tick(45)
assert.equal(messages('finish').at(-1).game.report.summary.outcomes.cut.perfect, 1)

await openGuided('free')
clickPart('flute')
key('f')
tick(0)
assert.match(node('#cue-hint').textContent, /选小提琴/)
clickPart('violin')
key('f')
audio.freeRun.open.add('violin')
tick(1)
assert.match(node('#cue-hint').textContent, /只选长笛/)
clickPart('flute')
key('g')
tick(2)
assert.match(node('#cue-hint').textContent, /已完成/)
const priorCutoffs = audio.freeStops
gesture('fist', 'left')
assert.equal(audio.freeStops, priorCutoffs, 'a lone fist without a target cannot end the orchestra')
gesture('fist', 'right')
assert.equal(audio.freeStops, priorCutoffs + 1, 'two unbound fists can end the orchestra')
node('#exit').handlers.click()
assert.deepEqual(messages('finish').at(-1).game.free.actions.filter(a => a.type === 'task-step').map(a => a.step), [1,2,3])
console.log('Guided user test: isolated scores, ring-only controls, cue outcomes and free goals pass')

// Embedded tempo run: no pointer calibration is possible with a disabled camera.
{
  const { startTempoStudy } = await import('../tools/tempo-study.js')
  nodes.clear()
  cameraEnabled = false
  ringLive.add('right')
  window.location.search = '?capture=1&tempo=1&right=right-device'
  const list = node('#level-list')
  Object.defineProperty(list, 'lastElementChild', { get: () => list.children.at(-1) })
  let clock = 0
  const clicks = []
  const ctx = {
    currentTime: 0,
    createGain: () => ({ connect() {}, disconnect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
    createOscillator: () => ({ frequency: {}, connect: g => g, start: t => clicks.push(t), stop() {} }),
  }
  const hud = { show(label) { hud.label = label }, remove() {} }
  Object.assign(globalThis.__controller, {
    previewTempo: async () => {}, tempoStudyContext: () => ctx, tempoStudyClock: () => ({ time: clock, musicBpm: null }),
    startTempoStudy: (...args) => startTempoStudy(...args, hud),
  })
  const bindings = Object.keys(globalThis.__controller).join(',')
  await import('data:text/javascript;base64,' + Buffer.from(`const {${bindings}}=globalThis.__controller;\n${source}\n// tempo capture`).toString('base64'))
  const [preview, confirm] = list.children
  confirm.querySelector = makeNode
  assert.equal(confirm.disabled, true)
  await preview.handlers.click({ currentTarget: preview })
  assert.equal(confirm.disabled, false)
  const starts = audio.freeStarts
  await confirm.handlers.click()
  tick(0)
  assert.match(hud.label, /预备/)
  gesture('beat', 'right', { dir: 'down' })
  assert.equal(audio.freeStarts, starts)
  clock = clicks[4] + 0.01
  tick(0)
  assert.match(hud.label, /跟拍  80/)
  gesture('beat', 'right', { dir: 'down' })
  assert.equal(audio.freeStarts, starts + 1)
  clock = 80
  tick(0)
  assert.equal(messages('finish').at(-1).game.free.tempo.complete, true)
  console.log('Tempo capture without camera: confirmation, count-in, first ring beat and completion pass')
}
