import assert from "node:assert/strict"
import { createLesson } from "../src/lesson.js"
import { intents, studyPlan } from "../tools/study-plan.js"

for (const value of [0, 0.27, 0.99]) {
  const { prompts, tasks } = studyPlan(() => value)
  assert.deepEqual(tasks.slice(0, 4), ["tour", "intents", "reflection", "rehearsal"])
  assert.deepEqual(tasks.slice(4, 6).sort(), ["rhythm", "right"])
  const first = prompts.slice(0, 6), second = prompts.slice(6)
  assert.notEqual(first.at(-1), second[0])
  assert.notDeepEqual(first, second)
  for (const round of [first, second]) assert.deepEqual(new Set(round), new Set(intents))
}

let time = 0, state, result
const playing = [], poses = []
const open = tour => createLesson({ tour, now: () => time, live: () => true,
  play: (...args) => playing.push(args), pose: (...args) => poses.push(args),
  finish: records => { result = records }, show: model => { state = model } })
const tour = open(true)
for (const key of ["beat", "point", "up", "down", "select", "cut"]) {
  tour.next()
  tour.frame()
  assert.equal(state.key, key)
  assert.equal(state.direction, null)
  assert.equal(state.canAdvance, false)
  assert.doesNotMatch(state.title + state.message, /左手|右手|手掌|握拳|前指|画圈|抬掌|压掌|按键/)
  time += 2250
  tour.frame()
  assert.deepEqual(playing.at(-1), [key, "apply"])
  assert.equal(state.canAdvance, false)
  time += 1250
  tour.frame()
  assert.equal(state.canAdvance, true)
  tour.next()
}
assert.equal(poses.length, 0)
assert.equal(result.length, 6)
const practice = open(false)
function step(ms) { time += ms; practice.frame() }
step(0)
assert.deepEqual(poses.at(-1), ["beat", "down"])
step(1150)
assert.deepEqual(poses.at(-1), ["beat", "right"])
step(1150)
assert.equal(practice.expected(), "beat")
practice.accept({ type: "beat", hand: "right", dir: "down", age: 0.1 })
practice.accept({ type: "beat", hand: "right", dir: "up" })
step(500)
assert.match(state.message, /方向不同/)
practice.repeat()
step(2400)
practice.accept({ type: "beat", hand: "right", dir: "down" })
step(500)
practice.accept({ type: "beat", hand: "right", dir: "right" })
step(0)
assert.equal(state.phase, "success")
for (const [type, dir, hand = "left"] of [["strike"], ["palm", "up"], ["palm", "down"], ["fist", null, "right"]]) {
  step(1700)
  step(2310)
  assert.equal(state.phase, "try")
  practice.accept({ type, dir, hand: hand === "left" ? "right" : "left" })
  step(0)
  assert.equal(state.phase, "try")
  practice.accept({ type, dir, hand })
  step(0)
  assert.equal(state.phase, "success")
}
step(1700)
assert.equal(result.length, 5)
assert.ok(result.every(t => !t.skipped))
assert.equal(result[0].failures, 1)
assert.equal(result[0].replays, 1)
const retry = open(false)
time += 6501
retry.frame()
retry.next()
retry.next()
assert.deepEqual(retry.trials.map(row => row.skipped), [true])
console.log("Effect tour before elicitation, interactive practice, replay and skip pass")
