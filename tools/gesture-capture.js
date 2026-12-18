import { createCaptureHealth, deviceContinuous, receiveSmooth, QUALITY_CONCLUSIONS, summarizeCapture } from "./capture-quality.js"
import { captureGroupKey, rememberGroup } from "./capture-groups.js"
import { timedTrials, renderMetronome } from "./capture-metronome.js"
import { validRingButton } from "../src/ring/buttons.js"
import { batteryLevel, renderBatteries } from "../src/ring/battery.js"
import { createPowerPolicy } from "../src/ring/power.js"

import { planFor, nextParticipant, intents, taskLabels, interviewQuestions } from "./study-plan.js"
import { createStudyRecording } from "./study-recording.js"
import { createInterviewAudio } from "./interview-audio.js"
import { createReferenceVideo, saveVideo } from "./reference-video.js"

const exercises = [
  { id: "transition-4beat", label: "节拍器 · 四拍连续变向", hand: "both", pattern: ["down", "left", "right", "up"], count: 32, hint: "下、左、右、上循环 8 小节。让每次挥拍落在滴答上，自然衔接下一拍。" },
  { id: "transition-3beat", label: "节拍器 · 三拍连续变向", hand: "both", pattern: ["down", "right", "up"], count: 24, hint: "下、右、上循环 8 小节。让每次挥拍落在滴答上，自然衔接下一拍。" },
  { id: "metronome-single-dirs", label: "节拍器 · 随机间隔单方向", hand: "both", pattern: ["down", "left", "right", "up"], count: 40, single: true, hint: "看清下一次方向，只在滴答声响时挥一拍。每个方向 10 次，拍与拍之间有随机休息。" },
  { id: "hard-negatives", label: "强负样本 · 60 秒", hand: "both", count: 1, action: 60000, hint: "按屏幕提示，每 10 秒换一种日常动作。" },
  { id: "rest", label: "静止对照", hand: "both", count: 1, action: 12000, hint: "双手自然放在桌上，整个提示期间保持静止。" },
  { id: "beat-light", label: "右手轻拍", hand: "right", count: 10, hint: "每次亮起时做一次轻拍，然后自然收回。" },
  { id: "beat-natural", label: "右手自然打拍", hand: "right", count: 10, hint: "用平时玩游戏的力度出一拍，回到原位。" },
  { id: "beat-strong", label: "右手重拍", hand: "right", count: 10, hint: "用力打一拍，保留自然回程。这组用于检查是否误判为握拳。" },
  { id: "beat-continuous", label: "右手连续打拍", hand: "right", count: 1, action: 16000, hint: "连续自然打拍。保持大约每秒一拍，左手放松。" },
  { id: "beat-left", label: "左手连续打拍", hand: "left", count: 1, action: 16000, hint: "用左手连续自然打拍，大约每秒一拍。保持手掌放松，不刻意前指。" },
  { id: "point", label: "左手向前一指", hand: "left", count: 10, hint: "每次向前指向屏幕一次，手腕放松，再收回。" },
  { id: "point-right", label: "右手向前一指", hand: "right", count: 10, hint: "不用按按钮。每次用右手向前指向屏幕一次，手腕放松，再收回；左手自然放着。" },
  { id: "palm-up", label: "左手抬掌", hand: "left", count: 10, hint: "用舒适幅度抬掌，到顶略停一下，再回原位。" },
  { id: "palm-down", label: "左手压掌", hand: "left", count: 10, hint: "用舒适幅度压掌，到底略停一下，再回原位。" },
  { id: "fist-left", label: "左手握拳", hand: "left", count: 10, hint: "五指自然张开，提示亮起时握拳一次，停一下再松开。尽量避免挥腕。" },
  { id: "fist-right", label: "右手握拳", hand: "right", count: 10, hint: "用右手重复同样的握拳动作。另一只手自然放着。" },
  { id: "circle-cw", label: "左手顺时针画圈", hand: "left", count: 10, action: 2600, hint: "面对屏幕，用左手食指在屏幕平行面画一整圈。从上方起笔，沿右侧下画，闭合即停。" },
  { id: "circle-ccw", label: "左手逆时针画圈", hand: "left", count: 10, action: 2600, hint: "从上方起笔，沿左侧下画一整圈，闭合即停。" },
  { id: "arc", label: "左手半圈对照", hand: "left", count: 10, hint: "像画圈一样起手，只画到一半就停住，然后慢慢回位。" },
  { id: "ordinary", label: "日常动作对照", hand: "both", count: 1, action: 18000, hint: "随手调整坐姿、摸鼠标或轻扶戒指。避免刻意打拍、握拳或画整圈。" },
  { id: "beat-up", label: "右手向上打拍 ↑", hand: "right", direction: "up", count: 10, hint: "用游戏中的力度向上挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "beat-down", label: "右手向下打拍 ↓", hand: "right", direction: "down", count: 10, hint: "用游戏中的力度向下挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "beat-to-left", label: "右手向左打拍 ←", hand: "right", direction: "left", count: 10, hint: "面对屏幕，向你自己的左边挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "beat-to-right", label: "右手向右打拍 →", hand: "right", direction: "right", count: 10, hint: "面对屏幕，向你自己的右边挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "left-beat-up", label: "左手向上打拍 ↑", hand: "left", direction: "up", count: 10, hint: "用左手按游戏中的力度向上挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "left-beat-down", label: "左手向下打拍 ↓", hand: "left", direction: "down", count: 10, hint: "用左手按游戏中的力度向下挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "left-beat-left", label: "左手向左打拍 ←", hand: "left", direction: "left", count: 10, hint: "面对屏幕，用左手向你自己的左边挥一拍。提示结束后慢慢回到起始位置。" },
  { id: "left-beat-right", label: "左手向右打拍 →", hand: "left", direction: "right", count: 10, hint: "面对屏幕，用左手向你自己的右边挥一拍。提示结束后慢慢回到起始位置。" },
]

const byId = (id) => document.getElementById(id)
const left = byId("left")
const right = byId("right")
const handControls = { left, right }
const rates = { left: byId("left-rate"), right: byId("right-rate") }
const swapHands = byId("swap-hands")
const scope = byId("capture-scope")
const exercise = byId("exercise")
const start = byId("start")
const stop = byId("stop")
const retry = byId("retry-save")
const rerecord = byId("rerecord-group")
const phase = byId("phase")
const progress = byId("progress")
const status = byId("status")
const buttonStatus = byId("button-status")
const gameButtonStatus = byId("game-button-status")
const result = byId("result")
const time = byId("time")
const playerId = byId("player-id")
const wearNote = byId("wear-note")
const dominantHand = byId("dominant-hand")
const healthMessage = byId("health-message")
const checkStill = byId("check-still")
const timedHand = byId("timed-hand")
const bpm = byId("bpm")
const beatRing = byId("beat-ring")
const quality = byId("quality")
const openGame = byId("open-game")
const closeGame = byId("close-game")
const gamePanel = byId("game-panel")
const gameStatus = byId("game-status")
const gameSave = byId("save-game")
const retryGame = byId("retry-game-save")
const LIVE_MS = 1500
const HANDS_KEY = "ringsymphony.capture.hands.v1"
const SCOPE_KEY = "ringsymphony.capture.scope.v1"
const nowMs = () => performance.timeOrigin + performance.now()
const devices = new Map()
const ringStatus = new Map()
const completedGroups = new Map()
const pending = []
const hands = loadHands()
let lastDeviceList = ""
let socket
let recording
let lastGroup
let frame
let gameHands
let closeTimer
let storageReady = false
let saving = false
let audio
const scheduledTones = new Set()
let healthPassed = false

