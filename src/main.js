import { previewTempo, startTempoStudy } from "../tools/tempo-study.js"
import { tempoStudyClock, tempoStudyContext } from "./audio.js"
import { createLesson } from "./lesson.js"
import { displayEffect } from "./effects.js"
import { startLesson, ensembleResponse, releaseFinale, endFree } from "./audio.js"
import { currentDynamics, freeMix, partLevels, playFree, queueFreeSections, queueFreeSolo, setDynamics, setFreeExpression, setFreeSectionDynamics, setPart, setTempo, songSeconds, startFree, startLevel, startPiece, stopLevel, transportBeats } from "./audio.js"
import { buildChart, STUDIES } from "./chart.js"
import { createMixerHud } from "./hud.js"
import { createConductor, FREE_BARS, FREE_BPM, FREE_METER, FREE_SCORE } from "./free-music.js"
import { GOOD, PERFECT } from "./judge.js"
import { createCameraLasso, hasLassoArea, lassoParts, pathLength } from "./lasso.js"
import { PART_INFO, PARTS } from "./mixer.js"
import { createLane } from "./lane.js"
import { startRing } from "./ring/index.js"
import { createCameraTracker } from "./camera/tracker.js"
import { createCameraLog } from "./camera/log.js"
import { createCameraPanel } from "./camera/panel.js"
import { createGestureLog } from "./ring/gesture-log.js"
import { buildPieceChart, PIECES } from "./repertoire.js"
import { createSwingEar } from "./ring/detectors.js"
import { createSettings } from "./settings.js"
import { createSwell } from "./swell.js"
import { createWorld } from "./world.js"

const statusEl = document.querySelector("#status")
const homeEl = document.querySelector("#home")
const playEl = document.querySelector("#play")
const resultEl = document.querySelector("#result")
const hintEl = document.querySelector("#hint")
const view = document.querySelector("#view")
const aimSize = { width: 1, height: 1 }
function refreshAimSize() {
  aimSize.width = Math.max(1, view.clientWidth)
  aimSize.height = Math.max(1, view.clientHeight)
}
const levelList = document.querySelector("#level-list")
const accuracyEl = document.querySelector("#accuracy")
const countsEl = document.querySelector("#counts")
const dynamicsResultsEl = document.querySelector("#dynamics-results")
const timingEl = document.querySelector("#timing")
const starsEl = document.querySelector("#stars")
const toastEl = document.querySelector("#toast")
const exitEl = document.querySelector("#exit")
const lassoPath = document.querySelector("#lasso path")
const FREE_HANDS = ["left", "right"]
const handCursors = { left: document.querySelector("#hand-cursor"), right: document.querySelector("#hand-cursor-right") }
const palmMarkers = { left: document.querySelector("#palm-left"), right: document.querySelector("#palm-right") }
const lassoPaths = { left: lassoPath, right: document.querySelector("#lasso .right-hand") }
const sessionTitle = document.querySelector("#session-title")
const sessionSub = document.querySelector("#session-sub")
const tallyLabel = document.querySelector("#tally-label")
const reportEl = document.querySelector("#gesture-report")
const DIR_LABEL = { up: "上", down: "下", left: "左", right: "右" }
const captureParams = new URLSearchParams(window.location?.search)
const captureHost = captureParams.get("capture") === "1" && window.parent !== window ? window.parent : null
const captureHands = captureHost && { left: captureParams.get("left"), right: captureParams.get("right") }
const requestedTask = captureHost && captureParams.get("task")
const task = ["tour", "explore", "pre", "post", "rehearsal", "rhythm", "right", "left", "both", "joy", "free"].includes(requestedTask) ? requestedTask : null
const pairedRun = task === "pre" || task === "post"
const guidedLevel = task && task !== "free"
const singleHand = task === "rhythm" ? "right" : ["right", "left"].includes(task) ? task : null
const rhythmRule = () => task ? task === "rhythm" : document.querySelector("#rule").value === "rhythm"
let beatEnergy = 0, directionBonus = 0, streak = 0, bestStreak = 0
const combo = document.querySelector("#combo")
const boundHands = captureHands && (captureHands.left || captureHands.right) && captureHands.left !== captureHands.right ? captureHands : null
let capturedRun = null
const tempoTest = captureHost && captureParams.get("tempo") === "1"
let tempoStudy = null

const laneCanvas = document.querySelector("#lane")
const world = createWorld(view, laneCanvas)
const lane = createLane(laneCanvas)
const settings = createSettings({ button: document.querySelector("#settings-btn"), panel: document.querySelector("#settings-panel"), onQuality: (cap, maxPixels) => {
  world.setQuality(cap, maxPixels)
  lane.setQuality(cap, maxPixels)
} })
const beatDots = [...document.querySelectorAll(".beat-dot")]
const progressEl = document.querySelector("#progress-fill")
const cueHintEl = document.querySelector("#cue-hint")
const tallyEl = document.querySelector("#tally")
const conductEl = document.querySelector("#conduct")
const conductTitle = document.querySelector("#conduct-title")
const conductMarks = document.querySelector("#conduct-marks")
const hud = createMixerHud(document.querySelector("#mixer"), pickCard)
// The camera is optional and additive. With it off, verdict() returns null and every beat takes
// exactly the path it took before the camera existed.
const camera = createCameraTracker()
const cameraLog = createCameraLog()
// What each sensor said versus what the chart asked for. The chart is ground truth only while the
// player conducts what it requested, which the export states alongside the data.
const gestureLog = createGestureLog()

let chart = null
let cues = []
let counts = { perfect: 0, good: 0, miss: 0 }
// Signed timing error (s, negative = early) of every cue that scored, for the early / late summary.
let deltas = []
// Right-hand ring beats only, for the automatic 延迟补偿 adjustment: keyboard and mouse hits go
// through a different path and must not steer a correction meant for the ring pipeline.
let ringDeltas = []
// A left-hand cue that just failed, kept only long enough for the stage to flash it red.
let missFlash = null
let pointFlash = null
// How long that flash lives. Short enough that it never overlaps the next cue.
const MISS_FLASH_SECONDS = 0.45
let mode = "home"
let dynamics = 1
let pointer = null
let toastTimer = 0
// 方向不确定 fires per unrecognised stroke, which during a level means it never leaves the
// screen. Showing it occasionally is a hint; showing it constantly is just noise over the stage.
let unclearAt = -Infinity
let unclearRun = 0
const conductor = createConductor()
let ending = false
let freeReady = false
let freePlaying = false
let freeStep = 0
let freeCenteredAt = null
let freeCenterPromptAt = null
// Mouse and keyboard selections are shared. A ring selection belongs to the hand that drew it.
const sharedSelection = new Set()
const handSelections = { left: new Set(), right: new Set() }
const OPENING_POINT_GRACE = 0.08
let openingPoint = null

function selectedParts(hand) {
  if (sharedSelection.size) return sharedSelection
  return hand ? handSelections[hand] : new Set([...handSelections.left, ...handSelections.right])
}

function clearSelection(hand) {
  if (!hand || openingPoint?.hand === hand) openingPoint = null
  if (hand) dwellSelection.delete(hand)
  else dwellSelection.clear()
  sharedSelection.clear()
  if (hand) handSelections[hand].clear()
  else for (const side of FREE_HANDS) handSelections[side].clear()
}

function replaceSelection(hand, parts) {
  clearSelection(hand)
  const selection = hand ? handSelections[hand] : sharedSelection
  for (const part of parts) selection.add(part)
}

const freeAims = { left: null, right: null }
const dwellSelection = new Set()
const dwell = { left: null, right: null }
const dwellBlockedUntil = { left: 0, right: 0 }
const ringLassos = { left: null, right: null }
const releasedLassos = { left: null, right: null }
const cameraLassos = { left: createCameraLasso(), right: createCameraLasso() }
const confirmedLoops = { left: null, right: null }
const freeCommands = { left: {}, right: {} }
let unboundFist = null
let swingEar = null
let lastStudy = STUDIES[0]
// A ring gesture reaches the page a little after it happened; keep a cue open that long past its Good window.
const LATE_GRACE = 0.12
const RING_GESTURE_GRACE = { dynamics: 0.75, circle: 2.85, cue: 0.65 }
// The user's input delay (Settings) is subtracted from every gesture time: a gesture is judged that much earlier than it arrived.
const inputNow = () => songSeconds() - settings.latency
const TIMING_EDGE = 0.03

function levelButton(icon, tone, title, detail, tag, onClick) {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "level"
  button.dataset.icon = icon
  button.style.setProperty?.("--tone", tone)
  button.innerHTML = `<span>${title}</span><small>${detail}</small>${tag ? `<i class="tag">${tag}</i>` : ""}`
  button.addEventListener("click", onClick)
  levelList.append(button)
}
if (tempoTest) {
  document.querySelector("#home h1").textContent = "速度跟随"
  document.querySelector("#home .intro").textContent = "确认后先听四拍，看到「跟拍」再用右手每响挥一次。跟随滴答声，左手放松。"
  levelButton("♪", "var(--mint)", "试听四拍", "先确认能听到节拍、看到四盏灯", "", async event => {
    const button = event.currentTarget
    button.disabled = true
    confirm.disabled = true
    try {
      await previewTempo(tempoStudyContext(), tempoStudyClock)
      confirm.disabled = false
      confirm.querySelector("small").textContent = "80 → 140 → 80 BPM · 约 70 秒 · 自动保存"
    } catch {
      toast("节拍器启动失败，请允许网页播放声音后重试")
    } finally {
      button.disabled = false
    }
  })
  levelButton("♫", "var(--gold)", "确认节拍，开始测试", "请先试听四拍", "", beginFree)
  const confirm = levelList.lastElementChild
  confirm.disabled = true
} else if (task) {
  const [title, detail] = {
    explore: ["你会怎样指挥？", "先听一种效果，再按直觉表达两次。用哪只手都可以。乐团会按节拍回应，Get! 表示已采集，本环节不评分。"],
    pre: ["第一次演奏", "跟随《卡农》的箭头和舞台口令指挥。错过一拍也请继续。"],
    post: ["第二次演奏", "跟随《卡农》的箭头和舞台口令指挥。错过一拍也请继续。"],
    tour: ["看懂舞台", "打开声音。先看看乐团的变化，无需做动作。每个效果都可以重播。"],
    rehearsal: ["跟着指挥手试一试", "先看示范，看到「轮到你了」再做。可以重看或跳过，彩排不计分。"],
    rhythm: ["右手 · 节奏优先", "箭头落到判定线时挥一拍，方向自选。方向相符另记奖励，不影响节奏评分。"],
    right: ["右手 · 方向与节奏", "左手放松。箭头落到判定线时，用右手沿箭头方向挥一下。"],
    left: ["左手点名与力度", "右手放松。看到「现在前指」时向前点一下。渐强时慢慢抬掌，渐弱时慢慢压掌。"],
    both: ["双手配合", "右手跟箭头打拍，同时用左手点名、抬掌和压掌。错过一拍也请继续。"],
    joy: ["换手与收束", "按左右轨道打拍，两侧同时有箭头就用双手。渐强时抬掌，看到「握拳 · 收束」时用右手握拳。"],
    free: ["自由指挥", "先让长笛单独起奏，再让小提琴加入，最后只停长笛。可以点选乐手，完成或想结束时点「结束体验」。"],
  }[task]
  document.querySelector("#home h1").textContent = title
  document.querySelector("#home .intro").textContent = detail
  document.body.dataset.guided = task
  if (pairedRun || task === "explore") view.setAttribute("aria-label", "乐团舞台")
  if (task === "tour" || task === "explore" || task === "rehearsal") {
    const listen = task !== "rehearsal"
    levelButton("♪", "var(--mint)", listen ? "开始看效果" : "开始新手教程", "点击进入舞台", "", () => beginLesson(listen))
  } else {
    const piece = pairedRun ? "canon" : task === "joy" ? "joy" : null
    const music = piece ? PIECES.find(p => p.id === piece) : STUDIES[0]
    levelButton("♫", "var(--mint)", task === "free" ? "自由指挥 · 萨蒂" : music.title,
      task === "free" ? "进入舞台" : "点击开始 · 只用戒指操作", "", task === "free" ? beginFree :
        piece ? () => beginPiece(music) : () => begin(music))
  }
} else {
  STUDIES.forEach((study, i) => levelButton(["♪", "♩", "♬"][i], ["var(--pink)", "var(--sky)", "var(--butter)"][i], study.title, study.blurb, study.tag, () => begin(study)))
  levelButton("♫", "var(--mint)", "自由指挥 · 萨蒂", "第一号吉诺佩第 · 五声部室内乐<br>挥拍控制速度，点选乐手控制编排", captureHost ? "自由演奏 · 无节拍器" : "自由模式", beginFree)
  if (captureHost) levelButton("♪", "var(--gold)", "速度跟随测试", "有声节拍器 · 四拍灯 · 七段变速", "采集", () => {
    captureParams.set("tempo", "1")
    window.location.search = captureParams.toString()
  })
  PIECES.forEach((piece) => levelButton("♪", "var(--gold, #e6c98a)", piece.title, piece.sub, piece.tag, () => beginPiece(piece)))
}

let lesson = null
const lessonBox = document.querySelector("#lesson")
const lessonNext = document.querySelector("#lesson-next")
const lessonRepeat = document.querySelector("#lesson-repeat")
const lessonPlaying = new Set()
const lessonSelected = new Set()
const lessonKeys = { ArrowDown: ["beat", "right", "down"], ArrowRight: ["beat", "right", "right"],
  "1": ["strike", "left"], c: ["circle", "left"], r: ["palm", "right", "up"], d: ["palm", "left", "down"], g: ["fist", "right"] }

function playExample(key, action) {
  const apply = action === "apply"
  if (!apply) {
    lessonSelected.clear()
    lessonPlaying.clear()
    lessonPlaying.add("piano")
    if (["up", "down", "cut"].includes(key)) lessonPlaying.add("violin")
    setDynamics(key === "up" ? 0.42 : key === "down" ? 1.32 : 0.9, 0.18)
  } else if (key === "point") lessonPlaying.add("violin")
  else if (key === "select") { lessonSelected.add("violin"); lessonSelected.add("flute") }
  else if (key === "up" || key === "down") setDynamics(key === "up" ? 1.45 : 0.36, 1.45)
  else if (key === "cut") lessonPlaying.clear()
  for (const part of PARTS) setPart(part, lessonPlaying.has(part))
}

