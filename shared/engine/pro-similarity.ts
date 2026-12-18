import golfdbProReference from '../constants/golfdb-pro-reference.json'
import { SWING_PHASES } from '../types/pose'
import type { Landmark2D, PhaseFrameData, PoseSample, SwingPhase } from '../types/pose'
import type { CameraView, Handedness } from '../types/profile'
import type { ProSimilarityResult } from '../types/scoring'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from './phase-ml-features'

const NAMED_TO_MEDIAPIPE_INDEX: Record<string, number> = {
  nose: 0,
  left_ear: 7,
  right_ear: 8,
  left_shoulder: 11,
  right_shoulder: 12,
  left_elbow: 13,
  right_elbow: 14,
  left_wrist: 15,
  right_wrist: 16,
  left_hip: 23,
  right_hip: 24,
  left_knee: 25,
  right_knee: 26,
  left_ankle: 27,
  right_ankle: 28,
}

const REQUIRED_PRO_JOINT_INDICES = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26]

/**
 * Normalizes either a MediaPipe 33-element Landmark2D[] array or the compact
 * named Record<string, Landmark2D> map sent by the client API into a 33-element array.
 */
function normalizeLandmarksToArray(
  input: Landmark2D[] | Record<string, Landmark2D> | null | undefined,
): Landmark2D[] | null {
  if (!input) return null

  if (Array.isArray(input)) {
    return input.length >= 27 ? input : null
  }

  if (typeof input === 'object') {
    const arr: Landmark2D[] = new Array(33)
    for (const [name, idx] of Object.entries(NAMED_TO_MEDIAPIPE_INDEX)) {
      const pt = input[name]
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        arr[idx] = pt
      }
    }
    const validCount = REQUIRED_PRO_JOINT_INDICES.filter((idx) => arr[idx] != null).length
    return validCount >= 8 ? arr : null
  }

  return null
}

export interface PhaseFeatureDistribution {
  mean: number[]
  std: number[]
}

export interface ProViewBucket {
  sampleCount: number
  phases: Partial<Record<SwingPhase, PhaseFeatureDistribution>>
}

export interface GolfDbProReference {
  version: string
  source: 'golfdb_1400' | 'biomechanical_prior'
  featureIndices: number[]
  totalSamples: number
  views: {
    face_on?: ProViewBucket
    dtl?: ProViewBucket
    all?: ProViewBucket
  }
}

function selectViewBucket(
  ref: GolfDbProReference,
  cameraView: CameraView,
): ProViewBucket | null {
  const preferred =
    cameraView === 'face_on'
      ? ref.views.face_on
      : cameraView === 'dtl'
        ? ref.views.dtl
        : ref.views.all

  if (preferred && preferred.sampleCount > 0) return preferred
  if (ref.views.all && ref.views.all.sampleCount > 0) return ref.views.all
  return null
}

/**
 * Evaluates how closely the player's 8 extracted swing phases match GolfDB pro distributions
 * across 24 framerate-independent static pose features. Returns null if no reference profile
 * has been populated yet.
 */
export function evaluateProSimilarity(
  frames: Array<{
    phase: SwingPhase
    timestampMs: number
    landmarks2d: Landmark2D[] | Record<string, Landmark2D>
  }>,
  handedness: Handedness,
  cameraView: CameraView,
  referenceOverride?: GolfDbProReference,
  aspectRatio = 1,
): ProSimilarityResult | null {
  const ref = referenceOverride ?? (golfdbProReference as GolfDbProReference)
  if (!ref || !Array.isArray(ref.featureIndices) || ref.featureIndices.length === 0) {
    return null
  }

  const bucket = selectViewBucket(ref, cameraView)
  if (!bucket || bucket.sampleCount <= 0) {
    return null
  }

  const orderedFrames: Array<{ phase: SwingPhase; sample: PoseSample }> = []
  for (const phase of SWING_PHASES) {
    const match = frames.find((f) => f.phase === phase)
    if (!match) continue
    const normalized = normalizeLandmarksToArray(match.landmarks2d)
    if (normalized) {
      orderedFrames.push({
        phase,
        sample: {
          timestampMs: match.timestampMs,
          landmarks2d: normalized,
        },
      })
    }
  }

  if (orderedFrames.length === 0) return null

  const flatFeatures = extractPhaseFeatureMatrix(
    orderedFrames.map((item) => item.sample),
    handedness,
    aspectRatio,
  )

  const phaseScores: Partial<Record<SwingPhase, number>> = {}
  const scoreList: Array<{ phase: SwingPhase; score: number }> = []

  for (let i = 0; i < orderedFrames.length; i++) {
    const { phase } = orderedFrames[i]!
    const dist = bucket.phases[phase]
    if (!dist || dist.mean.length !== ref.featureIndices.length || dist.std.length !== ref.featureIndices.length) {
      continue
    }

    const rowOffset = i * PHASE_ML_FEATURE_DIM
    let sumSqZ = 0
    let count = 0

    for (let j = 0; j < ref.featureIndices.length; j++) {
      const featIdx = ref.featureIndices[j]!
      const val = flatFeatures[rowOffset + featIdx] ?? 0
      const mean = dist.mean[j]!
      const std = Math.max(dist.std[j]!, 0.08)
      const z = Math.min(4.0, Math.abs(val - mean) / std)
      sumSqZ += z * z
      count++
    }

    if (count === 0) continue

    const rmsZ = Math.sqrt(sumSqZ / count)
    // Strict Gaussian similarity against GolfDB Pro distribution:
    // rmsZ <= 0.12 -> 100%, rmsZ = 0.45 -> ~85%, rmsZ = 0.70 -> ~61%, rmsZ = 1.0 -> ~32%
    const similarity = Math.round(
      100 * Math.exp(-0.5 * Math.pow(Math.max(0, rmsZ - 0.12) / 0.58, 2)),
    )
    const clamped = Math.min(100, Math.max(0, similarity))
    phaseScores[phase] = clamped
    scoreList.push({ phase, score: clamped })
  }

  if (scoreList.length === 0) return null

  const overallSimilarity = Math.round(
    scoreList.reduce((acc, item) => acc + item.score, 0) / scoreList.length,
  )

  let strongestPhase: SwingPhase = scoreList[0]!.phase
  let weakestPhase: SwingPhase = scoreList[0]!.phase
  let maxScore = scoreList[0]!.score
  let minScore = scoreList[0]!.score

  for (const item of scoreList) {
    if (item.score > maxScore) {
      maxScore = item.score
      strongestPhase = item.phase
    }
    if (item.score < minScore) {
      minScore = item.score
      weakestPhase = item.phase
    }
  }

  return {
    source: ref.source,
    sampleCount: bucket.sampleCount,
    overallSimilarity,
    phaseScores,
    strongestPhase,
    weakestPhase,
  }
}
