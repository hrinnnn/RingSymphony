import { createRingInput } from "./input.js"
import { createRingPanel } from "./panel.js"
import { createPowerPolicy } from "./power.js"

// Wires the ring input into the page. `onGesture` receives { type, hand, age, ... } with age already latency-compensated.
// `cueDue(hand, age, direction)` is asked whether the chart expects that stroke then, which is how a real
// down-beat is told apart from the return of an up-beat.
export function startRing({ onGesture, onMotion, freePalmActive, motionActive, onPreview, previewDue, cueDue, cutoffDue, pointDue, cameraVerdict, onDisagreement, boundHands, storage }) {
  const url = new URLSearchParams(globalThis.location?.search).get("ring") || "ws://127.0.0.1:8787"
  const input = createRingInput({ url, onEvent: onGesture, onMotion, freePalmActive, motionActive, onPreview, previewDue, cueDue, cutoffDue, pointDue, cameraVerdict, onDisagreement, boundHands, storage })
  fetch(`${import.meta.env?.BASE_URL ?? "/"}causal-model.json`)
    .then(response => response.ok && response.headers.get("content-type")?.includes("json") ? response.json() : null)
    .then(model => { if (model) input.setCausalModel(model) })
    .catch(() => {})
  const panel = createRingPanel({
    button: document.querySelector("#ring-btn"),
    panel: document.querySelector("#ring-panel"),
    input,
  })
  let playing = false, preparing = false
  const power = createPowerPolicy(input.requestPower, () => playing || preparing || boundHands || input.calibrating())
  function setActive(active) {
    playing = active
    power.refresh()
  }
  async function prepare(notify) {
    if (preparing) return false
    power.wake()
    // The capture page records quality separately. Live hands are enough to start.
    if (boundHands) return true
    const snapshot = input.snapshot()
    // Keyboard-only play and the original Studio don't need a BLE wake-up.
    const required = snapshot.rings.filter(r => r.transportConnected && !r.charging && r.samplingHz != null).map(r => r.address)
    if (!required.length) return true
    const ready = () => {
      const { rings } = input.snapshot()
      return required.every(address => rings.some(r => r.address === address && r.rateReady))
    }
    if (ready()) return true
    preparing = true
    power.refresh()
    notify("正在唤醒指环，检查 200 Hz 采样…")
    const deadline = performance.now() + 6000
    try {
      do {
        await new Promise(resolve => setTimeout(resolve, 80))
        if (ready()) return true
      } while (performance.now() < deadline)
      notify("指环还未稳定在 200 Hz，请检查连接后重试")
      return false
    } finally {
      preparing = false
      power.refresh()
    }
  }
  input.connect()
  return { input, prepare, setActive, reportError: panel.report, clearTiming: panel.clearTiming, resetGestureState: input.resetGestureState, openPanel: panel.open, closePanel: panel.close, renderPanel: panel.open }
}