function showLesson(state) {
  const tour = mode === "tour"
  const { key, index, total, phase, title, message, direction, canAdvance } = state
  const sampling = phase === "ready" || phase === "act"
  const stage = sampling ? "自由尝试 · 不计分" : tour ? "看效果 · 听变化" : { demo: "先看示范", try: "轮到你了", success: "完成" }[phase]
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text }
  lessonBox.dataset.phase = phase
  document.querySelector("#lesson-get").hidden = !state.received
  put(document.querySelector("#lesson-progress"), `${index + 1} / ${total}　·　${stage}`)
  put(document.querySelector("#lesson-title"), title)
  put(document.querySelector("#lesson-note"), message)
  lessonNext.hidden = !canAdvance
  lessonRepeat.hidden = sampling || phase === "success"
  put(lessonNext, task === "explore" ? "我来试两次" : tour ? index + 1 === total ? "我看懂了" : "下一个效果" : "暂时跳过")
  put(cueHintEl, direction ? direction === "right" ? "右手　→" : "右手　↓" : "")
  const mix = Object.fromEntries(PARTS.map(part => [part, { on: lessonPlaying.has(part),
    selected: lessonSelected.has(part), pending: key === "point" && !lessonPlaying.has(part) && part === "violin",
    label: lessonSelected.has(part) ? "已选中" : lessonPlaying.has(part) ? "演奏中" : "休息" }]))
  const levels = partLevels()
  for (const part of PARTS) mix[part].level = levels[part]
  hud.update(mix)
  const t = Math.max(0, songSeconds())
  const beat = t / 0.75
  const flight = state.flight
  world.syncBeats?.(flight?.now ?? 0, flight?.cues ?? [], 0.75, false, flight?.pulse ?? 0)
  beatDots.forEach((dot, i) => dot.classList.toggle("active", Math.floor(beat) % 4 === i))
  const level = currentDynamics()
  const amount = state.lift ?? (key === "beat" ? 1 - beat % 1 : state.progress)
  const guide = phase === "try" && state.lift != null ? (key === "up" ? "抬掌 · 渐强 ↑" : "压掌 · 渐弱 ↓") : ""
  displayEffect(key, amount, guide, tour, state.lift != null)
  const pointing = key === "point" && !lessonPlaying.has("violin")
  const prompt = pointing ? { kind: "point", part: "violin" } :
    key === "select" && !lessonSelected.size ? { kind: "circle", parts: ["flute", "violin"] } :
    key === "cut" && lessonPlaying.size ? { kind: "cut", parts: [...lessonPlaying] } :
    key === "up" || key === "down" ? { kind: "swell", dir: key, parts: "all",
      progress: key === "up" ? amount : 1 - amount, lift: amount } : null
  world.update(t, lessonPlaying, { selected: lessonSelected, pending: new Map(), prompt,
    pointCues: pointing ? new Map([["violin", state.progress]]) : null, hideHands: tour,
    demoPalm: !tour && state.lift != null ? state.hand : null,
    arrive: state.progress, dynamics: level, beatPhase: beat % 1 })
}

async function beginLesson(tour, tutorial = false) {
  if (ring.prepare && !await ring.prepare(toast)) return
  if ((!tour || task === "explore") && !captureCanStart()) return
  stopLevel()
  lesson = null
  document.querySelector("#lesson-fast").hidden = !(tutorial && tour)
  document.querySelector("#lesson-play").hidden = document.querySelector("#lesson-home").hidden = true
  resetHandInput()
  chart = null
  world.reset()
  lane.reset()
  world.setLevelHands(true)
  setMode(tour ? "tour" : "rehearsal")
  beatDots.forEach(dot => { dot.hidden = false })
  delete cueHintEl.dataset.handCue
  delete cueHintEl.dataset.swell
  delete cueHintEl.dataset.point
  world.resize()
  lane.resize()
  lane.update(0, null, [])
  world.syncBeats?.(0)
  cueHintEl.textContent = ""
  hintEl.textContent = ""
  statusEl.textContent = tour ? "舞台导览" : "互动彩排"
  lessonNext.hidden = lessonRepeat.hidden = true
  document.querySelector("#lesson-get").hidden = true
  document.querySelector("#lesson-progress").textContent = statusEl.textContent
  document.querySelector("#lesson-title").textContent = "准备音色"
  document.querySelector("#lesson-note").textContent = ""
  try {
    if (!await startLesson({ onNote: note => world.note?.(note.part, note) })) return
  } catch {
    goHome()
    toast("声音未能启动，请重新点击进入")
    return
  }
  if (!tour) startCapture({ title: "互动彩排" })
  const explore = task === "explore"
  if (explore) captureMessage("explore", { action: "begin", atMs: performance.timeOrigin + performance.now() })
  lesson = createLesson({ tour, now: () => performance.now(), live: hand => ring.input.live(hand), ringOnly: Boolean(task),
    sample: explore ? (action, trial) => captureMessage("explore", { action, trial, atMs: performance.timeOrigin + performance.now() }) : null,
    beatNow: () => songSeconds() * 1000, play: playExample, show: showLesson,
    pose: (key, dir, hand) => world.pose(hand,
      { beat: "beat", cut: "fist", up: "palm", down: "palm", point: "point", select: "circle" }[key], key === "point" ? "violin" : dir),
    finish: trials => {
      if (tutorial && tour) return void beginLesson(false, true)
      if (capturedRun) capturedRun.practice = trials
      if (explore) captureMessage("explore", { action: "complete", trials })
      else if (tour && task) captureMessage("tour-done")
      finishCapture("complete")
      if (tutorial) {
        stopLevel()
        displayEffect(null)
        const done = trials.filter(t => !t.skipped).length
        document.querySelector("#lesson-progress").textContent = `已练习 ${done} / ${trials.length} 项`
        document.querySelector("#lesson-title").textContent = "准备上台"
        document.querySelector("#lesson-note").textContent = "箭头触线时挥拍。留意声部加入和音量变化，错过一拍也可以继续。"
        lessonRepeat.hidden = lessonNext.hidden = true
        document.querySelector("#lesson-play").hidden = document.querySelector("#lesson-home").hidden = false
        return
      }
      goHome()
      if (task && !tour) {
        homeEl.hidden = true
        statusEl.textContent = "彩排已结束"
        toastEl.textContent = ""
        document.querySelector("#lesson-finished").hidden = false
      }
    },
  })
}
lessonNext.addEventListener("click", () => lesson?.next())
lessonRepeat.addEventListener("click", () => lesson?.repeat())
document.querySelector("#tutorial").addEventListener("click", () => beginLesson(true, true))
document.querySelector("#lesson-fast").addEventListener("click", () => beginLesson(false, true))
document.querySelector("#lesson-home").addEventListener("click", () => goHome())
document.querySelector("#lesson-play").addEventListener("click", () => { goHome(); begin(STUDIES[0]) })
document.querySelector("#tour").addEventListener("click", () => beginLesson(true))
document.querySelector("#rehearse").addEventListener("click", () => beginLesson(false))

function setMode(next) {
  ring.setActive?.(next !== "home" && next !== "result")
  displayEffect(null)
  if (next !== "playing") combo.hidden = true
  lessonBox.hidden = !["rehearsal","tour"].includes(next)
  document.querySelector("#free-tools").hidden = next !== "free"
  pointFlash = null
  if (next === "home") {
    window.clearTimeout?.(toastTimer)
    toastEl.classList.toggle("show", false)
    toastEl.textContent = ""
  }
  if (mode === "free" && next !== "free") {
    pointer = null
    for (const hand of FREE_HANDS) {
      cameraLassos[hand].reset()
      confirmedLoops[hand] = null
      clearRingLasso(hand)
      freeAims[hand] = releasedLassos[hand] = null
      dwell[hand] = null
      dwellBlockedUntil[hand] = 0
      handCursors[hand].hidden = true
      palmMarkers[hand].hidden = true
    }
  }
  mode = next
  homeEl.hidden = next !== "home"
  playEl.hidden = next === "home"
  resultEl.hidden = next !== "result"
  hintEl.hidden = next === "home" || next === "result"
  exitEl.hidden = next === "home" || (task && next === "result") || task === "explore" || pairedRun
  exitEl.textContent = task === "free" ? "结束体验" : "返回"
  delete cueHintEl.dataset.point
  if (conductEl && next !== "playing" && next !== "count-in") conductEl.hidden = true
  if (next !== "playing" && next !== "count-in") delete cueHintEl.dataset.handCue
  delete cueHintEl.dataset.swell
  document.body.dataset.mode = next
  cameraPanel.setMode(next)
  refreshAimSize()
  if (next === "home") { statusEl.textContent = "选关"; world.resize() }
}

function toast(text) {
  toastEl.textContent = text
  toastEl.classList.toggle("show", true)
  window.clearTimeout?.(toastTimer)
  toastTimer = window.setTimeout(() => toastEl.classList.toggle("show", false), 1600)
}

function captureMessage(action, data) {
  captureHost?.postMessage({ type: `ringsymphony-capture:${action}`, ...data }, window.location.origin)
}

function captureCanStart() {
  if (!captureHost) return true
  if (!boundHands || Object.entries(boundHands).some(([hand, address]) => address && !ring.input.live(hand))) {
    toast("请等采集页选定的戒指开始传输")
    return false
  }
  return true
}

function startCapture(study) {
  if (!captureHost) return null
  const free = mode === "free"
  const practice = mode === "rehearsal"
  capturedRun = {
    id: crypto.randomUUID(),
    startedAtMs: performance.timeOrigin + performance.now(),
    level: { title: study.title, bpm: practice ? 80 : free ? FREE_BPM : chart.bpm, meter: practice ? 4 : free ? FREE_METER : chart.meter,
      mode: practice ? "rehearsal" : free ? "free" : "level" },
    settings: {
      ...(pairedRun && { pairedRun: task, prompts: "game", piece: study.id }),
      rule: practice || free ? null : rhythmRule() ? "rhythm" : "direction",
      latencyMs: Math.round(settings.latency * 1000),
      ringCompensationMs: Math.round(ring.input.compensation * 1000),
      directionMode: ring.input.directionMode,
      camera: camera.status().state,
    },
    events: [],
    ...(free && { free: { version: 1, sampleIntervalMs: 100, samples: [], actions: [],
      assumption: "System observations and decisions, not labelled user intent." } }),
  }
  captureMessage("start", { id: capturedRun.id, level: capturedRun.level, atMs: capturedRun.startedAtMs })
  return capturedRun
}

function markCaptureClock(run) {
  if (run && capturedRun === run) {
    run.clock = { atMs: performance.timeOrigin + performance.now(), songSeconds: songSeconds() }
  }
}

function finishCapture(reason) {
  if (!capturedRun) return
  if (capturedRun.free) sampleFreeCapture(true)
  if (tempoStudy) {
    tempoStudy.stop(reason === "complete")
    tempoStudy = null
  }
  const game = capturedRun.free || capturedRun.level.mode === "rehearsal" ? { ...capturedRun } : {
    ...capturedRun, counts, cues, performance: { directionBonus, ...capturedRun.performance }, chart: { countIn: chart.countIn, duration: chart.duration, beat: chart.beat },
    report: JSON.parse(gestureLog.toJSON()),
  }
  captureMessage("finish", {
    id: capturedRun.id,
    reason,
    game,
  })
  capturedRun = null
}

function ensureFreeCapture() {
  if (captureHost && mode === "free" && freeReady && !capturedRun) {
    const run = startCapture({ title: "自由指挥 · 第一号吉诺佩第" })
    markCaptureClock(run)
  }
}

function recordFreeAction(type, detail = {}) {
  ensureFreeCapture()
  capturedRun?.free?.actions.push({ type, receivedAtMs: performance.timeOrigin + performance.now(),
    beat: Math.max(0, transportBeats()), ...detail, selection: [...selectedParts()] })
}

function sampleFreeCapture(force = false) {
  const free = capturedRun?.free
  if (!free) return
  const receivedAtMs = performance.timeOrigin + performance.now()
  if (!force && receivedAtMs - (free.samples.at(-1)?.receivedAtMs ?? -Infinity) < free.sampleIntervalMs) return
  const mix = freeMix()
  free.samples.push({ receivedAtMs, ...tempoStudy?.read(), beat: Math.max(0, transportBeats()), bpm: conductor.bpm,
    playing: freePlaying, ending, selection: [...selectedParts()], open: [...(mix?.open ?? [])],
    pending: [...(mix?.pending ?? [])], solo: mix?.solo ?? null,
    hands: Object.fromEntries(FREE_HANDS.map(hand => [hand, freeAims[hand] ? {
      ...freeAims[hand], drawing: Boolean(ringLassos[hand] && !ringLassos[hand].cancelled), target: aimedSection(hand),
    } : null])),
    viewport: { width: view.clientWidth, height: view.clientHeight }, musicians: world.screenPositions(),
  })
}

function scoreCue(cue, kind, delta, reason) {
  if (cue.result) return
  cue.result = kind
  if (reason) cue.reason = reason
  if (delta != null) cue.judgedDelta = delta
  counts[kind] += 1
  if (cue.kind === "beat") {
    const hit = kind !== "miss"
    const full = hit && (!reason || rhythmRule()) && (cue.hand !== "both" || Object.keys(cue.hits ?? {}).length === 2)
    if (rhythmRule() && full && !reason) directionBonus++
    streak = full ? streak + 1 : 0
    bestStreak = Math.max(streak, bestStreak)
    combo.hidden = streak < 3
    combo.textContent = `连击 ×${streak}`
    beatEnergy = Math.max(-4, Math.min(4, beatEnergy + (hit ? full ? 1 : 0 : -1)))
    if (!cues.some(c => c.kind === "cut" && c.result && c.result !== "miss")) {
      ensembleResponse(beatEnergy < 0 ? 1 + 0.13 * beatEnergy : 1 + 0.045 * beatEnergy, Math.min(0.45, chart.beat))
    }
    if (rhythmRule()) tallyLabel.textContent = `节奏 · 方向奖励 ×${directionBonus}`
  }
  if (cue.kind === "cut" && kind !== "miss") {
    releaseFinale(Math.min(0.5, (chart.musicEnd ?? chart.duration) - songSeconds()))
    toast(kind === "perfect" ? "完美收束" : "乐团已收束")
  }
  if (kind !== "miss" && delta !== undefined) {
    deltas.push(delta)
    if (cue.kind === "beat") cue.delta = delta
  }
  tallyEl.textContent = String(counts.perfect * 100 + counts.good * 50).padStart(4, "0")
  lane.hit(cue, kind, delta, rhythmRule() && cue.kind === "beat" && reason !== "仅单手命中" ? undefined : reason)
  if (kind === "miss") {
    // A missed point or circle is the one thing the player can still learn from, so
    // show it: the stage flashes those musicians red for a moment, then goes quiet.
    if (cue.kind === "cue" || cue.kind === "circle") {
      missFlash = {
        parts: cue.kind === "circle" ? [...cue.parts] : [cue.part],
        until: performance.now() / 1000 + MISS_FLASH_SECONDS,
      }
    }
    return
  }
  if (cue.kind === "cue") {
    pointFlash = { part: cue.part, until: performance.now() / 1000 + 0.6 }
    setPart(cue.part, true)
  }
  if (cue.kind === "circle") {
    cue.parts.forEach((part) => setPart(part, true))
    world.pose("left", "circle")
  }
  if (cue.kind === "dynamics") {
    cue.showEndUntil = songSeconds() + 0.4
    const duration = cue.until === undefined
      ? chart.beat * 3
      : Math.max(chart.beat, cue.until - Math.max(cue.time, songSeconds()))
    setDynamics(cue.direction === "up" ? 1.6 : 0.7, duration)
  }
}

