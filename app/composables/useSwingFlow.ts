import type { CameraView, ClubType, GoalOrIssue } from '../../shared/types/profile'
import type { DetectedSwingWindow, ExtractedSwingMetrics, PhaseFrameData } from '../../shared/types/pose'
import type { ScoringResult, SwingReportDto } from '../../shared/types/scoring'

export type CameraViewMode = 'auto' | CameraView

/**
 * Shared client-side state across the 5-step SwingKami flow:
 * Step 1-2 (Club & View) -> Step 3 (Record/Upload) -> Step 4 (Client CV + Scoring) -> Step 5 (Report)
 */
export function useSwingFlow() {
  const clubType = useState<ClubType>('swing_club', () => 'iron_7')
  const cameraViewMode = useState<CameraViewMode>('swing_camera_view_mode', () => 'auto')
  const cameraView = useState<CameraView>('swing_camera_view', () => 'dtl')
  const goalOrIssue = useState<GoalOrIssue | null>('swing_goal', () => null)
  const testModeNoLlm = useState<boolean>('swing_test_mode_no_llm', () => false)

  function setTestModeNoLlm(enabled: boolean) {
    testModeNoLlm.value = enabled
    if (import.meta.client) {
      localStorage.setItem('swingkami_test_no_llm', enabled ? '1' : '0')
    }
  }

  function restoreTestModeFromStorage() {
    if (import.meta.client) {
      const saved = localStorage.getItem('swingkami_test_no_llm')
      if (saved === '1') testModeNoLlm.value = true
    }
  }

  const videoBlob = useState<Blob | null>('swing_video_blob', () => null)
  const videoObjectUrl = useState<string | null>('swing_video_url', () => null)
  const detectedSwings = useState<DetectedSwingWindow[]>('swing_detected_windows', () => [])
  const selectedSwing = useState<DetectedSwingWindow | null>('swing_selected_window', () => null)

  const localMetrics = useState<ExtractedSwingMetrics | null>('swing_local_metrics', () => null)
  const localScoring = useState<ScoringResult | null>('swing_local_scoring', () => null)
  const localFrames = useState<PhaseFrameData[]>('swing_local_frames', () => [])
  const phaseDetectorSource = useState<'ml_onnx' | 'rule_kinematic'>('swing_phase_source', () => 'rule_kinematic')
  const phaseDetectorConfidence = useState<number | null>('swing_phase_confidence', () => null)
  const latestReport = useState<SwingReportDto | null>('swing_latest_report', () => null)

  function setVideoFile(blob: Blob) {
    if (import.meta.client && videoObjectUrl.value) {
      URL.revokeObjectURL(videoObjectUrl.value)
    }
    videoBlob.value = blob
    videoObjectUrl.value = import.meta.client ? URL.createObjectURL(blob) : null
  }

  function resetCapture() {
    if (import.meta.client && videoObjectUrl.value) {
      URL.revokeObjectURL(videoObjectUrl.value)
    }
    videoBlob.value = null
    videoObjectUrl.value = null
    detectedSwings.value = []
    selectedSwing.value = null
    localMetrics.value = null
    localScoring.value = null
    localFrames.value = []
  }

  return {
    clubType,
    cameraViewMode,
    cameraView,
    goalOrIssue,
    testModeNoLlm,
    setTestModeNoLlm,
    restoreTestModeFromStorage,
    videoBlob,
    videoObjectUrl,
    detectedSwings,
    selectedSwing,
    localMetrics,
    localScoring,
    localFrames,
    phaseDetectorSource,
    phaseDetectorConfidence,
    latestReport,
    setVideoFile,
    resetCapture,
  }
}
