// The reference runs on the audio clock independently of the game's transport.
export function tempoPlan() {
  let start = 0
  return [80, 100, 120, 140, 120, 100, 80].map(bpm => {
    const beats = Math.round(bpm / 6)
    const segment = { bpm, beats, start, end: start + beats * 60 / bpm }
    start = segment.end
    return segment
  })
}

export function summarizeTempo(samples, plan) {
  return plan.map(({ start, end, bpm }) => {
    const rows = samples.filter(s => s.testSec >= start && s.testSec < end && s.musicBpm > 0)
    const mean = fn => rows.length ? rows.reduce((sum, r) => sum + fn(r), 0) / rows.length : null
    // First contiguous second inside ±5 BPM, ignoring gaps in the observations.
    let since = null, previous = -Infinity, settledSec = null
    for (const row of rows) {
      if (row.testSec - previous > 0.3) since = null
      previous = row.testSec
      if (Math.abs(row.musicBpm - bpm) > 5) { since = null; continue }
      since ??= row.testSec
      if (row.testSec - since >= 1) { settledSec = since - start; break }
    }
    return { bpm, samples: rows.length, meanEstimate: mean(r => r.bpm), meanMusic: mean(r => r.musicBpm),
      musicMae: mean(r => Math.abs(r.musicBpm - bpm)), settledSec }
  })
}

function metronome(context) {
  const output = context.createGain()
  output.connect(context.destination)
  function click(at, accent) {
    const tone = context.createOscillator()
    const gain = context.createGain()
    tone.frequency.value = accent ? 1480 : 960
    gain.gain.setValueAtTime(accent ? 0.32 : 0.25, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.115)
    tone.connect(gain).connect(output)
    tone.start(at)
    tone.stop(at + 0.12)
  }
  return { click, stop: () => output.disconnect() }
}

function beatDisplay() {
  const hud = document.createElement("div")
  hud.style.cssText = "position:fixed;top:12%;left:50%;transform:translateX(-50%);pointer-events:none;z-index:1000;background:#0c1420f5;color:#ffe1a3;border:1px solid #b79a65;border-radius:16px;padding:12px 22px;text-align:center;font:600 clamp(14px,2vw,22px) system-ui;white-space:nowrap"
  hud.innerHTML = '<div></div><div style="display:flex;gap:12px;justify-content:center;margin:10px 0">' +
    [1,2,3,4].map(n => `<span style="display:grid;place-items:center;border-radius:50%;width:1.85em;height:1.85em;font-size:1.2em">${n}</span>`).join("") +
    '</div><div style="height:4px;background:#f2d083;transform-origin:left"></div><div style="margin-top:7px;font-size:0.76em;color:#eee"></div>'
  document.body.append(hud)
  const [title, dots, bar, detail] = hud.children
  return {
    show(label, beat, subtitle) {
      title.textContent = label
      detail.textContent = subtitle
      const fraction = beat - Math.floor(beat)
      bar.style.transform = 'scaleX(' + fraction + ')'
      for (let i = 0; i < 4; i++) {
        const active = beat >= 0 && Math.floor(beat) % 4 === i
        const style = dots.children[i].style
        style.background = active ? '#93ffde' : '#303946'
        style.color = active ? '#082820' : '#b6c3cf'
        style.transform = active ? 'scale(' + (1 + Math.max(0, 0.17 - fraction)) + ')' : 'none'
      }
    },
    remove: () => hud.remove(),
  }
}

export async function previewTempo(context, readClock) {
  await context.resume()
  const metro = metronome(context)
  const hud = beatDisplay()
  const start = context.currentTime + 0.2
  for (let i = 0; i < 4; i++) metro.click(start + i * 0.75, i === 0)
  return new Promise(resolve => {
    function draw() {
      const beat = (readClock().time - start) / 0.75
      if (beat >= 4) {
        metro.stop()
        hud.remove()
        resolve()
        return
      }
      hud.show("试听 · 80 BPM", beat, "每响一声，亮一盏灯 · 暂不挥手")
      requestAnimationFrame(draw)
    }
    draw()
  })
}

export function startTempoStudy(context, readClock, free, display = beatDisplay()) {
  const plan = tempoPlan()
  const start = context.currentTime + 3.25
  const metro = metronome(context)
  const { click } = metro
  for (let i = 4; i > 0; i--) click(start - i * 0.75, false)
  for (const segment of plan) {
    for (let i = 0; i < segment.beats; i++) click(start + segment.start + i * 60 / segment.bpm, i === 0)
  }
  free.tempo = { plan, countIn: 4, complete: false }
  const hud = display
  let offset = 0
  for (const segment of plan) {
    segment.firstBeat = offset
    offset += segment.beats
  }
  function read() {
    const { time, musicBpm } = readClock()
    const testSec = time - start
    const index = plan.findIndex(s => testSec >= s.start && testSec < s.end)
    return { testSec, targetBpm: plan[index]?.bpm ?? null, musicBpm }
  }
  return {
    read,
    update(estimate) {
      const { testSec: t } = read()
      if (t >= plan.at(-1).end) return true
      if (t < 0) hud.show("预备 · 80 BPM", 4 + t / 0.75, "先听四拍 · 看到「跟拍」再挥")
      else {
        const i = plan.findIndex(s => t < s.end)
        const s = plan[i]
        const phase = (t - s.start) * s.bpm / 60
        const next = plan[i + 1]
        hud.show(`跟拍  ${s.bpm} BPM　·　指环估计 ${estimate == null ? "—" : Math.round(estimate)}`,
          s.firstBeat + phase, `第 ${i + 1}/7 段　余 ${Math.ceil(s.end - t)} 秒　${next ? "下一段 " + next.bpm + " BPM" : "即将结束"}`)
      }
      return false
    },
    stop(complete) {
      metro.stop()
      hud.remove()
      free.tempo.complete = complete
      free.tempo.summary = summarizeTempo(free.samples, plan)
    },
  }
}
