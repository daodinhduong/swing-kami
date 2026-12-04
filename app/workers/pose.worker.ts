/**
 * Web Worker for client-side MediaPipe PoseLandmarker inference.
 * Receives ImageBitmap frames transferred from Main Thread so the UI stays 60fps during analysis.
 *
 * Self-hosted model paths (put .task & wasm files in public/models/mediapipe/ for offline PWA caching):
 * - /models/mediapipe/pose_landmarker_lite.task (Pass 1: Coarse Scan ~5-6fps)
 * - /models/mediapipe/pose_landmarker_full.task (Pass 2: Fine Scan ~25-30fps)
 */
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

let landmarker: PoseLandmarker | null = null
let activeModelType: 'lite' | 'full' | null = null

export interface WorkerRequest {
  id: number
  type: 'init' | 'detect' | 'close'
  modelType?: 'lite' | 'full'
  bitmap?: ImageBitmap
  timestampMs?: number
}

async function initModel(modelType: 'lite' | 'full') {
  if (landmarker && activeModelType === modelType) return
  if (landmarker) {
    landmarker.close()
    landmarker = null
  }

  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm',
  )

  const modelUrl =
    modelType === 'lite'
      ? 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
      : 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task'

  landmarker = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: modelUrl,
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numPoses: 2, // Detect >1 person for quality validation (BRD Section 7)
  })
  activeModelType = modelType
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, type, modelType = 'lite', bitmap, timestampMs = 0 } = event.data

  try {
    if (type === 'init') {
      await initModel(modelType)
      self.postMessage({ id, ok: true })
      return
    }

    if (type === 'detect' && bitmap) {
      if (!landmarker) await initModel(modelType)
      const result = landmarker!.detectForVideo(bitmap, timestampMs)
      bitmap.close()

      self.postMessage({
        id,
        ok: true,
        timestampMs,
        poseCount: result.landmarks.length,
        landmarks2d: result.landmarks[0] ?? [],
        worldLandmarks3d: result.worldLandmarks[0] ?? [],
      })
      return
    }

    if (type === 'close') {
      landmarker?.close()
      landmarker = null
      activeModelType = null
      self.postMessage({ id, ok: true })
    }
  } catch (err) {
    bitmap?.close()
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
