// Vertical travel for one scored crescendo or diminuendo. Camera coordinates
// are fractions of the image. Ring travel is an estimate in metres.
const CAMERA_TRAVEL = 0.20
const RING_TRAVEL = 0.22
const DEAD_ZONE = 0.075 // fraction of a stroke
// These thresholds use the visible wall progress, after the existing dead zone.
const LOCK_AT = 0.12
const SETTLE_AT = 0.50
const AUTO_FINISH_AT = 0.80
const RETURN_DISTANCE = 0.08
const STILL_RANGE = 0.035
const STILL_SECONDS = 0.15
const FINISH_SECONDS = 0.12
const EPSILON = 1e-8

export function createSwell(cue, cues) {
  const beats = cues.filter(item => item.kind === "beat" && item.time >= cue.time && item.time < cue.until)
  const freeHand = beats.find(beat => beat.hand !== "both")?.hand === "left" ? "right" : "left"
  const sign = cue.direction === "up" ? 1 : -1
  const hands = { left: {}, right: {} }
  let progress = 0
  let owner = null
  let finish = null

  function canDrive(hand) {
    if (owner) return owner === hand
    const track = hands[hand]
    if (hand === freeHand || track.confirmed) return true
    // A visible hand can move slowly without triggering a ring event, even if
    // the score recommends the other hand. Once it's actually keeping time,
    // require a separate palm gesture so its beats don't drive the wall.
    return track.source === "camera" && !beats.some(beat =>
      beat.hand === hand ? beat.delta != null : beat.hits?.[hand])
  }

  function applyTravel(hand, at) {
    const track = hands[hand]
    if (!canDrive(hand)) return
    progress = Math.max(progress, track.best)
    if (progress >= LOCK_AT) owner = hand
    if (progress === 1 || progress < SETTLE_AT - EPSILON) return

    // Only fresh samples near the end of the stroke can establish a pause.
    // A clear reversal also means the player has finished the movement.
    const returned = progress - track.fraction >= RETURN_DISTANCE
    const still = track.still && track.sampleAt - track.still.since >= STILL_SECONDS - EPSILON
    if (progress >= AUTO_FINISH_AT - EPSILON || returned || still) {
      finish = { from: progress, at }
    }
  }

  function measure(hand, palm, ring, at) {
    if (owner && owner !== hand) return
    if (finish) {
      // Once earned, the finish continues even if the hand leaves the frame.
      const t = Math.max(0, (at - finish.at) / FINISH_SECONDS)
      const eased = t >= 1 - EPSILON ? 1 : t * t * (3 - 2 * t)
      progress = Math.max(progress, finish.from + (1 - finish.from) * eased)
      return
    }
    if (at > cue.until || progress === 1) return
    const track = hands[hand]
    const source = palm ? "camera" : ring?.source
    if (!source) {
      track.source = null
      track.still = null
      return
    }
    const sampleAt = palm?.t ?? ring?.t ?? at
    const position = sign * (palm ? -palm.y / CAMERA_TRAVEL : ring.height / RING_TRAVEL)
    if (source !== track.source) {
      // Reacquisition or a switch of sensor isn't motion. Resume from the
      // last measured position, without splicing two coordinate systems.
      track.source = source
      track.origin = position - (track.distance ?? 0)
      track.still = null
    } else if (sampleAt <= track.sampleAt) return
    if (sampleAt - track.sampleAt > 0.25) track.still = null
    track.sampleAt = sampleAt
    track.origin = Math.min(track.origin, position)
    track.distance = position - track.origin
    if (track.distance <= DEAD_ZONE && !track.best) return
    track.started ??= at
    // Use the furthest excursion, never the sum of small back-and-forth moves.
    const fraction = Math.max(0, (track.distance - DEAD_ZONE) / (1 - DEAD_ZONE))
    track.fraction = fraction >= 1 - EPSILON ? 1 : fraction
    track.best = Math.max(track.best ?? 0, track.fraction)
    if (track.best >= SETTLE_AT - EPSILON &&
        (!track.still || Math.abs(track.fraction - track.still.position) > STILL_RANGE)) {
      track.still = { position: track.fraction, since: sampleAt }
    }
    applyTravel(hand, at)
  }

  return {
    freeHand,
    get owner() { return owner },
    get finishing() { return finish !== null && progress < 1 },
    get progress() { return progress },
    measure,
    confirm(hand, at, receivedAt = at) {
      if (finish || (owner && owner !== hand)) return
      const track = hands[hand]
      track.confirmed = true
      track.started ??= at
      // Event-only inputs have no position samples to measure.
      if (track.distance === undefined) track.best = 1
      if (track.best) applyTravel(hand, receivedAt)
    },
    completedBy(hand) {
      return progress === 1 && owner === hand ? hands[hand].started : null
    },
  }
}
