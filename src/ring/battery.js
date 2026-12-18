export function batteryLevel(device) {
  const value = device?.battery ?? device?.battery_pct ?? device?.battery_level
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null
}

// Keep the label tied to the assigned device, including after a hand swap.
export function renderBatteries(host, sides) {
  for (const hand of ["left", "right"]) {
    const cell = host.querySelector(`[data-side="${hand}"]`)
    const ring = sides[hand]
    const value = ring?.connected ? batteryLevel(ring) : null
    const text = value == null ? "—" : value + "%"
    const label = (hand === "left" ? "左手" : "右手") + " " + text
    const title = !ring ? "未分配" : !ring.connected ? "已断开" : value == null ? "暂无电量数据" : text
    if (cell.textContent !== label) {
      cell.textContent = label
      cell.dataset.low = String(value != null && value <= 20)
      cell.style.setProperty("--level", (value ?? 0) + "%")
    }
    cell.title = [ring?.name ?? ring?.address, title].filter(Boolean).join(" · ")
  }
}
