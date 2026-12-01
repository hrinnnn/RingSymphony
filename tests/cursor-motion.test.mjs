import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createCursorMotion } from '../src/ring/cursor-motion.js'
import { createGravity } from '../src/ring/detectors.js'
for (const level of [9.0, 9.3, 9.81, 10.4, 10.8]) {
  for (const up of [[0, 0, 1], [0, -1, 0], [Math.SQRT1_2, 0, Math.SQRT1_2]]) {
    const motion = createCursorMotion()
    let result
    for (let i = 0; i < 4000; i++) {
      const noise = Math.sin(i * 0.7) * 0.025
      result = motion.push(up.map(v => v * (level + noise)), [0.01, -0.015, 0.01], up, 0.005)
      assert.equal(result.vUp, 0, 'a still ring cannot acquire vertical cursor velocity from its own gravity scale')
    }
    for (let i = 0; i < 24; i++) result = motion.push(up.map(v => v * (level + 2)), up.map(v => v * 1.2), up, 0.005)
    assert.ok(result.vUp > 0.18 && result.wYaw > 1, 'a real stroke responds after rest calibration')
    for (let i = 0; i < 80; i++) result = motion.push(up.map(v => v * level), [0, 0, 0], up, 0.005)
    assert.equal(result.vUp, 0, 'returning to rest clears remaining velocity')
    motion.reset()
    result = motion.push(up.map(v => v * level), [0, 0, 0], up, 0.005)
    assert.equal(result.vUp, 0, 'a transport gap cannot retain cursor velocity')
    for (let i = 0; i < 300; i++) result = motion.push(up.map(v => v * (level + 0.9)), [0, 0, 0], up, 0.005)
    assert.equal(result.vUp, 0, 'a changed wrist resting level cannot cause permanent drift')
  }
}
console.log('Cursor rest: per-ring gravity scale, sensor orientation, noise, deliberate movement and rest resets pass')

// Complete physical movements, including braking. A damped velocity estimate goes
// the wrong way near the end even though the hand is still moving in its original direction.
for (const duration of [1, 2]) for (const sign of [1, -1]) for (const yaw of [0, 0.5]) {
  const tracker = createCursorMotion(), dt = 0.005, up = [0, 0, 1], distance = 0.4
  for (let i = 0; i < 200; i++) tracker.push([0, 0, 9.81], [0, 0, 0], up, dt)
  let displacement = 0
  for (let i = 0; i < duration / dt; i++) {
    const t = (i + 0.5) * dt
    const acceleration = sign * distance * Math.PI ** 2 / (2 * duration ** 2) * Math.cos(Math.PI * t / duration)
    const result = tracker.push([0, 0, 9.81 + acceleration], [0, 0, yaw], up, dt)
    assert.ok(result.vUp * sign >= -1e-8, 'decelerating an up/down stroke must not reverse its cursor')
    displacement += result.vUp * dt
  }
  assert.ok(Math.abs(displacement - sign * distance) < 0.01, 'integration retains the whole signed stroke')
  for (let i = 0; i < 100; i++) assert.equal(tracker.push([0, 0, 9.81], [0, 0, 0], up, dt).vUp, 0, 'braking to rest cannot leave a cursor tail')
}
{
  const tracker = createCursorMotion(), dt = 0.005, up = [0, 0, 1], duration = 1.6, omega = 2 * Math.PI / duration
  for (let i = 0; i < 200; i++) tracker.push([0, 0, 9.81], [0, 0, 0], up, dt)
  let x = 0, y = 0
  for (let i = 0; i < duration / dt; i++) {
    const phase = omega * (i + 0.5) * dt
    const result = tracker.push([0, 0, 9.81 + 0.13 * omega ** 2 * Math.cos(phase)], [0, 0, 0.35 * omega * Math.cos(phase)], up, dt)
    x += result.wYaw * dt; y += result.vUp * dt
  }
  assert.ok(Math.abs(x) < 1e-6 && Math.abs(y) < 0.002, 'a complete closed circle returns in both axes')
}
console.log('Cursor trajectories: complete up/down strokes, braking, stops and a closed loop pass')

