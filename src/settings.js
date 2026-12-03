const KEY = "ringsymphony.latency"
const QUALITY_KEY = "ringsymphony.quality"
const LIMIT = 400
const STEP = 5

// Cap both pixel density and total stage pixels. Large windows must also get
// cheaper in the lower presets, even on displays whose pixel ratio is only 1.
export const QUALITY = {
  high: { label: "高清", cap: 2, maxPixels: Infinity },
  balanced: { label: "均衡", cap: 1, maxPixels: 1280 * 720 },
  performance: { label: "流畅", cap: 0.75, maxPixels: 960 * 600 },
}
export const DEFAULT_QUALITY = "high"

export function pixelRatioFor(quality, dpr = globalThis.window?.devicePixelRatio) {
  const preset = QUALITY[quality] ?? QUALITY[DEFAULT_QUALITY]
  return Math.min(dpr || 1, preset.cap)
}

function load(storage) {
  try {
    const value = Number(storage?.getItem(KEY))
    return Number.isFinite(value) ? Math.max(-LIMIT, Math.min(LIMIT, value)) : 0
  } catch {
    return 0
  }
}

function loadQuality(storage) {
  try {
    const value = storage?.getItem(QUALITY_KEY)
    return value in QUALITY ? value : DEFAULT_QUALITY
  } catch {
    return DEFAULT_QUALITY
  }
}

// Settings popover. `latency` is the user's input delay in seconds: a gesture is judged `latency` earlier than it
// arrived, so a player who is always late (the result screen says "偏晚") raises it, an early one lowers it.
export function createSettings({ button, panel, storage = globalThis.localStorage, onQuality = () => {} }) {
  let ms = load(storage)
  let quality = loadQuality(storage)
  let suggestion = null
  let open = false

  panel.innerHTML = `
    <div class="panel-head"><h3>设置</h3><button type="button" class="panel-close" data-act="close" aria-label="关闭">×</button></div>
    <label class="setting-row"><span>画面清晰度</span><b class="quality-value"></b></label>
    <div class="quality-options" role="group" aria-label="画面清晰度">
      ${Object.entries(QUALITY).map(([key, preset]) => `<button type="button" data-act="quality" data-value="${key}">${preset.label}</button>`).join("")}
    </div>
    <p class="setting-note">画面卡顿选「流畅」，会降低舞台清晰度并简化灯光；想看清乐手细节选「高清」。</p>
    <label class="setting-row" for="latency-slider"><span>判定延迟</span><b class="latency-value"></b></label>
    <div class="latency-controls">
      <button type="button" data-act="down">−</button>
      <input id="latency-slider" type="range" min="${-LIMIT}" max="${LIMIT}" step="${STEP}">
      <button type="button" data-act="up">+</button>
    </div>
    <p class="setting-note">总是偏晚就把它调大，总是偏早就调小。每局结束后会统计偏早 / 偏晚，并给出建议值。</p>
    <p class="setting-suggest" hidden><span></span><button type="button" data-act="apply">采用</button></p>
    <button type="button" data-act="reset">归零</button>`
  const valueEl = panel.querySelector(".latency-value")
  const qualityEl = panel.querySelector(".quality-value")
  const qualityButtons = [...panel.querySelectorAll("[data-act='quality']")]
  const slider = panel.querySelector("#latency-slider")
  const suggestEl = panel.querySelector(".setting-suggest")
  const suggestText = suggestEl.querySelector("span")

  function render() {
    valueEl.textContent = `${ms > 0 ? "+" : ""}${ms} ms`
    qualityEl.textContent = QUALITY[quality].label
    qualityButtons.forEach((option) => {
      const active = option.dataset.value === quality
      option.classList.toggle("active", active)
      option.setAttribute("aria-pressed", String(active))
    })
    slider.value = String(ms)
    suggestEl.hidden = suggestion === null
    if (suggestion !== null) suggestText.textContent = `上一局平均${suggestion.bias >= 0 ? "偏晚" : "偏早"} ${Math.abs(suggestion.bias)} ms，建议 ${suggestion.target > 0 ? "+" : ""}${suggestion.target} ms`
  }
  function set(value) {
    ms = Math.max(-LIMIT, Math.min(LIMIT, Math.round(value / STEP) * STEP))
    try { storage?.setItem(KEY, String(ms)) } catch { /* storage can be unavailable; the value then lasts for the session */ }
    render()
  }
  function setQuality(name) {
    if (!(name in QUALITY)) return
    quality = name
    try { storage?.setItem(QUALITY_KEY, quality) } catch { /* storage can be unavailable; the value then lasts for the session */ }
    onQuality(QUALITY[quality].cap, QUALITY[quality].maxPixels)
    render()
  }
  function toggle(next) {
    open = next
    panel.hidden = !open
  }

  button.addEventListener("click", () => toggle(!open))
  slider.addEventListener("input", () => set(Number(slider.value)))
  panel.addEventListener("click", (event) => {
    const target = event.target.closest?.("[data-act]")
    const act = target?.dataset.act
    if (act === "quality") setQuality(target.dataset.value)
    else if (act === "down") set(ms - STEP)
    else if (act === "up") set(ms + STEP)
    else if (act === "reset") set(0)
    else if (act === "apply" && suggestion) set(suggestion.target)
    else if (act === "close") toggle(false)
  })
  document.addEventListener("pointerdown", (event) => {
    if (open && !panel.contains(event.target) && !button.contains(event.target)) toggle(false)
  })
  render()
  setQuality(quality)

  return {
    get latency() { return ms / 1000 },
    get quality() { return quality },
    setQuality,
    close() { toggle(false) },
    // `bias` is the mean signed timing error of the last run in ms, positive = late.
    suggest(bias) {
      suggestion = bias === null ? null : { bias, target: Math.max(-LIMIT, Math.min(LIMIT, Math.round((ms + bias) / STEP) * STEP)) }
      render()
    },
  }
}
