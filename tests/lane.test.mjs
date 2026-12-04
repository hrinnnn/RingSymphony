import assert from "node:assert/strict"
import { beatFlight, beatLanding, createLane, laneLayout } from "../src/lane.js"
import { QUALITY } from "../src/settings.js"

globalThis.window = { devicePixelRatio: 1 }

// Animated judgement textures must get cheaper along with the stage, including
// after resize and returning from a hidden game screen.
{
  let width = 1600, height = 950
  const canvas = { getContext: () => ({}), getBoundingClientRect: () => ({ width, height }) }
  const lane = createLane(canvas)
  globalThis.window.devicePixelRatio = 1.5
  for (const preset of [QUALITY.balanced, QUALITY.performance]) {
    lane.setQuality(preset.cap, preset.maxPixels)
    assert.ok(canvas.width * canvas.height <= preset.maxPixels, 'effects respect the preset budget')
  }
  width = 3840; height = 2160; lane.resize()
  assert.ok(canvas.width * canvas.height <= QUALITY.performance.maxPixels, 'large effects stay within budget')
  width = 0; height = 0
  lane.setQuality(QUALITY.high.cap, QUALITY.high.maxPixels)
  width = 1600; height = 950; lane.resize()
  assert.equal(canvas.width, 2400, 'visible effects restore high quality after a hidden resize')
  assert.equal(canvas.height, 1425)
  globalThis.window.devicePixelRatio = 1
}

function render(width, height, cues, now = 0, results = []) {
  const calls = []
  const g = new Proxy({}, {
    get(target, key) {
      if (key === "createLinearGradient") return () => ({ addColorStop() {} })
      if (!(key in target)) target[key] = (...args) => calls.push([key, ...args])
      return target[key]
    },
  })
  const canvas = { getContext: () => g, getBoundingClientRect: () => ({ width, height }) }
  const lane = createLane(canvas)
  lane.resize()
  for (const [cue, grade] of results) lane.hit(cue, grade)
  lane.update(now, { beat: 1 }, cues)
  return calls
}

const far = beatFlight("right", 3, 3)
const near = beatFlight("right", 0, 3)
assert.ok(Math.abs(far.z) > Math.abs(near.z) + 2, "a beat starts deep in the hall")
assert.ok(near.scale > far.scale * 2, "it grows as it flies toward the line")
const projectedX = (point) => point.x / -point.z
for (const hand of ["left", "right"]) {
  const steps = [3, 2, 1, 0].map(remain => {
    const { x, y, z } = beatFlight(hand, remain, 3)
    return [x / -z, y / -z]
  })
  for (const axis of [0, 1]) {
    const velocity = steps[1][axis] - steps[0][axis]
    for (let i = 2; i < steps.length; i++) {
      assert.ok(Math.abs(steps[i][axis] - steps[i - 1][axis] - velocity) < 1e-8, 'screen velocity stays constant through landing')
    }
  }
}
assert.ok(projectedX(far) > 0.07 && projectedX(far) < projectedX(near), "the right arrow has its own track from the far end")
const left = beatFlight("left", 0, 3)
assert.ok(left.x < -0.4 && near.x > 0.4, "left and right land on opposite sides of the line")
assert.deepEqual(beatFlight("right", 1.2, 3), beatFlight("right", 1.2, 3))
for (const direction of ["up", "down", "left", "right"]) {
  assert.ok(direction)
  assert.ok(projectedX(beatFlight("right", 2.4, 3)) < projectedX(near), "an approaching beat moves toward the right end of its track")
}

const layout = laneLayout(1200, 800)
assert.ok(layout.left.target.x < layout.right.target.x, "left mark stays left of the right mark")
assert.ok(laneLayout(375, 667).left.target.x < laneLayout(375, 667).right.target.x, "left mark stays left on a narrow screen")

for (const cue of [
  { hand: "right", kind: "beat", direction: "down", time: 1.5 },
  { hand: "left", kind: "dynamics", direction: "up", time: 0.6 },
  { hand: "left", kind: "cue", part: "violin", time: 0.6 },
  { hand: "both", kind: "cut", time: 0.6 },
]) {
  const calls = render(1200, 800, [cue])
  assert.equal(calls.filter(([name]) => name === "fillText").length, 0, "the lane does not label the cue")
  assert.equal(calls.filter(([name]) => name === "closePath").length, 0, "beat arrows are not drawn flat on the page")
}

const struck = { hand: "right", kind: "beat", direction: "down", time: 2 }
const point = { kind: 'cue', hand: 'left', time: 2, part: 'violin' }
const players = [{ part: 'violin', x: 300, y: 270 }, { part: 'violin', x: 360, y: 290 }, { part: 'flute', x: 640, y: 280 }]
for (const grade of ['perfect', 'good']) {
  const label = render(1200, 800, players, 2, [[point, grade]]).find(([name]) => name === 'fillText')
  assert.deepEqual(label, ['fillText', grade.toUpperCase(), 330, 222], 'point feedback anchors above the target group')
}
assert.ok(!render(1200, 800, players, 2, [[point, 'miss']]).some(([name]) => name === 'fillText'))
for (const [direction, grade, label] of [['up', 'perfect', '渐强 · PERFECT'], ['down', 'good', '渐弱 · GOOD'], ['down', 'miss', '渐弱 · MISS']]) {
  const swell = { kind: 'dynamics', hand: 'both', time: 2, parts: 'all', direction }
  assert.ok(render(1200, 800, players, 2, [[swell, grade]]).some(([name, value]) => name === 'fillText' && value === label))
}
assert.ok(!render(1200, 800, [struck], 1.9, [[struck, "perfect"]]).some(([name]) => name === "arc"),
  "an early hit waits for the arrow to land")
for (const [hand, grade, time] of [["right", "perfect", 2], ["left", "miss", 2.5]]) {
  const calls = render(1200, 800, [], time, [[{ ...struck, hand }, grade]])
  const { x, y } = beatLanding(hand, 1200, 800)
  assert.deepEqual(calls.find(([name]) => name === "arc").slice(1, 3), [x, y])
  assert.ok(calls.some(([name, label]) => name === "fillText" && label === grade.toUpperCase()))
}

console.log("Lane: depth flight, opposite hands, and a quiet page pass")

// Idle effects must not clear and upload a full-resolution canvas every display frame.
{
  let clears = 0
  const g = new Proxy({}, { get: (target, key) => key === 'clearRect' ? () => clears++ :
    (target[key] ?? (() => {})), set: (target, key, value) => { target[key] = value; return true } })
  const canvas = { getContext: () => g, getBoundingClientRect: () => ({ width: 1200, height: 800 }) }
  const lane = createLane(canvas)
  lane.resize()
  lane.update(0, { beat: 1 })
  const revision = canvas.laneRevision
  for (let i = 0; i < 100; i++) lane.update(i / 60, { beat: 1 })
  assert.equal(clears, 1, 'idle effects clear once')
  assert.equal(canvas.laneRevision, revision, 'unchanged pixels do not request another GPU upload')
  lane.hit({ hand: 'right', kind: 'beat', time: 2 }, 'perfect', 0)
  lane.update(2, { beat: 1 })
  assert.ok(canvas.laneRevision > revision, 'a new judgement still redraws immediately')
  lane.reset()
  lane.update(2, { beat: 1 })
  const afterReset = canvas.laneRevision
  lane.update(3, { beat: 1 })
  assert.equal(canvas.laneRevision, afterReset, 'reset clears the last effect once')
  lane.resize()
  lane.update(3, { beat: 1 })
  assert.ok(canvas.laneRevision > afterReset, 'resize invalidates the texture')
}
