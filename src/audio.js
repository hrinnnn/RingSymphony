import * as Tone from "tone"
import { audibleContextTime } from "./audio-clock.js"
import { PARTS } from "./mixer.js"
import { eventsFor as pieceEvents } from "./repertoire.js"
import { eventsFor } from "./score.js"
import { articulatedDuration, FREE_BPM, FREE_GAINS, FREE_METER, FREE_SCORE, freeVoice, phaseTarget } from "./free-music.js"

let parts
let freeSession
let freeGeneration = 0
// Output time can lag behind a reset and still point into the preceding performance.
let playbackStart = null

// Each section flows through a gain gate into the master dynamics and reverb.
function ensure() {
  if (parts) return
  const output = new Tone.Gain(1).toDestination()
  const reverb = new Tone.Reverb({ decay: 2.2, wet: 0.2 }).connect(output)
  const response = new Tone.Gain(1).connect(reverb)
  const master = new Tone.Gain(1).connect(response)
  const synths = {
    piano: new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "triangle" },
      envelope: { attack: 0.012, decay: 0.28, sustain: 0.12, release: 0.7 },
    }),
    cello: new Tone.Synth({
      oscillator: { type: "sine" },
      envelope: { attack: 0.06, decay: 0.2, sustain: 0.7, release: 0.5 },
    }),
    violin: new Tone.Synth({
      oscillator: { type: "triangle" },
      envelope: { attack: 0.02, decay: 0.12, sustain: 0.25, release: 0.25 },
    }),
    flute: new Tone.Synth({
      oscillator: { type: "sine" },
      envelope: { attack: 0.08, decay: 0.1, sustain: 0.35, release: 0.4 },
    }),
    horn: new Tone.Synth({
      oscillator: { type: "sawtooth" },
      envelope: { attack: 0.08, decay: 0.2, sustain: 0.6, release: 0.4 },
    }),
  }
  const samples = {
    violin: { G3: "G3.mp3", A3: "A3.mp3", C4: "C4.mp3", E4: "E4.mp3", G4: "G4.mp3", A4: "A4.mp3", C5: "C5.mp3", E5: "E5.mp3", G5: "G5.mp3", A5: "A5.mp3", C6: "C6.mp3", E6: "E6.mp3", G6: "G6.mp3", A6: "A6.mp3" },
    flute: { C4: "C4.mp3", E4: "E4.mp3", A4: "A4.mp3", C5: "C5.mp3", E5: "E5.mp3", A5: "A5.mp3", C6: "C6.mp3", E6: "E6.mp3", A6: "A6.mp3", C7: "C7.mp3" },
    horn: { D3: "D3.mp3", F3: "F3.mp3", A3: "A3.mp3", C4: "C4.mp3", D5: "D5.mp3", F5: "F5.mp3" },
    cello: { C2: "C2.mp3", "D#2": "Ds2.mp3", G2: "G2.mp3", "A#2": "As2.mp3", "C#3": "Cs3.mp3", E3: "E3.mp3", G3: "G3.mp3", "A#3": "As3.mp3", "C#4": "Cs4.mp3", E4: "E4.mp3", G4: "G4.mp3" },
    piano: { C2: "C2.mp3", "D#2": "Ds2.mp3", "F#2": "Fs2.mp3", A2: "A2.mp3", C3: "C3.mp3", "D#3": "Ds3.mp3", "F#3": "Fs3.mp3", A3: "A3.mp3", C4: "C4.mp3", "D#4": "Ds4.mp3", "F#4": "Fs4.mp3", A4: "A4.mp3", C5: "C5.mp3", "D#5": "Ds5.mp3", "F#5": "Fs5.mp3", A5: "A5.mp3", C6: "C6.mp3" },
  }
  const samplers = {}
  const ready = []
  for (const part of PARTS) {
    let settle
    ready.push(new Promise((resolve) => { settle = resolve }))
    samplers[part] = new Tone.Sampler({
      urls: samples[part],
      baseUrl: `/samples/${part}/`,
      release: 0.8,
      onload: settle,
      onerror: settle,
    })
  }
  synths.piano.volume.value = -12
  synths.cello.volume.value = -6
  synths.violin.volume.value = -8
  synths.flute.volume.value = -11
  synths.horn.volume.value = -10
  const gates = {}
  const meters = {}
  for (const part of PARTS) {
    const gate = new Tone.Gain(0)
    const meter = new Tone.Meter({ normalRange: true, smoothing: 0.82 })
    synths[part].connect(gate)
    samplers[part].connect(gate)
    gate.connect(master).connect(meter)
    gates[part] = gate
    meters[part] = meter
  }
  // The pulse is not a section: it bypasses the gates and the dynamics so the beat is always audible.
  synths.kick = new Tone.MembraneSynth({ pitchDecay: 0.03, octaves: 3, envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.05 } })
  synths.tick = new Tone.Synth({ oscillator: { type: "square" }, envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.02 } })
  synths.kick.volume.value = -8
  synths.tick.volume.value = -16
  parts = { synths, samplers, gates, meters, master, output, response, samplesReady: Promise.all(ready) }
}

