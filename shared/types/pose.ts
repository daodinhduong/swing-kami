export const SWING_PHASES = [
  'p1_address',
  'p2_takeaway',
  'p3_backswing',
  'p4_top',
  'p5_downswing',
  'p6_impact',
  'p7_follow_through',
  'p8_finish',
] as const

export type SwingPhase = (typeof SWING_PHASES)[number]

export interface Landmark3D {
  x: number
  y: number
  z: number
  visibility: number
}

export interface Landmark2D {
  x: number
  y: number
  visibility?: number
}

export interface PoseSample {
  timestampMs: number
  landmarks2d: Landmark2D[]
  worldLandmarks3d?: Landmark3D[]
}

export interface DetectedSwingWindow {
  id: string
  impactMs: number
  startMs: number
  endMs: number
  peakWristSpeed: number
  thumbnailDataUrl?: string
}

export interface VideoQualityResult {
  isValid: boolean
  issues: Array<
    | 'low_visibility'
    | 'missing_head_or_feet'
    | 'multiple_people'
    | 'no_swing_detected'
    | 'video_too_short'
  >
}

export interface PhaseFrameData {
  phase: SwingPhase
  timestampMs: number
  landmarks2d: Record<string, Landmark2D>
  /** Base64/DataURL WebP image with skeleton & angle overlay (client -> server upload) */
  imageDataUrl?: string
  /** Signed URL returned from backend when reading saved session */
  imageUrl?: string
}

/**
 * Quantitative biomechanics metrics extracted from the 5 swing phases (client-side).
 * Nullable fields indicate the angle could not be measured reliably from the camera angle.
 */
export interface ExtractedSwingMetrics {
  // Group 1: Setup & Posture (Phase 1)
  spineTiltAddressDeg: number | null
  kneeFlexAddressDeg: number | null
  headPitchAddressDeg: number | null

  // Group 2: Head & Neck Control (Phase 1 -> 4)
  neckTurnRelativeDeg: number | null
  headLateralSwayPct: number | null
  headVerticalBobPct: number | null
  headSwayPhase?: SwingPhase | null
  headPitchDeltaImpactDeg: number | null

  // Group 3: Shoulder-Hip Rotation & Spine Axis (Phase 1 -> 4)
  shoulderTurnTopDeg: number | null
  hipRotationTopDeg: number | null
  xFactorTopDeg: number | null
  spineTiltDeltaImpactDeg: number | null

  // Group 4: Arms, Tempo & Impact (Phase 1 -> 4)
  leadArmElbowDeg: number | null
  hipLeadOverShoulderImpactDeg: number | null
  leadArmStraightImpactDeg: number | null
  tempoRatio: number | null // Backswing / Downswing

  // Group 5: Balance & Finish (Phase 5 + 0.3–0.5s window)
  finishWeightOnLeadPct: number | null
  finishBalanceStableSec: number | null

  // Dynamic motion quality (P3->P6 Kinematic Sequence & Swing Plane)
  kinematicSequenceOrder?: 'pelvis_first' | 'simultaneous' | 'arms_first' | null
  overTheTopShiftPct?: number | null

  // Extended per-phase fault metrics (P1..P8)
  addressArmReachDeg?: number | null // L-P1-08 (DTL)
  stanceWidthRatio?: number | null // L-P1-09 (Face-On)
  backswingHipSwayPct?: number | null // L-P3-03 (Face-On)
  trailKneeTopDeg?: number | null // L-P3-05 (DTL)
  reversePivotPct?: number | null // L-P4-08 (Face-On)
  flyingElbowPct?: number | null // L-P4-09 (DTL)
  downswingHipSlidePct?: number | null // L-P5-04 (Face-On)
  impactWeightOnLeadPct?: number | null // L-P6-07 (Face-On)
  followThroughLeadElbowDeg?: number | null // L-P7-01 (Face-On)
  finishShoulderTurnDeg?: number | null // L-P8-04 (Face-On)
  finishReverseCPct?: number | null // L-P8-05 (Face-On)
  leadHeelLiftPct?: number | null // Lead heel lift off ground at P3/P4 (% body height)
  trailHeelFinishLiftPct?: number | null // Trail heel release at P8 Finish (% body height)

  // Timing metadata
  backswingDurationMs: number | null
  downswingDurationMs: number | null
  videoDurationMs: number | null
}
