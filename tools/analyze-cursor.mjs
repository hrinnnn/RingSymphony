import { readFile, writeFile } from 'node:fs/promises'
import { createRingInput } from '../src/ring/input.js'
const path = process.argv[2] || '../output/cursor-diagnostic.json'
const capture = JSON.parse(await readFile(path, 'utf8'))
const addresses = [...new Set(capture.messages.filter(r => r.message.type === 'imu').map(r => r.message.address))]
let now = 1000, arrival = 0
const motions = []
const input = createRingInput({ now: () => now, WebSocketImpl: null,
  boundHands: { left: addresses[0], right: addresses[1] }, motionActive: () => true,
  onMotion: motion => motions.push({ ...motion, arrival }) })
input.feed({ type: 'status', rings: addresses.map(address => ({ address, connected: true })) })
for (const row of capture.messages) {
  now = 1000 + row.arrival; arrival = row.arrival
  if (row.message.type === 'imu') input.feed(row.message)
}
const summary = ['left', 'right'].map((hand, index) => ({ ring: index + 1,
  gyroBias: input.snapshot().rings.find(r => r.address === addresses[index])?.gyroBias,
  bins: Array.from({ length: capture.duration }, (_, sec) => {
    const points = motions.filter(m => m.hand === hand && m.arrival >= sec && m.arrival < sec + 1)
    return { sec, n: points.length, stopped: points.filter(m => m.stationary).length,
      dy: +points.reduce((sum, m) => sum - m.vUp * m.dt * 880, 0).toFixed(2),
      maxV: +Math.max(0, ...points.map(m => Math.abs(m.vUp))).toFixed(3) }
  }),
}))
console.log(JSON.stringify(summary))
if (process.argv[3]) await writeFile(process.argv[3], JSON.stringify({ summary, motions }))