function voice(part) {
  const sampler = parts.samplers[part]
  const synth = parts.synths[part]
  if (sampler?.loaded) {
    // A loaded sampler and its fallback synth were both in the graph, so every chord paid for two instruments.
    if (!sampler.fallbackCut) {
      synth.disconnect()
      sampler.fallbackCut = true
    }
    return sampler
  }
  return synth
}

function scheduleEvents(events, hooks) {
  // Monophonic voices throw if a late callback hands them a start time at or before their previous one.
  const lastStart = {}
  for (const event of events) {
    Tone.Transport.schedule((time) => {
      try {
        const at = Math.max(time, (lastStart[event.part] ?? -Infinity) + 0.001)
        lastStart[event.part] = at
        voice(event.part).triggerAttackRelease(event.note, event.dur, at, event.vel)
        if (!parts.gates[event.part]) return
        Tone.Draw.schedule(() => {
          const dur = Tone.Time(event.dur).toSeconds()
          hooks.onNote?.({ part: event.part, note: event.note, dur, vel: event.vel })
          if (parts.gates[event.part].gain.value > 0.05) hooks.onVoice(event.part)
        }, time)
      } catch {
        // One bad note must not stall the transport, or the whole bar arrives late.
      }
    }, Tone.Time(event.time).toSeconds())
  }
}

function resetTransport(bpm, meter) {
  playbackStart = null
  Tone.Transport.stop(Tone.immediate())
  Tone.Transport.cancel()
  Tone.Draw.cancel(0)
  Tone.Transport.loop = false
  Tone.Transport.bpm.cancelScheduledValues(0)
  Tone.Transport.bpm.value = bpm
  Tone.Transport.timeSignature = meter
  Tone.Transport.position = 0
  PARTS.forEach((part) => {
    parts.gates[part].gain.cancelScheduledValues(0)
    parts.gates[part].gain.value = 0
  })
  parts.master.gain.cancelScheduledValues(0)
  parts.master.gain.value = 1
  parts.response.gain.cancelScheduledValues(0)
  parts.response.gain.value = 1
  parts.output.gain.cancelScheduledValues(0)
  parts.output.gain.value = 1
  // Keep the reference pulse clear in the rhythm levels.
  for (const drum of [parts.synths.kick, parts.synths.tick]) drum.disconnect().toDestination()
}

export function setPart(part, open) {
  if (!parts) return
  parts.gates[part].gain.rampTo(open ? 1 : 0, 0.05)
}

export function setDynamics(amount, duration = 0.2) {
  parts?.master.gain.linearRampTo(Math.max(0.25, Math.min(1.8, amount)), duration)
}

export function currentDynamics() {
  if (!parts) return 1
  return parts.master.gain.getValueAtTime(Tone.immediate())
}

// The pulse bypasses this gain. An expressive fade must not move the beat clock.
export function ensembleResponse(gain, seconds = 0.35) {
  parts?.response.gain.rampTo(gain, seconds)
}

export function releaseFinale(seconds) {
  if (!parts) return
  parts.output.gain.cancelScheduledValues(Tone.immediate())
  parts.response.gain.rampTo(0, Math.max(0.06, seconds))
}

