const palm = "M8 17V7a2 2 0 0 1 4 0v8V4a2 2 0 0 1 4 0v11V6a2 2 0 0 1 4 0v10V9a2 2 0 0 1 4 0v11q0 9-9 9-5 0-8-5l-4-7q0-3 3-2l2 2Z"
const icons = {
  point: "M16 2v6m0 16v6M2 16h6m16 0h6M16 5a11 11 0 1 0 .01 0M16 13a3 3 0 1 0 .01 0",
  cut: "M5 16V9a3 3 0 0 1 6 0v5-8a3 3 0 0 1 6 0v8-6a3 3 0 0 1 6 0v6-3a2.5 2.5 0 0 1 5 0v8q0 6-5 10H10Q3 24 3 19v-2q0-3 4-3h9q3 1 0 5h-6",
  up: palm, down: palm,
  select: "M10 10a7 7 0 1 0 .01 0M22 10a7 7 0 1 0 .01 0",
  beat: "M4 16h6l3-10 6 20 3-10h6",
}
const names = { point: "声部加入", up: "渐强", down: "渐弱", cut: "收束", select: "选中", beat: "节拍" }

export function displayEffect(key, progress = 0, label = "", listening = false, horizontal = false) {
  const node = document.querySelector("#effect")
  node.hidden = !icons[key]
  if (node.hidden) return
  if (node.dataset.effect !== key || node.dataset.listening !== String(listening)) {
    node.dataset.effect = key
    node.dataset.listening = String(listening)
    const volume = key === "up" || key === "down"
    const symbol = volume ? "M4 13h6l7-6v18l-7-6H4ZM21 11q5 5 0 10M25 7q9 9 0 18"
      : key === "cut" ? "M7 7h18v18H7Z" : icons[key]
    document.querySelector("#effect-icon").setAttribute("d", symbol)
    document.querySelector("#gesture-icon").setAttribute("d", !listening && symbol !== icons[key] ? icons[key] : "")
  }
  const text = document.querySelector("#effect-name")
  if (key === "beat") node.dataset.pulse = String(progress > 0.78)
  if (text.textContent !== (label || names[key])) text.textContent = label || names[key]
  const fill = document.querySelector("#effect-fill")
  const amount = Math.max(0, Math.min(1, progress))
  fill.style.transform = (horizontal ? "scaleX(" : "scaleY(") + amount + ")"
}