function heldCueOpen(cue, at) {
  return at >= cue.time - 0.15 && at <= cue.until
}

function nearest(now, hand, kind) {
  let best = null
  let distance = Infinity
  for (const cue of cues) {
    if (cue.result || (cue.hand !== hand && cue.hand !== "both") || (kind && cue.kind !== kind)) continue
    const gap = cue.until ? (heldCueOpen(cue, now) ? 0 : Infinity) : Math.abs(now - cue.time)
    if (gap < distance) {
      distance = gap
      best = cue
    }
  }
  // Reach at least as far as the sweep that marks a cue missed, or a gesture can fall between
  // the two: too far from the cue to be matched here, not yet old enough to be swept, so the
  // player gets no judgement at all. The first cue of a level is the likeliest to land there.
  const reach = Math.max(chart.beat / 2, GOOD + LATE_GRACE)
  if (!best || distance > reach) return null
  return { cue: best, distance, delta: now - best.time }
}

function gradeDistance(distance) {
  if (distance <= PERFECT) return "perfect"
  if (distance <= GOOD) return "good"
  return "miss"
}

// `at` is the gesture time on the song clock; rings supply it back-dated by their transmission delay.
// A "weak" beat cleared the low trigger but not the high one: it is only taken as a beat when it
// lands near a cue the player was due to hit, so incidental motion is dropped instead of scored.
function playBeat(direction, at = inputNow(), fromRing = false, tier = "strong", which = "right") {
  if (mode === "free") return freeBeat(direction, which)
  if (mode !== "playing" && mode !== "count-in") return
  const hand = which
  const found = nearest(at, hand, "beat")
  if (!direction) {
    if (found && tier !== "weak" && (!fromRing || found.distance <= GOOD)) {
      const kind = gradeDistance(found.distance)
      const unknown = found.cue.direction && kind !== "miss"
      scoreBeat(found, hand, unknown && !rhythmRule() ? "good" : kind, at, unknown ? "方向未识别" : undefined)
    }
    else if (fromRing && tier === "strong") {
      const now = inputNow()
      unclearRun = now - unclearAt < 6 ? unclearRun + 1 : 1
      unclearAt = now
      if (unclearRun === 1) toast("这次没识别出打拍方向")
      else if (unclearRun === 4) toast("方向总是认不出，建议到「指环」面板补录该方向")
    }
    return
  }
  const wrongDirection = found?.cue.direction && found.cue.direction !== direction
  // Give the real stroke a chance to score when a return movement is close to the same note.
  // Misses from the ring are recorded on expiry, and weak conflicting strokes leave the note open.
  if (fromRing && (!found || found.distance > GOOD || (tier === "weak" && wrongDirection && !rhythmRule()))) return
  world.pose(hand, "beat", direction)
  if (!found) return
  if (fromRing && found.cue.direction === direction && found.distance <= GOOD) {
    ring?.reportError(at - found.cue.time)
    ringDeltas.push(at - found.cue.time)
  }
  let kind = gradeDistance(found.distance)
  // A wrong direction still counts when the time is right; it just cannot be Perfect.
  if (!rhythmRule() && wrongDirection && kind === "perfect") kind = "good"
  scoreBeat(found, hand, kind, at, wrongDirection && kind !== "miss" ? "方向不符" : undefined)
}

function scoreBeat(found, hand, kind, at, reason) {
  if (found.cue.hand === "both") {
    if (kind === "miss") return
    const hits = found.cue.hits ??= {}
    hits[hand] ??= { kind, delta: found.delta, reason }
    if (!hits.left || !hits.right) return
    kind = hits.left.kind === "perfect" && hits.right.kind === "perfect" ? "perfect" : "good"
    const reasons = [hits.left.reason, hits.right.reason]
    reason = reasons.includes("方向不符") ? "方向不符" : reasons.find(Boolean)
  }
  scoreCue(found.cue, kind, found.delta, reason)
}

const lastFreeBeat = { left: -Infinity, right: -Infinity }
const freePalmWindows = { left: null, right: null }
const pendingFreeBeats = []
const PALM_CONFIRM_GRACE = 0.28
function resetHandInput() {
  unboundFist = null
  lastFreeBeat.left = lastFreeBeat.right = -Infinity
  pendingFreeBeats.length = 0
  for (const hand of FREE_HANDS) {
    freeCommands[hand] = {}
    freePalmWindows[hand] = null
  }
  ring.resetGestureState?.()
}

// Captured levels post their cues to the recorder. Keep sensor state and
// methods separate so the cue list stays serializable.
const swellStates = new WeakMap()
function swellFor(cue) {
  if (!swellStates.has(cue)) swellStates.set(cue, createSwell(cue, cues))
  return swellStates.get(cue)
}

function finishSwell(cue, started) {
  const delta = started - cue.time
  scoreCue(cue, Math.abs(delta) <= PERFECT ? "perfect" : "good", delta)
}

function followSwell(cue, at) {
  const swell = swellFor(cue)
  // Prefer the hand free of beats if both hands start on the same frame.
  for (const hand of swell.freeHand === "left" ? ["left", "right"] : ["right", "left"]) {
    if (task === "left" && hand !== "left") continue
    if (swell.owner && swell.owner !== hand) continue
    const palm = camera.hand?.(hand)
    swell.measure(hand, palm, palm ? null : ring.input?.palmTravel?.(hand), at)
    const started = swell.completedBy(hand)
    if (started != null) {
      world.pose(hand, "palm", cue.direction)
      finishSwell(cue, started)
      return
    }
  }
}

function playPalm(direction, at = inputNow(), hand = "left", fromRing = false) {
  if (mode === "free") {
    freeNudge(direction, hand, fromRing)
    return
  }
  if (mode !== "playing" && mode !== "count-in") return
  const found = nearest(at, hand, "dynamics")
  if (found) {
    const swell = swellFor(found.cue)
    if (swell.finishing || (swell.owner && swell.owner !== hand)) return
    // A beat often also produces a delayed palm event from the same stroke.
    if (fromRing && cues.some(cue => {
      if (cue.kind !== "beat") return false
      const delta = cue.hand === hand ? cue.delta : cue.hits?.[hand]?.delta
      return delta != null && Math.abs(cue.time + delta - at) <= PALM_CONFIRM_GRACE
    })) return
    world.pose(hand, "palm", direction)
    if (found.cue.direction !== direction) {
      toast(found.cue.direction === "up" ? "方向不符 · 请抬掌" : "方向不符 · 请压掌")
      return
    }
    if (!fromRing) return finishSwell(found.cue, at)
    swell.confirm(hand, at, inputNow())
    const started = swell.completedBy(hand)
    if (started != null) finishSwell(found.cue, started)
  } else if (!fromRing) world.pose(hand, "palm", direction)
}

function cutoffLead() {
  return Math.max(GOOD, Math.min(1, chart.beat))
}

function activeCutoff(at, hand = "left", allowLead = false) {
  if (mode !== "playing" && mode !== "count-in") return null
  const early = allowLead ? cutoffLead() : GOOD
  return cues.find(cue => cue.kind === "cut" && !cue.result && (cue.hand === hand || cue.hand === "both") &&
    at >= cue.time - early && at <= cue.time + GOOD)
}

function playCut(at = inputNow(), hand) {
  const cue = activeCutoff(at, hand, true)
  if (!cue) return
  for (const side of hand ? [hand] : ["left", "right"]) world.pose(side, "fist")
  const delta = at - cue.time
  scoreCue(cue, gradeDistance(Math.min(GOOD, Math.abs(delta))), delta)
}

function playPoint(part, at = inputNow(), hand = null) {
  if (mode === "free") {
    if (!part) { clearSelection(hand); recordFreeAction("selection-clear", { hand: hand ?? "left" }); return }
    const selection = new Set(selectedParts(hand))
    if (selection.has(part)) selection.delete(part)
    else {
      selection.add(part)
      world.pose(hand ?? "left", "point", part)
    }
    replaceSelection(hand, selection)
    recordFreeAction("selection-toggle", { hand: hand ?? "left", part })
    return
  }
  if (!part || (mode !== "playing" && mode !== "count-in")) return
  world.pose("left", "point", part)
  const found = nearest(at, "left", "cue")
  if (!found || found.cue.part !== part) return
  scoreCue(found.cue, gradeDistance(found.distance), found.delta)
}

function pickCard(part) {
  if (mode === "rehearsal" && !task && !ring.input.live("left") && part === "violin") lesson?.accept({ type: "strike", hand: "left" })
  else if (manual("left")) playPoint(part)
}

// ---------- Rings ----------

function playRingButton({ action, hand }, at) {
  if (action === "long" || action === "double") {
    playCut(at, hand)
    return
  }
  if (action !== "click") return
  let target = null
  for (const cue of cues) {
    if (cue.result || (cue.kind !== "cue" && cue.kind !== "circle")) continue
    const delta = at - cue.time
    const distance = Math.abs(delta)
    if (cue.until === undefined ? distance > GOOD : !heldCueOpen(cue, at)) continue
    if (!target || distance < target.distance) target = { cue, delta, distance }
  }
  if (!target) return
  const { cue, delta, distance } = target
  if (cue.kind === "cue") world.pose(hand, "point", cue.part)
  scoreCue(cue, cue.until === undefined ? gradeDistance(distance) : "perfect", delta)
}

const clampAim = (value) => Math.min(1, Math.max(0, value))
const aimPixels = (hand) => ({ x: freeAims[hand].x * aimSize.width, y: freeAims[hand].y * aimSize.height })
const matchesLasso = (lasso, event) => lasso && lasso.hand === event.hand && lasso.address === event.address
const ringEventAt = (age) => performance.now() / 1000 - age
const cameraPositionActive = () => camera.enabled ?? ['on', 'starting'].includes(camera.status?.().state)

const freeNeedsCentering = () => !tempoTest && !freePlaying && freeCenteredAt === null
  && cameraPositionActive() && Boolean(camera.updatePointerCentering)

function clearRingLasso(hand) {
  ringLassos[hand] = null
  delete handCursors[hand].dataset.drawing
  lassoPaths[hand].setAttribute("d", "")
}

function cancelRingTracking(hand) {
  const lasso = ringLassos[hand]
  if (!lasso || lasso.cancelled) return
  lasso.cancelled = true
  lassoPaths[hand].setAttribute("d", "")
  delete handCursors[hand].dataset.drawing
  recordFreeAction("tracking-lost", { hand })
}

function heldLassoPoint(hand) {
  const trace = camera.lassoPointer?.(hand)
  return trace?.edge ? projectFreeAim(trace) : aimPixels(hand)
}

function recordAim(hand) {
  const ringLasso = ringLassos[hand]
  if (!ringLasso || ringLasso.cancelled || !freeAims[hand] || freeAims[hand].stale) return
  const next = heldLassoPoint(hand)
  const first = ringLasso.trail[0]
  if (Math.hypot(next.x - first.x, next.y - first.y) >= 14) ringLasso.moved = true
  const lastPoint = ringLasso.trail.at(-1)
  if (Math.hypot(next.x - lastPoint.x, next.y - lastPoint.y) >= 2) ringLasso.trail.push(next)
}

// Use the same reach per camera pixel in every direction.
const FREE_AIM_SCALE = 1.3

function projectFreeAim(seen) {
  const videoWidth = camera.video?.videoWidth
  const videoHeight = camera.video?.videoHeight
  // Until the video has dimensions the input is already normalized to the viewport.
  if (!videoWidth || !videoHeight) return { x: (1 - seen.x) * aimSize.width, y: seen.y * aimSize.height }
  const scale = Math.min(aimSize.width / videoWidth, aimSize.height / videoHeight) * (camera.pointerGain ?? 1)
  const halfWidth = aimSize.width / 2
  const halfHeight = aimSize.height / 2
  const dx = (0.5 - seen.x) * videoWidth * scale
  const dy = (seen.y - 0.5) * videoHeight * scale
  return { x: halfWidth + dx * FREE_AIM_SCALE, y: halfHeight + dy * FREE_AIM_SCALE,
    linearX: halfWidth + dx, linearY: halfHeight + dy }
}

function smoothAimAxis(previous, target, size) {
  if (previous === undefined) return target
  const delta = target - previous
  const distance = Math.abs(delta) * size
  if (distance < 2) return previous
  return previous + delta * (distance < 12 ? 0.35 : 0.75)
}

function sampleFreeAim() {
  for (const hand of FREE_HANDS) {
    const lasso = ringLassos[hand]
    const palm = palmMarkers[hand]
    if (lasso?.cancelled) {
      palm.hidden = true
      continue
    }
    const seen = camera.pointer ? camera.pointer(hand) : camera.hand?.(hand)
    if (Number.isFinite(seen?.x) && Number.isFinite(seen?.y)) {
      if (seen.tracking === "lost") cancelRingTracking(hand)
      const mapped = projectFreeAim(seen)
      const x = clampAim(mapped.x / aimSize.width)
      const y = clampAim(mapped.y / aimSize.height)
      const cameraFrame = `${seen.t ?? `${seen.x},${seen.y}`}:${seen.pointerEpoch ?? 0}`
      if (freeAims[hand]?.cameraFrame !== cameraFrame) {
        const previous = freeAims[hand]?.source === "camera" && freeAims[hand].pointerEpoch === seen.pointerEpoch ? freeAims[hand] : null
        freeAims[hand] = {
          x: smoothAimAxis(previous?.x, x, aimSize.width),
          y: smoothAimAxis(previous?.y, y, aimSize.height),
          source: "camera", cameraFrame, pointerEpoch: seen.pointerEpoch,
        }
      }
      freeAims[hand].fresh = !seen.tracking || seen.tracking === "tracking"
      palm.hidden = !cameraPanel.compareCursor || !freeAims[hand].fresh
      if (!palm.hidden) {
        palm.style.left = `${x * aimSize.width}px`
        palm.style.top = `${y * aimSize.height}px`
      }
      freeAims[hand].t = seen.t
      freeAims[hand].stale = seen.tracking === "lost"
    } else {
      palm.hidden = true
      if (lasso) cancelRingTracking(hand)
      freeAims[hand] = null
    }
  }
}