const studyPanel = byId("study")
const studyTitle = byId("study-title")
const studyDetail = byId("study-detail")
const studyAction = byId("study-action")
const studyProgress = byId("study-progress")
const nextTask = byId("next-task")
const feedback = byId("feedback")
const reflections = byId("reflections")
const video = createReferenceVideo({ opt: byId("reference-opt"), preview: byId("hand-preview"),
  status: byId("reference-status"), indicator: byId("reference-live"), start: studyAction, clock: nowMs })
const videos = new Map()
const roundReview = byId("round-review")
const interview = byId("interview")
const protocol = byId("protocol")
const sessions = new Map()
let timeline = null
let tasks = []
const natural = { id: "natural-intents", count: intents.length * 2, hand: "both", action: 4000 }
let study = null
let ble = false
const power = createPowerPolicy(mode => {
  if (ble && socket?.readyState === WebSocket.OPEN) socket.send?.(JSON.stringify({ cmd: "power", mode }))
}, () => study || timeline || recording || frame)

function streamsLive(addresses = Object.values(selectedBindings()), now = nowMs()) {
  return addresses.length > 0 && addresses.every(address => now - (devices.get(address)?.seen ?? 0) < LIVE_MS)
}

function resetInactiveStreams() {
  for (const device of devices.values()) {
    const ring = ringStatus.get(device.address)
    if (ring?.connected && !ring.charging && ring.samplingHz !== 0) continue
    device.seen = -Infinity
    device.health = createCaptureHealth()
  }
}
const startStage = byId("start-stage")
const jumpStage = byId("jump-stage")
const stagePicker = byId("stage-picker")
const switches = [byId("study-change"), byId("game-change")]
const progressKey = "ringsymphony.study.progress.v1"
const pairedVersion = "paired-canon-v2"
let historyRows = [], plan
try {
  const rows = JSON.parse(localStorage.getItem(progressKey))
  if (Array.isArray(rows)) historyRows = rows.filter(row => typeof row?.playerId === "string")
} catch { /* Keep progress in memory if storage is unavailable. */ }

function participantList() {
  const ids = new Set([...historyRows, ...completedGroups.values()].map(row => row.playerId))
  byId("participants").replaceChildren(...[...ids].sort().map(id => new Option(id, id)))
  return ids
}

function stageOptions(select, order, current) {
  select.replaceChildren(...order.map((key, i) => new Option(`${i + 1} · ${taskLabels[key]}`, key)))
  select.value = current
}

function prepareStudy() {
  const row = historyRows.find(r => r.playerId === playerId.value.trim() && r.protocol === protocol.value)
  const changed = row && protocol.value === "paired" && row.version !== pairedVersion
  plan = planFor(protocol.value, row?.done || changed ? null : row)
  stageOptions(startStage, plan.tasks, plan.task)
  byId("stage-info").textContent = changed ? "上次使用的是旧测试关卡。本次将按《卡农》新流程单独保存。" :
    row?.done ? "该编号已结束测试。再次开始将另存一份。" :
    plan.studyId ? "已定位到此编号上次停留的阶段。续测从该阶段开头开始，旧记录保留。" :
    "默认按顺序进行。中途可切换或重试阶段。"
}
function rememberStudy(done = false) {
  const row = { playerId: study.playerId, protocol: protocol.value, studyId: study.id,
    version: study.session?.protocol,
    tasks, prompts: study.prompts, task: tasks[study.index], done }
  historyRows = [row, ...historyRows.filter(r => r.playerId !== row.playerId || r.protocol !== row.protocol)]
  try { localStorage.setItem(progressKey, JSON.stringify(historyRows)) } catch { /* In-memory only. */ }
}
playerId.addEventListener("input", prepareStudy)
protocol.addEventListener("change", prepareStudy)
byId("next-player").addEventListener("click", () => {
  playerId.value = nextParticipant([...participantList(), playerId.value.trim()])
  wearNote.value = dominantHand.value = ""
  playerId.dispatchEvent(new Event("input"))
  playerId.focus()
})
participantList()
prepareStudy()

for (const [i, item] of exercises.entries()) exercise.add(new Option(item.label, i))
try {
  const savedScope = localStorage.getItem(SCOPE_KEY)
  if (["both", "left", "right"].includes(savedScope)) scope.value = savedScope
} catch { /* Session-only preference. */ }

function setInstructions() {
  const item = exercises[Number(exercise.value)]
  byId("instructions").textContent = `${item.hint} 共 ${item.count} 次，按屏幕提示出手。`
  byId("metronome-controls").hidden = !item.pattern
  if (scope.value !== "both") timedHand.value = scope.value
}

function selectedBindings() {
  return scope.value === "both" ? hands : { [scope.value]: hands[scope.value] }
}

function allowsExercise(item) {
  return Boolean(item && (scope.value === "both" || item.hand === "both" || item.hand === scope.value))
}

function groupSettings(item) {
  const performingHand = item.pattern ? (scope.value === "both" ? timedHand.value : scope.value)
    : item.hand === "both" ? scope.value : item.hand
  return { playerId: playerId.value.trim(), wearNote: wearNote.value.trim(), exercise: item.id,
    performingHand, ...(item.pattern && { bpm: Number(bpm.value) }) }
}

function groupDone(item) {
  return completedGroups.has(captureGroupKey(groupSettings(item)))
}

function updateExercises(advance = false) {
  let availableCount = 0
  let doneCount = 0
  for (const [i, item] of exercises.entries()) {
    const option = exercise.options[i]
    const available = allowsExercise(item)
    const done = groupDone(item)
    option.disabled = option.hidden = !available
    option.textContent = done ? `✓ ${item.label}` : item.label
    if (available) {
      availableCount++
      if (done) doneCount++
    }
  }
  if (advance || !allowsExercise(exercises[exercise.selectedIndex])) {
    const next = exercises.findIndex(item => allowsExercise(item) && !groupDone(item))
    if (next >= 0) exercise.selectedIndex = next
    else if (!allowsExercise(exercises[exercise.selectedIndex])) exercise.selectedIndex = exercises.findIndex(allowsExercise)
  }
  byId("group-count").textContent = `已保存 ${doneCount} / ${availableCount} 组`
  setInstructions()
}

async function checkStorage() {
  try {
    const response = await fetch("/api/capture")
    if (!response.ok) throw new Error()
    const { directory, completedGroups: savedGroups } = await response.json()
    byId("directory").textContent = `保存目录  ${directory}`
    completedGroups.clear()
    for (const group of savedGroups) rememberGroup(completedGroups, group)
    participantList()
    updateExercises(true)
    storageReady = true
    retry.hidden = true
  } catch {
    byId("directory").textContent = "无法连接本机保存服务。"
    retry.hidden = false
  }
}

