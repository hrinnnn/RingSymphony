// Listening and acting are separate phases. The listening tour never asks for a motor response.
const examples = [
  ["beat", "节拍", "看箭头飞向金线。箭头中心到线、金线闪亮时，就是一拍。"],
  ["point", "声部加入", "金色标记指向小提琴。进度条满时，听听新加入的旋律。"],
  ["up", "渐强", "金色音量条逐渐变满。声音越来越响，速度不变。"],
  ["down", "渐弱", "音量条逐渐变空。声音越来越轻，乐团仍在演奏。"],
  ["select", "选中声部", "长笛和小提琴被同时选中。它们会亮起，等到起奏才会发声。"],
  ["cut", "全团收束", "倒数结束，所有乐手一起停下。最后的余音会自然消失。"],
]

const practice = [
  ["beat", "右手打两拍", "右手先向下挥，再向右挥。箭头中心到金线时发力。正式演奏时看左右轨道，两侧同时到线就双手一起挥。", "按 ↓ 再按 →", "两拍都对上了"],
  ["point", "左手点名", "朝小提琴短促地向前点一下，再收回。", "按 1", "小提琴加入了"],
  ["select", "左手画圈", "看到弧线连接两个声部，用左手在空中画一整圈，回到起点。", "按 C", "已圈选长笛和小提琴"],
  ["up", "右手抬掌 · 渐强", "《卡农》此处左手打拍。用空出的右手掌心向上，缓缓抬起前臂，到顶稍停。", "按 R", "声音变响了"],
  ["down", "左手压掌 · 渐弱", "此处换回右手打拍。用左手从高处缓缓向下压，落下后稍停。", "按 D", "声音变轻了"],
  ["cut", "右手收束", "手腕保持平稳，迅速握拳，停一下再松开。", "按 G", "乐团停下了"],
]

const goals = ["给乐团一个节拍", "让小提琴开始演奏", "让声音逐渐变强", "让声音逐渐变弱",
  "一起选中长笛和小提琴", "让全团同时停下"]
const practiceHand = key => ["beat", "cut", "up"].includes(key) ? "right" : "left"