function applyFreeLasso(hand, source, trail, parts) {
  replaceSelection(source === "mouse" ? null : hand, parts)
  if (parts.length) world.pose(hand, "circle")
  recordFreeAction("lasso-select", { hand, source, trail, parts })
}

function detectCameraLasso(hand) {
  const aim = freeAims[hand]
  const detector = cameraLassos[hand]
  const confirmed = confirmedLoops[hand]
  if (confirmed && performance.now() / 1000 >= confirmed.showUntil) {
    lassoPaths[hand].setAttribute("d", "")
    confirmedLoops[hand] = null
  }
  if (!freeReady || ending || freeNeedsCentering() || pointer?.trail || ringLassos[hand]) {
    detector.reset()
    return
  }
  const trace = camera.lassoPointer?.(hand)
  if (!trace && (!aim?.fresh || !Number.isFinite(aim.t))) return
  const position = trace ? projectFreeAim(trace) : aimPixels(hand)
  const t = trace?.t ?? aim.t
  const diameter = Math.max(28, Math.min(aimSize.width, aimSize.height) * 0.055)
  const trail = detector.push({ ...position, t, edge: trace?.edge, epoch: trace?.pointerEpoch ?? aim?.pointerEpoch }, diameter, aimSize.width)
  if (!trail) return
  const parts = lassoParts(trail, world.screenPositions())
  detector.reset()
  if (!parts.length) return
  confirmedLoops[hand] = { from: trail[0].t, until: t, showUntil: performance.now() / 1000 + 0.48 }
  showLasso(trail, lassoPaths[hand])
  applyFreeLasso(hand, "camera-circle", trail, parts)
}

function freeRingButton(event) {
  const { hand, address, action } = event
  if (!FREE_HANDS.includes(hand)) return
  const ringLasso = ringLassos[hand]
  const releasedLasso = releasedLassos[hand]
  const at = ringEventAt(event.age)
  if (action === "down") {
    if (pointer || ringLasso) return
    freeCommands[hand] = {}
    cameraLassos[hand].reset()
    confirmedLoops[hand] = null
    lassoPaths[hand].setAttribute("d", "")
    sampleFreeAim()
    if (!freeAims[hand] || freeAims[hand].stale) {
      toast(cameraPositionActive() ? "先把这只手放进摄像头画面，再按住按钮圈选" : "请在顶栏「摄像头」中开启定位，再按住指环按钮圈选；也可用鼠标圈选")
      return
    }
    ringLassos[hand] = { hand, address, from: at, sharedEdit: sharedSelection.size > 0, source: freeAims[hand].source, trail: [heldLassoPoint(hand)] }
    handCursors[hand].dataset.drawing = "true"
    recordFreeAction("lasso-start", { hand, source: freeAims[hand].source })
    return
  }
  if (matchesLasso(ringLasso, event)) {
    if (action === "long" || action === "double") {
      if (action === "long" || hand === "left") ringLasso.command = action
      return
    }
    if (action !== "up") return
    sampleFreeAim()
    recordAim(hand)
    const { trail, from, command, cancelled } = ringLasso
    const moved = cancelled || ringLasso.moved || pathLength(trail) >= 36
    releasedLassos[hand] = { hand, address, from, until: at, moved, sharedEdit: ringLasso.sharedEdit }
    clearRingLasso(hand)
    if (cancelled) {
      recordFreeAction("lasso-cancel", { hand, source: ringLasso.source, trail })
      return
    }
    if (hasLassoArea(trail)) {
      const parts = lassoParts(trail, world.screenPositions())
      applyFreeLasso(hand, ringLasso.source, trail, parts)
    } else if (!moved) {
      if (command === "long") freeStop(hand)
      else if (command === "double") {
        if (selectedParts(hand).size === 1) freeSolo(hand)
      } else if (at - from < 0.45) {
        // A long action may arrive after up. A held release must
        // keep the selection intact until that action can use it.
        const part = aimedSection(hand)
        playPoint(part, inputNow(), hand)
      }
    } else {
      recordFreeAction("lasso-reject", { hand, source: ringLasso.source, trail, reason: "no-area" })
    }
    return
  }
  if (matchesLasso(releasedLasso, event) && releasedLasso.moved) return
  if (action === "long") freeStop(hand)
  if (action === "double" && hand === "left" && selectedParts(hand).size === 1) freeSolo(hand)
}

function canFreeStopGesture(hand, at) {
  if (!freePlaying || ending || !freeCommands[hand]) return false
  if (editingFreeTargets(hand)) return false
  if (at <= (freeCommands[hand].stoppedUntil ?? -Infinity)) return false
  return !FREE_HANDS.some(side => {
    const released = releasedLassos[side]
    return released && (side === hand || released.sharedEdit) && at >= released.from && at <= released.until
  })
}

function freeStopGesture(event) {
  const at = ringEventAt(event.age)
  if (!canFreeStopGesture(event.hand, at)) return
  const shared = sharedSelection.size > 0
  if (!selectedParts().size && !FREE_HANDS.some(hand => editingFreeTargets(hand))) {
    if (unboundFist && unboundFist.hand !== event.hand && Math.abs(unboundFist.at - at) <= 0.26) {
      unboundFist = null
      return stopOrchestra()
    }
    unboundFist = { hand: event.hand, at }
  } else unboundFist = null
  if (freeStop(event.hand)) {
    freeCommands[event.hand] = { stoppedUntil: performance.now() / 1000 + 0.25, shared }
  }
}

function advanceDwell(hand, part, now) {
  const aim = freeAims[hand]
  const hold = dwell[hand]
  if (hold?.locked && part === hold.part) return 0
  if (!part || !aim.fresh || !freeReady || freeNeedsCentering() || ending || tempoTest ||
      editingFreeTargets(hand) || sharedSelection.size || handSelections[hand].size > 1 ||
      now < dwellBlockedUntil[hand]) {
    dwell[hand] = null
    return 0
  }
  const point = aimPixels(hand)
  const radius = Math.max(16, Math.min(32, aimSize.height * 0.035))
  if (!hold || hold.part !== part || now - hold.last > 0.22 ||
      Math.hypot(point.x - hold.x, point.y - hold.y) > radius) {
    dwell[hand] = { ...point, part, start: now, last: now, frame: aim.cameraFrame, locked: handSelections[hand].has(part) }
    return 0
  }
  if (hold.frame !== aim.cameraFrame) {
    hold.last = now
    hold.frame = aim.cameraFrame
  }
  const progress = (hold.last - hold.start) / 0.6
  if (progress < 1) return progress
  hold.locked = true
  replaceSelection(hand, [part])
  dwellSelection.add(hand)
  recordFreeAction("dwell-select", { hand, parts: [part] })
  return 0
}

function editingFreeTargets(hand) {
  return pointer?.trail || ringLassos[hand] || FREE_HANDS.some(side => ringLassos[side]?.sharedEdit)
}

function freePointBlocked(hand, at) {
  return FREE_HANDS.some(side => (side === hand || freeCommands[side].shared) && at <= (freeCommands[side].stoppedUntil ?? -Infinity))
}

function freePointDue(hand) {
  if (freeNeedsCentering()) return false
  if (mode !== "free" || !freeReady || ending || editingFreeTargets(hand)) return false
  if (freePointBlocked(hand, ringEventAt(0))) return false
  const run = freePlaying ? freeMix() : null
  for (const part of selectedParts(hand)) {
    if (part && !(run?.pending.get(part)?.open ?? run?.open.has(part))) return true
  }
  return false
}

function conductRingBeat(event, at, animate) {
  if (!swingEar.hear(at, event.peakSpeed).accept) return
  lastFreeBeat[event.hand] = at
  freeBeat(event.dir || "down", event.hand, at, event, animate)
}

function flushFreeBeats(now) {
  while (pendingFreeBeats.length && pendingFreeBeats[0].readyAt <= now) {
    const { event, at } = pendingFreeBeats.shift()
    if (freePlaying && !ending && at > (freeCommands[event.hand].stoppedUntil ?? -Infinity)) {
      conductRingBeat({ ...event, age: now - at }, at, false)
    }
  }
}

function onRing(event) {
  if (mode === "tour") return
  if (mode === "rehearsal") {
    capturedRun?.events.push({ ...event, receivedAtMs: performance.timeOrigin + performance.now() })
    lesson?.accept(event)
    return
  }
  if (mode === "free") {
    if (!freeReady) return
    ensureFreeCapture()
    const receivedAtMs = performance.timeOrigin + performance.now()
    capturedRun?.events.push({ ...event, receivedAtMs,
      at: (receivedAtMs - capturedRun.startedAtMs) / 1000 - event.age })
    if (ending || freeNeedsCentering() || (tempoTest && (!tempoStudy || tempoStudy.read().testSec < -0.12))) return
    // A detector can confirm a preparation movement after the prompt changes.
    const onset = ringEventAt(event.age) - (event.timing?.onsetToPeakMs ?? 0) / 1000
    if (freeCenteredAt !== null && onset < freeCenteredAt) return
    // Physical button controls do not depend on gesture calibration.
    if (event.type === "button") return freeRingButton(event)
    const snapshot = ring.input.snapshot()
    const calibration = snapshot.palmCalibration
    if (calibration.active) return
    const ringLasso = ringLassos[event.hand]
    const releasedLasso = releasedLassos[event.hand]
    const loop = confirmedLoops[event.hand]
    const gestureAt = ringEventAt(event.age)
    if (loop && gestureAt >= loop.from && gestureAt <= loop.until) return
    if (matchesLasso(ringLasso, event)) return
    if (matchesLasso(releasedLasso, event)) {
      const at = ringEventAt(event.age)
      if (at >= releasedLasso.from && at <= releasedLasso.until) return
    }
    // Camera loops and button lassos own selection; an IMU circle alone is ignored.
    if (event.type === "circle") return
    if (event.type === "fist") return freeStopGesture(event)
    const command = freeCommands[event.hand]
    const at = ringEventAt(event.age)
    if (at <= (command?.stoppedUntil ?? -Infinity)) return
    if (event.type === "beat") {
      dwellBlockedUntil[event.hand] = performance.now() / 1000 + 0.35
      if (!dwell[event.hand]?.locked) dwell[event.hand] = null
      const palm = freePalmWindows[event.hand]
      if (palm && at >= palm.from && at <= palm.until) return
      if (!freePlaying) conductRingBeat(event, at, true)
      else {
        // Show the stroke immediately, but give the slower palm detector a
        // chance to claim the same motion before it changes the tempo.
        world.pose(event.hand, "beat", event.dir || "down")
        pendingFreeBeats.push({ event, at, readyAt: performance.now() / 1000 + PALM_CONFIRM_GRACE })
        pendingFreeBeats.sort((a, b) => a.at - b.at)
      }
      return
    }
    if (event.type === "strike") {
      // The stop motion also produces acceleration impulses. They must not
      // cancel the stop or restart the selected voices.
      if (editingFreeTargets(event.hand) || freePointBlocked(event.hand, at)) return
      if (selectedParts(event.hand).size) pointToStart(event.hand)
    }
    else if (event.type === "palm") {
      const from = at - (event.timing?.onsetToPeakMs ?? 120) / 1000 - 0.08
      const until = at + 0.06
      const overlaps = (beatAt) => beatAt >= from && beatAt <= until
      // Late confirmation must not cancel a newer beat.
      if (event.settled) return playPalm(event.dir, inputNow() - event.age, event.hand, true)
      if (overlaps(lastFreeBeat[event.hand])) return
      if (event.hand === "right" || calibration.ready || snapshot.directionMode === "absolute") {
        freePalmWindows[event.hand] = { from, until }
        for (let i = pendingFreeBeats.length - 1; i >= 0; i--) {
          const queued = pendingFreeBeats[i]
          if (queued.event.hand === event.hand && overlaps(queued.at)) pendingFreeBeats.splice(i, 1)
        }
        if (!event.suppressVolume) playPalm(event.dir, inputNow() - event.age, event.hand, true)
      }
      else toast("请先校准左手抬掌/压掌")
    }
    return
  }
  if (mode !== "playing" && mode !== "count-in") return
  const at = inputNow() - event.age
  capturedRun?.events.push({ ...event, at, receivedAtMs: performance.timeOrigin + performance.now() })
  // Keep the other hand in the raw recording, but never let it solve a single-hand trial.
  if (guidedLevel && (event.type === "button" || (singleHand && event.hand !== singleHand))) return
  if (event.type === "button") return playRingButton(event, at)
  gestureLog.recordLatency(event, at)
  // A fist only scores at a written cutoff. It never interrupts the backing track.
  if (event.type === "fist") {
    if (task !== "joy" || event.hand === "right") playCut(at, event.hand)
    return
  }
  if (event.type === "circle" && event.hand === "left") {
    const found = nearest(at, "left", "circle") ??
      (event.duration ? nearest(at - event.duration, "left", "circle") : null)
    if (found) scoreCue(found.cue, "perfect", 0)
    return
  }
  if (event.type === "beat") {
    gestureLog.record({
      at, hand: event.hand, fused: event.dir, ring: event.ringDir, ringReason: event.ringReason, camera: event.cameraDir,
      cameraReason: event.cameraReason, displacement: event.cameraDisplacement,
      angle: event.cameraAngle, margin: event.cameraMargin,
      source: event.directionSource, tier: event.tier,
      // What the absolute classifier measured, and which classifier it was. Carried so an exported
      // log can say why a stroke failed, not only that it did.
      yaw: event.ringYaw, vertical: event.ringVertical, peakSpeed: event.peakSpeed,
      mode: event.directionMode, timing: event.timing,
    })
    playBeat(event.dir, at, true, event.tier, event.hand)
  }
  else if (event.type === "palm") playPalm(event.dir, at, event.hand, true)
  else if (event.hand === "left" && event.type === "strike") {
    // Without a camera the strike cannot say who is pointed at, so it answers whichever entrance is due.
    const target = chart?.entries && camera.hand?.("left") ? aimedSection() : null
    const found = target ? null : nearest(at, "left", "cue")
    if (target) playPoint(target, at)
    else if (found) playPoint(found.cue.part, at)
    else world.pose("left", "point")
  }
}

function upcomingRingBeat(hand, age, dir) {
  if (mode !== "playing" && mode !== "count-in") return null
  const found = nearest(inputNow() - age, hand, "beat")
  return found && found.cue.direction === dir && !found.cue.hits?.[hand] ? found : null
}

function ringPreviewDue(hand, age, dir) {
  const found = upcomingRingBeat(hand, age, dir)
  return Boolean(found && found.distance <= GOOD)
}

