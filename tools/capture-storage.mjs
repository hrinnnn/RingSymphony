import { link, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { createWriteStream } from "node:fs"
import { pipeline } from "node:stream/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { validRingButton } from "../src/ring/buttons.js"
import { rememberGroup } from "./capture-groups.js"

const DIRECTORY = fileURLToPath(new URL("../../output/ringsymphony-captures/", import.meta.url))
const ENDPOINT = "/api/capture"
const MAX_BYTES = 48 * 1024 * 1024
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])
const GROUP_FILE = /^ring-([a-z][a-z0-9-]*?)-complete-(?:(left|right)-)?\d{4}-/

function send(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(JSON.stringify(payload))
}

async function readRecording(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > MAX_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks)) } catch { return null }
}

function valid(record) {
  if (!record || record.version !== 1 || !UUID.test(record.id) || typeof record.startedAt !== "string" ||
    !Number.isFinite(Date.parse(record.startedAt)) || !Number.isFinite(record.durationMs) ||
    typeof record.finishReason !== "string" || !Array.isArray(record.frames)) return false
  const hands = Object.values(record.hands ?? {})
  if (record.playerId !== undefined && (typeof record.playerId !== "string" ||
      !record.playerId.trim() || record.playerId.length > 64)) return false
  if (record.wearNote !== undefined && (typeof record.wearNote !== "string" || record.wearNote.length > 240)) return false
  if (record.dominantHand != null && !["left", "right", "both"].includes(record.dominantHand)) return false
  if (record.studyId !== undefined && !UUID.test(record.studyId)) return false
  if (hands.length < 1 || hands.length > 2 || new Set(hands).size !== hands.length ||
    hands.some(hand => hand !== "left" && hand !== "right")) return false
  if (record.buttons !== undefined && (!Array.isArray(record.buttons) || !record.buttons.every(button =>
    validRingButton(button) && Object.hasOwn(record.hands, button.address) &&
    record.hands[button.address] === button.hand && Number.isInteger(button.receivedMs) && button.receivedMs >= 0))) return false
  if (record.kind === "feedback") {
    const answers = record.answers
    return UUID.test(record.studyId) && record.playerId && record.frames.length === 0 &&
      answers && ["clarity", "control", "ease"].every(key => typeof answers[key] === "string" && /^[1-5]$/.test(answers[key])) &&
      ["incident", "alternative"].every(key => typeof answers[key] === "string" && answers[key].length <= 600) &&
      ["agency", "intuitive", "fatigue"].every(key => answers[key] == null || /^[1-5]$/.test(answers[key]))
  }
  if (record.kind === "reflection") return UUID.test(record.studyId) && record.playerId &&
    Array.isArray(record.responses) && record.responses.length === 6 && record.responses.every(item =>
      typeof item?.intent === "string" && ["left","right","both","other"].includes(item.hand) &&
      typeof item.description === "string" && item.description.length <= 240)
  if (record.kind === "game") return Boolean(record.game && typeof record.game.level?.title === "string")
  if (record.bpm !== undefined && (![80, 100, 120].includes(record.bpm) || !Array.isArray(record.trials) ||
      record.trials.some((trial, i, trials) => !Number.isFinite(trial.beatAtMs) || !Number.isFinite(trial.cueAtMs) ||
        trial.cueAtMs >= trial.beatAtMs || (i > 0 && trial.beatAtMs <= trials[i - 1].beatAtMs) ||
        !["up", "down", "left", "right"].includes(trial.direction)))) return false
  return record.kind === "group" && /^[a-z][a-z0-9-]{0,31}$/.test(record.exercise) && Array.isArray(record.trials) &&
    (record.performingHand === "both" || hands.includes(record.performingHand))
}

function json(value) { return JSON.stringify(value, null, 2) + "\n" }

function groupSummary(record, file) {
  if (!record.playerId?.trim() || record.kind !== "group" || record.finishReason !== "complete" ||
      record.quality?.recommendRetry !== false ||
      (record.plannedCount != null && record.trials.length !== record.plannedCount)) return null
  const { playerId, exercise, bpm, wearNote = "", startedAt } = record
  const hands = Object.values(record.hands)
  const performingHand = record.performingHand === "both" && hands.length === 1 ? hands[0] : record.performingHand
  return { playerId, exercise, performingHand, bpm: bpm ?? null, wearNote, startedAt, file }
}

