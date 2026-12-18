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
  explore: "听效果，尝试自己的动作", pre: "第一次演奏《卡农》", post: "第二次演奏《卡农》", interview: "回顾与访谈",
  tour: "认识舞台效果", intents: "自然手势", reflection: "回想你的做法", rehearsal: "动作彩排", rhythm: "右手 · 节奏模式",
  right: "右手 · 方向模式", left: "左手点名与力度", both: "双手配合", joy: "换手与收束",
  free: "长笛起奏 → 小提琴加入 → 只停长笛", feedback: "体验反馈",
}

export const pairedTasks = ["explore", "pre", "rehearsal", "post", "interview"]

export function nextParticipant(ids) {
  const used = [...ids].map(id => /^P(\d{1,8})$/i.exec(id)).filter(Boolean).map(m => Number(m[1]))
  return "P" + String(1 + Math.max(0, ...used)).padStart(3, "0")
}

// A checkpoint contains the task order and position only, never interview answers or recordings.
export function planFor(protocol, checkpoint) {
  const base = protocol === "paired" ? { tasks: pairedTasks } : studyPlan()
  const sameItems = (a, b) => Array.isArray(a) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  if (!checkpoint || !sameItems(checkpoint.tasks, base.tasks) ||
      (base.prompts && !sameItems(checkpoint.prompts, base.prompts)) ||
      !base.tasks.includes(checkpoint.task)) return { ...base, task: base.tasks[0] }
  return { ...base, ...checkpoint }
}
export const interviewQuestions = [
  ["intention", "第一次看到哪个效果时，你最清楚或最不清楚要做什么？你当时怎么理解它？"],
  ["strategy", "选一个动作，回想第一次你是怎么做的。第二次有什么变化，或为什么没变？"],
  ["incident", "有没有一次乐团的反应和你想的不一样？当时你想做什么，做了什么，看见或听见了什么？"],
  ["learning", "两次演奏感觉有什么不同？你觉得是什么造成的？可以说说教程里有用、没用或让你困惑的地方。"],
  ["agency", "什么时候你最像在指挥乐团，什么时候最不像？当时在注意什么？"],
  ["alternative", "如果可以自己决定一个动作，你会用什么动作表达哪种意图？为什么？可以再示范一次。"],
]
