import assert from "node:assert/strict"
import { createLesson } from "../src/lesson.js"
import { intents, studyPlan, pairedTasks, interviewQuestions, nextParticipant, planFor } from "../tools/study-plan.js"

assert.equal(nextParticipant([]), "P001")
assert.equal(nextParticipant(["P004", "p09", "abc"]), "P010")
const resumed = { ...studyPlan(), task: "right", studyId: "old" }
assert.deepEqual(planFor("full", resumed), resumed)
assert.equal(planFor("paired", resumed).task, "explore")
assert.equal(planFor("paired", { tasks: pairedTasks, task: "post" }).task, "post")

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
  if (key === "beat") {
    assert.equal(state.flight.cues[0].direction, "down")
    assert.equal(state.flight.cues[0].time - state.flight.now, 1.5)
  } else assert.equal(state.flight, null)
  assert.equal(state.direction, null)
  assert.equal(state.canAdvance, false)
  assert.doesNotMatch(state.title + state.message, /左手|右手|手掌|握拳|前指|画圈|抬掌|压掌|按键/)
  time += 2250
  tour.frame()
  if (key === "beat") assert.equal(state.flight.pulse, 1)
  assert.deepEqual(playing.at(-1), [key, "apply"])
  assert.equal(state.canAdvance, false)
  time += 1250
  tour.frame()
  assert.equal(state.canAdvance, true)
  tour.next()
}
assert.equal(poses.length, 0)
assert.equal(result.length, 6)
assert.deepEqual(pairedTasks, ["explore", "pre", "rehearsal", "post", "interview"])
assert.equal(new Set(interviewQuestions.map(([id]) => id)).size, interviewQuestions.length)
const windows = []
const effects = []
const explore = createLesson({ tour: true, now: () => time, live: () => true, play: (...args) => effects.push(args), pose: assert.fail,
  show: model => { state = model }, sample: (action, trial) => windows.push({ action, trial, time }),
  finish: records => { result = records } })
for (const goal of intents) {
  time += 2250
  explore.frame()
  time += 1250
  explore.frame()
  explore.next()
  for (const repetition of [1,2]) {
    time += 1800
    explore.frame()
    assert.equal(state.phase, "act")
    assert.equal(state.title, goal)
    assert.equal(windows.at(-1).trial.repetition, repetition)
    const trial = windows.at(-1).trial
    assert.deepEqual(effects.at(-1), [trial.effect, "reset"])
    assert.equal(state.received, false)
    assert.equal(state.progress, 0)
    explore.repeat()
    explore.next()
    time += 2300
    explore.frame()
    assert.equal(windows.at(-1).action, "effect")
    assert.deepEqual(effects.at(-1), [trial.effect, "apply"])
    const calls = effects.length
    explore.acknowledge(trial.number - 1)
    explore.frame()
    assert.equal(state.received, false)
    explore.acknowledge(trial.number)
    time += 1200
    explore.frame()
    assert.equal(state.received, true)
    assert.equal(effects.length, calls)
    if (trial.effect === "up") assert.ok(state.lift > 0.8)
    if (trial.effect === "down") assert.ok(state.lift < 0.2)
    time += 500
    explore.frame()
    assert.equal(windows.at(-1).action, "end")
    assert.equal(windows.at(-3).action, "start")
    assert.equal(windows.at(-1).time - windows.at(-3).time, 4000)
  }
}
assert.equal(windows.length, 36)
assert.equal(windows.filter(row => row.action === "effect").length, 12)
assert.ok(!effects.some(([, action]) => action === "silence"))
time = 0
const practice = open(false)
function step(ms) { time += ms; practice.frame() }
step(0)
assert.equal(poses.length, 0)
step(1500)
assert.deepEqual(poses.at(-1), ["beat", "down", "right"])
step(750)
assert.deepEqual(poses.at(-1), ["beat", "right", "right"])
step(350)
assert.equal(practice.expected(), "beat")
practice.accept({ type: "beat", hand: "right", dir: "down" })
step(1150)
assert.match(state.message, /早了/)
practice.accept({ type: "beat", hand: "right", dir: "up" })
step(500)
assert.match(state.message, /方向不同/)
practice.accept({ type: "beat", hand: "right", dir: "down" })
step(0)
assert.match(state.message, /晚了/)
practice.repeat()
step(3200)
step(1200)
practice.accept({ type: "beat", hand: "right", dir: "down", age: 0.4 })
step(0)
assert.equal(state.flight.cues[0].direction, "right")
step(1100)
practice.accept({ type: "beat", hand: "right", dir: "right" })
step(0)
assert.equal(state.phase, "success")
for (const [type, dir, hand = "left"] of [["strike"], ["circle"], ["palm", "up", "right"], ["palm", "down"], ["fist", null, "right"]]) {
  step(1700)
  step(400)
  const before = state.lift
  step(1350)
  if (type === "palm") {
    assert.ok(dir === "up" ? state.lift > before + 0.8 : state.lift < before - 0.8)
    assert.deepEqual(playing.at(-1), [dir, "apply"])
  }
  step(560)
  assert.equal(state.phase, "try")
  practice.accept({ type, dir, hand: hand === "left" ? "right" : "left" })
  step(0)
  assert.equal(state.phase, "try")
  practice.accept({ type, dir, hand })
  step(0)
  assert.equal(state.phase, "success")
}
step(1700)
assert.equal(result.length, 6)
assert.ok(result.every(t => !t.skipped))
assert.equal(result[0].failures, 3)
assert.equal(result[0].replays, 1)
const retry = open(false)
time += 6501
retry.frame()
retry.next()
retry.next()
assert.deepEqual(retry.trials.map(row => row.skipped), [true])
console.log("Effect tour before elicitation, interactive practice, replay and skip pass")
