import assert from 'node:assert/strict'
import { createPointerPresence } from '../src/camera/pointer-presence.js'
const presence = createPointerPresence()
assert.equal(presence.read('left', 0), null)
for (let i = 0; i < 20; i++) {
  const received = 1 + i * 0.25
  presence.observe({ left: { x: 0.4, y: 0.5, t: received - 0.22 } }, received)
  for (let t = received; t < received + 0.25; t += 1 / 60) {
    assert.equal(presence.read('left', t).tracking, 'tracking', 'slow inference cannot expire a cursor between two valid results')
  }
}
presence.observe({}, 6)
assert.equal(presence.read('left', 6.1).tracking, 'holding')
assert.equal(presence.read('left', 6.1).x, 0.4, 'a dropout never extrapolates position')
for (const t of [6.25, 6.5, 6.75]) presence.observe({}, t)
assert.equal(presence.read('left', 6.8).tracking, 'lost')
assert.equal(presence.read('left', 6.8).x, 0.4, 'loss leaves a stationary marker instead of hiding it')
presence.observe({ left: { x: 0.45, y: 0.55, t: 7 } }, 7.2)
assert.equal(presence.read('left', 7.2).tracking, 'lost', 'a lone recovery blip cannot flash the marker back on')
assert.equal(presence.read('left', 7.2).x, 0.4)
presence.observe({ left: { x: 0.45, y: 0.55, t: 7.1 } }, 7.3)
assert.equal(presence.read('left', 7.3).tracking, 'tracking')
assert.equal(presence.read('left', 10).tracking, 'lost', 'a stalled worker also freezes the marker')
presence.reset()
assert.equal(presence.read('left', 10), null, 'camera off clears the marker')
console.log('Camera presence: delayed results, slow cadence, dropout, frozen loss and reacquisition pass')