function loadHands() {
  let saved
  try { saved = JSON.parse(localStorage.getItem(HANDS_KEY)) } catch { /* Session-only bindings. */ }
  const left = typeof saved?.left === "string" ? saved.left : ""
  const right = typeof saved?.right === "string" && saved.right !== left ? saved.right : ""
  return { left, right }
}

function saveHands() {
  try { localStorage.setItem(HANDS_KEY, JSON.stringify(hands)) } catch { /* Session-only bindings. */ }
  renderDevices(nowMs())
}

function streamSummary(stream) {
  return `设备 ${stream.deviceRateHz.toFixed(0)} Hz / 最大间隔 ${stream.deviceMaxGapMs.toFixed(0)} ms / 超 50 ms ${stream.deviceGaps} 次 / 缺帧 ${stream.missing} / 时钟重置 ${stream.clockResets}；接收 ${stream.receiveRateHz.toFixed(0)} Hz / 最大间隔 ${stream.receiveMaxGapMs.toFixed(0)} ms / 超 50 ms ${stream.receiveGaps} 次`
}

function renderDevices(now) {
  const live = new Set([...devices.values()].filter(device => now - device.seen < LIVE_MS).map(device => device.address))
  const addresses = [...new Set([...devices.keys(), ...ringStatus.keys(), hands.left, hands.right].filter(Boolean))]
  renderBatteries(byId("capture-power"), { left: ringStatus.get(hands.left), right: ringStatus.get(hands.right) })
  const options = addresses.map(address => ({
    address, name: devices.get(address)?.name ?? ringStatus.get(address)?.name, live: live.has(address),
    battery: ringStatus.get(address)?.connected ? batteryLevel(ringStatus.get(address)) : null,
  }))
  const deviceList = JSON.stringify([options, hands])
  if (deviceList !== lastDeviceList) {
    lastDeviceList = deviceList
    for (const hand of ["left", "right"]) {
      const control = handControls[hand]
      const other = hands[hand === "left" ? "right" : "left"]
      control.replaceChildren(new Option("请选择戒指", ""), ...options.map(({ address, name, live, battery }) => {
        const option = new Option(`${name ? name + " · " : ""}${address}${battery == null ? "" : " · " + battery + "%"}${live ? "" : "（无动作数据）"}`, address)
        option.disabled = address === other
        return option
      }))
      control.value = hands[hand]
    }
  }
  const bridge = socket?.readyState === WebSocket.OPEN
  const standby = [...ringStatus.values()].some(r => r.connected && !r.charging && !live.has(r.address) && [0, 50].includes(r.samplingHz))
  status.textContent = !bridge ? "等待本机桥接 · 端口 8787" : standby ? "省电待机 · 点击页面唤醒" : `${live.size} 枚戒指正在发数据`
  const bindings = selectedBindings()
  healthPassed = true
  let failed = false
  let jitter = false
  for (const hand of ["left", "right"]) {
    const address = hands[hand]
    const device = devices.get(address)
    const health = live.has(address) ? device.health.status(now) : null
    const goodStream = health?.ready && deviceContinuous(health)
    const healthy = goodStream && health.bias
    const smooth = health && receiveSmooth(health)
    rates[hand].dataset.health = healthy && smooth ? "green" : health?.ready && !goodStream ? "red" : "yellow"
    rates[hand].textContent = health
      ? `${streamSummary(health)} · ${health.bias ? `静置通过 ${Math.hypot(...health.bias).toFixed(2)} rad/s` : `静置待通过 · 当前 ${device.motion.toFixed(2)} rad/s`}`
      : ringStatus.get(address)?.charging ? "充电中，取下后自动恢复" : address ? "等待指定戒指上线" : "未指定"
    if (Object.hasOwn(bindings, hand)) {
      healthPassed &&= Boolean(healthy)
      failed ||= Boolean(health?.ready && !goodStream)
      jitter ||= Boolean(goodStream && !smooth)
    }
  }
  const locked = Boolean(recording || pending.length || frame || study)
  protocol.disabled = startStage.disabled = byId("next-player").disabled = locked
  for (const control of [left, right, exercise, scope, playerId, wearNote, dominantHand, checkStill, bpm]) control.disabled = locked
  timedHand.disabled = locked || scope.value !== "both"
  rerecord.disabled = locked || !storageReady || !lastGroup
  swapHands.disabled = locked || !hands.left || !hands.right
  const online = streamsLive(Object.values(bindings), now)
  const ready = !locked && storageReady && playerId.value.trim() && online
  healthMessage.dataset.health = healthPassed && !jitter ? "green" : failed ? "red" : "yellow"
  healthMessage.textContent = !online && standby ? "省电待机中，点击页面唤醒。"
    : !online ? "请选择正在发送动作数据的戒指。"
    : healthPassed ? (jitter ? QUALITY_CONCLUSIONS.offline : "已选戒指通过检查")
    : failed ? "采样不稳定，可以继续，记录中会保留质量信息。"
    : "已收到动作数据，可以直接开始。静置和采样检查在后台进行。"
  start.disabled = !ready || !allowsExercise(exercises[exercise.selectedIndex])
  openGame.disabled = !ready
  byId("tempo-test").disabled = !ready || !bindings.right
  byId("start-study").disabled = !ready || scope.value !== "both"
  if (phase.dataset.action === undefined) phase.textContent = start.disabled ? "等待选定戒指就绪" : "可以开始采集"
  return live
}

function connect() {
  socket = new WebSocket("ws://127.0.0.1:8787")
  socket.addEventListener("close", () => {
    ble = false
    ringStatus.clear()
    resetInactiveStreams()
    setTimeout(connect, 1200)
  })
  socket.addEventListener("message", ({ data }) => {
    const now = nowMs()
    for (const line of data.split("\n")) {
      let frame
      try { frame = JSON.parse(line) } catch { continue }
      if (frame.type === "bridge") {
        ble = frame.source === "ble"
        power.refresh(true)
      }
      if (frame.type === "status" || (frame.type === "bridge" && frame.tcp === false)) {
        ringStatus.clear()
        for (const ring of frame.rings ?? []) if (ring.address) ringStatus.set(ring.address, ring)
        resetInactiveStreams()
        continue
      }
      if (frame.type === "button") {
        if (!validRingButton(frame)) continue
        timeline?.push(frame, now)
        const bound = Object.keys(hands).find(hand => hands[hand] === frame.address)
        const side = bound === "left" ? "左手" : bound === "right" ? "右手" : (frame.name || frame.address)
        buttonStatus.textContent = gameButtonStatus.textContent = `${side}按钮：${frame.label}`
        buttonStatus.hidden = gameButtonStatus.hidden = false
        const hand = recording?.hands[frame.address]
        if (hand) {
          const { address, timestamp, seq, event, action, label } = frame
          recording.buttons.push({ hand, address, timestamp, receivedMs: Math.round(now - recording.startAtMs),
            seq, event, action, label })
        }
        continue
      }
      if (frame.type !== "imu" || !frame.address || frame.acc?.length !== 3 || frame.gyr?.length !== 3) continue
      let device = devices.get(frame.address)
      if (!device) {
        device = { address: frame.address, health: createCaptureHealth() }
        devices.set(frame.address, device)
      }
      Object.assign(device, { name: frame.name || "Ringo", seen: now, motion: Math.hypot(...frame.gyr) })
      device.health.push(frame, now)
      timeline?.push(frame, now)
      const hand = recording?.hands[frame.address]
      if (hand) {
        const receivedMs = Math.round(now - recording.startAtMs)
        recording.frames.push({ ...frame, hand, receivedMs })
        const gap = recording.openGaps?.get(frame.address)
        if (gap) {
          gap.endedAtMs = receivedMs
          recording.openGaps.delete(frame.address)
        }
      }
    }
  })
}

