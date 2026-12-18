import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { detectCameraView } from '../../shared/engine/camera-detector'
import { evaluateProSimilarity } from '../../shared/engine/pro-similarity'
import { evaluateSwingScore } from '../../shared/engine/scoring-engine'
import { extractMetricsFromPhases } from '../../shared/engine/angle-calculator'
import { detectEightPhases } from '../../shared/engine/phase-detector'
import { validatePoseQuality } from '../../shared/engine/quality-validator'
import { SWING_PHASES } from '../../shared/types/pose'
import type {
  DetectedSwingWindow,
  ExtractedSwingMetrics,
  Landmark2D,
  Landmark3D,
  PhaseFrameData,
  PoseSample,
} from '../../shared/types/pose'
import type { CameraView, ClubType, GoalOrIssue, Handedness, PlayerProfileInput, SwingContext } from '../../shared/types/profile'
import type { ScoringResult, SwingReportDto } from '../../shared/types/scoring'
import { detectEightPhasesWithML, detectSwingWindowsWithML } from '../utils/phase-ml-runner'
import { extractNamedLandmarks, renderPhaseOverlayDataUrl } from '../utils/skeleton-drawer'

export type PipelineStage =
  | 'idle'
  | 'loading_model'
  | 'coarse_scan'
  | 'selecting_swing'
  | 'fine_scan'
  | 'rendering_frames'
  | 'scoring'
  | 'saving_and_coaching'
  | 'done'
  | 'error'

// Cached MediaPipe instances across swings (avoids reloading WASM/models on every swing)
let _visionResolver: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null
const _landmarkers: Partial<Record<'lite' | 'full', PoseLandmarker>> = {}

const MODEL_URLS: Record<'lite' | 'full', string> = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
}

async function getPoseLandmarker(modelType: 'lite' | 'full'): Promise<PoseLandmarker> {
  if (_landmarkers[modelType]) {
    return _landmarkers[modelType]!
  }

  if (!_visionResolver) {
    // Load exact-version WASM from local /mediapipe/wasm (fast over LAN, no CDN mismatch)
    _visionResolver = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
  }

  // Try GPU first, automatically fall back to CPU on iOS Safari if WebGL fails
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const instance = await PoseLandmarker.createFromOptions(_visionResolver, {
        baseOptions: {
          modelAssetPath: MODEL_URLS[modelType],
          delegate,
        },
        runningMode: 'IMAGE', // IMAGE mode avoids strictly-increasing timestamp bugs across seeks/retries
        numPoses: 2,
      })
      _landmarkers[modelType] = instance
      return instance
    } catch {
      if (delegate === 'CPU') throw new Error('Không thể khởi tạo mô hình MediaPipe trên thiết bị này.')
    }
  }

  throw new Error('Không thể khởi tạo MediaPipe PoseLandmarker.')
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Orchestrates 100% client-side 2-pass video analysis (iOS Safari & Android Chrome compatible):
 * 1. Coarse scan (~5 fps, 320px, PoseLandmarker lite) -> detect swing window(s)
 * 2. Fine scan (~16 fps inside [impact-2.2s -> impact+2.0s], PoseLandmarker full) -> 5 phases + angles
 * 3. Draw skeleton overlay onto 5 WebP/JPEG frames
 * 4. Deterministic Scoring Engine (< 5ms) -> 100-point score
 * 5. POST lightweight JSON + 5 frames to Nuxt API -> save DB/MinIO + Gemini bilingual VI/JA advice
 * 6. Background upload of video to MinIO (proxy) or Cloudflare R2 (presigned URL)
 */