const ring = startRing({
  boundHands,
  // Do not reuse an earlier player's calibration, direction mode or personal offset.
  storage: pairedRun || (task && captureParams.get("protocol") === "paired") ? null : undefined,
  onGesture: onRing,
  freePalmActive: () => mode === "free" && freeReady,
  previewDue: ringPreviewDue,
  onPreview: ({ hand, age, dir }) => {
    if (ringPreviewDue(hand, age, dir)) world.pose(hand, "beatPreview", dir)
  },
  cutoffDue: (hand, age) => {
    if (mode === "rehearsal") return hand === "right" && lesson?.expected() === "cut"
    if (mode === "playing" || mode === "count-in") return Boolean(activeCutoff(inputNow() - age, hand))
    const at = ringEventAt(age)
    if (mode !== "free" || !canFreeStopGesture(hand, at)) return false
    const run = freeMix()
    if (!run) return false
    for (const part of selectedParts(hand)) {
      if (part && (run.open.has(part) || run.pending.has(part))) return true
    }
    return false
  },
  pointDue: hand => mode === "rehearsal" ? hand === "left" && lesson?.expected() === "point" : freePointDue(hand),
  // The camera answers where the ring is blind: up and down sit about 166 degrees apart in the
  // ring's own axes, so no threshold separates a down-stroke from the return of an up-stroke.
  // Synchronous and cheap — nothing in the beat path waits for a frame.
  cameraVerdict: (hand, at) => camera.verdict(hand, at),
  onDisagreement: (entry) => cameraLog.record({ ...entry, frames: camera.framesFor(entry.hand, entry.t) }),
  // Only a close, unscored cue for this hand can rescue a reversal that looks like a return.
  cueDue: (hand, age, dir) => {
    const found = upcomingRingBeat(hand, age, dir)
    return Boolean(found && found.distance <= PERFECT)
  },
})

const cameraPanel = createCameraPanel({
  tracker: camera,
  log: cameraLog,
  chip: document.querySelector("#camera-btn"),
  host: document.querySelector("#camera-panel"),
  offer: document.querySelector("#camera-offer"),
  stage: document.querySelector("#stage-camera"),
})
// A stored "on" is honoured without asking again; anything else leaves getUserMedia uncalled.
if (!captureHost) {
  cameraPanel.resume()
  cameraPanel.offerIfUnasked()
} else {
  cameraPanel.render()
  window.addEventListener("message", event => {
    if (event.source !== captureHost || event.origin !== window.location.origin) return
    if (event.data?.type === "ringsymphony-capture:received" && task === "explore") {
      lesson?.acknowledge(event.data.number)
    } else if (event.data?.type === "ringsymphony-capture:stop") {
      finishCapture("stopped")
      goHome()
      captureMessage("closed")
    }
  })
  captureMessage("ready")
}

function timingSummary() {
  if (!deltas.length) { timingEl.innerHTML = ""; settings.suggest(null); return }
  const early = deltas.filter((d) => d < -TIMING_EDGE).length
  const late = deltas.filter((d) => d > TIMING_EDGE).length
  const mean = Math.round(deltas.reduce((sum, d) => sum + d, 0) / deltas.length * 1000)
  const bias = mean === 0 ? "平均 刚好" : `平均${mean < 0 ? "偏早" : "偏晚"} ${Math.abs(mean)} ms`
  timingEl.innerHTML = `<small>全部得分动作 · 时间偏差</small><span class="early">偏早 ${early}</span><span>±${TIMING_EDGE * 1000} ms 内 ${deltas.length - early - late}</span><span class="late">偏晚 ${late}</span><span>${bias}</span>`
  settings.suggest(deltas.length >= 6 && Math.abs(mean) >= 15 ? mean : null)
}

// After a level, nudge 延迟补偿 toward the offset the player's ring beats actually showed.
//
// Only after a level, never during one: adjusting mid-play moves the judgement window while the
// player is adapting to it, and two identical strokes in the same level would be judged
// differently. Only the ring's compensation, never 设置's 判定延迟 — both are fed by the same
// measurement, so applying to both would correct the same error twice.
//
// The measurement is biased: reportError only records beats that landed within GOOD, so strokes
// far enough out to miss are never sampled and the mean understates the true offset, more so the
// worse the timing is. Hence a partial step rather than the full correction, and a cap: the
// estimate is a direction to move in, not a value to trust outright.
const AUTO_COMP_MIN_SAMPLES = 6
const AUTO_COMP_DEADZONE = 0.02
const AUTO_COMP_STEP = 0.6
const AUTO_COMP_MAX_MOVE = 0.08

function autoCompensate() {
  if (!ring?.input || ringDeltas.length < AUTO_COMP_MIN_SAMPLES) return
  const sorted = [...ringDeltas].sort((a, b) => a - b)
  const trim = Math.floor(sorted.length * 0.15)
  const center = sorted.slice(trim, sorted.length - trim)
  const median = (center[Math.floor((center.length - 1) / 2)] + center[Math.floor(center.length / 2)]) / 2
  if (Math.abs(median) < AUTO_COMP_DEADZONE) return
  const move = Math.max(-AUTO_COMP_MAX_MOVE, Math.min(AUTO_COMP_MAX_MOVE, median * AUTO_COMP_STEP))
  const before = ring.input.compensation
  ring.input.compensation += move
  const applied = Math.round((ring.input.compensation - before) * 1000)
  if (applied) toast(`已自动调整延迟补偿 ${applied > 0 ? "+" : ""}${applied} ms（指环面板可改）`)
}

function finish() {
  if (mode === "result") return
  stopLevel()
  world.syncBeats?.(0)
  const total = cues.length
  const percent = Math.round(((counts.perfect + counts.good * 0.5) / total) * 100)
  const stars = percent >= 90 ? 3 : percent >= 70 ? 2 : percent >= 40 ? 1 : 0
  accuracyEl.textContent = `${percent}%`
  document.querySelector("#perfect-rate").textContent = `${Math.round(counts.perfect / total * 100)}%`
  const achievement = document.querySelector("#achievement")
  const goodLimit = ["dawn", "canon", "joy"].includes(lastStudy.id) ? 3 : 5
  const beats = cues.filter(cue => cue.kind === "beat")
  const judged = beats.flatMap(cue => cue.hand === "both" ? Object.values(cue.hits ?? {}) : [cue])
  const wrong = judged.filter(hit => hit.reason === "方向不符").length
  const unclear = judged.filter(hit => hit.reason === "方向未识别").length
  const offTime = judged.filter(hit => Math.abs(hit.delta) > PERFECT).length
  const partial = beats.filter(cue => cue.hand === "both" && Object.keys(cue.hits ?? {}).length === 1).length
  const incomplete = partial + (rhythmRule() ? 0 : beats.filter(cue => cue.result === "good" && cue.reason &&
    !(cue.hand === "both" && Object.keys(cue.hits ?? {}).length === 1)).length)
  const valid = total - counts.miss - incomplete
  if (capturedRun) capturedRun.performance = { fullHits: valid, partial: incomplete, bestStreak,
    timingGood: counts.good - incomplete, wrong, unclear, offTime, weightedPercent: percent }
  finishCapture("complete")
  document.querySelector("#hit-rate").textContent = `${valid}/${total}`
  achievement.hidden = valid < total
  achievement.textContent = valid < total ? "" : counts.perfect === total ? rhythmRule() ? "节奏完美" : "完美演出 · 全 Perfect"
    : counts.good <= goodLimit ? "卓越演出 · 全命中" : "全命中"
  const tip = document.querySelector("#result-tip")
  tip.textContent = task && !pairedRun ? (rhythmRule() ? `节奏模式 · 方向奖励 ×${directionBonus}` : "本项已结束 · 保存后点击下一项") :
    partial ? "双手重音时，两侧箭头要同时落下。" :
    !rhythmRule() && unclear > wrong ? "有挥拍没读出方向，试试让起手和落点更分明。" :
    !rhythmRule() && wrong ? "节奏到了，方向还可以更准。跟着箭头的朝向挥拍。" :
    counts.miss ? "错过一拍不用补，跟着下一拍继续。" :
    rhythmRule() ? `方向奖励 ×${directionBonus} · 节奏分独立计算` : "节奏连贯，试试下一首曲子。"
  document.querySelector("#breakdown").open = false
  const review = document.querySelector("#beat-review")
  review.hidden = !beats.length
  review.textContent = `挥拍 · 最高连击 ${bestStreak}　方向不符 ${wrong}　方向未识别 ${unclear}　超出 ±${PERFECT * 1000} ms ${offTime}` +
    (partial ? `　双手只到一手 ${partial}` : "")
  countsEl.innerHTML = `<span class="perfect">Perfect ${counts.perfect}</span><span class="good">Good ${counts.good - incomplete}</span>${incomplete ? `<span>部分得分 ${incomplete}</span>` : ""}<span class="miss">Miss ${counts.miss}</span>`
  const gestures = cues.filter(cue => cue.kind !== "beat" && cue.result)
  dynamicsResultsEl.hidden = !gestures.length
  dynamicsResultsEl.innerHTML = gestures.map(cue => {
    const label = cue.kind === "cue" ? `点名${PART_INFO[cue.part].name}` : cue.kind === "cut" ? "收束" :
      cue.kind === "circle" ? "圈选" : cue.direction === "up" ? "渐强" : "渐弱"
    return `<span class="${cue.result}">${label} · ${cue.result.toUpperCase()}</span>`
  }).join("")
  timingSummary()
  showGestureReport()
  if (!task) autoCompensate()
  starsEl.innerHTML = [0, 1, 2].map((i) => `<i class="${i < stars ? "lit" : ""}">★</i>`).join("")
  setMode("result")
  statusEl.textContent = "结果"
}

// The per-sensor report on the result screen. Scoring tells the player how they did; this tells
// them whether the equipment agreed with them, which is a different question and the one that
// matters while the detection is still being tuned.
// The transitions detection does worst on. A conductor shapes each stroke from where the last
// one left their hand, so failures often cluster on specific pairs rather than on a direction —
// "up after left" cuts back toward centre and arrives diagonal, while "up after up" does not.
function worstTransitions(summary) {
  const rows = Object.entries(summary.transitions ?? {})
    .map(([key, row]) => ({ key, ...row, wrong: row.n - row.ringRight }))
    .filter((row) => row.n >= 2 && row.wrong)
    .sort((a, b) => b.wrong / b.n - a.wrong / a.n)
    .slice(0, 3)
  if (!rows.length) return ""
  const label = (key) => key.split("->").map((d) => DIR_LABEL[d] ?? d).join("→")
  const detail = (row) => `${label(row.key)} ${row.ringRight}/${row.n}${row.meanAngle != null ? ` <small>(${row.meanAngle}°)</small>` : ""}`
  return `<p class="report-confusion">最难的转换：${rows.map(detail).join(" · ")}</p>`
}

function showGestureReport() {
  const summary = gestureLog.summary()
  if (!reportEl) return
  reportEl.hidden = !summary.strokes && !Object.keys(summary.latency).length && !levelRingHands.size
  if (reportEl.hidden) {
    reportEl.innerHTML = ""
    return
  }
  const pct = (part) => part.answered ? Math.round((part.right / part.answered) * 100) + "%" : "—"
  const line = (label, part) => `<span><b>${label}</b> ${pct(part)} <small>(${part.right}/${part.answered}${part.silent ? `，${part.silent} 次未作答` : ""})</small></span>`
  const timing = summary.timing
  const latencyNames = { beat: "挥拍", palm: "抬压掌", strike: "前指", circle: "画圈", fist: "握拳" }
  const latencyText = Object.entries(summary.latency).map(([type, row]) =>
    `<span><b>${latencyNames[type]}</b> 检测 ${row.detectionDelayMs} ms · 传输 ${row.transportAgeMs} ms</span>`).join("")
  // Spread, not just the mean: a consistent offset is one slider away from fixed, a wide spread is
  // not correctable by any single number, and only the second means the player should keep practising.
  const timingText = timing
    ? `平均${timing.mean >= 0 ? "偏晚" : "偏早"} ${Math.abs(Math.round(timing.mean * 1000))} ms · 波动 ${Math.round(timing.spread * 1000)} ms`
    : "—"
  const worst = Object.entries(summary.confusion)
    .flatMap(([want, got]) => Object.entries(got).filter(([g, n]) => g !== want && n).map(([g, n]) => ({ want, got: g, n })))
    .sort((a, b) => b.n - a.n).slice(0, 3)
  const hands = Object.entries(summary.byHand).map(([hand, row]) => {
    if (!row.cues && !row.extra && !row.outside) return ""
    const side = hand === "left" ? "左手" : "右手"
    if (!levelRingHands.has(hand) && !row.matched && !row.outside) return `<p>${side}未接入指环</p>`
    if (!row.cues) return `<p>${side}无打拍任务，另收到 ${row.outside} 次挥拍事件</p>`
    const breakdown = Object.entries(row.directions).filter(([, d]) => d.total)
      .map(([dir, d]) => `${DIR_LABEL[dir]} ${d.ringCorrect}/${d.total}`).join("　")
    return `<p><b>${side}</b>　配对 ${row.matched}/${row.cues}　方向相符 ${row.correct}　错向 ${row.wrong}　未识别方向 ${row.unclear}　未检出 ${row.missing}　重复 ${row.extra}　窗外 ${row.outside}　偏早 ${row.early}　偏晚 ${row.late}</p>
      <p>指环方向符合谱面 / 目标数　${breakdown}</p>`
  }).join("")
  reportEl.innerHTML = `
    <details><summary>${summary.cues ? `指环与谱面对照　${summary.matched}/${summary.cues} 拍` : "动作记录与延迟"}</summary>
    ${hands}
    ${summary.cues ? `<p>每手每拍取最近一次，双手重音分开计数。未检出包括未出手、断流和漏检。下列百分比只统计有方向的回答。</p>
    <div class="report-row">${line("戒指方向", summary.ring)}${line("摄像头", summary.camera)}${line("最终采用", summary.fused)}</div>
    <div class="report-row"><span><b>时间</b> ${timingText}</span></div>` : "<p>本项只统计点名与力度。连续抬压掌可直接完成力度任务。</p>"}
    ${latencyText ? `<div class="report-row" aria-label="戒指延迟中位数">${latencyText}</div>` : ""}
    ${worst.length ? `<p class="report-confusion">常见误判：${worst.map((w) => `${DIR_LABEL[w.want]}→${DIR_LABEL[w.got]} ${w.n} 次`).join(" · ")}</p>` : ""}
    ${worstTransitions(summary)}
    ${Object.keys(summary.ringSilence).length ? `<p class="report-confusion">戒指未作答：${Object.entries(summary.ringSilence).map(([k, n]) => `${k} ${n}`).join(" · ")}</p>` : ""}
    ${Object.keys(summary.cameraSilence).length ? `<p class="report-confusion">摄像头未作答：${Object.entries(summary.cameraSilence).map(([k, n]) => `${k} ${n}`).join(" · ")}</p>` : ""}
    <button type="button" id="export-gestures" class="candy plain">导出本关记录</button></details>`
  // The stub DOM in the controller tests has no element-level querySelector; the report is a
  // diagnostic, so it degrades to not binding rather than taking the level down with it.
  const exportButton = reportEl.querySelector?.("#export-gestures")
  exportButton?.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([gestureLog.toJSON()], { type: "application/json" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `gestures-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`
    // In the document and revoked late: an anchor outside the document has its download attribute
    // ignored, and revoking straight after click() leaves the browser saving an empty file.
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  })
}

