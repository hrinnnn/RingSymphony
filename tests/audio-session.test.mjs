import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { audibleContextTime } from '../src/audio-clock.js'

const setPoints = []
const param = () => ({ value: 0, ramps: [], cancelScheduledValues() {},
  setValueAtTime(value, time) { setPoints.push({ value, time }) },
  linearRampToValueAtTime(value, time) { setPoints.push({ value, time }) },
  linearRampTo(value, duration, time) { this.value = value; this.ramps.push({ value, duration, time }) },
  rampTo(value, duration) { this.linearRampTo(value, duration) },
  getValueAtTime() { return this.value } })
class Instrument {
  gain = param(); volume = param(); loaded = true
  constructor(options) { if (options?.onload) queueMicrotask(options.onload) }
  connections = []
  connect(destination) { this.connections.push(destination); return this } toDestination() { return this } disconnect() { return this }
  releases = 0
  releaseAll() { this.releases++ } getValue() { return 0 }
}
let startAt = 0, startOffset, oldTimeReads = 0, transportStarts = 0
const scheduled = new Map()
const raw = { currentTime: 100, baseLatency: 0.02, outputLatency: 0.03 }
const transport = { PPQ: 192, bpm: { ...param(), linearRampToValueAtTime() {} },
  ticks: 0, stop() {}, cancel() { scheduled.clear() }, schedule() {},
  scheduleRepeat(callback, interval) { scheduled.set(interval, callback) },
  scheduleOnce(callback, at) { scheduled.set(at, callback) },
  start(at, offset) { startAt = at; startOffset = offset; transportStarts++ },
  getSecondsAtTime(at) { if (at < startAt) { oldTimeReads++; return 999 } return at - startAt },
  getTicksAtTime(at) { if (at < startAt) { oldTimeReads++; return 999 * 192 } return (at - startAt) * 192 },
}
globalThis.__audioSessionTest = {
  Tone: { start: async () => {}, getContext: () => ({ rawContext: raw }), now: () => raw.currentTime + 0.1,
    immediate: () => raw.currentTime, Transport: transport, Reverb: Instrument, Gain: Instrument,
    Synth: Instrument, PolySynth: Instrument, MembraneSynth: Instrument, Meter: Instrument, Sampler: Instrument,
    Time: value => ({ toSeconds: () => typeof value === 'number' ? value : 2 }), Draw: { schedule() {}, cancel() {} } },
  audibleContextTime, PARTS: ['piano', 'cello', 'violin', 'flute', 'horn'], pieceEvents: () => [], eventsFor: () => [],
  FREE_BPM: 100, FREE_METER: 3, FREE_SCORE: { endBeat: 12, notes: [{ part: 'violin', beat: 7 }, { part: 'piano', beat: 0 }] },
  FREE_GAINS: { piano: 1, cello: 1, violin: 1, flute: 1, horn: 1 },
  articulatedDuration: () => 1, freeVoice: () => ({}), phaseTarget: () => 100,
}
const source = (await readFile(new URL('../src/audio.js', import.meta.url), 'utf8')).replace(/^import .* from .*\r?\n/gm, '')
const names = Object.keys(globalThis.__audioSessionTest).join(',')
const audio = await import('data:text/javascript;base64,' + Buffer.from(`const {${names}} = globalThis.__audioSessionTest;\n${source}\nexport { parts }`).toString('base64'))
const chart = { bpm: 100, meter: 4, study: {}, duration: 10 }
const verifyNewSession = () => {
  assert.ok(audio.songSeconds() <= 0, 'a fresh session must not expose the preceding song time')
  assert.equal(audio.transportBeats(), 0)
  assert.equal(oldTimeReads, 0, 'do not query the previous performance while audio output is behind the new start')
  raw.currentTime += 0.4
  assert.ok(audio.songSeconds() > 0 && audio.songSeconds() < 1)
}
await audio.startLesson({})
assert.ok(scheduled.has('4n'))
audio.setDynamics(1.4)
audio.ensembleResponse(0.48)
assert.equal(audio.currentDynamics(), 1.4)
assert.equal(audio.parts.response.gain.value, 0.48)
audio.releaseFinale(-0.03)
assert.equal(audio.parts.response.gain.value, 0)
assert.equal(audio.parts.response.gain.ramps.at(-1).duration, 0.06)
audio.stopLevel()
await audio.startLevel(chart, {})
assert.equal(audio.parts.response.gain.value, 1)
assert.equal(audio.currentDynamics(), 1)
assert.ok(!scheduled.has('4n'))
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
assert.equal(audio.songSeconds(), 0)
assert.equal(audio.transportBeats(), 0)
await audio.startLevel(chart, {}) // Replay after the previous song has advanced well beyond chart duration.
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
const musicEnd = 10
await audio.startPiece({ bpm: 100, meter: 4, id: 'test', duration: musicEnd, musicEnd }, {})
assert.deepEqual(setPoints.slice(-2), [{ value: 1, time: startAt + musicEnd - 0.04 }, { value: 0, time: startAt + musicEnd }],
  'the final 40 ms fade ends exactly at the written audio boundary')
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
await audio.startFree({})
assert.equal(audio.playFree(['piano']), true)
verifyNewSession()
const run = audio.freeMix()
const startsBeforeMix = transportStarts
transport.ticks = 4 * transport.PPQ
assert.deepEqual(audio.queueFreeSections(['piano'], false), ['piano'])
scheduled.get(`${5 * transport.PPQ}i`)(raw.currentTime)
assert.equal(run.open.size, 0, 'the last player can stop without finishing the performance')
assert.equal(audio.freeMix(), run)
transport.ticks = 7 * transport.PPQ
assert.deepEqual(audio.queueFreeSections(['piano'], true), ['piano'])
assert.deepEqual(audio.queueFreeSections(['piano'], true), [], 'repeated entry is idempotent')
scheduled.get(`${8 * transport.PPQ}i`)(raw.currentTime)
assert.deepEqual([...run.open], ['piano'])
assert.equal(transportStarts, startsBeforeMix, 're-entry never starts a new transport')
assert.equal(transport.ticks, 7 * transport.PPQ, 'section commands do not seek back to the first bar')
audio.setFreeSectionDynamics(['piano'], 'up', 0.2)
assert.equal(run.levels.piano, 1.2)
audio.setFreeSectionDynamics(['piano'], 'down', 0.2)
assert.equal(run.levels.piano, 1)
run.sounding.piano.set('C4', { time: raw.currentTime })
run.pending.set('piano', { open: true, beat: 9 })
const releases = run.voices.piano.releases
assert.deepEqual(audio.queueFreeSections(['piano'], false, true), ['piano'])
assert.equal(run.open.has('piano'), false, 'an explicit stop mutes immediately rather than waiting for the next beat')
assert.equal(run.pending.has('piano'), false, 'stop cancels a previously queued entry')
assert.equal(run.sounding.piano.size, 0)
assert.equal(run.voices.piano.releases, releases + 1, 'stop releases held notes')
assert.equal(audio.freeMix(), run, 'immediate cutoff preserves the score clock')
assert.equal(transportStarts, startsBeforeMix)
assert.deepEqual(audio.queueFreeSections(['piano'], false, true), [], 'repeated stop is harmless')
audio.stopLevel()
await audio.startFree({})
const ensemble = globalThis.__audioSessionTest.PARTS
assert.equal(audio.playFree(ensemble), true)
assert.equal(startOffset, '0i', 'the whole ensemble still starts from the opening')
const fullRun = audio.freeMix()
const survivors = ensemble.filter(part => part !== 'piano')
const untouched = survivors.map(part => ({ part, releases: fullRun.voices[part].releases,
  gate: fullRun.voices[part].connections[0],
  ramps: fullRun.voices[part].connections[0].gain.ramps.length }))
