// Listening and acting are separate phases. The listening tour never asks for a motor response.
const examples = [
  ["beat", "节拍", "亮点每闪一次，就是一个节拍。音乐按这个速度前进。"],
  ["point", "声部加入", "金色标记指向小提琴。进度条满时，听听新加入的旋律。"],
  ["up", "渐强", "金色音量条逐渐变满。声音越来越响，速度不变。"],
  ["down", "渐弱", "音量条逐渐变空。声音越来越轻，乐团仍在演奏。"],
  ["select", "选中声部", "长笛和小提琴被同时选中。它们会亮起，等到起奏才会发声。"],
  ["cut", "全团收束", "倒数结束，所有乐手一起停下。最后的余音会自然消失。"],
]

const practice = [
  ["beat", "右手打两拍", "沿亮起的箭头挥一下，再放松。先向下，再向右。", "按 ↓ 再按 →", "两次挥拍已收到"],
  ["point", "左手点名", "朝小提琴短促地向前点一下，再收回。", "按 1", "小提琴加入了"],
  ["up", "左手抬掌", "掌心向上，缓缓抬起前臂，到顶稍停。", "按 E", "声音变响了"],
  ["down", "左手压掌", "从高处缓缓向下压手掌，落下后稍停。", "按 D", "声音变轻了"],
  ["cut", "右手收束", "手腕保持平稳，迅速握拳，停一下再松开。", "按 G", "乐团停下了"],
]

export function createLesson({ tour, now, play, show, pose, finish, live, ringOnly = false }) {
  const steps = tour ? examples : practice
  const trials = []
  const origin = now()
  let replays
  let index = 0, phase, from, first, sub, nextTry, failures, last, demoPart
  function enter(state) { phase = state; from = now() }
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
    if (phase === "done" || phase === "success") return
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
    if (canAdvance()) advance(!tour)
  }
  function accept(event) {
    if (phase !== "try" || tour || now() < nextTry || (event.age ?? 0) * 1000 > now() - from) return
    const key = steps[index][0]
    const hand = key === "beat" || key === "cut" ? "right" : "left"
    if (event.hand !== hand || event.type === "button") return
    const expected = { beat: "beat", point: "strike", up: "palm", down: "palm", cut: "fist" }[key]
    const dir = key === "beat" ? sub ? "right" : "down" : expected === "palm" ? key : null
    // A stroke may precede a palm/fist confirmation in the same gesture.
    if (event.type !== expected) return
    nextTry = now() + 450
    if (dir && event.dir !== dir) {
      failures++
      last = event.dir ? "方向不同，再试一次" : "方向还不清楚，试着挥得更明确"
      return
    }
    pose(key, dir)
    if (key === "beat" && sub++ === 0) { last = "第一拍成功 · 再向右挥一次"; return }
    play(key, "apply")
    enter("success")
  }
  function frame() {
    if (phase === "done") return
    const elapsed = now() - from
    if (phase === "success" && elapsed >= 1650) return advance(false)
    const [key, title, detail, keyboard, confirmation] = steps[index]
    const hand = key === "beat" || key === "cut" ? "right" : "left"
    const progress = Math.min(1, elapsed / 2250)
    if (tour && phase === "demo" && elapsed >= 2250) {
      play(key, "apply")
      enter("listen")
    } else if (!tour && phase === "demo") {
      const part = Math.floor(elapsed / 1150)
      if (part !== demoPart && part < 2) {
        demoPart = part
        pose(key, key === "beat" ? part ? "right" : "down" : key)
      }
      if (elapsed >= 2300) enter("try")
    }
    const passed = phase === "success"
    const trying = phase === "try"
    const shortcut = !tour && !live(hand) ? ringOnly ? "　戒指断流，请检查连接" : "　" + keyboard : ""
    const message = tour ? detail : passed ? confirmation : trying ? (last || detail) + shortcut : detail
    show({ key, title, index, total: steps.length, phase, message,
      direction: key === "beat" && !tour ? (trying ? sub : demoPart) ? "right" : "down" : null,
      canAdvance: canAdvance(),
      progress: tour ? phase === "listen" ? 1 : progress : passed ? 1 : trying ? 0 : progress,
      trials })
  }
  start()
  return { frame, accept, next, repeat, trials, expected: () => phase === "try" ? steps[index]?.[0] : null }
}
