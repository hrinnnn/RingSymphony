import assert from 'node:assert/strict'
import { audibleContextTime } from '../src/audio-clock.js'

const raw = { currentTime: 10, state: 'running', baseLatency: 0.02, outputLatency: 0.08 }
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-8, `${value} != ${expected}`)
close(audibleContextTime(raw, 1000), 9.9)
close(audibleContextTime({ ...raw, outputLatency: undefined }, 1000), 9.98)
close(audibleContextTime({ ...raw, baseLatency: NaN, outputLatency: -1 }, 1000), 10)
const timestamped = { ...raw, getOutputTimestamp: () => ({ contextTime: 9.8, performanceTime: 980 }) }
close(audibleContextTime(timestamped, 1000), 9.82)
close(audibleContextTime({ ...timestamped, state: 'suspended' }, 1000), 9.8)
close(audibleContextTime(timestamped, 1300), 10) // Never extrapolate beyond rendered audio.
close(audibleContextTime(timestamped, 2500), 9.9) // Stale output timestamps fall back to both latency stages.
close(audibleContextTime({ ...raw, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }, 1000), 9.9)
close(audibleContextTime({ ...raw, getOutputTimestamp() { throw Error('unavailable') } }, 1000), 9.9)
close(audibleContextTime({ ...raw, currentTime: 0.01 }, 1000), 0)
console.log('Audible clock: output timestamps, both latency stages, suspension, stale timestamps and startup pass')
