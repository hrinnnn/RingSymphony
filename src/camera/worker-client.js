// One request at a time in the tracker; no queue of stale camera frames.
export async function createWorkerLandmarker({ modelPath, wasmPath,
  workerFactory = () => new Worker('/camera-worker.js'),
  bitmapFactory = source => createImageBitmap(source),
  baseUrl = globalThis.location?.href,
  signal,
} = {}) {
  const worker = workerFactory()
  const pending = new Map()
  let nextId = 0, closed = false, firstFrame = true
  function fail(error) {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error) }
    pending.clear()
  }
  worker.onmessage = ({ data }) => {
    const request = pending.get(data.id)
    if (!request) return
    clearTimeout(request.timer); pending.delete(data.id)
    if (data.error) request.reject(new Error(data.error))
    else request.resolve(data.result)
  }
  worker.onerror = error => fail(new Error(error.message || 'Camera worker failed'))
  const request = (message, transfers = [], timeout = 5000) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Camera worker closed'))
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Camera worker ${message.type} timed out`)) }, timeout)
    pending.set(id, { resolve, reject, timer })
    try { worker.postMessage({ ...message, id }, transfers) }
    catch (error) { clearTimeout(timer); pending.delete(id); reject(error) }
  })
  function close() {
    if (closed) return
    closed = true; worker.terminate(); fail(new Error('Camera worker closed'))
    signal?.removeEventListener('abort', close)
  }
  signal?.addEventListener('abort', close, { once: true })
  if (signal?.aborted) close()
  try {
    await request({ type: 'init', modelPath: new URL(modelPath, baseUrl).href,
      wasmPath: new URL(wasmPath, baseUrl).href }, [], 20000)
  } catch (error) { close(); throw error }
  return {
    close,
    async detectForVideo(video, timestamp) {
      const bitmap = await bitmapFactory(video)
      if (closed) { bitmap.close(); throw new Error('Camera worker closed') }
      try {
        const result = await request({ type: 'frame', bitmap, timestamp }, [bitmap], firstFrame ? 20000 : 5000)
        firstFrame = false
        return result
      }
      catch (error) { bitmap.close(); throw error }
    },
  }
}
