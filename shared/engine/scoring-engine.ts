import { CAMERA_OBSERVABILITY } from '../constants/camera-visibility'
import { CATEGORIES, CRITERIA, resolveGradeTier, SCORING_VERSION } from '../constants/rubric'
import type { ExtractedSwingMetrics } from '../types/pose'
import type { PlayerProfileInput, SwingContext } from '../types/profile'
import type {
  CategoryScore,
  CriterionId,
  CriterionScore,
  OcclusionFlag,
  ProSimilarityResult,
  ScoringResult,
  ThresholdRange,
} from '../types/scoring'
import { buildAdjustedThresholds } from './threshold-adjuster'

function extractValueForCriterion(
  id: CriterionId,
  m: ExtractedSwingMetrics,
): number | null {
  switch (id) {
    case '1.1_spine_angle':
      return m.spineTiltAddressDeg
    case '1.2_knee_flex':
      return m.kneeFlexAddressDeg
    case '1.3_head_neck_arms_setup':
      return m.headPitchAddressDeg
    case '2.1_neck_turn':
      return m.neckTurnRelativeDeg
    case '2.2_head_stability':
      if (m.headLateralSwayPct == null && m.headVerticalBobPct == null) return null
      if (m.headLateralSwayPct == null) return m.headVerticalBobPct
      return Math.max(m.headLateralSwayPct, m.headVerticalBobPct ?? 0)
    case '2.3_anti_early_head_lift':
      return m.headPitchDeltaImpactDeg != null ? Math.abs(m.headPitchDeltaImpactDeg) : null
    case '3.1_shoulder_turn':
      return m.shoulderTurnTopDeg
    case '3.2_hip_xfactor':
      return m.xFactorTopDeg
    case '3.3_maintain_spine_angle':
      return m.spineTiltDeltaImpactDeg != null ? Math.abs(m.spineTiltDeltaImpactDeg) : null
    case '4.1_lead_arm_extension':
      return m.leadArmElbowDeg
    case '4.2_impact_posture':
      return m.hipLeadOverShoulderImpactDeg
    case '4.3_tempo':
      return m.tempoRatio
    case '5.1_weight_shift_finish':
      return m.finishWeightOnLeadPct
    case '5.2_finish_balance':
      return m.finishBalanceStableSec
  }
}

/**
 * Computes a normalized score ratio (0..1) given a measured value and target [min, max].
 * Linearly decays outside the range up to a tolerance margin.
 */
function computeScoreRatio(
  id: CriterionId,
  value: number,
  range: ThresholdRange,
): number {
  if (value >= range.min && value <= range.max) {
    return 1
  }

  const deviation = value < range.min ? range.min - value : value - range.max

  // Domain-specific tolerance spans where score decays to 0
  const maxToleranceByCriterion: Record<CriterionId, number> = {
    '1.1_spine_angle': 18,
    '1.2_knee_flex': 20,
    '1.3_head_neck_arms_setup': 18,
    '2.1_neck_turn': 25,
    '2.2_head_stability': 12,
    '2.3_anti_early_head_lift': 12,
    '3.1_shoulder_turn': 30,
    '3.2_hip_xfactor': 22,
    '3.3_maintain_spine_angle': 14,
    '4.1_lead_arm_extension': 30,
    '4.2_impact_posture': 25,
    '4.3_tempo': 1.8,
    '5.1_weight_shift_finish': 40,
    '5.2_finish_balance': 0.3,
  }

  const maxTolerance = maxToleranceByCriterion[id]
  // Soft-shoulder grace zone: small MediaPipe borderline noise (<= 2 units, except tempo/balance) keeps >= 92%
  const graceSpan = id === '4.3_tempo' || id === '5.2_finish_balance' ? 0.15 : 2
  if (deviation <= graceSpan) {
    return 0.92 + 0.08 * (1 - deviation / graceSpan)
  }
  return Math.max(0, 0.92 * (1 - (deviation - graceSpan) / maxTolerance))
}

/**
 * Deterministic 100-point Scoring Engine (runs in < 5ms on client or server).
 * Automatically redistributes weight of occluded/unavailable criteria so max score stays 100.
 */
