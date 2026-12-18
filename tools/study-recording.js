// One clock from consent through interview, including time between the iframe runs.
// Failed writes stay in the queue until retry. A second POST has the same chunk index / byte offset.
export function createStudyRecording(record, clock, send = fetch) {
  const { id, startAtMs, hands } = record
  const uploads = []
  const markers = []
  const samples = []
  let index = 0, size = 0, frameCount = 0, buttonCount = 0, writing
  let failed = false
  const offset = () => Math.round(clock() - startAtMs)

  async function drain() {
    while (uploads.length) {
      const [url, body, type] = uploads[0]
      try {
        const response = await send(url, { method: "POST", body, headers: { "Content-Type": type } })
        if (!response.ok) throw new Error("写入失败")
        uploads.shift()
      } catch {
        failed = true
        break
      }
    }
  }
  function pump() {
    if (!writing && !failed && uploads.length) {
      writing = drain().finally(() => { writing = null; pump() })
    }
  }
  function flush() {
    if (!samples.length) return
    const body = JSON.stringify({ ...record, version: 1, kind: "timeline", studyId: id, chunk: index++,
      durationMs: offset(), finishReason: "chunk", frames: samples })
    samples.length = 0
    uploads.push(["/api/capture", body, "application/json"])
    pump()
  }
  function push(frame, at) {
    const hand = hands[frame.address]
    if (!hand) return
    const receivedMs = Math.round(at - startAtMs)
    if (frame.type === "button") buttonCount++
    else frameCount++
    samples.push({ ...frame, hand, receivedMs })
    if (samples.length >= 4800) flush()
  }
  function appendVideo(blob) {
    uploads.push([`/api/capture/study-video/${id}/${size}`, blob, "video/webm"])
    size += blob.size
    pump()
  }
  function mark(phase, detail = {}) {
    markers.push({ phase, atMs: offset(), ...detail })
  }
  async function save() {
    flush()
    failed = false
    pump()
    while (writing) await writing
    if (failed || uploads.length) throw new Error("全程记录未写完")
    Object.assign(record, { markers, chunks: index, frameCount, buttonCount, videoBytes: size })
  }
  return { push, mark, appendVideo, save, get failed() { return failed } }
}