function beep(delay = 0, accent = false) {
  if (audio?.state !== "running") return
  const tone = audio.createOscillator()
  const volume = audio.createGain()
  const clock = audio.getOutputTimestamp?.()
  const computed = clock?.performanceTime > 0
    ? clock.contextTime + (performance.now() + delay * 1000 - clock.performanceTime) / 1000
    : audio.currentTime + delay
  const at = Math.max(audio.currentTime, computed)
  tone.frequency.value = accent ? 960 : 720
  volume.gain.setValueAtTime(0.1, at)
  volume.gain.exponentialRampToValueAtTime(0.001, at + 0.12)
  tone.connect(volume).connect(audio.destination)
  tone.start(at)
  tone.stop(at + 0.13)
  scheduledTones.add(tone)
  tone.onended = () => scheduledTones.delete(tone)
  return true
}

function selectedHands() {
  return Object.fromEntries(Object.entries(selectedBindings()).map(([hand, address]) => [address, hand]))
}

function beginRecording(kind, hands, at = nowMs(), id = crypto.randomUUID()) {
  const preflight = Object.fromEntries(Object.entries(hands).map(([address, hand]) =>
    [hand, devices.get(address)?.health.status(nowMs()) ?? null]))
  recording = { version: 1, kind, id, startedAt: new Date(at).toISOString(), startAtMs: at, hands, frames: [], buttons: [],
    ...(study && studyFields()),
    playerId: playerId.value.trim(), wearNote: wearNote.value.trim(), dominantHand: dominantHand.value || null,
    preflight, forcedHealth: !healthPassed }
  if (timeline) {
    recording.sessionOffsetMs = at - study.session.startAtMs
    timeline.mark("record-start", { task: recording.task, recordId: id, offsetMs: recording.sessionOffsetMs })
  } else if (study) video.begin(recording)
  return recording
}

function finish(reason, game) {
  if (!recording) return
  const durationMs = Math.round(nowMs() - recording.startAtMs)
  if (recording.openTrial) recording.openTrial.endedAtMs = durationMs
  for (const gap of recording.openGaps?.values() ?? []) gap.endedAtMs = durationMs
  const { openTrial, openGaps, audioQueued, ...completed } = recording
  if (completed.bpm && reason !== "complete") {
    completed.trials = completed.trials.filter(trial => trial.beatAtMs <= durationMs)
      .map(trial => ({ ...trial, endedAtMs: Math.min(trial.endedAtMs, durationMs) }))
  }
  timeline?.mark("record-end", { task: completed.task, recordId: completed.id, reason })
  const footage = timeline ? null : video.finish(completed)
  if (footage) videos.set(completed.id, footage)
  recording = null
  for (const tone of scheduledTones) tone.stop()
  scheduledTones.clear()
  const stats = summarizeCapture(completed.frames, completed.hands, durationMs)
  const streams = Object.entries(stats.streams).map(([hand, stream]) =>
    `${hand === "left" ? "左手" : "右手"} ${streamSummary(stream)}`).join(" · ")
  const tier = reason === "complete" ? stats.tier : "retry"
  const qualitySummary = `${QUALITY_CONCLUSIONS[tier]} · ${streams}`
  quality.dataset.health = tier === "realtime" ? "green" : tier === "offline" ? "yellow" : "red"
  quality.textContent = qualitySummary
  beatRing.hidden = true
  if (completed.kind === "group") {
    phase.textContent = reason === "complete" ? "本组完成" : "本组提前结束"
    phase.dataset.action = "false"
    time.textContent = ""
    stop.disabled = true
  } else {
    if (game) completed.game = game
    gameStatus.textContent = qualitySummary
  }
  pending.push({ ...completed, durationMs, finishReason: reason, quality: stats })
  if (study && frame && (reason !== "complete" || !game || completed.task === "free")) unloadGame()
  void savePending()
}

function showSaveStatus(text, failed = false) {
  result.textContent = gameSave.textContent = text
  retry.hidden = retryGame.hidden = !failed
  if (study) {
    byId("study-save").hidden = !failed
    for (const btn of switches) btn.disabled = Boolean(pending.length)
    byId("study-exit").disabled = pending.length > 0 && !failed
    if (pending.length) {
      const notice = failed ? "保存失败，记录还在页面内，请重试保存" : "正在保存…"
      if (frame) gameStatus.textContent = notice
      else {
        studyPanel.hidden = false
        studyDetail.textContent = notice
        studyProgress.hidden = true
        studyAction.hidden = true
      }
    }
  }
}

async function savePending() {
  if (saving || !pending.length) return
  saving = true
  showSaveStatus("正在保存到本机…")
  try {
    while (pending.length) {
      const data = pending[0]
      if (data.kind === "session") await sessions.get(data.id)()
      if (videos.has(data.id)) {
        await saveVideo(data, videos.get(data.id))
        videos.delete(data.id)
      }
      const response = await fetch("/api/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        const { error } = await response.json()
        throw new Error(error)
      }
      const { saved, completedGroup } = await response.json()
      pending.shift()
      if (data.kind === "session") sessions.delete(data.id)
      if (data.studyId) {
        showSaveStatus(`已保存 ${saved}`)
        if (study?.id === data.studyId) afterStudySave(data)
        continue
      }
      let detail = `${data.frames.length} 帧`
      if (data.kind === "group") {
        const captureHands = Object.values(data.hands)
        lastGroup = { playerId: data.playerId, wearNote: data.wearNote, dominantHand: data.dominantHand, exercise: data.exercise,
          performingHand: data.performingHand, bpm: data.bpm, scope: captureHands.length === 2 ? "both" : captureHands[0] }
        rerecord.hidden = false
        rerecord.title = `${data.playerId} · ${exercises.find(item => item.id === data.exercise).label}`
        if (completedGroup) {
          rememberGroup(completedGroups, completedGroup)
          updateExercises(true)
        } else if (data.finishReason === "complete") detail += " · 建议重录本组"
        else if (data.finishReason === "lost-ring") detail += " · 戒指断流，请重录本组"
        else detail += " · 部分记录，请重录本组"
      } else {
        if (data.finishReason !== "complete") detail += " · 部分记录"
        if (data.gaps.length) detail += ` · ${data.gaps.length} 次戒指断流`
      }
      if (data.game?.free?.tempo) {
        const { tempo, samples } = data.game.free
        const result = byId("tempo-result")
        const noMusic = !tempo.summary.some(row => row.samples)
        const fmt = n => n == null ? "—" : n.toFixed(1)
        result.innerHTML = `<h3>速度跟随 · ${noMusic ? "没有起奏数据，请重录" : tempo.complete ? "已完成" : "部分记录"}</h3>
          <table><thead><tr><th>目标</th><th>估计</th><th>播放</th><th>平均绝对误差</th><th>稳定用时</th></tr></thead>
          <tbody>${tempo.summary.map(r => `<tr>${[r.bpm, r.meanEstimate, r.meanMusic, r.musicMae, r.settledSec].map(n => `<td>${fmt(n)}</td>`).join("")}</tr>`).join("")}</tbody></table>
          <p>速度单位为 BPM。仅统计播放期间。稳定用时为进入目标 ±5 BPM 并持续一秒的起始时间（秒），横线表示无数据或未稳定。</p>`
        const button = document.createElement("button")
        button.textContent = "导出本轮速度曲线 CSV"
        button.onclick = () => {
          const rows = samples.filter(r => r.testSec != null).map(r => [r.testSec, r.targetBpm, r.bpm, r.musicBpm, r.playing].join(","))
          const link = document.createElement("a")
          link.href = URL.createObjectURL(new Blob([["seconds,targetBpm,estimatedBpm,musicBpm,playing", ...rows].join("\n")], { type: "text/csv" }))
          link.download = `tempo-${data.id}.csv`
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        }
        result.append(button)
        if (tempo.complete) { unloadGame(); result.scrollIntoView({ block: "nearest" }) }
      }
      showSaveStatus(`已保存 ${saved}（${detail}）`)
    }
  } catch (error) {
    showSaveStatus(`保存失败，记录仍在当前页面。请重试。 ${error.message}`, true)
  } finally {
    saving = false
  }
}

