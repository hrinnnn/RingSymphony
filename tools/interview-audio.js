// Only request a microphone after an explicit action. Keep drafts in this session
// until submission so deleting an answer also discards the underlying audio.
export function createInterviewAudio(byId, mark) {
  const button = byId("voice-toggle"), remove = byId("voice-delete")
  const player = byId("voice-play"), status = byId("voice-status")
  const drafts = new Map()
  const mime = ["audio/webm", "audio/ogg", "audio/mp4"].find(type => window.MediaRecorder?.isTypeSupported(type))
  const supported = mime && navigator.mediaDevices?.getUserMedia
  let current, pending, active, url

  function clearPlayer() {
    player.pause()
    if (url) URL.revokeObjectURL(url)
    url = null
    player.removeAttribute("src")
    player.hidden = true
  }
  function show(key, message) {
    current = key
    clearPlayer()
    const draft = drafts.get(key)
    button.hidden = Boolean(draft)
    button.disabled = !supported
    button.dataset.active = "false"
    button.textContent = "● 开始录音"
    remove.hidden = !draft
    if (draft) {
      url = URL.createObjectURL(draft.blob)
      player.src = url
      player.hidden = false
    }
    status.textContent = message || (draft ? "本题已录好 · 可试听或删除重录" :
      supported ? "点击后才开启麦克风，每题最多 3 分钟" : "当前浏览器不支持录音，可输入文字")
  }
  function stop() {
    pending = null
    if (!active) return Promise.resolve(true)
    const { recorder, done } = active
    button.disabled = true
    if (recorder.state !== "inactive") recorder.stop()
    return done
  }
  async function start() {
    if (pending || active || !current || drafts.has(current)) return
    const key = current
    const token = pending = {}
    button.disabled = true
    status.textContent = "请允许使用麦克风…"
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (pending !== token) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 })
      const chunks = []
      let finish, timer, failed = false
      const done = new Promise(resolve => { finish = resolve })
      const start = performance.now()
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => { failed = true; void stop() }
      recorder.onstop = () => {
        clearInterval(timer)
        stream.getTracks().forEach(track => track.stop())
        const durationMs = Math.round(performance.now() - start)
        const blob = new Blob(chunks, { type: mime })
        const ok = !failed && blob.size > 0 && durationMs >= 250
        if (ok) drafts.set(key, { blob, durationMs })
        active = null
        mark("audio-stop", { key, durationMs, ok })
        show(key, ok ? "" : "没有录到有效声音，请重试或输入文字")
        finish(ok)
      }
      recorder.start()
      pending = null
      active = { recorder, done }
      mark("audio-start", { key })
      button.disabled = false
      button.dataset.active = "true"
      button.textContent = "■ 停止录音"
      const update = () => {
        const seconds = Math.floor((performance.now() - start) / 1000)
        status.textContent = `录音中 · ${seconds} 秒　下一题会自动停止`
        if (seconds >= 180) void stop()
      }
      timer = setInterval(update, 500)
      update()
    } catch {
      stream?.getTracks().forEach(track => track.stop())
      if (pending === token) {
        pending = null
        show(key, "麦克风不可用，请检查权限后重试，或输入文字")
      }
    }
  }
  button.onclick = () => active ? stop() : start()
  remove.onclick = () => {
    drafts.delete(current)
    mark("audio-delete", { key: current })
    show(current)
  }
  function hide() {
    pending = null
    current = null
    clearPlayer()
  }
  async function save(record) {
    if (!drafts.size) return
    record.audioAnswers = {}
    for (const [key, { blob, durationMs }] of drafts) {
      const response = await fetch(`/api/capture/interview/${record.id}/${key}`, {
        method: "POST", headers: { "Content-Type": blob.type }, body: blob,
      })
      if (!response.ok) throw new Error("访谈录音保存失败")
      const { saved } = await response.json()
      record.audioAnswers[key] = { file: saved, durationMs, bytes: blob.size, mime: blob.type }
    }
  }
  return { show, stop, hide, save }
}