const levelRingHands = new Set()
let hintKey = ""
function updateLevelHints(left, right) {
  if (left) levelRingHands.add("left")
  if (right) levelRingHands.add("right")
  const key = `${left}/${right}`
  if (key === hintKey) return
  hintKey = key
  const hints = []
  if (rhythmRule()) hints.push("节奏优先 · 方向相符另记奖励")
  if (cues.some(cue => cue.kind === "beat")) {
    hints.push(right ? rhythmRule() ? "右手指环 · 跟拍" : "右手指环 · 按箭头挥拍" : "方向键或右侧滑动 · 右手打拍")
    if (chart.entries) hints.push(left ? rhythmRule() ? "左手指环 · 跟拍" : "左手指环 · 按箭头挥拍" : "I / J / K / L · 左手打拍")
  }
  if (cues.some(cue => cue.kind === "cue")) hints.push(left ? "左手前指 · 点名" : "点击乐手 · 点名")
  if (cues.some(cue => cue.kind === "circle")) hints.push(left ? "左手画一整圈 · 圈选" : "鼠标画圈 · 圈选")
  if (cues.some(cue => cue.kind === "dynamics")) {
    hints.push(`渐强 / 渐弱 · ${left ? "左手抬压掌" : "左手 E / D"} · ${right ? "右手抬压掌" : "右手 R / V"}`)
  }
  if (chart.entries) hints.push(left || right ? "握拳 · 收束" : "G · 收束")
  if (guidedLevel && (!pairedRun || !left || !right)) {
    const required = singleHand ? [singleHand] : ["left", "right"]
    const missing = required.filter(hand => !ring.input.live(hand))
    hintEl.textContent = missing.length ? "戒指断流，请检查连接后重试" :
      { rhythm: "右手按节奏挥拍 · 方向自选", left: "左手前指点名 · 抬掌渐强 · 压掌渐弱", right: "右手沿箭头挥拍 · 左手放松",
        both: "右手挥拍 · 左手前指点名、抬掌渐强、压掌渐弱", joy: "左右手跟随各自轨道 · 曲末右手握拳" }[task]
  } else hintEl.innerHTML = hints.map(text => `<span>${text}</span>`).join("")
}

function startLevelHints() {
  beatEnergy = directionBonus = streak = bestStreak = 0
  tallyLabel.textContent = rhythmRule() ? "节奏 · 方向奖励 ×0" : "得分"
  displayEffect(null)
  levelRingHands.clear()
  hintKey = ""
  updateLevelHints(ring.input.live("left"), ring.input.live("right"))
}

async function begin(study = lastStudy) {
  if (ring.prepare && !await ring.prepare(toast)) return
  if (!captureCanStart()) return
  const ringSnapshot = ring.input?.snapshot()
  // Only the template classifier needs calibration; the absolute one has nothing to be ready for,
  // so gating on it would make the no-calibration mode impossible to actually start a level in.
  if (ring.input?.live("right") && ringSnapshot.directionMode !== "absolute" && !ringSnapshot.direction.ready) {
    ring.openPanel()
    toast("请先完成右手四个方向的校准")
    return
  }
  // Neither hand needs calibration in absolute mode: the right hand reads direction off gravity,
  // and the left hand's palm detector already integrates along gravity, so its calibration was
  // only ever learning a sign that does not vary between wearers.
  if (ring.input?.live("left") && ringSnapshot.directionMode !== "absolute" && !ringSnapshot.palmCalibration.ready) {
    ring.openPanel()
    toast("请先完成左手抬掌/压掌校准")
    return
  }
  lastStudy = study
  ring.clearTiming()
  // Forget whatever the hands were doing before the level: otherwise the first beat can be
  // suppressed as the return of a stroke the player made on their way to starting.
  resetHandInput()
  ring.closePanel?.()
  settings.close()
  stopLevel()
  world.reset()
  lane.reset()
  chart = buildChart(study)
  if (singleHand === "right") chart.cues = chart.cues.filter(cue => cue.kind === "beat")
  if (task === "left") chart.cues = chart.cues.filter(cue => cue.kind !== "beat")
  cues = chart.cues.map((cue) => ({ ...cue, result: null }))
  gestureLog.begin(study, cues)
  counts = { perfect: 0, good: 0, miss: 0 }
  deltas = []
  ringDeltas = []
  tallyEl.textContent = "0000"
  tallyLabel.textContent = "SCORE"
  sessionTitle.textContent = study.title
  sessionSub.textContent = study.sub
  beatDots.forEach((dot, i) => { dot.hidden = i >= chart.meter })
  progressEl.style.width = "0%"
  setMode("count-in")
  statusEl.textContent = "预备"
  startLevelHints()
  world.setLevelHands(true)
  world.resize()
  lane.resize()
  const run = startCapture(study)
  await startLevel(chart, {
    onVoice: (part) => world.emit?.(part),
    onNote: (note) => world.note?.(note.part, note),
    onDone: () => { if (cues.every((cue) => cue.result)) finish() },
  })
  markCaptureClock(run)
  setDynamics(1)
}

async function beginPiece(piece) {
  if (ring.prepare && !await ring.prepare(toast)) return
  if (!captureCanStart()) return
  lastStudy = piece
  ring.clearTiming()
  resetHandInput()
  ring.closePanel?.()
  settings.close()
  stopLevel()
  world.reset()
  lane.reset()
  chart = buildPieceChart(piece)
  cues = chart.cues.map((cue) => ({ ...cue, result: null }))
  gestureLog.begin(piece, cues)
  ringDeltas = []
  counts = { perfect: 0, good: 0, miss: 0 }
  deltas = []
  tallyEl.textContent = "0000"
  tallyLabel.textContent = "SCORE"
  sessionTitle.textContent = piece.title
  sessionSub.textContent = piece.sub
  beatDots.forEach((dot, i) => { dot.hidden = i >= chart.meter })
  progressEl.style.width = "0%"
  setMode("count-in")
  statusEl.textContent = "预备"
  startLevelHints()
  world.setLevelHands(true)
  world.resize()
  lane.resize()
  const run = startCapture(piece)
  const clock = await startPiece(chart, {
    onVoice: (part) => world.emit?.(part),
    onNote: (note) => world.note?.(note.part, note),
  })
  chart.duration = clock.duration
  chart.countIn = clock.countIn
  markCaptureClock(run)
  setDynamics(1)
}

// ---------- Free conducting ----------

async function beginFree() {
  if (ring.prepare && !await ring.prepare(toast)) return
  if (!captureCanStart()) return
  freeStep = 0
  stopLevel()
  resetHandInput()
  mouseX = null
  world.reset()
  conductor.reset()
  chart = null
  dynamics = 1
  ending = false
  freeReady = false
  freePlaying = false
  freeCenterPromptAt = null
  freeCenteredAt = null
  clearSelection()
  camera.resetPointerCentering?.()
  swingEar = createSwingEar()
  const sessionEar = swingEar
  sessionTitle.textContent = "第一号吉诺佩第"
  sessionSub.textContent = "Erik Satie · Paul De Bra 编配 · 3/4"
  tallyLabel.textContent = "BPM"
  tallyEl.textContent = String(FREE_BPM)
  progressEl.style.width = "0%"
  setMode("free")
  beatDots.forEach((dot, i) => { dot.hidden = i >= FREE_METER })
  statusEl.textContent = "加载乐器音色"
  hintEl.textContent = "停稳 0.6 秒选中 · 前指起奏 · 握拳停止已选 · 空选时双手同时握拳收束"
  world.setLevelHands(false)
  world.showChamber?.(true)
  world.resize()
  lane.resize()
  lane.update(0, null, [])
  try {
    const ready = await startFree({
      onNote: (note) => world.note?.(note.part, note),
      onEnded: () => {
        if (mode !== "free" || swingEar !== sessionEar) return
        freePlaying = false
        ending = false
        if (capturedRun?.free) {
          recordFreeAction("performance-ended")
          finishCapture(tempoTest ? "interrupted" : "complete")
          if (tempoTest) { goHome(); return }
        }
        conductor.reset()
        swingEar.reset()
        tallyEl.textContent = String(FREE_BPM)
      },
    })
    if (ready === false || mode !== "free" || swingEar !== sessionEar) return
    freeReady = true
    ensureFreeCapture()
    // Tempo tests use the ring alone. A camera-off session never sets freeCenteredAt.
    if (tempoTest) {
      tempoStudy = startTempoStudy(tempoStudyContext(), tempoStudyClock, capturedRun.free)
      hintEl.textContent = "右手跟随节拍灯 · 左手放松"
    }
    sampleFreeCapture(true)
  } catch (error) {
    if (mode !== "free" || swingEar !== sessionEar) return
    console.error(error)
    goHome()
    toast("音乐加载失败，请重新进入自由指挥")
  }
}

const names = (list) => list.map((part) => PART_INFO[part].name).join("、")

// Two independent ring events can arrive a few frames apart. When both hands
// have groups ready at rest, collect their opening points onto one downbeat.
function pointToStart(hand) {
  const now = performance.now() / 1000
  flushOpeningPoint(now)
  if (freePlaying || !handSelections.left.size || !handSelections.right.size) return freeStart(hand)
  if (!openingPoint) openingPoint = { hand, until: now + OPENING_POINT_GRACE }
  else if (openingPoint.hand !== hand) {
    openingPoint = null
    startFreePerformance(FREE_HANDS.map(side => ({ hand: side, parts: [...handSelections[side]] })))
  }
}

function flushOpeningPoint(now) {
  if (!openingPoint || now < openingPoint.until) return
  const { hand } = openingPoint
  openingPoint = null
  freeStart(hand)
}

function freeStart(hand = null) {
  if (!freeReady || ending || freeNeedsCentering()) return
  ensureFreeCapture()
  const selection = selectedParts(hand)
  const list = [...selection]
  if (freePlaying) {
    const changed = queueFreeSections(list, true)
    if (changed.length) {
      clearSelection(hand)
      world.pose(hand ?? "left", "point", changed[0])
      toast(`${names(changed)} · 下一拍加入`)
      recordFreeAction("sections-start", { hand: hand ?? "left", parts: changed })
    } else if (!list.length) {
      toast("点选或圈选要起奏的乐手")
    }
    return
  }
  startFreePerformance([{ hand, parts: list.length ? list : PARTS }])
}

function startFreePerformance(groups) {
  if (tempoTest && (!tempoStudy || tempoStudy.read().testSec < -0.12)) return
  conductor.reset()
  dynamics = 1
  const parts = [...new Set(groups.flatMap(group => group.parts))]
  freePlaying = playFree(parts)
  if (freePlaying) {
    for (const group of groups) {
      clearSelection(group.hand)
      world.pose(group.hand ?? "left", "point", group.parts[0])
    }
  }
  recordFreeAction("performance-start", { hand: groups.length === 2 ? "both" : groups[0].hand ?? "left", parts, accepted: freePlaying })
}

function freeStop(hand = null) {
  if (!freePlaying || ending) return false
  // Muting even the last section keeps the score's clock alive. A later entry
  // joins the current bar rather than creating a fresh performance at bar one.
  const selection = selectedParts(hand)
  const list = [...selection]
  // Selection can be cleared or toggled independently of the motion events.
  // An empty target must never expand a local cutoff to the entire ensemble.
  if (!list.length) {
    toast("对准或选中要停止的乐手，也可按 A 全选")
    recordFreeAction("sections-stop-ignored", { hand: hand ?? "left", reason: "no-selection" })
    return false
  }
  const changed = queueFreeSections(list, false, true)
  if (changed.length) {
    world.pose(hand ?? "left", "fist")
    toast(`${names(changed)} · 停止`)
    recordFreeAction("sections-stop", { hand: hand ?? "left", parts: changed })
    clearSelection(hand)
  }
  return changed.length > 0
}

function stopOrchestra() {
  if (!freePlaying || ending) return
  ending = true
  recordFreeAction("ensemble-cut", { parts: [...(freeMix()?.open ?? [])] })
  for (const hand of FREE_HANDS) world.pose(hand, "fist")
  endFree()
}
document.querySelector("#free-enter").addEventListener("click", () => freeStart())
document.querySelector("#free-mute").addEventListener("click", () => freeStop())
document.querySelector("#free-end").addEventListener("click", stopOrchestra)

function freeSolo(hand = null) {
  if (!freePlaying || ending) return
  const selection = selectedParts(hand)
  if (selection.size > 1) { toast("选一位乐手领奏"); return }
  const part = selection.values().next().value ?? null
  if (queueFreeSolo(part)) {
    recordFreeAction("solo", { part })
    clearSelection(hand)
    toast(part ? "下一个两小节边界换领奏" : "下一个两小节边界回到合奏")
  }
}

function freeNudge(direction, hand, fromRing) {
  if (!freePlaying || ending) return
  world.pose(hand, "palm", direction)
  const duration = 60 / conductor.bpm * FREE_METER
  const owner = fromRing ? hand : null
  const list = [...selectedParts(owner)]
  if (list.length) {
    setFreeSectionDynamics(list, direction, duration)
  } else {
    dynamics = Math.max(0.4, Math.min(1.6, dynamics + (direction === "up" ? 0.2 : -0.2)))
    setDynamics(dynamics, duration)
  }
  const target = list.length ? names(list) : "全体"
  recordFreeAction("dynamics", { hand, direction, dynamics, parts: list.length ? list : PARTS })
  clearSelection(owner)
  toast(`${target} · ${direction === "up" ? "渐强" : "渐弱"}`)
}

function freeBeat(direction, hand = "right", at = performance.now() / 1000, stroke, animate = true) {
  if (!freeReady || ending || freeNeedsCentering()) return
  // The first accepted beat starts the performance. Later beats only conduct it.
  const editingSelection = pointer?.trail || FREE_HANDS.some(side => ringLassos[side])
  if (!freePlaying && !dwellSelection.size && (!stroke || !editingSelection)) freeStart(stroke ? hand : null)
  if (animate) world.pose(hand, "beat", direction || "down")
  if (!freePlaying) return
  const tap = conductor.tap(at)
  if (!tap) return
  const { bpm } = tap
  if (stroke) setFreeExpression(conductor.stroke(stroke))
  if (bpm !== null) {
    if (tempoStudy) tempoStudy.hasEstimate = true
    setTempo(bpm, stroke?.age)
    tallyEl.textContent = String(Math.round(bpm))
  }
  recordFreeAction("beat", { hand, direction, bpm: conductor.bpm })
}