checkStill.addEventListener("click", () => {
  for (const address of Object.values(selectedBindings())) devices.get(address)?.health.resetStill()
  renderDevices(nowMs())
})

function recordGroup() {
  renderDevices(nowMs())
  if (start.disabled) return
  if (window.AudioContext) {
    audio ??= new AudioContext()
    audio.resume().catch(() => {})
  }
  const item = exercises[Number(exercise.value)]
  Object.assign(beginRecording("group", selectedHands()), {
    ...groupSettings(item),
    direction: item.direction,
    plannedCount: item.count,
    trials: [],
  })
  if (item.pattern) {
    recording.trials = timedTrials(item, recording.bpm)
    recording.audioQueued = 0
  }
  renderDevices(nowMs())
  stop.disabled = false
  result.textContent = ""
  quality.textContent = ""
}

byId("setup").addEventListener("submit", event => {
  event.preventDefault()
  recordGroup()
})

rerecord.addEventListener("click", () => {
  if (!lastGroup || rerecord.disabled) return
  playerId.value = lastGroup.playerId
  prepareStudy()
  wearNote.value = lastGroup.wearNote
  dominantHand.value = lastGroup.dominantHand ?? ""
  scope.value = lastGroup.scope
  if (lastGroup.bpm) {
    timedHand.value = lastGroup.performingHand
    bpm.value = lastGroup.bpm
  }
  exercise.selectedIndex = exercises.findIndex(item => item.id === lastGroup.exercise)
  updateExercises()
  recordGroup()
})

function tick() {
  const now = nowMs()
  if (now - lastHealthRender > 120) {
    renderDevices(now)
    if (timeline) {
      const lost = Object.keys(study.session.hands).filter(address => now - (devices.get(address)?.seen ?? 0) >= LIVE_MS)
      const noVideo = study.session.videoConsent && byId("reference-live").hidden
      const message = timeline.failed ? "保存暂时失败，结束时请重试" : noVideo ? "手部录像中断，戒指仍在记录"
        : lost.length ? `${lost.length} 枚戒指断流` : "双手戒指记录中"
      byId("record-warning").textContent = message === "双手戒指记录中" ? "" : message
      if (message !== byId("study-live").textContent) {
        timeline.mark("status", { message })
        byId("study-live").textContent = message
      }
    }
    lastHealthRender = now
  }
  if (!recording) return
  if (recording.task === "explore") {
    const trial = recording.openTrial
    if (trial?.effectAtMs != null && trial.receivedAtMs == null) {
      const addresses = Object.keys(recording.hands)
      if (addresses.length === 2 && addresses.every(address => {
        const seen = devices.get(address)?.seen
        return seen >= recording.startAtMs + trial.shownAtMs && now - seen < 500
      })) {
        trial.receivedAtMs = Math.round(now - recording.startAtMs)
        frame.contentWindow.postMessage({ type: "ringsymphony-capture:received", number: trial.number }, location.origin)
      }
    }
    return
  }
  const offline = Object.keys(recording.hands).filter(address => now - (devices.get(address)?.seen ?? 0) >= LIVE_MS)
  if (recording.kind === "game") {
    for (const address of offline) {
      if (recording.openGaps.has(address)) continue
      const gap = {
        address, hand: recording.hands[address],
        startedAtMs: Math.max(0, Math.round((devices.get(address)?.seen ?? now) - recording.startAtMs)),
      }
      recording.gaps.push(gap)
      recording.openGaps.set(address, gap)
    }
    gameStatus.textContent = offline.length ? `录制中 · ${offline.length} 枚戒指断流` :
      study ? studyLabel() : `录制中 · ${recording.game.level.title}`
    return
  }
  if (offline.length) return finish("lost-ring")
  const item = study ? natural : exercises[Number(exercise.value)]
  const elapsed = now - recording.startAtMs
  if (item.pattern) {
    const ended = renderMetronome(recording, item, elapsed, { phase, progress, time, beatRing, beep })
    if (ended) finish("complete")
    return
  }
  const action = item.action ?? 1450
  const interval = action + 1500
  const trial = Math.floor(Math.max(0, elapsed - 3000) / interval)
  const moving = elapsed >= 3000 && trial < item.count && (elapsed - 3000) % interval < action
  progress.value = Math.min(1, elapsed / (3000 + item.count * interval))
  if (recording.openTrial && (!moving || recording.openTrial.number !== trial + 1)) {
    recording.openTrial.endedAtMs = Math.round(elapsed)
    recording.openTrial = null
  }
  if (elapsed >= 3000 + item.count * interval) return finish(recording.trials.length === item.count ? "complete" : "interrupted")
  if (moving && !recording.openTrial) {
    const marker = { number: trial + 1, shownAtMs: Math.round(elapsed) }
    if (study) marker.intent = study.prompts[trial]
    recording.trials.push(marker)
    recording.openTrial = marker
    beep()
  }
  if (study) {
    const label = moving ? recording.openTrial.intent : elapsed < 3000 ? "准备" : "放松，等待下一项"
    if (studyTitle.textContent !== label) {
      studyTitle.textContent = label
      studyTitle.dataset.active = String(moving)
    }
    const detail = elapsed < 3000 ? `${Math.ceil((3000 - elapsed) / 1000)} 秒后开始` :
      `第 ${trial + 1} / ${item.count} 次 · ${moving ? "按自己的想法做一次" : "回到自然姿势"}`
    if (studyDetail.textContent !== detail) studyDetail.textContent = detail
    studyProgress.value = progress.value
    byId("intent-timer").style.width = moving ? (100 * (1 - (elapsed - 3000) % interval / action)) + "%" : "0"
    return
  }
  const daily = ["扶眼镜", "摸鼠标", "喝水", "打字", "手臂自然放下和抬起", "说话并比划"]
  phase.textContent = moving ? (item.id === "hard-negatives" ? daily[Math.min(5, Math.floor((elapsed - 3000) / 10000))] : item.label)
    : elapsed < 3000 ? "准备" : "回到原位，等下一次提示"
  phase.dataset.action = String(moving)
  time.textContent = elapsed < 3000 ? `${Math.ceil((3000 - elapsed) / 1000)} 秒后开始` : `第 ${trial + 1} / ${item.count} 次`
}

