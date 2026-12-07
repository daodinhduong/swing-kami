import golfdbProReference from '../constants/golfdb-pro-reference.json'
import { SWING_PHASES } from '../types/pose'
import type { PhaseFrameData, PoseSample, SwingPhase } from '../types/pose'
import type { CameraView, Handedness } from '../types/profile'
import type { ProSimilarityResult } from '../types/scoring'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from './phase-ml-features'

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
  frames: Pick<PhaseFrameData, 'phase' | 'timestampMs' | 'landmarks2d'>[],
  handedness: Handedness,
  cameraView: CameraView,
  referenceOverride?: GolfDbProReference,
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
    const match = frames.find((f) => f.phase === phase && f.landmarks2d.length >= 27)
    if (match) {
      orderedFrames.push({
        phase,
        sample: {
          timestampMs: match.timestampMs,
          landmarks2d: match.landmarks2d,
        },
      })
    }
  }

  if (orderedFrames.length === 0) return null

  const flatFeatures = extractPhaseFeatureMatrix(
    orderedFrames.map((item) => item.sample),
    handedness,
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
    const similarity = Math.round(
      100 * Math.exp(-0.5 * Math.pow(Math.max(0, rmsZ - 0.55) / 1.35, 2)),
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