function levelView(playing, levels) {
  const view = {}
  const waiting = new Set(cues.filter((cue) => cue.kind === "cue" && !cue.result).map((cue) => cue.part))
  for (const part of PARTS) {
    const on = playing.has(part)
    view[part] = { label: on ? "演奏中" : waiting.has(part) ? "等你点名" : "休息中", on, pending: !on && waiting.has(part), level: levels[part] }
  }
  return view
}

const emptyParts = new Map()
const waitingParts = new Set()

function freeLoop() {
  const now = performance.now() / 1000
  flushOpeningPoint(now)
  flushFreeBeats(now)
  for (const hand of FREE_HANDS) {
    if (ringLassos[hand] && (ending || !ring.input.live(hand))) clearRingLasso(hand)
  }
  if (freeReady && freeNeedsCentering()) {
    // Give the player a moment to raise both hands before measuring a steady hold.
    freeCenterPromptAt ??= now
    if (camera.updatePointerCentering(now - freeCenterPromptAt >= 1, true)) freeCenteredAt = now
  } else {
    freeCenterPromptAt = null
    camera.updatePointerCentering?.(false)
  }
  sampleFreeAim()
  for (const hand of FREE_HANDS) {
    detectCameraLasso(hand)
    const cursor = handCursors[hand]
    cursor.hidden = !freeAims[hand]
    if (freeAims[hand]?.stale) cursor.dataset.stale = "true"
    else delete cursor.dataset.stale
    if (freeAims[hand]) {
      const { x, y } = aimPixels(hand)
      cursor.style.left = `${x}px`
      cursor.style.top = `${y}px`
    }
    const lasso = ringLassos[hand]
    if (lasso && !lasso.cancelled) {
      if (freeAims[hand]?.source === "camera") recordAim(hand)
      if (lasso.drawn !== lasso.trail.length) {
        showLasso(lasso.trail, lassoPaths[hand])
        lasso.drawn = lasso.trail.length
      }
    }
  }
  const hovered = new Set()
  const dwellProgress = new Map()
  for (const hand of FREE_HANDS) {
    const part = freeAims[hand] && aimedSection(hand)
    if (part) hovered.add(part)
    const progress = advanceDwell(hand, part, now)
    if (progress) dwellProgress.set(part, Math.max(progress, dwellProgress.get(part) ?? 0))
  }
  const previewSelection = new Set()
  if (pointer?.trail && hasLassoArea(pointer.trail)) {
    for (const part of lassoParts(pointer.trail, world.screenPositions())) previewSelection.add(part)
  } else {
    let editing = false
    for (const hand of FREE_HANDS) {
      const lasso = ringLassos[hand]
      const drawing = lasso && !lasso.cancelled && hasLassoArea(lasso.trail)
      const parts = drawing ? lassoParts(lasso.trail, world.screenPositions()) : handSelections[hand]
      if (drawing) editing = true
      for (const part of parts) previewSelection.add(part)
    }
    if (!editing) for (const part of sharedSelection) previewSelection.add(part)
  }
  const run = freeMix()
  const open = run?.open ?? waitingParts
  const pending = run?.pending ?? emptyParts
  const beats = freePlaying ? Math.max(0, transportBeats()) : 0
  const bar = Math.min(FREE_BARS, Math.floor(beats / FREE_METER) + 1)
  progressEl.style.width = `${Math.min(100, beats / FREE_SCORE.endBeat * 100)}%`
  beatDots.forEach((dot, i) => dot.classList.toggle("active", freePlaying && Math.floor(beats) % FREE_METER === i))
  const centering = freeReady && freeNeedsCentering()
  const statusText = freePlaying ? `第 ${bar} / ${FREE_BARS} 小节`
    : centering ? "校准双手" : freeCenteredAt !== null ? "可以起奏" : "等待起奏"
  if (freeReady && statusEl.textContent !== statusText) statusEl.textContent = statusText
  const selectedNow = selectedParts()
  document.querySelector("#free-enter").disabled = !freeReady || centering || ending || (freePlaying && !selectedNow.size)
  document.querySelector("#free-mute").disabled = !freePlaying || ending || !selectedNow.size
  document.querySelector("#free-end").disabled = !freePlaying || ending
  const selectedHint = sharedSelection.size ? `已选 ${names([...sharedSelection])}` : FREE_HANDS
    .filter(hand => handSelections[hand].size)
    .map(hand => `${hand === "left" ? "左手" : "右手"}已选 ${names([...handSelections[hand]])}`).join(" · ")
  let hint = !freeReady ? "" : ending ? "小节结束后收束"
    : selectedHint || (freePlaying ? "" : "挥第一拍、前指或按 F 起奏")
  if (centering) hint = "双手自然分开，左手放左边、右手放右边，保持不动约 2 秒"
  else if (freeReady && !ending) {
    const drawing = FREE_HANDS.filter(hand => ringLassos[hand] && !ringLassos[hand].cancelled)
    const positionHint = drawing.length
      ? `${drawing.map(hand => hand === "left" ? "左手" : "右手").join("、")}圈选中 · 松开按钮确认`
      : FREE_HANDS.some(hand => ringLassos[hand]?.cancelled) ? "跟踪已中断 · 请松开按钮后重新圈选"
      : !FREE_HANDS.some(hand => freeAims[hand] && !freeAims[hand].stale)
        ? cameraPositionActive() ? "请把手放入摄像头画面，用光标绕乐手画圈" : "手势圈选请先开启摄像头 · 也可用鼠标圈选"
        : ""
    if (positionHint) hint = [hint, positionHint].filter(Boolean).join(" · ")
  }
  if (freeReady && !centering && !ending && !FREE_HANDS.some(hand => ringLassos[hand])) {
    if (task === "free") {
      const goals = [["flute"], ["flute", "violin"], ["violin"]]
      const goal = goals[freeStep]
      if (freePlaying && goal && !pending.size && open.size === goal.length && goal.every(part => open.has(part))) {
        freeStep++
        recordFreeAction("task-step", { step: freeStep, parts: [...open] })
      }
      const next = ["只选长笛，前指或按 F 起奏", "选小提琴，前指或按 F 加入", "重新选长笛，握拳或按 G 停止", "已完成 · 点击「结束体验」"][freeStep]
      const extra = [...open].filter(part => !goals[freeStep]?.includes(part))
      hint = freeStep < 3 && extra.length ? `只选${names(extra)}，握拳或按 G 停止` : next
      if (freeStep === 1 && !open.has("flute")) hint = "重新选长笛，前指或按 F 加入"
      if (freeStep === 2 && !open.has("violin")) hint = "重新选小提琴，前指或按 F 加入"
      if (pending.size) hint = "等待下一拍加入"
      const state = `已起奏 · ${open.size ? names([...open]) : "无"}　｜　${selectedHint || "当前未选中"}　｜　可点击乐手切换选择`
      if (hintEl.textContent !== state) hintEl.textContent = state
    } else if (selectedHint) {
      hint = selectedHint + " · 前指起奏，握拳停止"
    } else if (freePlaying && open.size) {
      hint = "停稳 0.6 秒选中 · 前指加入 · 握拳停止"
    }
  }
  if (tempoStudy) {
    const preparing = tempoStudy.read().testSec < 0
    statusEl.textContent = preparing ? "预备" : freePlaying ? "跟拍中" : "请挥拍"
    hint = preparing ? "先听四拍，暂不挥手" : "每响一声，右手挥一拍"
  }
  if (centering || (freeReady && !freePlaying && freeCenteredAt !== null) || task === "free") cueHintEl.dataset.handCue = ""
  else delete cueHintEl.dataset.handCue
  if (cueHintEl.textContent !== hint) cueHintEl.textContent = hint
  const levels = partLevels?.() || {}
  const view = Object.fromEntries(PARTS.map((part) => {
    const plan = pending.get(part)
    const solo = run?.solo === part
    const soloQueued = run?.soloPlan?.part === part
    const label = plan ? (plan.open ? "下一拍加入" : "下一拍停止")
      : soloQueued ? "等待领奏" : solo ? "领奏" : open.has(part) ? "已起奏" : "休息"
    return [part, { label, on: open.has(part), selected: previewSelection.has(part), pending: Boolean(plan) || soloQueued,
      solo, ducked: Boolean(run?.solo && open.has(part) && !solo), level: levels[part] }]
  }))
  hud.update(view)
  world.update(beats * 60 / FREE_BPM, open, {
    selected: previewSelection, handSelections, hovered, dwellProgress, pending, solo: run?.solo ? new Set([run.solo]) : null, dynamics: currentDynamics(),
    beatPhase: beats % 1, beatHz: FREE_BPM / 60,
  })
  if (tempoStudy?.update(freePlaying && tempoStudy.hasEstimate ? conductor.bpm : null)) {
    finishCapture("complete")
    goHome()
    return
  }
  sampleFreeCapture()
}

function loop() {
  requestAnimationFrame(loop)
  if (mode === "tour" || mode === "rehearsal") return lesson?.frame()
  if (mode === "free") return freeLoop()
  if (!chart || mode === "home" || mode === "result") {
    return
  }
  const now = Math.max(0, songSeconds())
  const warn = Math.min(2, chart.beat * 2)
  if (mode === "count-in" && now >= chart.countIn) {
    mode = "playing"
    statusEl.textContent = "演奏"
  }
  progressEl.style.width = `${Math.min(100, now / chart.duration * 100)}%`
  const beatStep = chart.beatStep ?? chart.beat
  const conductingBeat = now < chart.countIn
    ? now / chart.beat
    : (now - chart.countIn) / beatStep
  beatDots.forEach((dot, i) => dot.classList.toggle("active", Math.floor(conductingBeat) % chart.meter === i))
  const inputAt = now - settings.latency
  // An assist earned just before the deadline keeps its last 120 ms of animation.
  const activeSwell = cues.find(cue => cue.kind === "dynamics" && !cue.result &&
    (heldCueOpen(cue, inputAt) || swellStates.get(cue)?.finishing))
  if (activeSwell) followSwell(activeSwell, inputAt)
  const approachingCut = cues.find(cue => cue.kind === "cut" && !cue.result &&
    inputAt >= cue.time - cutoffLead() - PERFECT && inputAt <= cue.time + GOOD)
  const nextGesture = approachingCut ?? cues.find(cue => {
    if (cue.kind === "beat" || cue.result) return false
    const at = cue.kind === "cut" || cue.kind === "dynamics" ? inputAt : now
    return cue === activeSwell || at <= (cue.until ?? cue.time + GOOD)
  })
  const leftRing = ring.input.live("left")
  const rightRing = ring.input.live("right")
  updateLevelHints(leftRing, rightRing)
  delete cueHintEl.dataset.point
  let hint
  let handCue = false
  const gestureLead = (cue) => cue.kind === "cut" ? chart.beat * 2 : cue.kind === "dynamics" ? chart.beat * 1.25 : warn
  if (now < chart.countIn) hint = `预备 · ${chart.meter - Math.min(chart.meter - 1, Math.floor(now / chart.beat))}`
  else if (nextGesture && nextGesture.time - now < gestureLead(nextGesture)) {
    handCue = nextGesture.kind === "cue" || nextGesture.kind === "dynamics" || nextGesture.kind === "circle" || nextGesture.kind === "cut"
    if (nextGesture.kind === "cue") {
      const ready = inputAt < nextGesture.time - PERFECT
      const name = PART_INFO[nextGesture.part].name
      cueHintEl.dataset.point = ready ? "prepare" : "go"
      hint = ready ? `准备点名 · ${name}` : `${leftRing ? "现在前指" : "现在点击"} · ${name}`
    }
    else if (nextGesture.kind === "circle") {
      const action = leftRing ? "左手画一整圈" : "鼠标画圈"
      const prepare = now - settings.latency < nextGesture.time - 0.15
      hint = `${prepare ? "准备 · " : ""}${action} · ${names(nextGesture.parts)}`
    } else if (nextGesture.kind === "cut") {
      const action = task === "joy" ? "右手握拳 · 收束" : leftRing || rightRing ? "握拳 · 收束" : "按 G · 收束"
      hint = inputAt < nextGesture.time - cutoffLead() ? `准备 · ${action}` : action
    }
    else {
      const action = nextGesture.direction === "up" ? "抬掌 · 渐强" : "压掌 · 渐弱"
      const { owner, freeHand } = swellFor(nextGesture)
      const side = (owner ?? freeHand) === "left" ? "左手" : "右手"
      hint = nextGesture === activeSwell ? `${action} · ${owner ? "" : "建议"}${side}` : `准备 · ${side}${action}`
    }
  } else if (chart.musicEnd !== undefined && now >= chart.musicEnd) hint = "收束 · 结算中"
  else if (task === "left") hint = "左手放松，等待点名或力度提示"
  else hint = rhythmRule() ? "箭头触线时挥拍 · 方向自选" : "箭头触线时，沿箭头方向挥拍"
  if (handCue) cueHintEl.dataset.handCue = ""
  else delete cueHintEl.dataset.handCue
  if (activeSwell && nextGesture === activeSwell) {
    const remaining = (activeSwell.until - inputAt) / (activeSwell.until - activeSwell.time)
    cueHintEl.dataset.swell = ""
    cueHintEl.style.setProperty?.("--remaining", Math.min(1, Math.max(0, remaining)))
  } else delete cueHintEl.dataset.swell
  if (cueHintEl.textContent !== hint) cueHintEl.textContent = hint
  if (mode === "playing") {
    const bar = Math.min(chart.bars, Math.floor((now - chart.countIn) / (chart.meter * chart.beat)) + 1)
    if (bar > 0) statusEl.textContent = `第 ${bar} / ${chart.bars} 小节`
  }
  // A positive input delay judges gestures earlier, so a cue must stay open that much longer.
  const delay = Math.max(0, settings.latency)
  for (const cue of cues) {
    const ringCue = (cue.hand !== "left" && rightRing) || (cue.hand !== "right" && leftRing)
    const grace = (ringCue ? RING_GESTURE_GRACE[cue.kind] ?? 0.5 : LATE_GRACE) + delay
    const openUntil = (cue.kind === "cue" ? cue.time + GOOD : cue.until ?? cue.time + GOOD) + grace
    // Delayed ring events can still arrive after the visible window closes.
    // Only their original gesture time is eligible for scoring.
    cue.openUntil = openUntil
    if (!cue.result && now > openUntil && !swellStates.get(cue)?.finishing) {
      const single = cue.hits?.left || cue.hits?.right
      if (single) scoreCue(cue, "good", single.delta, single.reason ?? "仅单手命中")
      else scoreCue(cue, "miss")
    }
  }
  if (now >= chart.duration && cues.every((cue) => cue.result)) return finish()
  const playing = new Set(chart.entries ? chart.entries.on : ["piano", "cello"])
  if (!chart.entries) {
    if (cues.some((cue) => cue.kind === "cue" && cue.part === "violin" && cue.result && cue.result !== "miss")) playing.add("violin")
    if (cues.some((cue) => cue.kind === "cue" && cue.part === "flute" && cue.result && cue.result !== "miss")) playing.add("flute")
  } else {
    const barNow = Math.max(0, Math.floor((now - chart.countIn) / (chart.meter * chart.beat)))
    for (const [part, starts] of Object.entries(chart.entries)) {
      if (typeof starts === "number" && barNow >= starts) playing.add(part)
    }
  }
  hud.update(levelView(playing, partLevels?.() || {}))
  const gestureParts = (cue) => {
    if (cue.kind === "cut") return [...playing]
    if (cue.parts === "all") return [...PARTS]
    if (Array.isArray(cue.parts)) return cue.parts
    return cue.part ? [cue.part] : []
  }
  const pending = new Map()
  const pointCues = new Map()
  for (const cue of cues) {
    if (cue.kind === "cue" && !pointCues.has(cue.part)) {
      const start = Math.max(0, cue.time - warn)
      const end = cue.result ? cue.time + 0.16 : cue.openUntil ?? cue.time + 0.4
      if (cue.result !== "miss" && now >= start && now <= end) {
        pointCues.set(cue.part, Math.min(1, (now - start) / (cue.time - start)))
      }
    }
    if (cue.result || cue.kind === "beat" || (cue.kind === "dynamics" && cue !== activeSwell)) continue
    const early = gestureLead(cue)
    if (now < cue.time - early || now > (cue.openUntil ?? cue.until ?? cue.time + 0.4)) continue
    for (const part of gestureParts(cue)) pending.set(part, "in")
  }
  // Canon and Nachtmusik end a swell on the cutoff. Keep a moving wall on
  // stage through its scoring frame while the text already cues the cutoff.
  const movingSwell = activeSwell && swellFor(activeSwell).owner ? activeSwell : null
  const soon = movingSwell ?? approachingCut ?? activeSwell ?? cues.find((cue) => {
    if (cue.result || cue.kind === "beat" || cue.kind === "dynamics") return false
    const early = gestureLead(cue)
    return now >= cue.time - early && now <= (cue.openUntil ?? cue.until ?? cue.time + 0.4)
  }) ?? cues.find(cue => cue.showEndUntil > now)
  const early = soon ? gestureLead(soon) : warn
  const clock = soon && soon.until ? Math.min(1, Math.max(0, (now - soon.time) / Math.max(0.001, soon.until - soon.time))) : 1
  const progress = soon?.kind === "dynamics" ? (soon.result ? 1 : swellFor(soon).progress) : clock
  const arrive = soon ? Math.min(1, Math.max(0, (now - (soon.time - early)) / early)) : 0
  const prompt = soon && {
    kind: soon.kind === "cue" ? "point" : soon.kind === "dynamics" ? "swell" : soon.kind,
    part: soon.part,
    parts: soon.kind === "cut" ? [...playing] : (soon.parts || (soon.part ? [soon.part] : "all")),
    dir: soon.direction,
    progress,
    lift: soon.direction === "down" ? 1 - progress : progress,
  }
  // Keep the center of the stage clear. Entrance meters are anchored to the players.
  const meterCue = movingSwell ?? (handCue ? nextGesture : null)
  const levelMeter = meterCue && ["dynamics", "cut"].includes(meterCue.kind)
    ? Math.max(0, Math.min(1, 1 - (meterCue.time - now) / gestureLead(meterCue)))
    : null
  const scoreLine = conductLine(now)
  lane.update(now, chart, world.screenPositions())
  const aimed = aimedSection()
  const selected = new Set()
  if (aimed) selected.add(aimed)
  const beatPhase = conductingBeat % 1
  const wall = performance.now() / 1000
  if (pointFlash && pointFlash.until <= wall) pointFlash = null
  if (missFlash && missFlash.until <= wall) missFlash = null
  world.syncBeats?.(now, cues, beatStep)
  world.update(now, playing, { selected, pending, pointCues, prompt, levelMeter, score: scoreLine, dynamics: currentDynamics() * (1 + beatEnergy * 0.075), beatPhase, arrive, miss: missFlash, pointHit: pointFlash })
}

