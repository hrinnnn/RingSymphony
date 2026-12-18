// Independent of the game's tracking camera. Only the study's explicit opt-in opens it.
export function createReferenceVideo({ opt, preview, status, indicator, start, clock }) {
  let stream, recorder, generation = 0
  function close() {
    generation++
    stream?.getTracks().forEach(track => track.stop())
    stream = preview.srcObject = null
    preview.hidden = true
    opt.checked = start.disabled = false
    status.textContent = ""
  }
  opt.addEventListener("change", async () => {
    if (!opt.checked) return close()
    const token = ++generation
    start.disabled = true
    status.textContent = "请允许使用摄像头，或取消勾选继续。"
    try {
      if (!window.MediaRecorder?.isTypeSupported("video/webm")) throw new Error()
      const live = await navigator.mediaDevices.getUserMedia({ video: {
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 },
      }, audio: false })
      if (token !== generation) { live.getTracks().forEach(track => track.stop()); return }
      stream = preview.srcObject = live
      preview.hidden = false
      // The stream can exist before the camera delivers the first usable frame.
      await preview.play()
      if (token !== generation) return
      if (!live.active || preview.readyState < 2) throw new Error("Camera is not producing frames")
      status.textContent = "请检查画面。预览不保存，任务开始后才录制。"
      start.disabled = false
    } catch {
      if (token !== generation) return
      close()
      status.textContent = "无法开启录像。可重试，或直接开始无录像测试。"
    }
  })
  function begin(record, appendVideo) {
    if (!stream) return
    try {
      const active = new MediaRecorder(stream, { mimeType: "video/webm", videoBitsPerSecond: 1_000_000 })
      const chunks = []
      const meta = { file: appendVideo ? "studies/" + record.id + "/hands.webm" : "video/" + record.id + ".webm",
        audio: false, requestedAtMs: clock() - record.startAtMs }
      const done = new Promise(resolve => {
        active.onstart = () => { meta.startOffsetMs = clock() - record.startAtMs }
        active.onerror = event => { meta.interrupted = true; meta.error = event.error?.name }
        active.ondataavailable = event => {
          if (!event.data.size) return
          if (appendVideo) appendVideo(event.data)
          else chunks.push(event.data)
        }
        active.onstop = () => {
          if (meta.endOffsetMs == null) {
            meta.interrupted = true
            meta.endOffsetMs = clock() - record.startAtMs
          }
          indicator.hidden = true
          resolve(appendVideo ? null : new Blob(chunks, { type: "video/webm" }))
        }
      })
      active.start(1000)
      recorder = { active, done, meta }
      indicator.hidden = false
    } catch { record.reference = { interrupted: true } }
  }
  function finish(record) {
    if (!recorder) return null
    const { active, done, meta } = recorder
    recorder = null
    meta.endOffsetMs ??= clock() - record.startAtMs
    record.reference = meta
    if (active.state !== "inactive") active.stop()
    return done
  }
  return { begin, finish, close }
}

export async function saveVideo(record, done) {
  const video = await done
  if (!video.size || video.size > 96 * 1024 * 1024) {
    record.reference = { interrupted: true }
    return
  }
  const response = await fetch("/api/capture/video/" + record.id, { method: "POST", body: video })
  if (!response.ok) throw new Error("手部录像未保存")
}