function studyLabel() {
  return `${study.playerId}　·　第 ${study.index + 1} / ${tasks.length} 项 · ${taskLabels[tasks[study.index]]}`
}

function studyFields() {
  return { studyId: study.id, task: tasks[study.index], startTask: study.startTask, resumeOf: study.resumeOf }
}

function studyScreen(title, detail, action, onClick) {
  studyPanel.hidden = false
  studyPanel.scrollTop = 0
  roundReview.hidden = interview.hidden = true
  byId("intent-timer").style.width = "0"
  byId("reference").hidden = true
  byId("study-step").textContent = studyLabel()
  studyProgress.hidden = true
  delete studyTitle.dataset.active
  studyTitle.textContent = title
  studyDetail.textContent = detail
  studyAction.hidden = !action
  studyAction.textContent = action
  studyAction.onclick = onClick
  if (action) studyAction.focus()
}

function startIntents() {
  if (!streamsLive()) {
    studyDetail.textContent = "请等两枚戒指恢复数据传输，再点开始。"
    return
  }
  byId("reference").hidden = true
  studyProgress.value = 0
  studyProgress.hidden = false
  studyAction.hidden = true
  Object.assign(beginRecording("group", selectedHands()), {
    exercise: natural.id, performingHand: "both", plannedCount: natural.count, trials: [],
  })
}

function advanceStudy() {
  enterStage(tasks[study.index + 1])
}

function saveInterviewDraft() {
  if (!interview.hidden && study.answers && interviewQuestions[study.question]) {
    study.answers[interviewQuestions[study.question][0]] = byId("answer").value.trim()
  }
}
let leavingQuestion = false
async function leaveQuestion(advance = false) {
  if (leavingQuestion) return false
  if (interview.hidden || !study?.audio) return true
  leavingQuestion = true
  try {
    const ok = await study.audio.stop()
    if (!ok && advance) return false
    study.audio.hide()
    saveInterviewDraft()
    return true
  } finally { leavingQuestion = false }
}
for (const btn of switches) btn.addEventListener("click", () => {
  if (!study || study.jump || pending.length || closeGame.disabled) return
  byId("stage-current").textContent = studyLabel()
  stageOptions(jumpStage, tasks, tasks[study.index])
  stagePicker.showModal()
})
byId("stage-cancel").onclick = () => stagePicker.close()
byId("stage-confirm").onclick = async () => {
  stagePicker.close()
  if (!study || study.jump || pending.length || closeGame.disabled) return
  if (!await leaveQuestion()) return
  const to = jumpStage.value
  timeline?.mark("stage-change", { from: tasks[study.index], to })
  if (!recording) return enterStage(to)
  // Wait for the current file to be saved, including any partial game judgments.
  study.jump = to
  if (recording.kind !== "game") return finish("stage-change")
  closeGame.disabled = true
  frame.contentWindow.postMessage({ type: "ringsymphony-capture:stop" }, location.origin)
  closeTimer = setTimeout(() => finish("stage-change"), 1500)
}

function enterStage(task) {
  stagePicker.close()
  if (frame) unloadGame()
  study.index = tasks.indexOf(task)
  study.jump = null
  rememberStudy()
  timeline?.mark("stage", { task })
  feedback.hidden = reflections.hidden = roundReview.hidden = interview.hidden = true
  for (const btn of switches) btn.hidden = btn.disabled = false
  if (tasks[study.index] === "interview") {
    studyScreen("聊聊刚才的两次演奏", "每题可以录音、打字，也可以跳过。仅在点击录音后收音，结束或退出测试时按编号保存在本机。", "", null)
    study.question = 0
    study.answers ??= {}
    interview.hidden = false
    showQuestion()
    return
  }
  if (tasks[study.index] === "intents") {
    studyScreen("现在换你来指挥", "看到金色提示，用你喜欢的方式表达这个意图。每个提示做一次，用哪只手都可以。共 12 次，约 1 分钟。", "开始自然手势", startIntents)
    return
  }
  if (tasks[study.index] === "reflection") {
    study.startedReflection = nowMs()
    studyScreen("你是怎么做的？", "按刚才的记忆选择用手。两次做法不同，也可以写下来。", "", null)
    byId("descriptions").innerHTML = study.prompts.slice(0, intents.length).map((intent,i) =>
      `<fieldset><legend>${intent}</legend><div class="rating">${[["left","左手"],["right","右手"],["both","双手"],["other","其他 / 不记得"]].map(([key, label]) =>
        `<label><input type="radio" name="hand${i}" value="${key}" required> ${label}</label>`).join("")}</div>
        <input type="text" name="note${i}" aria-label="${intent}的做法" maxlength="240" placeholder="选填 · 简短描述你的动作"></fieldset>`).join("")
    reflections.hidden = false
    studyPanel.scrollTop = 0
    return
  }
  if (tasks[study.index] !== "feedback") return launchGame()
  studyPanel.scrollTop = 0
  study.startedFeedback = nowMs()
  studyScreen("刚才的体验如何？", "1 表示非常不同意，5 表示非常同意。", "", null)
  feedback.hidden = false
}

function afterStudySave(data) {
  if (study.jump) return enterStage(study.jump)
  if (data.kind === "session" || data.kind === "feedback") {
    rememberStudy(true)
    for (const btn of switches) btn.hidden = true
    video.close()
  }
  if (data.kind === "session") {
    const interrupted = data.reference?.interrupted ? "手部录像有中断，已标记。" : ""
    studyScreen("测试完成", "动作记录与回答已保存在本机。" + interrupted + "谢谢参与。", "完成", endStudy)
    byId("study-exit").hidden = true
    return
  }
  if (data.kind === "reflection") return advanceStudy()
  if (data.kind === "feedback") {
    studyScreen("测试完成", "你的反馈和动作记录已保存在本机，谢谢参与。", "完成", endStudy)
    byId("study-exit").hidden = true
    return
  }
  const freeDone = data.task === "free" && data.finishReason === "returned"
  if (data.finishReason !== "complete" && !freeDone) {
    studyScreen("本项中断", "已保留部分记录。请确认两枚戒指都在线，再试一次。", "重新开始本项",
      data.kind === "game" || data.task === "explore" ? launchGame : startIntents)
    return
  }
  if (data.kind === "group") {
    advanceStudy()
  } else if (data.task === "free") {
    advanceStudy()
  } else {
    study.lastRun = data.id
    nextTask.textContent = data.task === "pre" || data.task === "post" ? "继续 · 评价本轮" : "下一项"
    gameStatus.textContent = studyLabel() + (data.gaps.length ? " · 期间有断流，记录已标记" :
      data.quality.recommendRetry ? " · 采样质量偏低，记录已标记" : " · 已保存")
    nextTask.hidden = false
    nextTask.focus()
  }
}