// In the levels, a hand that has a streaming ring is driven by the ring only; keyboard and mouse take over otherwise.
const manual = (hand) => mode === "free" || (!guidedLevel && !ring?.input?.live?.(hand))

let mouseX = null
function aimedSection(hand = "left") {
  if (mode === "free" && freeAims[hand]?.stale) return null
  if (mode === "free" && freeAims[hand]) {
    const point = aimPixels(hand)
    let nearest = null
    const radius = Math.max(44, Math.min(100, view.clientHeight * 0.12))
    let distance = radius
    let lowerTarget = null
    for (const { part, x, y, feetY, instrumentBox } of world.screenPositions()) {
      const dx = point.x - x, dy = point.y - y
      const gap = Math.hypot(dx, dy)
      if (gap < distance) { nearest = part; distance = gap }
      // Extend the side players' hover area down to their feet, tapering at the floor.
      if (feetY > y && dy > 0) {
        const height = Math.max(radius, feetY - y + radius * 0.2)
        if (Math.hypot(dx / radius, dy / height) < 1) lowerTarget = part
      }
      if (instrumentBox && point.x >= instrumentBox.left && point.x <= instrumentBox.right &&
          point.y >= instrumentBox.top && point.y <= instrumentBox.bottom) lowerTarget = part
    }
    return nearest ?? lowerTarget
  }
  if (mode === "free") return null
  const seen = camera.hand?.("left")
  const x = seen ? (1 - seen.x) * view.clientWidth : mouseX
  if (x == null) return null
  return world.sectionAt?.(x) || null
}

const HAND_WORD = { right: "右手打拍", left: "左手打拍", both: "双手重音", free: "放手", cut: "收束" }
const HAND_MARK = { right: "右", left: "左", both: "双", free: "—", cut: "收" }
function conductLine(now) {
  if (!conductEl) return ""
  const phrases = chart?.phrases
  if (!phrases) { conductEl.hidden = true; return "" }
  const bar = Math.max(0, Math.min(chart.bars - 1, Math.floor((now - chart.countIn) / (chart.meter * chart.beat))))
  const phrase = phrases.find((item) => bar >= item.bar && bar < item.bar + item.bars) || phrases[0]
  const note = (phrase.cues || []).map((cue) => cue.kind === "point" ? `指${PART_INFO[cue.part].name}` : cue.kind === "circle" ? "画圈" : cue.dir === "up" ? "渐强" : "渐弱").join(" · ")
  const step = chart.beatStep ?? chart.beat
  const next = cues.find(c => !c.result && c.time >= now - 0.08 && (c.kind === "beat" || c.kind === "cut"))
  const from = phrase.hand === "both" ? "right" : phrase.hand
  const upcoming = cues.find(c => c.kind === "beat" && c.time > now + 0.08 && c.time <= now + 2 * step && c.hand !== from)
  const remaining = upcoming && Math.ceil((upcoming.time - now) / step)
  const message = next?.kind === "cut" ? "结束打拍 · 准备收束" :
    next?.hand === "both" ? "下一拍双手 · 随后右手" :
    upcoming ? `${remaining} 拍后${upcoming.hand === "both" ? "双手重音" : "换" + HAND_WORD[upcoming.hand]}` :
    HAND_WORD[next?.hand ?? from]
  const title = `第 ${bar + 1} 小节 · ${message}${note && next?.kind !== "cut" ? ` · ${note}` : ""}`
  conductEl.hidden = false
  if (conductTitle.textContent !== title) {
    conductTitle.textContent = title
    conductMarks.innerHTML = Array.from({ length: Math.min(8, chart.bars - bar) }, (_, i) => {
      const at = bar + i
      const here = phrases.find((item) => at >= item.bar && at < item.bar + item.bars)
      const mark = here?.hand === "both" && (here.bar !== at || (i === 0 && next?.hand !== "both")) ? "right" : here?.hand
      return `<i class="${i === 0 ? "now" : ""}">${HAND_MARK[mark] || ""}</i>`
    }).join("")
  }
  return title
}

window.addEventListener("keydown", (event) => {
  if (mode === "tour") return
  if (mode === "rehearsal") {
    const eventKey = lessonKeys[event.key] ?? lessonKeys[event.key.toLowerCase()]
    if (eventKey && !event.repeat && !task && !ring.input.live(eventKey[1])) {
      event.preventDefault()
      lesson?.accept({ type: eventKey[0], hand: eventKey[1], dir: eventKey[2] })
    }
    return
  }
  if (guidedLevel) return
  if (document.querySelector(".ring-rerecord")?.open) return
  if (event.repeat) return
  const beat = { ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up" }[event.key]
  if (beat) {
    event.preventDefault()
    const at = inputNow()
    let which = "right"
    if (mode === "playing" || mode === "count-in") {
      const left = nearest(at, "left", "beat")
      const right = nearest(at, "right", "beat")
      if (left && (!right || left.distance < right.distance)) which = "left"
    }
    if (manual(which)) playBeat(beat, at, false, "strong", which)
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (key === "e" && manual("left")) playPalm("up")
  if (key === "d" && manual("left")) playPalm("down")
  const leftBeat = { i: "up", j: "left", k: "down", l: "right" }[key]
  if (leftBeat && manual("left")) playBeat(leftBeat, inputNow(), false, "strong", "left")
  if (key === "r" && manual("right")) playPalm("up", inputNow(), "right")
  if (key === "v" && manual("right")) playPalm("down", inputNow(), "right")
  if (mode !== "free") {
    if (key === "g") playCut()
    return
  }
  const part = PARTS.find((name) => PART_INFO[name].key === key)
  if (part) playPoint(part)
  if (key === "f") freeStart()
  if (key === "g") freeStop()
  if (key === "s") freeSolo()
  if (key === "a") replaceSelection(null, PARTS)
  if (key === "Escape") clearSelection()
})

function local(event) {
  const rect = view.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function showLasso(trail, path = lassoPath, close = true) {
  if (pathLength(trail) > 2) {
    path.setAttribute("d", "M" + trail.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L") + (close ? " Z" : ""))
  }
}

function resetCameraLassos() {
  for (const hand of FREE_HANDS) {
    cameraLassos[hand].reset()
    if (confirmedLoops[hand]) lassoPaths[hand].setAttribute("d", "")
    confirmedLoops[hand] = null
  }
}

view.addEventListener("pointerdown", (event) => {
  if (FREE_HANDS.some(hand => ringLassos[hand])) return
  if (mode === "free") resetCameraLassos()
  view.setPointerCapture(event.pointerId)
  const circle = manual("left") && chart?.entries && (mode === "playing" || mode === "count-in") && nearest(inputNow(), "left", "circle")
  pointer = { x: event.clientX, y: event.clientY, left: event.offsetX < view.clientWidth / 2, trail: mode === "free" || circle ? [local(event)] : null }
  mouseX = event.offsetX
})

function swipeDirection(dx, dy) {
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up")
}

function swipe(fromLeft, dx, dy) {
  const direction = swipeDirection(dx, dy)
  const hand = fromLeft ? "left" : "right"
  if (!manual(hand)) return
  const at = inputNow()
  if (fromLeft && (direction === "up" || direction === "down")) {
    const beat = chart?.entries && nearest(at, hand, "beat")
    if (!beat || beat.distance > GOOD) return playPalm(direction, at, hand)
  }
  if (!fromLeft || chart?.entries) playBeat(direction, at, false, "strong", hand)
}

view.addEventListener("pointermove", (event) => {
  if (pointer || mode === "free") mouseX = event.offsetX
  if (!pointer) return
  if (pointer.trail) {
    pointer.trail.push(local(event))
    showLasso(pointer.trail)
    return
  }
  // A beat lands as soon as the stroke is clearly a swipe, not when the finger lifts.
  const dx = event.clientX - pointer.x
  const dy = event.clientY - pointer.y
  if (mode !== "free" && !pointer.fired && Math.hypot(dx, dy) >= 36) {
    pointer.fired = true
    swipe(pointer.left, dx, dy)
  }
})

view.addEventListener("pointercancel", () => {
  if (FREE_HANDS.some(hand => ringLassos[hand])) return
  pointer = null
  lassoPath?.setAttribute("d", "")
})

view.addEventListener("pointerup", (event) => {
  if (!pointer) return
  const dx = event.clientX - pointer.x
  const dy = event.clientY - pointer.y
  const fromLeft = pointer.left
  const fired = pointer.fired
  const trail = pointer.trail
  pointer = null
  if (trail) {
    lassoPath.setAttribute("d", "")
    if (mode === "free" ? hasLassoArea(trail) : Math.hypot(dx, dy) <= 36 && pathLength(trail) > 60) {
      const parts = lassoParts(trail, world.screenPositions())
      if (mode === "free") {
        applyFreeLasso("left", "mouse", trail, parts)
        return
      }
      const found = nearest(inputNow(), "left", "circle")
      if (found && found.cue.parts.every((part) => parts.includes(part))) scoreCue(found.cue, "perfect", 0)
      return
    }
  }
  if (fired) return
  if (Math.hypot(dx, dy) < 36) {
    if (manual("left")) playPoint(world.pick(event.clientX, event.clientY))
    return
  }
  if (mode === "free") return
  swipe(fromLeft, dx, dy)
})

function goHome() {
  if (lesson && capturedRun) capturedRun.practice = lesson.trials
  lesson = null
  finishCapture("returned")
  stopLevel()
  world.showChamber?.(false)
  ending = false
  setMode("home")
}

document.querySelector("#retry").addEventListener("click", () => PIECES.includes(lastStudy) ? beginPiece(lastStudy) : begin())
document.querySelector("#back").addEventListener("click", goHome)
exitEl.addEventListener("click", goHome)

window.addEventListener("resize", () => {
  if (mode === "free") {
    resetCameraLassos()
    pointer = null
    for (const hand of FREE_HANDS) {
      const lasso = ringLassos[hand]
      if (lasso) lasso.cancelled = true
      lassoPaths[hand].setAttribute("d", "")
    }
  }
  refreshAimSize()
  world.resize()
  lane.resize()
})
setMode("home")
world.resize()
lane.resize()
loop()