export async function startLesson(hooks) {
  const generation = ++freeGeneration
  await Tone.start()
  if (generation !== freeGeneration) return false
  ensure()
  resetTransport(80, 4)
  const melody = { piano: ["C3", "G3", "A3", "G3"], violin: ["E5", "G5", "A5", "G5"], flute: ["C5", "D5", "E5", "D5"] }
  let beat = 0
  Tone.Transport.scheduleRepeat(time => {
    const i = beat++ % 4
    for (const [part, notes] of Object.entries(melody)) {
      if (parts.gates[part].gain.getValueAtTime(time) < 0.05) continue
      voice(part).triggerAttackRelease(notes[i], 0.58, time, part === "piano" ? 0.52 : 0.66)
      Tone.Draw.schedule(() => hooks.onNote({ part, note: notes[i], dur: 0.58, vel: 0.65 }), time)
    }
  }, "4n")
  playbackStart = Tone.now() + 0.1
  Tone.Transport.start(playbackStart)
  return true
}

export async function startLevel(chart, hooks) {
  await Tone.start()
  ensure()
  resetTransport(chart.bpm, chart.meter)
  setPart("piano", true)
  setPart("cello", true)
  scheduleEvents(eventsFor(chart.study), hooks)
  Tone.Transport.schedule((time) => {
    Tone.Draw.schedule(() => hooks.onDone(), time)
  }, chart.duration)
  playbackStart = Tone.now()
  Tone.Transport.start(playbackStart)
}

export async function startPiece(piece, hooks) {
  await Tone.start()
  ensure()
  resetTransport(piece.bpm, piece.meter)
  // Every written part sounds on its own. A missed point still leaves the music intact.
  PARTS.forEach((part) => setPart(part, true))
  const bar = Tone.Time("1m").toSeconds()
  scheduleEvents(pieceEvents(piece.id).map((event) => ({
    ...event,
    time: Tone.Time(event.time).toSeconds() + bar,
  })), hooks)
  const duration = piece.duration
  playbackStart = Tone.now()
  // Silence the reverb as well as the instruments. Leave the song clock running
  // for the final gesture's recognition window.
  const end = playbackStart + piece.musicEnd
  parts.output.gain.setValueAtTime(1, end - 0.04)
  parts.output.gain.linearRampToValueAtTime(0, end)
  Tone.Transport.start(playbackStart)
  return { duration, countIn: bar }
}

export async function startFree(hooks) {
  const generation = ++freeGeneration
  await Tone.start()
  if (generation !== freeGeneration) return false
  ensure()
  await parts.samplesReady
  if (generation !== freeGeneration) return false
  freeSession = { hooks, run: null }
  return true
}

const ticksAt = (beats) => Math.round(beats * Tone.Transport.PPQ)
const atBeat = (beats) => `${ticksAt(beats)}i`

const nextGridBeat = (step) => {
  const beat = Tone.Transport.ticks / Tone.Transport.PPQ
  return (Math.floor(beat / step) + 1) * step
}

function releaseEnsemble(run, time) {
  for (const instrument of Object.values(run.voices)) {
    if (typeof instrument.releaseAll === "function") instrument.releaseAll(time)
    else instrument.triggerRelease(time)
  }
}

function finishFree(session, run) {
  if (freeSession !== session || session.run !== run) return
  playbackStart = null
  session.run = null
  releaseEnsemble(run, Tone.immediate())
  Tone.Transport.stop(Tone.immediate())
  Tone.Transport.cancel()
  session.hooks.onEnded()
}

function matchSectionGain(run, part, time = Tone.now(), duration = 0.16) {
  const support = run.solo && run.solo !== part ? (part === "cello" ? 0.78 : 0.55) : 1
  const gain = run.open.has(part) ? FREE_GAINS[part] * run.levels[part] * support : 0
  parts.gates[part].gain.linearRampTo(gain, duration, time)
}

function landFreeChanges(run, beat, time) {
  const changed = []
  for (const [part, plan] of run.pending) {
    if (plan.beat !== beat) continue
    run.pending.delete(part)
    if (plan.open) run.open.add(part)
    else run.open.delete(part)
    changed.push(part)
  }
  const soloBefore = run.solo
  if (run.soloPlan?.beat === beat) {
    run.solo = run.soloPlan.part
    run.soloPlan = null
    if (run.solo) run.open.add(run.solo)
  }
  if (run.solo && !run.open.has(run.solo)) run.solo = null
  for (const part of soloBefore !== run.solo ? PARTS : changed) matchSectionGain(run, part, time)
}

