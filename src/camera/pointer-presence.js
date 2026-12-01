// Visibility uses completed-result arrival times; gesture judging uses capture times.
// Once acquired, a cursor stays visible. Lost tracking freezes and dims it instead of blinking.
export function createPointerPresence() {
  let hands = {}, lastResult = null, interval = 1 / 24
  return {
    reset() { hands = {}; lastResult = null; interval = 1 / 24 },
    observe(frames, receivedAt) {
      if (lastResult !== null && receivedAt > lastResult) {
        interval += (Math.min(1, receivedAt - lastResult) - interval) * 0.3
      }
      lastResult = receivedAt
      for (const hand of ['left', 'right']) {
        const frame = frames[hand]
        if (frame) {
          const previous = hands[hand]
          const validRun = previous && !previous.missed ? previous.validRun + 1 : 1
          const lost = Boolean(previous?.lost && validRun < 2)
          hands[hand] = { frame: lost ? previous.frame : frame, seenAt: receivedAt, missed: 0,
            resultAt: receivedAt, validRun, lost }
        } else if (hands[hand]) {
          hands[hand].missed++; hands[hand].resultAt = receivedAt; hands[hand].validRun = 0
        }
      }
    },
    read(hand, now) {
      const state = hands[hand]
      if (!state) return null
      const missingLimit = Math.max(0.5, Math.min(1.5, interval * 3))
      const stalled = now - state.resultAt > Math.max(1.2, interval * 4)
      const lost = stalled || (state.missed >= 2 && now - state.seenAt > missingLimit)
      if (lost && !state.lost) { state.lost = true; state.validRun = 0 }
      return { ...state.frame, tracking: state.lost ? 'lost' : state.missed ? 'holding' : 'tracking' }
    },
  }
}