export function usePosePipeline() {
  const stage = ref<PipelineStage>('idle')
  const progressPct = ref(0)
  const errorMessage = ref<string | null>(null)

  async function loadVideoElement(blob: Blob): Promise<{ video: HTMLVideoElement; url: string; durationSec: number }> {
    const url = URL.createObjectURL(blob)
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    video.playsInline = true
    video.setAttribute('playsinline', 'true')
    video.preload = 'auto'

    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve()
      video.onerror = () => reject(new Error('Không thể đọc file video trên trình duyệt này.'))
      video.load()
    })

    // Fix MediaRecorder WebM blobs reporting Infinity duration on Chrome
    if (!Number.isFinite(video.duration) || video.duration === 0) {
      video.currentTime = 1e6
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve()
      })
      video.currentTime = 0
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve()
      })
    }

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5
    return { video, url, durationSec }
  }

  async function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
    const maxTime = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.03) : timeSec
    const clamped = Math.max(0, Math.min(timeSec, maxTime))
    if (Math.abs(video.currentTime - clamped) < 0.005) return

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        video.removeEventListener('seeked', onSeeked)
        resolve()
      }, 800)
      const onSeeked = () => {
        clearTimeout(timeout)
        video.removeEventListener('seeked', onSeeked)
        resolve()
      }
      video.addEventListener('seeked', onSeeked)
      video.currentTime = clamped
    })
  }

  function drawScaledFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, maxWidth: number) {
    const vw = video.videoWidth || 640
    const vh = video.videoHeight || 854
    const scale = Math.min(1, maxWidth / vw)
    const w = Math.max(2, Math.round(vw * scale))
    const h = Math.max(2, Math.round(vh * scale))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0, w, h)
  }

  function captureThumbnail(video: HTMLVideoElement): string {
    const canvas = document.createElement('canvas')
    drawScaledFrame(video, canvas, 160)
    return canvas.toDataURL('image/jpeg', 0.7)
  }

  /**
   * Pass 1: Coarse Scan (~5 fps, 320px, lite model) for clips > 10s.
   * For short clips (<= 10s), skips coarse cropping so the full swing arc is preserved.
   */
  async function runCoarseScan(videoBlob: Blob): Promise<{
    windows: DetectedSwingWindow[]
    durationMs: number
  }> {
    errorMessage.value = null
    stage.value = 'loading_model'
    progressPct.value = 5

    const { video, url, durationSec } = await loadVideoElement(videoBlob)
    const scratchCanvas = document.createElement('canvas')

    try {
      if (durationSec <= 10) {
        const durationMs = Math.round(durationSec * 1000)
        console.info(`[SwingKami Coarse] short clip (${durationSec.toFixed(2)}s <= 10s) -> skip coarse scan, full window 0..${durationMs}ms`)
        progressPct.value = 35
        return {
          windows: [
            {
              id: 'swing_1',
              impactMs: Math.round(durationMs / 2),
              startMs: 0,
              endMs: durationMs,
              peakWristSpeed: 0,
            },
          ],
          durationMs,
        }
      }

      const landmarker = await getPoseLandmarker('lite')
      stage.value = 'coarse_scan'
      const maxScanSec = Math.min(durationSec, 60)
      const stepSec = 0.2 // ~5 fps
      const totalSteps = Math.max(1, Math.floor(maxScanSec / stepSec))
      const samples: PoseSample[] = []

      for (let i = 0; i <= totalSteps; i++) {
        const t = Math.min(i * stepSec, maxScanSec)
        await seekVideo(video, t)
        drawScaledFrame(video, scratchCanvas, 320)

        const result = landmarker.detect(scratchCanvas)
        const lm2d = (result.landmarks[0] ?? []) as Landmark2D[]
        const lm3d = (result.worldLandmarks[0] ?? []) as Landmark3D[]

        if (lm2d.length > 0) {
          samples.push({
            timestampMs: Math.round(t * 1000),
            landmarks2d: lm2d,
            worldLandmarks3d: lm3d,
          })
        }

        progressPct.value = 10 + Math.round((i / totalSteps) * 28)
        if (i % 3 === 0) await yieldToUi()
      }

      const coarseAspect =
        video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 1
      const coarseResult = await detectSwingWindowsWithML(samples, coarseAspect)
      console.info(
        `[SwingKami Coarse] duration=${durationSec.toFixed(2)}s samples=${samples.length} source=${coarseResult.source} windows=${coarseResult.windows.length}`,
        coarseResult.windows.map((w) => ({
          id: w.id,
          start: `${(w.startMs / 1000).toFixed(2)}s`,
          impact: `${(w.impactMs / 1000).toFixed(2)}s`,
          end: `${(w.endMs / 1000).toFixed(2)}s`,
          spanSec: Number(((w.endMs - w.startMs) / 1000).toFixed(2)),
          score: w.peakWristSpeed,
        })),
      )
      let windows = coarseResult.windows

      if (!windows.length && samples.length >= 5) {
        const midMs = Math.round((maxScanSec * 1000) / 2)
        windows = [
          {
            id: 'swing_1',
            impactMs: midMs,
            startMs: 0,
            endMs: Math.round(maxScanSec * 1000),
            peakWristSpeed: 0,
          },
        ]
      }

      if (windows.length > 1) {
        for (const w of windows) {
          await seekVideo(video, w.impactMs / 1000)
          w.thumbnailDataUrl = captureThumbnail(video)
        }
        stage.value = 'selecting_swing'
      }

      return { windows, durationMs: Math.round(durationSec * 1000) }
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  /**
   * Pass 2: Fine Scan (~14-16 fps inside selected swing window, full model)
   * -> Extract 5 phases + draw skeleton overlays -> Score -> Save DB/MinIO + Gemini Advice.
   */
  async function runFineScanAndPersist(params: {
    videoBlob: Blob
    window: DetectedSwingWindow
    durationMs: number
    profile: PlayerProfileInput
    clubType: ClubType
    cameraViewMode: 'auto' | CameraView
    goalOrIssue?: GoalOrIssue | null
    useLlmAdvice?: boolean
  }): Promise<{
    metrics: ExtractedSwingMetrics
    scoring: ScoringResult
    report: SwingReportDto
    phaseSource: 'ml_onnx' | 'rule_kinematic'
    phaseConfidence?: number
  }> {
    errorMessage.value = null
    stage.value = 'fine_scan'
    progressPct.value = 40

    const landmarker = await getPoseLandmarker('full')

    const { video, url, durationSec } = await loadVideoElement(params.videoBlob)
    const scratchCanvas = document.createElement('canvas')

    try {
      const startSec = Math.max(0, params.window.startMs / 1000)
      const endSec = Math.min(durationSec, params.window.endMs / 1000)
      const spanSec = Math.max(0.5, endSec - startSec)
      const targetFrames = Math.min(72, Math.max(20, Math.round(spanSec * 15)))
      const stepSec = spanSec / targetFrames
      console.info('[SwingKami Fine] scanning window:', {
        windowId: params.window.id,
        startSec: Number(startSec.toFixed(2)),
        impactSec: Number((params.window.impactMs / 1000).toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        spanSec: Number(spanSec.toFixed(2)),
        targetFrames,
      })

      const fineSamples: PoseSample[] = []

      for (let i = 0; i <= targetFrames; i++) {
        const t = Math.min(startSec + i * stepSec, endSec)
        await seekVideo(video, t)
        drawScaledFrame(video, scratchCanvas, 480)

        const result = landmarker.detect(scratchCanvas)
        const lm2d = (result.landmarks[0] ?? []) as Landmark2D[]
        const lm3d = (result.worldLandmarks[0] ?? []) as Landmark3D[]

        if (lm2d.length > 0) {
          fineSamples.push({
            timestampMs: Math.round(t * 1000),
            landmarks2d: lm2d,
            worldLandmarks3d: lm3d,
          })
        }

        progressPct.value = 42 + Math.round((i / targetFrames) * 28)
        if (i % 2 === 0) await yieldToUi()
      }

      const quality = validatePoseQuality(fineSamples)
      if (!quality.isValid) {
        throw new Error(
          `Video chưa đạt chuẩn phân tích (${quality.issues.join(', ')}). Hãy đặt máy thấy rõ toàn thân từ đầu đến chân và đủ sáng.`,
        )
      }

      let phases = detectEightPhases(fineSamples, params.profile.handedness)
      if (!phases) {
        throw new Error('Không nhận diện được đủ 8 pha cú swing. Hãy quay lại rõ toàn thân.')
      }

      // Micro-refinement (~30fps) around the fast P4 -> P7 downswing/follow-through so P5, P6 & P7 hit exact anatomical positions
      const downswingCount = fineSamples.filter(
        (s) => s.timestampMs >= phases!.p4_top.timestampMs && s.timestampMs <= phases!.p7_follow_through.timestampMs,
      ).length

      if (downswingCount < 16) {
        const microStartSec = Math.max(0, (phases.p4_top.timestampMs - 100) / 1000)
        const microEndSec = Math.min(durationSec, (phases.p7_follow_through.timestampMs + 120) / 1000)
        const microFrames = 30
        const microStep = Math.max(0.015, (microEndSec - microStartSec) / microFrames)
        const existingTs = new Set(fineSamples.map((s) => s.timestampMs))

        for (let i = 0; i <= microFrames; i++) {
          const t = Math.min(microStartSec + i * microStep, microEndSec)
          const tsMs = Math.round(t * 1000)
          if (existingTs.has(tsMs)) continue

          await seekVideo(video, t)
          drawScaledFrame(video, scratchCanvas, 480)

          const result = landmarker.detect(scratchCanvas)
          const lm2d = (result.landmarks[0] ?? []) as Landmark2D[]
          const lm3d = (result.worldLandmarks[0] ?? []) as Landmark3D[]
          if (lm2d.length > 0) {
            fineSamples.push({ timestampMs: tsMs, landmarks2d: lm2d, worldLandmarks3d: lm3d })
            existingTs.add(tsMs)
          }
        }

        fineSamples.sort((a, b) => a.timestampMs - b.timestampMs)
      }

      const videoAspectRatio =
        video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 1
      const mlResult = await detectEightPhasesWithML(
        fineSamples,
        params.profile.handedness,
        videoAspectRatio,
      )
      let phaseSource: 'ml_onnx' | 'rule_kinematic' = 'rule_kinematic'
      let phaseConfidence: number | undefined
      let resolvedHandedness: Handedness = params.profile.handedness
      if (mlResult) {
        phases = mlResult.phases
        phaseSource = mlResult.source
        phaseConfidence = mlResult.confidence
        resolvedHandedness = mlResult.detectedHandedness
        console.info(
          `[SwingKami Phase] source=${mlResult.source} handedness=${resolvedHandedness}`,
          mlResult.confidence != null ? `confidence=${mlResult.confidence}` : '',
          Object.fromEntries(
            SWING_PHASES.map((p, idx) => [`P${idx + 1}`, `${(phases[p].timestampMs / 1000).toFixed(2)}s`]),
          ),
        )
      }

      // Render 8 skeleton-overlay frames in chronological order (P1 -> P8)
      stage.value = 'rendering_frames'
      progressPct.value = 74
      await yieldToUi()

      const frames: PhaseFrameData[] = []

      for (const phase of SWING_PHASES) {
        const sample = phases[phase]
        await seekVideo(video, sample.timestampMs / 1000)
        const imageDataUrl = renderPhaseOverlayDataUrl(video, sample.landmarks2d, phase, 640)
        frames.push({
          phase,
          timestampMs: sample.timestampMs,
          landmarks2d: extractNamedLandmarks(sample.landmarks2d),
          imageDataUrl,
        })
      }

      // Deterministic Scoring (< 5ms)
      stage.value = 'scoring'
      progressPct.value = 82

      const resolvedView: CameraView =
        params.cameraViewMode === 'auto'
          ? detectCameraView(phases.p1_address, videoAspectRatio).view
          : params.cameraViewMode

      const resolvedContext: SwingContext = {
        clubType: params.clubType,
        cameraView: resolvedView,
        goalOrIssue: params.goalOrIssue ?? null,
      }

      const postFinishSamples = fineSamples.filter(
        (s) => s.timestampMs >= phases.p8_finish.timestampMs && s.timestampMs <= phases.p8_finish.timestampMs + 600,
      )
      const metrics = extractMetricsFromPhases(
        phases,
        resolvedHandedness,
        params.durationMs,
        postFinishSamples,
        resolvedView,
        fineSamples,
        videoAspectRatio,
      )
      const proSimilarity = evaluateProSimilarity(
        frames,
        resolvedHandedness,
        resolvedView,
        undefined,
        videoAspectRatio,
      )
      const scoring = evaluateSwingScore(metrics, params.profile, resolvedContext, proSimilarity)

      // Save to PostgreSQL + MinIO/R2 + generate Gemini bilingual VI/JA advice
      stage.value = 'saving_and_coaching'
      progressPct.value = 90

      const res = await $fetch<{ session: SwingReportDto }>('/api/sessions', {
        method: 'POST',
        body: {
          clubType: resolvedContext.clubType,
          cameraView: resolvedContext.cameraView,
          handedness: resolvedHandedness,
          videoAspectRatio: Number(videoAspectRatio.toFixed(4)),
          goalOrIssue: resolvedContext.goalOrIssue ?? null,
          metrics,
          frames,
          useLlmAdvice: params.useLlmAdvice ?? true,
        },
      })

      stage.value = 'done'
      progressPct.value = 100

      return { metrics, scoring, report: res.session, phaseSource, phaseConfidence }
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return {
    stage,
    progressPct,
    errorMessage,
    runCoarseScan,
    runFineScanAndPersist,
  }
}
