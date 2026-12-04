// Real WebSocket consumer for test_ble_bridge.py; no Studio or physical BLE device.
import { WebSocket } from 'ws'
import { createRingInput } from '../../src/ring/input.js'

const actions = [], hands = []
const timeout = setTimeout(() => { input.close(); process.exitCode = 1 }, 6000)
const input = createRingInput({ url: process.argv[2], WebSocketImpl: WebSocket,
  storage: null, boundHands: { right: process.argv[3] || 'A' }, onEvent(event) {
    if (event.type !== 'button') return
    actions.push(event.action); hands.push(event.hand)
    if (actions.length === 5) {
      const { source, studio } = input.snapshot().link
      console.log(JSON.stringify({ actions, hands, source, studio, live: input.live('right') }))
      clearTimeout(timeout)
      input.close()
    }
  } })
input.connect()