{
  const tracker = createCursorMotion(), dt = 0.005, up = [0, 0, 1]
  for (let i = 0; i < 200; i++) tracker.push([0, 0, 9.81], [0, 0, 0], up, dt)
  for (let i = 0; i < 1000; i++) {
    // A sideways swing plus a slightly inaccurate gravity estimate used to start
    // a negative vertical integral, even though the norm stays near resting g.
    const phase = i * dt * Math.PI * 2
    const tilted = [Math.sin(0.12), 0, Math.cos(0.12)]
    const result = tracker.push([0, 0, 9.81 + 0.1 * Math.sin(phase)], [0, 0, Math.cos(phase)], tilted, dt)
    assert.equal(result.vUp, 0, 'sideways swings and subthreshold scatter cannot open vertical integration')
    assert.ok(Math.abs(result.wYaw - Math.cos(phase) * tilted[2]) < 1e-8, 'vertical gating preserves horizontal response')
  }
  for (let i = 0; i < 24; i++) tracker.push([0, 0, 11.81], [0, 0, 1], up, dt)
  let result
  for (let i = 0; i < 60; i++) result = tracker.push([0, 0, 9.81], [0, 0, 1], up, dt)
  assert.equal(result.vUp, 0, 'vertical velocity stops within 300 ms even while horizontal rotation continues')
  assert.equal(result.wYaw, 1, 'stopping vertical velocity must not freeze horizontal movement')
  for (let i = 0; i < 1000; i++) {
    result = tracker.push([0, 0, 9.81 + 0.08 * Math.sin(i)], [0, 0, 1], up, dt)
    assert.equal(result.vUp, 0, 'small waves after a stroke cannot restart its drift')
  }
  for (let i = 0; i < 3; i++) {
    assert.equal(tracker.push([0, 0, 11.81], [0, 0, 1], up, dt).vUp, 0, 'a 15 ms spike cannot start a vertical stroke')
  }
  tracker.push([0, 0, 9.81], [0, 0, 1], up, dt)
  assert.equal(tracker.push([0, 0, 40], [0, 0, 1], up, dt).vUp, 0, 'an impact cannot leave an integrated cursor velocity')
  for (let i = 0; i < 20; i++) {
    assert.equal(tracker.push([0, 0, 7.81], [0, 0, 1], up, dt).vUp, 0, 'the negative ringing after a rejected impact must also be rejected')
  }
  for (let i = 0; i < 80; i++) tracker.push([0, 0, 9.81], [0, 0, 1], up, dt)
  for (let i = 0; i < 24; i++) result = tracker.push([0, 0, 11.81], [0, 0, 1], up, dt)
  assert.ok(result.vUp > 0.18, 'a new deliberate stroke resumes after the impact has settled')
}
console.log('Cursor axis gating: horizontal motion, small waves, spikes and independent vertical stops pass')

{
  const { windows } = JSON.parse(await readFile(new URL('./fixtures/cursor-quiet.json', import.meta.url), 'utf8'))
  for (const frames of windows) {
    const mean = [0, 1, 2, 3, 4, 5].map(axis => frames.reduce((s, row) => s + row[axis + 1], 0) / frames.length)
    const tracker = createCursorMotion(), gravity = createGravity(), dt = 0.005
    const acc = mean.slice(0, 3), bias = mean.slice(3)
    for (let i = 0; i < 200; i++) tracker.push(acc, [0, 0, 0], gravity.update(acc, [0, 0, 0], dt), dt)
    for (const [step, ...values] of frames) {
      const acc = values.slice(0, 3), gyr = values.slice(3).map((v, i) => v - bias[i])
      const result = tracker.push(acc, gyr, gravity.update(acc, gyr, step), step)
      assert.equal(result.vUp, 0, 'recorded quiet sensor scatter must not start a vertical cursor stroke')
    }
  }
}
console.log('Cursor real-data replay: both steady capture windows produce zero vertical cursor motion')

{
  const tracker = createCursorMotion(), up = [0, 0, 1], dt = 0.005
  let seed = 13
  const noise = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5 }
  let position = 0
  for (let i = 0; i < 6200; i++) {
    const result = tracker.push([noise() * 0.08, noise() * 0.08, 10.4 + noise() * 0.3],
      [noise() * 0.12, noise() * 0.12, noise() * 0.12], up, dt, i >= 200)
    if (i >= 200) position += result.vUp * dt
  }
  assert.ok(Math.abs(position * 1.1 * 800) < 3, 'normal sensor scatter cannot create sustained vertical drift while holding still')
  for (let i = 0; i < 500; i++) {
    const result = tracker.push([0, 0, 11.5], [0, 0, 3], up, dt, false)
    assert.equal(result.vUp, 0, 'an inactive cursor never integrates acceleration')
    assert.equal(result.wYaw, 0)
  }
}