async function save(directory, record) {
  const timestamp = new Date(record.startedAt).toISOString().replace(/[:.]/g, "-")
  const suffix = `${timestamp}-${record.id}`
  const folder = ["feedback","reflection"].includes(record.kind) ? "feedback" : record.kind === "group" ? "groups" : "games"
  const hands = Object.values(record.hands)
  const handTag = hands.length === 1 ? `${hands[0]}-` : ""
  const groupStatus = record.finishReason !== "complete" ? "partial" : record.quality?.recommendRetry ? "check" : "complete"
  const name = record.kind === "group"
    ? `ring-${record.exercise}-${groupStatus}-${handTag}${suffix}.json`
    : folder === "feedback" ? `${suffix}.json` : suffix
  const location = `${folder}/${name}`
  const parent = join(directory, folder)
  const target = join(parent, name)
  await mkdir(parent, { recursive: true })
  if (!(await stat(target).catch((error) => {
    if (error.code !== "ENOENT") throw error
  }))) {
    const temporary = await mkdtemp(join(parent, ".saving-"))
    try {
      let staged = temporary
      if (folder !== "games") {
        staged = join(temporary, name)
        await writeFile(staged, json(record))
      } else {
        const { frames, ...session } = record
        await writeFile(join(temporary, "game.json"), json({ ...session, frameCount: frames.length }))
        const header = { type: "session", version: session.version, id: session.id, startedAt: session.startedAt, hands: session.hands }
        const end = { type: "end", frames: frames.length, finishReason: session.finishReason, gaps: session.gaps }
        await writeFile(join(temporary, "imu.jsonl"), [header, ...frames, end].map((frame) => JSON.stringify(frame) + "\n").join(""))
      }
      try { await rename(staged, target) } catch (error) {
        // A previous request for this same session may have published it first.
        if (!(await stat(target).catch(() => false))) throw error
      }
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }
  return location
}

async function saveReference(req, res, directory, id) {
  const length = Number(req.headers["content-length"])
  if (!UUID.test(id) || req.headers["content-type"] !== "video/webm" || !Number.isSafeInteger(length) ||
      length < 1 || length > 96 * 1024 * 1024) return send(res, 400, { error: "视频格式或大小无效" })
  const parent = join(directory, "video")
  await mkdir(parent, { recursive: true })
  const temp = await mkdtemp(join(parent, ".saving-"))
  const name = id + ".webm"
  try {
    const path = join(temp, name)
    await pipeline(req, createWriteStream(path))
    // Publish an immutable file. Retrying a lost response cannot overwrite the original.
    await link(path, join(parent, name)).catch(error => { if (error.code !== "EEXIST") throw error })
    return send(res, 201, { saved: "video/" + name })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export function captureStorage(directory = DIRECTORY) {
  const summaries = new Map()
  function configure(server) {
    server.middlewares.use(async (req, res, next) => {
      const video = req.url.startsWith(ENDPOINT + "/video/")
      if (req.url !== ENDPOINT && !video) return next()
      const host = req.headers.host
      if (!LOOPBACK.has(req.socket.remoteAddress) || !LOCAL_HOST.test(host ?? "")) return send(res, 403, { error: "采集仅接受本机页面" })
      try {
        if (req.method === "GET" && !video) {
          await Promise.all(["groups", "games"].map((folder) => mkdir(join(directory, folder), { recursive: true })))
          const groups = await readdir(join(directory, "groups"))
          const completed = new Map()
          for (const name of groups) {
            if (!GROUP_FILE.test(name)) continue
            const file = `groups/${name}`
            if (!summaries.has(file)) {
              try {
                const record = JSON.parse(await readFile(join(directory, file), "utf8"))
                summaries.set(file, valid(record) ? groupSummary(record, file) : null)
              } catch (error) {
                server.config.logger.error(`无法读取采集组 ${name} ${error.message}`)
              }
            }
            const summary = summaries.get(file)
            if (summary) rememberGroup(completed, summary)
          }
          return send(res, 200, { directory, completedGroups: [...completed.values()] })
        }
        if (req.method !== "POST") return send(res, 405, { error: "无法处理此请求" })
        if (req.headers.origin !== `http://${host}` && req.headers.origin !== `https://${host}`) return send(res, 403, { error: "请从本机采集页保存" })
        if (video) return await saveReference(req, res, directory, req.url.slice((ENDPOINT + "/video/").length))
        if (req.headers["content-type"] !== "application/json") return send(res, 415, { error: "记录格式无效" })
        const record = await readRecording(req)
        if (!valid(record)) return send(res, 400, { error: "记录无效或超出单次保存大小" })
        const saved = await save(directory, record)
        const completedGroup = groupSummary(record, saved)
        if (completedGroup && !summaries.has(saved)) summaries.set(saved, completedGroup)
        return send(res, 201, { saved, completedGroup: summaries.get(saved) ?? null })
      } catch (error) {
        server.config.logger.error(`保存采集记录失败 ${error.message}`)
        return send(res, 500, { error: "写入本机目录失败" })
      }
    })
  }
  return { name: "capture-storage", configureServer: configure, configurePreviewServer: configure }
}