export function createLesson({ tour, now, beatNow = now, play, show, pose, finish, live, ringOnly = false, sample }) {
  const steps = tour ? examples : practice
  const trials = []
  const origin = now()
  let replays
  let index = 0, phase, from, first, sub, nextTry, failures, last, demoPart
  let firstBeat, target, hitAt
  let trial, appliedAt, received
  function enter(state) {
    phase = state
    from = now()
    if (state === "act" || (steps[index]?.[0] === "beat" && state === "demo")) {
      firstBeat = Math.ceil(Math.max(0, beatNow()) / 750) * 750 + 1500
      target = firstBeat + 2250
      hitAt = -Infinity
    }
  }
  function flight() {
    if (steps[index][0] !== "beat" || phase === "ready") return null
    const t = beatNow()
    const cues = []
    let recent = hitAt
    function arrow(at, direction) {
      if (at <= t) recent = Math.max(recent, at)
      cues.push({ kind: "beat", hand: "right", direction, time: at / 1000 })
    }
    if (phase === "act") arrow(firstBeat, "down")
    else if (tour) {
      const i = Math.max(0, Math.floor((t - firstBeat) / 750))
      for (let n = i; n < i + 4; n++) arrow(firstBeat + n * 750, ["down", "right", "up", "left"][n % 4])
    } else if (phase === "demo") {
      arrow(firstBeat, "down")
      arrow(firstBeat + 750, "right")
    } else if (phase === "try") {
      while (target < t - 750) target += 1500
      arrow(target, sub ? "right" : "down")
    }
    return { now: t / 1000, cues, pulse: t < recent ? 0 : Math.max(0, 1 - (t - recent) / 220) }
  }
  function start() {
    first = now()
    failures = replays = 0
    sub = 0
    nextTry = 0
    last = ""
    demoPart = -1
    enter("demo")
    play(steps[index][0], "reset")
  }
  function advance(skipped) {
    trials.push({ effect: steps[index][0], failures, replays, skipped,
      shownAtMs: Math.round(first - origin), durationMs: Math.round(now() - first) })
    index++
    if (index === steps.length) {
      enter("done")
      finish(trials)
    } else start()
  }
  function repeat() {
    if (["done", "success", "ready", "act"].includes(phase)) return
    replays++
    sub = 0
    last = ""
    demoPart = -1
    enter("demo")
    play(steps[index][0], "reset")
  }
  function canAdvance() {
    return tour ? phase === "listen" && now() - from >= 1250
      : phase === "try" && (failures >= 2 || now() - first >= 6500)
  }
  function next() {
    if (!canAdvance()) return
    if (!sample) return advance(!tour)
    prepareSample()
  }
  function prepareSample() {
    trial = null
    appliedAt = null
    received = false
    play(steps[index][0], "reset")
    enter("ready")
  }
  function acknowledge(number) {
    if (phase === "act" && trial?.number === number && appliedAt != null) received = true
  }
  function accept(event) {
    if (phase !== "try" || tour || now() < nextTry || (event.age ?? 0) * 1000 > now() - from) return
    const key = steps[index][0]
    const hand = practiceHand(key)
    if (event.hand !== hand || event.type === "button") return
    const expected = { beat: "beat", point: "strike", select: "circle", up: "palm", down: "palm", cut: "fist" }[key]
    const dir = key === "beat" ? sub ? "right" : "down" : expected === "palm" ? key : null
    // A stroke may precede a palm/fist confirmation in the same gesture.
    if (event.type !== expected) return
    nextTry = now() + 450
    if (dir && event.dir !== dir) {
      failures++
      last = event.dir ? "方向不同，再试一次" : "方向还不清楚，试着挥得更明确"
      return
    }
    if (key === "beat") {
      const error = beatNow() - (event.age ?? 0) * 1000 - target
      if (Math.abs(error) > 350) {
        failures++
        last = error < 0 ? "早了，等箭头中心到金线再挥" : "晚了，下一次稍早一点挥"
        return
      }
      hitAt = target
      target += 1500
    }
    pose(key, dir, hand)
    if (key === "beat" && sub++ === 0) { last = "第一拍成功 · 下一支箭头到线时向右挥"; return }
    play(key, "apply")
    enter("success")
  }
  function frame() {
    if (phase === "done") return
    const elapsed = now() - from
    if (phase === "success" && elapsed >= 1650) return advance(false)
    const [key, title, detail, keyboard, confirmation] = steps[index]
    if (phase === "ready" || phase === "act") {
      if (phase === "ready" && elapsed >= 1800) {
        enter("act")
        trial = { number: index * 2 + sub + 1, intent: goals[index], effect: key, repetition: sub + 1 }
        sample("start", trial)
      } else if (phase === "act" && elapsed >= 4000) {
        sample("end")
        if (++sub === 2) return advance(false)
        prepareSample()
      }
      const acting = phase === "act"
      const age = now() - from
      // The score supplies the effect, regardless of gesture class or hand.
      // The parent independently confirms that this trial received raw IMU samples.
      if (acting && appliedAt == null && (beatNow() >= firstBeat || age >= 2300)) {
        appliedAt = now()
        play(key, "apply")
        sample("effect", trial)
      }
      const seconds = Math.ceil(((acting ? 4000 : 1800) - age) / 1000)
      const wait = appliedAt == null ? 0 : now() - appliedAt
      const fade = Math.min(1, wait / 1450)
      const progress = !acting ? 0 : appliedAt == null ? age / Math.max(1, age + firstBeat - beatNow()) : 1
      const message = !acting ? `${sub ? "放松，准备再做一次" : "准备，用你喜欢的方式表达"} · ${seconds}`
        : received ? `第 ${sub + 1} / 2 次已采集 · 放松双手`
        : wait > 400 ? "等待双手戒指数据，请检查连接"
        : `按直觉做一次 · 第 ${sub + 1} / 2 次 · 还剩 ${seconds} 秒`
      return show({ key, title: goals[index], index, total: steps.length, phase, flight: flight(),
        message, received, canAdvance: false, progress,
        lift: key === "up" ? fade : key === "down" ? 1 - fade : undefined })
    }
    const hand = practiceHand(key)
    const swell = key === "up" || key === "down"
    const progress = Math.min(1, elapsed / 2250)
    // Demonstrate the full fade before the player is asked to respond.
    if (swell && phase === "demo" && elapsed >= 350 && demoPart < 0) {
      demoPart = 0
      if (!tour) pose(key, key, hand)
      play(key, "apply")
    }
    if (tour && phase === "demo" && elapsed >= 2250) {
      if (!swell) play(key, "apply")
      enter("listen")
    } else if (!tour && phase === "demo") {
      const part = key === "beat" ? Number(beatNow() >= firstBeat) + Number(beatNow() >= firstBeat + 750) - 1 : Math.floor(elapsed / 1150)
      if (!swell && part >= 0 && part !== demoPart && part < 2) {
        demoPart = part
        pose(key, key === "beat" ? part ? "right" : "down" : key, hand)
      }
      if (key === "beat" ? beatNow() >= firstBeat + 1100 : elapsed >= 2300) {
        if (swell) play(key, "reset")
        enter("try")
      }
    }
    const passed = phase === "success"
    const trying = phase === "try"
    const shortcut = !tour && !live(hand) ? ringOnly ? "　戒指断流，请检查连接" : "　" + keyboard : ""
    const message = tour ? detail : passed ? confirmation : trying ? (last || detail) + shortcut : detail
    // The moving guide repeats while waiting. Only the real gesture changes the mix in this phase.
    const fadeMs = passed ? elapsed : trying ? (now() - from) % 2600 - 350 : elapsed - 350
    const fade = phase === "listen" ? 1 : Math.max(0, Math.min(1, fadeMs / 1450))
    show({ key, title, index, total: steps.length, phase, message, flight: flight(),
      lift: swell ? (key === "up" ? fade : 1 - fade) : undefined, hand,
      direction: key === "beat" && !tour && !passed ? (trying ? sub : demoPart === 1) ? "right" : "down" : null,
      canAdvance: canAdvance(),
      progress: tour ? phase === "listen" ? 1 : progress : passed ? 1 : trying ? 0 : progress,
      trials })
  }
  start()
  return { frame, accept, acknowledge, next, repeat, trials, expected: () => phase === "try" ? steps[index]?.[0] : null }
}