export function evaluateSwingScore(
  metrics: ExtractedSwingMetrics,
  profile: PlayerProfileInput,
  context: SwingContext,
  proSimilarity?: ProSimilarityResult | null,
): ScoringResult {
  const { ranges, appliedAdjustments } = buildAdjustedThresholds(profile, context.clubType)
  const observability = CAMERA_OBSERVABILITY[context.cameraView]
  const occlusionFlags: OcclusionFlag[] = []

  // Pass 1: Identify observable vs occluded criteria
  const rawEntries = CRITERIA.map((criterion) => {
    const canObserve = observability[criterion.id]
    const measuredValue = canObserve ? extractValueForCriterion(criterion.id, metrics) : null
    const isAvailable = canObserve && measuredValue !== null

    if (!isAvailable) {
      occlusionFlags.push({
        criterionId: criterion.id,
        reason: !canObserve
          ? `camera_view_occluded:${context.cameraView}`
          : 'missing_landmark_data',
      })
    }

    return {
      criterion,
      measuredValue,
      isAvailable,
      targetRange: ranges[criterion.id],
    }
  })

  // Pass 2: Redistribute weights of unavailable criteria so total effectiveMaxPoints == 100
  const availableBaseSum = rawEntries
    .filter((e) => e.isAvailable)
    .reduce((sum, e) => sum + e.criterion.maxPoints, 0)

  const scaleFactor = availableBaseSum > 0 ? 100 / availableBaseSum : 0

  const scoredCriteria: CriterionScore[] = rawEntries.map((entry) => {
    const { criterion, measuredValue, isAvailable, targetRange } = entry

    if (!isAvailable || measuredValue === null) {
      return {
        id: criterion.id,
        categoryId: criterion.categoryId,
        phases: criterion.phases,
        baseMaxPoints: criterion.maxPoints,
        effectiveMaxPoints: 0,
        score: 0,
        measuredValue: null,
        targetRange,
        status: 'unavailable',
      }
    }

    const effectiveMaxPoints = Number((criterion.maxPoints * scaleFactor).toFixed(2))
    const ratio = computeScoreRatio(criterion.id, measuredValue, targetRange)
    const score = Number((effectiveMaxPoints * ratio).toFixed(2))
    const status = ratio >= 0.8 ? 'pass' : 'needs_adjustment'

    return {
      id: criterion.id,
      categoryId: criterion.categoryId,
      phases: criterion.phases,
      baseMaxPoints: criterion.maxPoints,
      effectiveMaxPoints,
      score,
      measuredValue: Number(measuredValue.toFixed(2)),
      targetRange,
      status,
    }
  })

  // Pass 3: Aggregate into 5 categories
  const categories: CategoryScore[] = CATEGORIES.map((cat) => {
    const items = scoredCriteria.filter((c) => c.categoryId === cat.id)
    const effectiveMaxPoints = Number(
      items.reduce((s, i) => s + i.effectiveMaxPoints, 0).toFixed(2),
    )
    const score = Number(items.reduce((s, i) => s + i.score, 0).toFixed(2))
    const percentage =
      effectiveMaxPoints > 0 ? Math.round((score / effectiveMaxPoints) * 100) : 0

    return {
      id: cat.id,
      baseMaxPoints: cat.maxPoints,
      effectiveMaxPoints,
      score,
      percentage,
      criteria: items,
    }
  })

  const biomechanicalScore = Math.min(
    100,
    Math.max(0, Math.round(scoredCriteria.reduce((sum, c) => sum + c.score, 0))),
  )

  const totalScore = proSimilarity
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(biomechanicalScore * 0.5 + proSimilarity.overallSimilarity * 0.5),
        ),
      )
    : biomechanicalScore

  const finalAdjustments = proSimilarity
    ? [...appliedAdjustments, 'pro_reference_golfdb']
    : appliedAdjustments

  return {
    scoringVersion: SCORING_VERSION,
    totalScore,
    ...(proSimilarity ? { biomechanicalScore, proSimilarity } : {}),
    gradeTier: resolveGradeTier(totalScore),
    categories,
    occlusionFlags,
    appliedAdjustments: finalAdjustments,
  }
}