export function playFree(selected = PARTS) {
  const session = freeSession
  if (!session || session.run) return false
  resetTransport(FREE_BPM, FREE_METER)
  const run = {
    voices: Object.fromEntries(PARTS.map((part) => [part, voice(part)])),
    open: new Set(selected),
    pending: new Map(),
    levels: Object.fromEntries(PARTS.map((part) => [part, 1])),
    sounding: Object.fromEntries(PARTS.map((part) => [part, new Map()])),
    solo: null, soloPlan: null, velocity: 1, articulation: 0.95, cutBeat: Infinity,
  }
  session.run = run
  for (const part of selected) parts.gates[part].gain.value = FREE_GAINS[part]
  // Register the mix callbacks first so a section joining on a beat can also
  // play a note written on that very beat.
  for (let beat = 1; beat < FREE_SCORE.endBeat; beat += 1) {
    Tone.Transport.scheduleOnce((time) => {
      if (beat < run.cutBeat) landFreeChanges(run, beat, time)
    }, atBeat(beat))
  }
  const lastVisualBeat = new Map()
  for (const note of FREE_SCORE.notes) {
    Tone.Transport.scheduleOnce((time) => {
      if (session.run !== run || note.beat >= run.cutBeat) return
      const { part, pitch, lead } = freeVoice(note, run.solo)
      if (!run.open.has(part)) return
      const instrument = run.voices[part]
      const polyphonic = typeof instrument.releaseAll === "function"
      const name = Tone.Frequency(pitch, "midi").toNote()
      const key = polyphonic ? name : part
      const active = run.sounding[part]
      const previous = active.get(key)
      if ((previous?.lead && !lead) || (!polyphonic && previous?.time === time)) return
      if (previous) {
        if (polyphonic) instrument.triggerRelease(name, time)
        else instrument.triggerRelease(time)
      }
      const owner = { lead, time }
      active.set(key, owner)
      const duration = articulatedDuration(note, run.articulation)
      const support = run.solo === part && !lead ? 0.48 : 1
      const velocity = Math.min(1, note.velocity * run.velocity * (lead ? 1.22 : support))
      instrument.triggerAttack(name, time, velocity)
      Tone.Transport.scheduleOnce((offTime) => {
        if (session.run !== run || active.get(key) !== owner) return
        active.delete(key)
        if (polyphonic) instrument.triggerRelease(name, offTime)
        else instrument.triggerRelease(offTime)
      }, atBeat(note.beat + duration))
      if (lastVisualBeat.get(part) === note.beat) return
      lastVisualBeat.set(part, note.beat)
      Tone.Draw.schedule(() => {
        if (session.run !== run) return
        const bpm = Tone.Transport.bpm.getValueAtTime(time)
        session.hooks.onNote({ ...note, part, pitch, dur: duration * 60 / bpm, vel: velocity })
      }, time)
    }, atBeat(note.beat))
  }
  Tone.Transport.scheduleOnce((time) => {
    Tone.Draw.schedule(() => finishFree(session, run), time + 1)
  }, atBeat(FREE_SCORE.endBeat))
  playbackStart = Tone.now() + 0.025
  // If the conductor starts only late-entering voices, skip the preceding
  // rests instead of starting a silent performance.
  const firstBeat = FREE_SCORE.notes.reduce((first, note) =>
    run.open.has(note.part) ? Math.min(first, note.beat) : first, Infinity)
  Tone.Transport.start(playbackStart, atBeat(Number.isFinite(firstBeat) ? firstBeat : 0))
  return true
}

export function freeMix() {
  return freeSession?.run
}

