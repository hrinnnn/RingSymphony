// Read-only local IMU capture for reproducing cursor issues, without commanding the rings.
import { WebSocket } from 'ws'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
const output = resolve(process.argv[2] || '../output/cursor-diagnostic.json')
const duration = Number(process.argv[3] || 20)
const messages = [], started = Date.now()
const socket = new WebSocket('ws://localhost:8787')
await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
socket.on('message', raw => {
  for (const line of String(raw).split('\n')) try {
    const message = JSON.parse(line)
    if (['imu', 'status', 'button', 'bridge'].includes(message.type)) messages.push({ arrival: (Date.now() - started) / 1000, message })
  } catch {}
})
console.log('Capturing local ring data for ' + duration + ' seconds')
await new Promise(resolve => setTimeout(resolve, duration * 1000))
socket.close()
await mkdir(dirname(output), { recursive: true })
await writeFile(output, JSON.stringify({ startedAt: new Date(started).toISOString(), duration, messages }))
console.log(JSON.stringify({ output, messages: messages.length, imu: messages.filter(row => row.message.type === 'imu').length }))
