import { describe, expect, it } from 'vitest'
import { extractPhaseFeatureMatrix } from '../../shared/engine/phase-ml-features'
import { evaluateProSimilarity } from '../../shared/engine/pro-similarity'
import type { GolfDbProReference } from '../../shared/engine/pro-similarity'
import { evaluateSwingScore } from '../../shared/engine/scoring-engine'
import { SWING_PHASES } from '../../shared/types/pose'
import type { ExtractedSwingMetrics, Landmark2D } from '../../shared/types/pose'
import type { PlayerProfileInput } from '../../shared/types/profile'

const STATIC_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 28, 29, 30, 31]

function makeNeutralLandmarks(wristYOffset = 0): Landmark2D[] {
  const lm: Landmark2D[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
  // Shoulders
  lm[11] = { x: 0.42, y: 0.35, visibility: 1 }
  lm[12] = { x: 0.58, y: 0.35, visibility: 1 }
  // Elbows
  lm[13] = { x: 0.43, y: 0.48, visibility: 1 }
  lm[14] = { x: 0.57, y: 0.48, visibility: 1 }
  // Wrists
  lm[15] = { x: 0.46, y: 0.58 + wristYOffset, visibility: 1 }
  lm[16] = { x: 0.54, y: 0.58 + wristYOffset, visibility: 1 }
  // Hips & Knees
  lm[23] = { x: 0.45, y: 0.62, visibility: 1 }
  lm[24] = { x: 0.55, y: 0.62, visibility: 1 }
  lm[25] = { x: 0.45, y: 0.78, visibility: 1 }
  lm[26] = { x: 0.55, y: 0.78, visibility: 1 }
  return lm
}

function buildReferenceFromFrames(wristYOffset = 0): GolfDbProReference {
  const samples = SWING_PHASES.map((_, idx) => ({
    timestampMs: idx * 150,
    landmarks2d: makeNeutralLandmarks(wristYOffset),
  }))
  const flat = extractPhaseFeatureMatrix(samples, 'right')

  const phases: Record<string, { mean: number[]; std: number[] }> = {}
  for (let pIdx = 0; pIdx < SWING_PHASES.length; pIdx++) {
    const rowOff = pIdx * 32
    phases[SWING_PHASES[pIdx]!] = {
      mean: STATIC_INDICES.map((featIdx) => flat[rowOff + featIdx]!),
      std: STATIC_INDICES.map(() => 0.1),
    }
  }

  return {
    version: '1.0',
    source: 'golfdb_1400',
    featureIndices: STATIC_INDICES,
    totalSamples: 1400,
    views: {
      face_on: {
        sampleCount: 700,
        phases,
      },
      all: {
        sampleCount: 1400,
        phases,
      },
    },
  }
}

const sampleProfile: PlayerProfileInput = {
  gender: 'male',
  age: 32,
  heightCm: 175,
  weightKg: 72,
  handedness: 'right',
  skillLevel: 'intermediate',
  injuries: [],
  preferredLang: 'vi',
}

const sampleMetrics: ExtractedSwingMetrics = {
  spineTiltAddressDeg: 34,
  kneeFlexAddressDeg: 158,
  headPitchAddressDeg: 27,
  neckTurnRelativeDeg: 38,
  headLateralSwayPct: 4,
  headVerticalBobPct: 3,
  headPitchDeltaImpactDeg: 3,
  shoulderTurnTopDeg: 85,
  hipRotationTopDeg: 45,
  xFactorTopDeg: 40,
  spineTiltDeltaImpactDeg: 3,
  leadArmElbowDeg: 170,
  hipLeadOverShoulderImpactDeg: 30,
  leadArmStraightImpactDeg: 172,
  tempoRatio: 3.0,
  finishWeightOnLeadPct: 86,
  finishBalanceStableSec: 0.6,
  backswingDurationMs: 900,
  downswingDurationMs: 300,
  videoDurationMs: 4000,
}

describe('GolfDB Pro Similarity & Blended Scoring', () => {
  it('scores ~100% when 8 swing phases closely match GolfDB pro pose statistics', () => {
    const ref = buildReferenceFromFrames(0)
    const frames = SWING_PHASES.map((phase, idx) => ({
      phase,
      timestampMs: idx * 150,
      landmarks2d: makeNeutralLandmarks(0),
    }))

    const sim = evaluateProSimilarity(frames, 'right', 'face_on', ref)
    expect(sim).not.toBeNull()
    expect(sim!.overallSimilarity).toBeGreaterThanOrEqual(98)
    expect(sim!.sampleCount).toBe(700)
  })

  it('penalizes a large posture deviation at P6 and flags p6_impact as weakestPhase', () => {
    const ref = buildReferenceFromFrames(0)
    const frames = SWING_PHASES.map((phase, idx) => {
      const lm = makeNeutralLandmarks(0)
      if (phase === 'p6_impact') {
        // Large artificial wrist lift error at impact
        lm[15] = { x: 0.30, y: 0.20, visibility: 1 }
        lm[16] = { x: 0.70, y: 0.20, visibility: 1 }
      }
      return {
        phase,
        timestampMs: idx * 150,
        landmarks2d: lm,
      }
    })

    const sim = evaluateProSimilarity(frames, 'right', 'face_on', ref)
    expect(sim).not.toBeNull()
    expect(sim!.weakestPhase).toBe('p6_impact')
    expect(sim!.phaseScores.p6_impact!).toBeLessThan(80)
  })

  it('blends 50/50 when proSimilarity is provided and keeps exact original behavior when omitted', () => {
    const base = evaluateSwingScore(sampleMetrics, sampleProfile, {
      clubType: 'iron_7',
      cameraView: 'dtl',
    })
    expect(base.biomechanicalScore).toBeUndefined()
    expect(base.proSimilarity).toBeUndefined()
    expect(base.appliedAdjustments).not.toContain('pro_reference_golfdb')

    const proSim = {
      source: 'golfdb_1400' as const,
      sampleCount: 1400,
      overallSimilarity: 60,
      phaseScores: { p1_address: 60 },
      strongestPhase: 'p1_address' as const,
      weakestPhase: 'p1_address' as const,
    }

    const blended = evaluateSwingScore(
      sampleMetrics,
      sampleProfile,
      { clubType: 'iron_7', cameraView: 'dtl' },
      proSim,
    )

    expect(blended.biomechanicalScore).toBe(base.totalScore)
    expect(blended.totalScore).toBe(Math.round(base.totalScore * 0.5 + 60 * 0.5))
    expect(blended.proSimilarity?.overallSimilarity).toBe(60)
    expect(blended.appliedAdjustments).toContain('pro_reference_golfdb')
  })
})