function endStudy() {
  stagePicker.close()
  for (const btn of switches) btn.hidden = true
  if (timeline) stopSession("stopped")
  video.close()
  study = null
  reflections.hidden = true
  studyPanel.hidden = true
  byId("setup").inert = false
  participantList()
  prepareStudy()
  renderDevices(nowMs())
}

function startSession() {
  if (!streamsLive()) {
    studyAction.textContent = "等待双手恢复数据传输 · 点击重试"
    return
  }
  const at = nowMs()
  const record = study.session = { version: 1, kind: "session", id: study.id, ...studyFields(),
    protocol: pairedVersion, playerId: study.playerId, hands: selectedHands(), dominantHand: dominantHand.value || null,
    wearNote: wearNote.value.trim(), startedAt: new Date(at).toISOString(), startAtMs: at,
    videoConsent: byId("reference-opt").checked, frames: [], ratings: {}, questions: Object.fromEntries(interviewQuestions) }
  timeline = createStudyRecording(record, nowMs)
  study.audio = createInterviewAudio(byId, timeline.mark)
  timeline.mark("consent")
  video.begin(record, timeline.appendVideo)
  byId("study-live").hidden = false
  enterStage(study.startTask)
}

function stopSession(reason) {
  const stream = timeline
  timeline = null
  byId("study-live").hidden = true
  byId("record-warning").textContent = ""
  const record = study.session
  stream.mark(reason)
  record.durationMs = Math.round(nowMs() - record.startAtMs)
  record.finishReason = reason
  saveInterviewDraft()
  record.answers = study.answers ?? {}
  const audio = study.audio
  audio.hide()
  const done = video.finish(record)
  video.close()
  sessions.set(record.id, async () => {
    await done
    await stream.save()
    await audio.save(record)
    if (record.videoConsent && !record.videoBytes) record.reference = { interrupted: true }
  })
  pending.push(record)
  void savePending()
}

for (const [key, text] of [["clarity", "我知道舞台上的提示是什么意思。"], ["control", "乐团的反应符合我的意图。"]]) {
  const field = document.createElement("fieldset")
  field.innerHTML = `<legend>${text}</legend><div class="rating">${[1,2,3,4,5].map(n =>
    `<label><input type="radio" name="${key}" value="${n}" required> ${n}</label>`).join("")}</div>`
  byId("round-ratings").append(field)
}
roundReview.addEventListener("submit", event => {
  event.preventDefault()
  const task = tasks[study.index]
  study.session.ratings[task] = { recordId: study.lastRun, ...Object.fromEntries(new FormData(roundReview)) }
  timeline.mark("rated", { task, ...study.session.ratings[task] })
  roundReview.hidden = true
  advanceStudy()
})

function showQuestion() {
  const [key, prompt] = interviewQuestions[study.question]
  timeline.mark("question", { key })
  byId("question-number").textContent = `问题 ${study.question + 1} / ${interviewQuestions.length}`
  byId("question").textContent = prompt
  byId("answer").value = study.answers[key] ?? ""
  study.audio.show(key)
  byId("interview-next").textContent = study.question === interviewQuestions.length - 1 ? "结束记录并保存" : "下一题"
}
interview.addEventListener("submit", async event => {
  event.preventDefault()
  if (!await leaveQuestion(true)) return
  if (++study.question < interviewQuestions.length) return showQuestion()
  interview.hidden = true
  stopSession("complete")
})

byId("start-study").addEventListener("click", () => {
  renderDevices(nowMs())
  if (byId("start-study").disabled) return
  const paired = protocol.value === "paired"
  study = { id: crypto.randomUUID(), playerId: playerId.value.trim(), tasks: plan.tasks, prompts: plan.prompts,
    index: plan.tasks.indexOf(startStage.value), startTask: startStage.value, resumeOf: plan.studyId }
  tasks = study.tasks
  power.refresh()
  byId("manual-setup").open = false
  byId("setup").inert = true
  feedback.reset()
  feedback.hidden = true
  byId("study-exit").hidden = false
  studyScreen("你会怎样指挥？", paired ?
    "看效果、试手势，再演奏两次《卡农》，中间有动作彩排。全程记录双手戒指和游戏表现。访谈可选录音或打字，只有点击录音才会开启麦克风。记录仅保存在本机，可以随时退出。" :
    "先认识舞台效果，再试试你自己的手势。没有标准答案。之后还有彩排、演出与反馈。戒指数据、游戏表现和回答保存在本机，随时可退出。", "同意并开始", paired ? startSession : () => enterStage(study.startTask))
  byId("video-scope").textContent = (paired ? "从同意开始到访谈结束，含等待和休息，全程无声录像。" : "只录任务期间的无声画面。") +
    "保存在本机。请把摄像头对准双手，避开脸和旁人。不勾选也可参加。"
  byId("reference").hidden = false
  studyPanel.scrollTop = 0
})
byId("study-exit").addEventListener("click", async () => {
  if (!await leaveQuestion()) return
  finish("stopped")
  endStudy()
})
byId("study-save").addEventListener("click", savePending)
nextTask.addEventListener("click", () => {
  const task = tasks[study.index]
  if (task !== "pre" && task !== "post") return advanceStudy()
  unloadGame()
  studyScreen("这一次演奏感觉如何？", "1 表示非常不同意，5 表示非常同意。", "", null)
  roundReview.reset()
  roundReview.hidden = false
  timeline.mark("round-review", { task, recordId: study.lastRun })
})

reflections.addEventListener("submit", event => {
  event.preventDefault()
  const data = new FormData(reflections)
  const responses = study.prompts.slice(0, intents.length).map((intent, i) =>
    ({ intent, hand: data.get("hand" + i), description: data.get("note" + i) }))
  reflections.hidden = true
  pending.push({ version: 1, kind: "reflection", ...studyFields(), playerId: study.playerId, hands: selectedHands(),
    id: crypto.randomUUID(), startedAt: new Date(study.startedReflection).toISOString(), durationMs: Math.round(nowMs() - study.startedReflection),
    finishReason: "complete", frames: [], responses })
  void savePending()
})

for (const [key, prompt] of [
  ["clarity", "我知道下一步该做什么。"], ["control", "乐团的反应符合我的意图。"], ["ease", "双手一起操作很轻松。"],
  ["agency", "我感觉自己真的在控制乐团。"], ["intuitive", "游戏要求的手势符合我的直觉。"],
  ["fatigue", "操作过程中我的手臂感到疲劳。"],
]) {
  const item = document.createElement("div")
  item.innerHTML = `${prompt}<div class="rating" role="group" aria-label="${prompt}">${[1, 2, 3, 4, 5].map(n =>
    `<label><input type="radio" name="${key}" value="${n}" required> ${n}</label>`).join("")}</div>`
  byId("ratings").append(item)
}
feedback.addEventListener("submit", event => {
  event.preventDefault()
  const answers = Object.fromEntries(new FormData(feedback))
  feedback.hidden = true
  pending.push({ version: 1, kind: "feedback", ...studyFields(), playerId: study.playerId, hands: selectedHands(),
    id: crypto.randomUUID(), startedAt: new Date(study.startedFeedback).toISOString(),
    durationMs: Math.round(nowMs() - study.startedFeedback), finishReason: "complete", frames: [], answers })
  void savePending()
})

