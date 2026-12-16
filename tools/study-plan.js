export const intents = ["给乐团一个节拍", "让小提琴开始演奏", "让声音逐渐变强", "让声音逐渐变弱",
  "一起选中长笛和小提琴", "让全团同时停下"]

function shuffled(items, random) {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

export function studyPlan(random = Math.random) {
  const a = shuffled(intents, random)
  const b = shuffled(intents, random)
  if (b[0] === a.at(-1) || b.every((v, i) => v === a[i])) b.push(b.shift())
  if (b[0] === a.at(-1)) b.push(b.shift())
  return {
    prompts: [...a, ...b],
    tasks: ["tour", "intents", "reflection", "rehearsal", ...shuffled(["rhythm", "right"], random), "left", "both", "joy", "free", "feedback"],
  }
}

export const taskLabels = {
  tour: "认识舞台效果", intents: "自然手势", reflection: "回想你的做法", rehearsal: "动作彩排", rhythm: "右手 · 节奏模式",
  right: "右手 · 方向模式", left: "左手点名与力度", both: "双手配合", joy: "换手与收束",
  free: "长笛起奏 → 小提琴加入 → 只停长笛", feedback: "体验反馈",
}
