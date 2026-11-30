import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { audibleContextTime } from '../src/audio-clock.js'

const param = () => ({ value: 0, cancelScheduledValues() {}, linearRampTo() {}, rampTo() {},
  getValueAtTime() { return this.value } })
class Instrument {
  gain = param(); volume = param(); loaded = true
  constructor(options) { if (options?.onload) queueMicrotask(options.onload) }
  connect() { return this } toDestination() { return this } disconnect() { return this }
  releaseAll() {} getValue() { return 0 }
}
let startAt = 0, oldTimeReads = 0
const raw = { currentTime: 100, baseLatency: 0.02, outputLatency: 0.03 }
const transport = { PPQ: 192, bpm: { ...param(), linearRampToValueAtTime() {} },
  stop() {}, cancel() {}, schedule() {}, scheduleOnce() {}, start(at) { startAt = at },
  getSecondsAtTime(at) { if (at < startAt) { oldTimeReads++; return 999 } return at - startAt },
  getTicksAtTime(at) { if (at < startAt) { oldTimeReads++; return 999 * 192 } return (at - startAt) * 192 },
}
globalThis.__audioSessionTest = {
  Tone: { start: async () => {}, getContext: () => ({ rawContext: raw }), now: () => raw.currentTime + 0.1,
    immediate: () => raw.currentTime, Transport: transport, Reverb: Instrument, Gain: Instrument,
    Synth: Instrument, PolySynth: Instrument, MembraneSynth: Instrument, Meter: Instrument, Sampler: Instrument,
    Time: value => ({ toSeconds: () => typeof value === 'number' ? value : 2 }), Draw: { schedule() {} } },
  audibleContextTime, PARTS: ['piano', 'cello', 'violin', 'flute', 'horn'], pieceEvents: () => [], eventsFor: () => [],
  FREE_BPM: 100, FREE_METER: 3, FREE_SCORE: { endBeat: 3, notes: [] }, FREE_GAINS: { piano: 1 },
  articulatedDuration: () => 1, freeVoice: () => ({}), phaseTarget: () => 100,
}
const source = (await readFile(new URL('../src/audio.js', import.meta.url), 'utf8')).replace(/^import .* from .*\r?\n/gm, '')
const names = Object.keys(globalThis.__audioSessionTest).join(',')
const audio = await import('data:text/javascript;base64,' + Buffer.from(`const {${names}} = globalThis.__audioSessionTest;\n${source}`).toString('base64'))
const chart = { bpm: 100, meter: 4, study: {}, duration: 10 }
const verifyNewSession = () => {
  assert.ok(audio.songSeconds() <= 0, 'a fresh session must not expose the preceding song time')
  assert.equal(audio.transportBeats(), 0)
  assert.equal(oldTimeReads, 0, 'do not query the previous performance while audio output is behind the new start')
  raw.currentTime += 0.4
  assert.ok(audio.songSeconds() > 0 && audio.songSeconds() < 1)
}
await audio.startLevel(chart, {})
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
assert.equal(audio.songSeconds(), 0)
assert.equal(audio.transportBeats(), 0)
await audio.startLevel(chart, {}) // Replay after the previous song has advanced well beyond chart duration.
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
await audio.startPiece({ bpm: 100, meter: 4, id: 'test', duration: 10 }, {})
verifyNewSession()
raw.currentTime += 60
audio.stopLevel()
await audio.startFree({})
assert.equal(audio.playFree(['piano']), true)
verifyNewSession()
audio.stopLevel()
delete globalThis.__audioSessionTest
console.log('Audio session boundaries: first entry, retry, switching pieces and free mode cannot read the preceding song time')