stop.addEventListener("click", () => finish("stopped"))
retry.addEventListener("click", () => pending.length ? savePending() : checkStorage())
retryGame.addEventListener("click", savePending)

openGame.addEventListener("click", () => {
  renderDevices(nowMs())
  if (openGame.disabled) return
  launchGame()
})

if (new URLSearchParams(location.search).get("tempo") === "1") {
  document.querySelector("h1").textContent = "速度跟随 · 节拍器测试"
  byId("game-heading").textContent = "右手跟拍 · 七段变速"
  byId("game-heading").nextElementSibling.hidden = true
  openGame.hidden = true
  for (const id of ["protocol", "start-stage", "start-study"]) byId(id).parentElement.hidden = true
  for (const id of ["manual-setup", "stage-info", "phase", "progress"]) byId(id).hidden = true
  byId("tempo-test").textContent = "进入节拍器试听"
}

byId("tempo-test").addEventListener("click", () => launchGame(true))

function launchGame(tempo = false) {
  studyPanel.hidden = true
  gameHands = selectedHands()
  const params = new URLSearchParams({ capture: "1", ...selectedBindings() })
  if (tempo === true) params.set("tempo", "1")
  if (study) params.set("task", tasks[study.index])
  if (timeline) params.set("protocol", "paired")
  gamePanel.toggleAttribute("data-guided", Boolean(study))
  closeGame.textContent = study ? "退出测试" : "返回采集"
  nextTask.hidden = true
  frame = document.createElement("iframe")
  frame.id = "game-frame"
  frame.title = "RingSymphony 关卡录制"
  frame.src = `/?${params}`
  gamePanel.append(frame)
  gamePanel.hidden = false
  gameStatus.textContent = study ? studyLabel() : "正在打开游戏…"
  gameSave.textContent = ""
  closeGame.focus()
  renderDevices(nowMs())
}

function unloadGame() {
  clearTimeout(closeTimer)
  frame?.remove()
  frame = null
  gamePanel.hidden = true
  closeGame.disabled = false
  renderDevices(nowMs())
  if (!study) openGame.focus()
}

closeGame.addEventListener("click", () => {
  if (recording?.task === "explore") {
    finish("stopped")
    endStudy()
    return
  }
  if (study && !recording) endStudy()
  if (!recording) return unloadGame()
  closeGame.disabled = true
  frame.contentWindow.postMessage({ type: "ringsymphony-capture:stop" }, location.origin)
  closeTimer = setTimeout(() => {
    finish("stopped")
    if (study) endStudy()
    unloadGame()
  }, 1500)
})

window.addEventListener("message", (event) => {
  if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return
  const data = event.data
  if (!recording && (data?.type === "ringsymphony-capture:start" ||
      (data?.type === "ringsymphony-capture:explore" && data.action === "begin")) && !streamsLive(Object.keys(gameHands))) {
    frame.contentWindow.postMessage({ type: "ringsymphony-capture:stop" }, location.origin)
    gameStatus.textContent = "戒指数据中断，本次未开始录制，请重试"
    return
  }
  if (data?.type === "ringsymphony-capture:ready") {
    gameStatus.textContent = study ? studyLabel() : "选一个关卡或自由指挥，录制会自动开始"
  } else if (data?.type === "ringsymphony-capture:explore" && timeline && tasks[study.index] === "explore") {
    if (data.action === "begin" && !recording) {
      Object.assign(beginRecording("group", gameHands, data.atMs), {
        exercise: natural.id, performingHand: "both", plannedCount: natural.count, trials: [],
      })
    } else if (recording && data.action === "start") {
      recording.openTrial = { ...data.trial, number: recording.trials.length + 1, shownAtMs: Math.round(data.atMs - recording.startAtMs) }
      recording.trials.push(recording.openTrial)
      timeline.mark("intent", { ...data.trial, offsetMs: data.atMs - study.session.startAtMs })
    } else if (recording?.openTrial && data.action === "effect" && data.trial.number === recording.openTrial.number) {
      recording.openTrial.effectAtMs = Math.round(data.atMs - recording.startAtMs)
      timeline.mark("intent-effect", { number: data.trial.number, offsetMs: data.atMs - study.session.startAtMs })
    } else if (recording?.openTrial && data.action === "end") {
      recording.openTrial.endedAtMs = Math.round(data.atMs - recording.startAtMs)
      recording.openTrial = null
    } else if (recording && data.action === "complete") {
      recording.effects = data.trials
      finish(recording.trials.length === natural.count && recording.trials.every(t => t.receivedAtMs != null)
        ? "complete" : "interrupted")
    }
  } else if (data?.type === "ringsymphony-capture:tour-done" && study && tasks[study.index] === "tour") {
    advanceStudy()
  } else if (data?.type === "ringsymphony-capture:start" && !recording) {
    Object.assign(beginRecording("game", gameHands, data.atMs, data.id), {
      game: { level: data.level }, gaps: [], openGaps: new Map(),
    })
    gameSave.textContent = ""
    gameStatus.textContent = study ? studyLabel() : "录制中"
  } else if (data?.type === "ringsymphony-capture:finish" && recording?.id === data.id) {
    finish(study?.jump ? "stage-change" : data.reason, data.game)
    if (data.reason === "stopped" && study && !study.jump) endStudy()
  } else if (data?.type === "ringsymphony-capture:closed") {
    unloadGame()
  }
})

for (const hand of ["left", "right"]) {
  const control = handControls[hand]
  control.addEventListener("change", () => {
    hands[hand] = control.value
    saveHands()
  })
}
swapHands.addEventListener("click", () => {
  const previousLeft = hands.left
  hands.left = hands.right
  hands.right = previousLeft
  saveHands()
})
exercise.addEventListener("change", setInstructions)
for (const control of [playerId, wearNote]) control.addEventListener("input", () => updateExercises(true))
for (const control of [timedHand, bpm]) control.addEventListener("change", () => updateExercises(true))
scope.addEventListener("change", () => {
  try { localStorage.setItem(SCOPE_KEY, scope.value) } catch { /* Session-only preference. */ }
  updateExercises(true)
  renderDevices(nowMs())
})
document.addEventListener("visibilitychange", () => {
  timeline?.mark(document.hidden ? "hidden" : "visible")
  if (document.hidden && recording?.kind === "group") finish("page-hidden")
})
window.addEventListener("beforeunload", event => {
  if (!recording && !pending.length && !timeline) return
  event.preventDefault()
  event.returnValue = ""
})
updateExercises()
checkStorage()
connect()
let lastHealthRender = 0
function animate() {
  tick()
  requestAnimationFrame(animate)
}
requestAnimationFrame(animate)