for (const part of ensemble) fullRun.sounding[part].set('held-note', {})
fullRun.pending.set('violin', { open: false, beat: 10 })
assert.deepEqual(audio.queueFreeSections(['piano'], false, true), ['piano'])
assert.deepEqual([...fullRun.open], survivors, 'a local cutoff cannot remove any other open voice')
assert.equal(fullRun.sounding.piano.size, 0)
for (const { part, releases, gate, ramps } of untouched) {
  assert.equal(fullRun.voices[part].releases, releases, `${part} held notes were not released`)
  assert.equal(fullRun.sounding[part].size, 1)
  assert.equal(gate.gain.ramps.length, ramps, `${part} gain was not changed`)
}
assert.deepEqual(fullRun.pending.get('violin'), { open: false, beat: 10 }, 'unrelated queued changes survive a local stop')
assert.deepEqual(audio.queueFreeSections([], false, true), [], 'empty targets never mute the ensemble')
assert.deepEqual([...fullRun.open], survivors)
audio.stopLevel()
await audio.startFree({})
assert.equal(audio.playFree(['violin']), true)
assert.equal(startOffset, `${7 * transport.PPQ}i`, 'a late-entering single voice starts at its first note')
audio.stopLevel()
delete globalThis.__audioSessionTest
console.log('Audio session boundaries: first entry, retry, switching pieces and free mode cannot read the preceding song time')