export function queueFreeSections(list, open, immediate = false) {
  const run = freeSession?.run
  if (!run) return []
  if (!open && immediate) {
    const time = Tone.immediate()
    return list.filter(part => {
      if (!run.open.has(part) && !run.pending.has(part)) return false
      run.pending.delete(part)
      run.open.delete(part)
      if (run.soloPlan?.part === part) run.soloPlan = null
      const wasSolo = run.solo === part
      if (wasSolo) run.solo = null
      parts.gates[part].gain.cancelScheduledValues(time)
      matchSectionGain(run, part, time, 0.05)
      const instrument = run.voices[part]
      if (typeof instrument.releaseAll === "function") instrument.releaseAll(time)
      else instrument.triggerRelease(time)
      run.sounding[part].clear()
      if (wasSolo) for (const other of run.open) matchSectionGain(run, other, time)
      return true
    })
  }
  const beat = nextGridBeat(1)
  if (beat >= FREE_SCORE.endBeat) return []
  return list.filter((part) => {
    const pending = run.pending.get(part)
    if ((pending?.open ?? run.open.has(part)) === open) return false
    if (run.open.has(part) === open) run.pending.delete(part)
    else run.pending.set(part, { beat, open })
    if (!open && run.soloPlan?.part === part) run.soloPlan = null
    return true
  })
}

export function queueFreeSolo(part) {
  const run = freeSession?.run
  const beat = nextGridBeat(FREE_METER * 2)
  if (!run || beat >= FREE_SCORE.endBeat) return false
  const current = run.soloPlan ? run.soloPlan.part : run.solo
  run.soloPlan = { beat, part: part === current ? null : part }
  return true
}

export function setFreeSectionDynamics(list, direction, duration) {
  const run = freeSession?.run
  if (!run) return
  const step = direction === "up" ? 0.2 : -0.2
  for (const part of list) {
    run.levels[part] = Math.max(0.35, Math.min(1.6, run.levels[part] + step))
    matchSectionGain(run, part, Tone.now(), duration)
  }
}

function audibleTime() {
  return audibleContextTime(Tone.getContext().rawContext)
}

export function setTempo(bpm, age = 0) {
  if (!freeSession?.run) return
  const transport = Tone.Transport
  const at = Math.max(playbackStart ?? 0, audibleTime() - age)
  const beatPosition = transport.getTicksAtTime(at) / transport.PPQ
  const time = Tone.now()
  transport.bpm.linearRampTo(phaseTarget(bpm, beatPosition), 0.28, time)
  transport.bpm.linearRampToValueAtTime(bpm, time + 120 / bpm)
}

export function setFreeExpression(expression) {
  const run = freeSession?.run
  if (run) Object.assign(run, expression)
}

export function endFree() {
  const session = freeSession
  const run = session?.run
  if (!run || Number.isFinite(run.cutBeat)) return
  run.cutBeat = nextGridBeat(FREE_METER)
  Tone.Transport.scheduleOnce((time) => {
    if (session.run !== run) return
    for (const part of PARTS) parts.gates[part].gain.linearRampTo(0, 0.6, time)
    releaseEnsemble(run, time)
    Tone.Draw.schedule(() => finishFree(session, run), time + 0.9)
  }, atBeat(run.cutBeat))
}

export function partLevels() {
  if (!parts) return {}
  return Object.fromEntries(PARTS.map((part) => {
    const value = parts.meters[part].getValue()
    return [part, Math.min(1, (Array.isArray(value) ? value[0] : value) * 4)]
  }))
}

export function stopLevel() {
  playbackStart = null
  freeGeneration += 1
  if (freeSession?.run) {
    releaseEnsemble(freeSession.run, Tone.immediate())
    freeSession.run = null
  }
  freeSession = undefined
  Tone.Transport.stop(Tone.immediate())
  Tone.Transport.cancel()
  Tone.Draw.cancel(0)
}

export function transportSeconds() {
  return Tone.Transport.seconds
}

// Resolve transport position at the samples actually reaching the output device.
// Querying the transport at that audio time also handles start/stop boundaries correctly.
export function songSeconds() {
  if (playbackStart === null) return 0
  const time = audibleTime()
  if (time < playbackStart) return time - playbackStart
  return Tone.Transport.getSecondsAtTime(time)
}

export function transportBeats() {
  if (playbackStart === null) return 0
  const time = audibleTime()
  if (time < playbackStart) return 0
  return Tone.Transport.getTicksAtTime(time) / Tone.Transport.PPQ
}

// Read the scheduled tempo at the audible output, including phase corrections.
export function tempoStudyClock() {
  const time = audibleTime()
  return { time, musicBpm: freeSession?.run && playbackStart !== null && time >= playbackStart
    ? Tone.Transport.bpm.getValueAtTime(time) : null }
}

export function tempoStudyContext() {
  return Tone.getContext().rawContext
}
