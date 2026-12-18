import assert from "node:assert/strict"
import { tempoPlan, summarizeTempo, startTempoStudy } from "../tools/tempo-study.js"

const plan = tempoPlan()
assert.deepEqual(plan.map(s => s.bpm), [80,100,120,140,120,100,80])
assert.ok(Math.abs(plan.at(-1).end - 70) < 1)
const rows = Array.from({length: 21}, (_, i) => ({testSec: i/10, bpm: 80, musicBpm: i < 5 ? 60 : 80}))
const [first, empty] = summarizeTempo(rows, plan)
assert.equal(first.settledSec, 0.5)
assert.equal(first.musicMae, 100/21)
assert.equal(empty.meanMusic, null)
assert.equal(summarizeTempo([rows[5],rows[20]], plan)[0].settledSec, null)
assert.equal(summarizeTempo([{ testSec: 1, musicBpm: null }], plan)[0].musicMae, null)

globalThis.document = { createElement: () => ({ style: {}, remove() {} }), body: { append() {} } }
for (const complete of [true, false]) {
  const clicks = []
  let disconnected = false, time = 0
  const ctx = {
    currentTime: 0,
    createGain: () => ({ connect() {}, disconnect() { disconnected = true },
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
    createOscillator: () => ({ frequency: {}, connect: g => g, start: t => clicks.push(t), stop() {} }),
  }
  const free = { samples: [] }
  const lights = []
  const trial = startTempoStudy(ctx, () => ({ time, musicBpm: null }), free, {
    show: (_, beat) => lights.push(Math.floor(beat) % 4), remove() {},
  })
  for (const at of clicks) {
    time = at + 0.01
    trial.update()
  }
  assert.deepEqual(lights, clicks.map((_, i) => i % 4))
  time = 0
  assert.equal(clicks.length, 4 + plan.reduce((n,s) => n + s.beats, 0))
  assert.equal(trial.read().targetBpm, null)
  for (const segment of plan) {
    time = clicks[4] + segment.start + 0.01
    assert.equal(trial.read().targetBpm, segment.bpm)
    if (!complete) break
  }
  if (complete) time += 11
  assert.equal(trial.update(), complete)
  trial.stop(complete)
  assert.equal(free.tempo.complete, complete)
  assert.ok(disconnected)
}
console.log("Tempo study timing, partial sessions, missing playback and stable intervals passed")
