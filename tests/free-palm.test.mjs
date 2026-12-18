import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { createRingInput } from "../src/ring/input.js"
import { createFreePalm } from "../src/ring/free-palm.js"

const folder = new URL("../recordings/captures-2026-11-27/groups/", import.meta.url)
function replay(name, free) {
  const file = readdirSync(folder).find(f => f.endsWith("-" + name + ".json"))
  const group = JSON.parse(readFileSync(new URL(file, folder)))
  const hand = group.performingHand
  const stream = group.streams[hand]
  const address = stream.device
  const palms = [], beats = []
  let now = 1
  const input = createRingInput({
    now: () => now, WebSocketImpl: null, storage: null, boundHands: { [hand]: address },
    freePalmActive: () => free,
    onEvent(e) {
      if (e.type === "beat") beats.push(e.t)
      if (e.type === "palm" && !e.suppressVolume) palms.push({ dir: e.dir, at: (now - 1 - e.age) * 1000 })
    },
  })
  input.feed({ type: "status", rings: [{ address, connected: true }] })
  for (let i = 0; i < stream.samples; i++) {
    now = 1 + stream.receivedMs[i] / 1000
    input.feed({ type: "imu", address, timestamp: stream.t[i], sequence: stream.sequence[i],
      acc: stream.acc[i], gyr: stream.gyr[i] })
  }
  return { palms, beats, trials: group.trials }
}
for (const name of ["palm-up", "palm-down", "beat-natural"]) {
  const { palms, beats, trials } = replay(name, true)
  assert.deepEqual(beats, replay(name, false).beats)
  if (name === "beat-natural") assert.equal(palms.length, 0)
  else for (const trial of trials) {
    assert.ok(palms.some(p => p.dir === name.slice(5) && p.at >= trial.shownAtMs && p.at <= trial.endedAtMs))
  }
}
for (const sign of [1, -1]) {
  const push = createFreePalm()
  const results = []
  for (let i = 0; i < 220; i++) {
    const a = sign * (i < 40 ? 8 : i < 80 ? -8 : 0)
    const result = push({ t: i / 200, acc: [0, 9.81 + a, 0], gyr: [0, 0, 0], up: [0, 1, 0] })
    if (result) results.push(result.dir)
  }
  assert.deepEqual(results, [sign > 0 ? "up" : "down"])
}
console.log("Free palms: isolated gestures, beat suppression and settled motion pass")
