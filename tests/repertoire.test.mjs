import assert from "node:assert/strict"
import { createConductor, FREE_SCORE, phaseTarget, articulatedDuration, freeVoice } from "../src/free-music.js"
import { ENTRIES } from "../src/orchestra.js"
import { PIECES, buildPieceChart, eventsFor } from "../src/repertoire.js"

const SECTIONS = new Set(["violin", "flute", "horn", "cello", "piano"])

for (const piece of PIECES) {
  const events = eventsFor(piece.id)
  assert.ok(events.length > 40, `${piece.id} has a full arrangement`)
  const entry = ENTRIES[piece.id]
  for (const event of events) {
    assert.ok(SECTIONS.has(event.part), event.part)
    const bar = Number(event.time.split(":")[0])
    assert.ok(bar >= 0 && bar < piece.bars, `${piece.id} ${event.time}`)
    const starts = entry[event.part]
    if (typeof starts === "number") assert.ok(bar >= starts, `${piece.id} ${event.part} enters at ${starts}, found bar ${bar}`)
  }
  for (const part of entry.on) assert.ok(events.some((event) => event.part === part && event.time.startsWith("0:")), `${piece.id} ${part} plays from the start`)
  const chart = buildPieceChart(piece)
  for (const point of chart.cues.filter(cue => cue.kind === 'cue')) {
    assert.ok(!chart.cues.some(cue => cue.kind === 'beat' && cue.hand !== 'right' && Math.abs(cue.time - point.time) < 1e-6),
      `${piece.id} leaves the left hand available at the point cue`)
  }
  assert.equal(chart.cues.filter(cue => cue.kind === 'circle').length, piece.id === 'canon' ? 1 : 0)
  assert.ok(chart.cues.some((cue) => cue.kind === "beat"))
  assert.ok(chart.duration - chart.countIn < 65)
  if (piece.endBeat) {
    const latest = events.reduce((end, event) => {
      const [bar, beat, sixteenth] = event.time.split(":").map(Number)
      return Math.max(end, (bar * piece.meter + beat + sixteenth / 4) * chart.beat + event.dur)
    }, 0)
    assert.ok(latest <= piece.endBeat * chart.beat + 1e-6, "scheduled notes end at the same excerpt boundary")
  }
  assert.equal(chart.cues.at(-1).kind, "cut")
  const finalBeat = { canon: 56, joy: 63, danube: 98, nachtmusik: 136 }[piece.id]
  assert.equal(chart.cues.at(-1).time, chart.countIn + finalBeat * chart.beat)
  assert.ok(chart.cues.every((cue) => cue.kind !== "beat" || cue.time < chart.musicEnd))
  assert.equal(chart.duration, chart.musicEnd, 'there are no fixed extra beats after the ending')
  const swell = chart.cues.find((cue) => cue.kind === "dynamics")
  if (swell) assert.ok(swell.until > swell.time, "a swell stays open across its span")
}
const canon = buildPieceChart(PIECES[0])
const circle = canon.cues.find(cue => cue.kind === 'circle')
assert.equal(circle.hand, 'left')
assert.ok(circle.until - circle.time >= 3)
assert.ok(canon.cues.filter(cue => cue.kind === 'beat' && cue.time >= circle.time && cue.time <= circle.until)
  .every(cue => cue.hand === 'right'))
assert.deepEqual(new Set(canon.cues.filter(c => c.kind === 'beat').map(c => c.hand)), new Set(['right','left','both']))
assert.ok(canon.cues.some((cue) => cue.kind === "beat" && cue.hand === "free") === false)
const opening = canon.cues.filter((cue) => cue.kind === "beat").slice(0, 8)
assert.deepEqual(opening.map((cue) => cue.direction), ["down", "left", "right", "up", "down", "left", "right", "up"])
assert.ok(Math.abs(opening[1].time - opening[0].time - 60 / 110) < 1e-9)
assert.ok(Math.abs(canon.countIn - 4 * 60 / 55) < 1e-9)
const horn = canon.cues.find(cue => cue.kind === 'cue' && cue.part === 'horn')
assert.equal(horn.time, canon.countIn + 6 * canon.meter * canon.beat)
assert.equal(canon.cues.find(cue => cue.kind === 'beat' && cue.time === horn.time)?.hand, 'right')
const joy = buildPieceChart(PIECES.find((piece) => piece.id === "joy"))
assert.ok(joy.cues.some(cue => cue.kind === 'beat' && cue.hand === 'both'), 'uncontested double accents remain')
assert.deepEqual(joy.phrases.map((phrase) => phrase.bars * joy.meter), Array(8).fill(8))
const lastJoyBeat = joy.cues.filter((cue) => cue.kind === "beat").at(-1)
assert.ok(Math.abs(lastJoyBeat.time - (joy.musicEnd - 3 * joy.beat)) < 1e-9, "leave the final two beats to the held tonic")
assert.ok(Math.abs(joy.musicEnd - joy.countIn - 64 * joy.beat) < 1e-9)
console.log("Repertoire: four pieces follow their entrances, and phrases become wide cues")

assert.equal(FREE_SCORE.meter, 3)
assert.equal(FREE_SCORE.endBeat, 228)
const writtenParts = new Set(FREE_SCORE.notes.map((note) => note.part))
assert.deepEqual(writtenParts, SECTIONS)
const voices = Object.fromEntries([...writtenParts].map((part) => [part, FREE_SCORE.notes.filter((note) => note.part === part)]))
const openingParts = new Set(FREE_SCORE.notes.filter((note) => note.beat < 12).map((note) => note.part))
assert.deepEqual(openingParts, new Set(["cello", "piano"]))
assert.ok(voices.violin.some((note) => Math.abs(note.beat % 1) > 0), "the authored arpeggios retain their subdivisions")
assert.deepEqual(freeVoice(voices.flute[0], "cello"), { part: "cello", pitch: voices.flute[0].pitch - 24, lead: true })
assert.deepEqual(freeVoice(voices.cello[0], "cello"), { part: "cello", pitch: voices.cello[0].pitch, lead: false })
assert.ok(FREE_SCORE.notes.every((note) => articulatedDuration(note, 0.57) <= articulatedDuration(note, 1.05)))
assert.ok(phaseTarget(60, 5.8) > 60, "speed up gently when the piano is behind a stroke")
assert.ok(phaseTarget(60, 6.2) < 60, "ease back when the piano is ahead")
const conductor = createConductor()
conductor.tap(1)
assert.equal(conductor.tap(1.24), null, "an extra motion between beats must not corrupt tempo")
assert.equal(conductor.tap(1.8).bpm, 75)
for (let i = 1; i <= 8; i++) conductor.tap(1.8 + i * 1.28)
assert.ok(Math.abs(conductor.bpm - 60 / 1.28) < 1, "follow a sustained rallentando")

const fastConductor = createConductor()
for (let i = 0; i <= 12; i++) fastConductor.tap(i * 60 / 140)
assert.ok(Math.abs(fastConductor.bpm - 70) < 1, "passing motions between beats can be read as subdivisions")
const accelerating = createConductor()
let time = 0
accelerating.tap(time)
for (const bpm of [95, 115, 130, 145, 150]) {
  for (let i = 0; i < 8; i++) accelerating.tap(time += 60 / bpm)
}
assert.ok(accelerating.bpm > 139 && accelerating.bpm <= 140, "a steady acceleration can reach the 140 BPM cap")
