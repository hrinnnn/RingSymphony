// Classic worker: MediaPipe's WASM loader uses importScripts.
let landmarker = null
self.onmessage = async ({ data }) => {
  const { id, type } = data
  try {
    if (type === "init") {
      const { FilesetResolver, HandLandmarker } = await import("./mediapipe/vision_bundle.mjs")
      const fileset = await FilesetResolver.forVisionTasks(data.wasmPath)
      const options = {
        // Leave the GPU to the 3D stage; inference runs on the worker's CPU.
        baseOptions: { modelAssetPath: data.modelPath, delegate: "CPU" },
        canvas: new OffscreenCanvas(640, 480), runningMode: "VIDEO", numHands: 2,
        minHandDetectionConfidence: 0.3, minHandPresenceConfidence: 0.3, minTrackingConfidence: 0.3,
      }
      landmarker = await HandLandmarker.createFromOptions(fileset, options)
      self.postMessage({ id, result: null })
    } else if (type === "frame") {
      try {
        const result = landmarker.detectForVideo(data.bitmap, data.timestamp)
        self.postMessage({ id, result: { handedness: result.handedness, landmarks: result.landmarks } })
      } finally { data.bitmap.close() }
    }
  } catch (error) { self.postMessage({ id, error: error?.message ?? String(error) }) }
}
