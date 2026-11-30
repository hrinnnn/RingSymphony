import assert from 'node:assert/strict'
import { createFrameBudget } from '../src/camera/frame-budget.js'

const budget = createFrameBudget()
assert.equal(budget.take(0, 0), true)
budget.finish(0.005)
assert.equal(budget.take(0, 0.04), false, 'a duplicate camera frame is not inferred again')
assert.equal(budget.take(0.016, 0.016), false, '60 fps input cannot run inference at 60 fps')
assert.equal(budget.take(0.033, 0.033), true)
budget.finish(0.005)
assert.equal(budget.take(0.066, 0.066), true, 'normal 30 fps input is retained')
const slow = createFrameBudget()
assert.equal(slow.take(0, 0), true)
slow.finish(0.04)
assert.equal(slow.take(0.033, 0.033), false)
assert.equal(slow.take(0.066, 0.066), false)
assert.equal(slow.take(0.1, 0.1), true, 'slow inference leaves time for rendering instead of saturating the page')
assert.equal(createFrameBudget().take(0, 0), true, 'a restarted stream gets a fresh budget')
console.log('Camera frame budget: duplicate frames, camera rate and slow inference backoff pass')
