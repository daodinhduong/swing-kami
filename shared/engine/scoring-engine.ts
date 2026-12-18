import { CAMERA_OBSERVABILITY } from '../constants/camera-visibility'
import { CATEGORIES, CRITERIA, resolveGradeTier, SCORING_VERSION } from '../constants/rubric'
import type { ExtractedSwingMetrics, SwingPhase } from '../types/pose'
import type { PlayerProfileInput, SwingContext } from '../types/profile'
import type {
  CategoryId,
  CategoryScore,
  CriterionId,
  CriterionScore,
  MajorFault,
  OcclusionFlag,
  ProSimilarityResult,
  ScoringResult,
  SkillPillarScore,
  ThresholdRange,
} from '../types/scoring'
import { buildAdjustedThresholds } from './threshold-adjuster'

/**
 * Maps each of the 5 scoring categories to the swing phases that reflect its form
 * in Pro-Reference similarity, so Category bars stay consistent with per-phase form scores.
 */
const CATEGORY_PHASES: Record<CategoryId, SwingPhase[]> = {
  setup_posture: ['p1_address'],
  head_neck: ['p2_takeaway', 'p3_backswing', 'p4_top', 'p6_impact'],
  rotation_spine: ['p3_backswing', 'p4_top', 'p6_impact'],
  arms_tempo_impact: ['p5_downswing', 'p6_impact', 'p7_follow_through'],
  balance_finish: ['p8_finish'],
}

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

  // Domain-specific tolerance spans where score decays to 0 (strict enough to surface real flaws)
  const maxToleranceByCriterion: Record<CriterionId, number> = {
    '1.1_spine_angle': 12,
    '1.2_knee_flex': 14,
    '1.3_head_neck_arms_setup': 12,
    '2.1_neck_turn': 16,
    '2.2_head_stability': 12,
    '2.3_anti_early_head_lift': 8,
    '3.1_shoulder_turn': 22,
    '3.2_hip_xfactor': 15,
    '3.3_maintain_spine_angle': 9,
    '4.1_lead_arm_extension': 20,
    '4.2_impact_posture': 16,
    '4.3_tempo': 0.9,
    '5.1_weight_shift_finish': 26,
    '5.2_finish_balance': 0.45,
  }

  const maxTolerance = maxToleranceByCriterion[id]
  // Minimal grace zone for tiny rounding noise only (<= 0.8 units, 0.08 for tempo/balance)
  const graceSpan = id === '4.3_tempo' || id === '5.2_finish_balance' ? 0.08 : 0.8
  if (deviation <= graceSpan) {
    return 0.95 + 0.05 * (1 - deviation / graceSpan)
  }
  return Math.max(0, 0.95 * (1 - (deviation - graceSpan) / maxTolerance))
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
    const status = ratio >= 0.85 ? 'pass' : 'needs_adjustment'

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

  // Unified objective 50/50 blend between biomechanical metrics and GolfDB Pro form
  // (personalization is handled strictly by physical factors: club, age, BMI, injuries).
  const proWeight = 0.5
  const bioWeight = 0.5

  // Pass 3: Aggregate into 5 categories (blending phase-level Pro form + weak-phase cap so
  // category bars never contradict a red/weak phase card above them)
  const categories: CategoryScore[] = CATEGORIES.map((cat) => {
    const items = scoredCriteria.filter((c) => c.categoryId === cat.id)
    const effectiveMaxPoints = Number(
      items.reduce((s, i) => s + i.effectiveMaxPoints, 0).toFixed(2),
    )
    const bioCatScore = items.reduce((s, i) => s + i.score, 0)

    let finalCatScore = bioCatScore
    if (proSimilarity && effectiveMaxPoints > 0) {
      const linkedPhases = CATEGORY_PHASES[cat.id]
      const phaseVals = linkedPhases
        .map((p) => proSimilarity.phaseScores[p])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))

      if (phaseVals.length > 0) {
        const avgPhaseRatio = phaseVals.reduce((a, b) => a + b, 0) / phaseVals.length / 100
        const proCatScore = effectiveMaxPoints * avgPhaseRatio
        finalCatScore = bioCatScore * bioWeight + proCatScore * proWeight

        // Weak-phase ceiling: if any linked phase is clearly weak (< 65%), cap the category
        // at (minPhase + 20%) so a single passing angle cannot hide a broken posture.
        const minPhasePct = Math.min(...phaseVals)
        if (minPhasePct < 65) {
          const capRatio = Math.min(1, (minPhasePct + 20) / 100)
          finalCatScore = Math.min(finalCatScore, effectiveMaxPoints * capRatio)
        }
      }
    }

    const score = Number(finalCatScore.toFixed(2))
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

  // Pass 4: Execution Deduction (Gymnastics / GolfFix style) — surface severe swing faults
  // with explicit point deductions and prevent swings with Major Faults from reaching 'excellent'.
  const majorFaults: MajorFault[] = []
  const byId = new Map(scoredCriteria.map((c) => [c.id, c]))

  const spineMaintain = byId.get('3.3_maintain_spine_angle')
  if (
    spineMaintain &&
    spineMaintain.status !== 'unavailable' &&
    spineMaintain.measuredValue !== null &&
    spineMaintain.measuredValue > spineMaintain.targetRange.max + 5
  ) {
    majorFaults.push({ id: 'early_extension', penalty: 6, phase: 'p6_impact' })
  }

  const headLift = byId.get('2.3_anti_early_head_lift')
  if (
    headLift &&
    headLift.status !== 'unavailable' &&
    headLift.measuredValue !== null &&
    headLift.measuredValue > headLift.targetRange.max + 5
  ) {
    majorFaults.push({ id: 'early_head_lift', penalty: 5, phase: 'p6_impact' })
  }

  const headStability = byId.get('2.2_head_stability')
  if (
    headStability &&
    headStability.status !== 'unavailable' &&
    headStability.measuredValue !== null &&
    headStability.measuredValue > headStability.targetRange.max + 7
  ) {
    majorFaults.push({
      id: 'head_sway',
      penalty: 5,
      phase: metrics.headSwayPhase ?? 'p6_impact',
    })
  }

  if (metrics.kinematicSequenceOrder === 'arms_first') {
    majorFaults.push({ id: 'arms_first_sequence', penalty: 6, phase: 'p5_downswing' })
  }

  if (
    context.cameraView === 'dtl' &&
    metrics.overTheTopShiftPct != null &&
    metrics.overTheTopShiftPct > 16
  ) {
    majorFaults.push({ id: 'over_the_top', penalty: 6, phase: 'p5_downswing' })
  }

  // Extended per-phase faults (11 feasible MediaPipe body-joint checks across P1..P8)
  if (context.cameraView === 'dtl' && metrics.addressArmReachDeg != null) {
    if (metrics.addressArmReachDeg > 28) {
      majorFaults.push({ id: 'ball_distance_far', penalty: 3, phase: 'p1_address' })
    } else if (metrics.addressArmReachDeg < -6) {
      majorFaults.push({ id: 'ball_distance_close', penalty: 3, phase: 'p1_address' })
    }
  }

  if (context.cameraView === 'face_on' && metrics.stanceWidthRatio != null) {
    if (metrics.stanceWidthRatio < 0.85) {
      majorFaults.push({ id: 'stance_too_narrow', penalty: 3, phase: 'p1_address' })
    } else if (metrics.stanceWidthRatio > 1.75) {
      majorFaults.push({ id: 'stance_too_wide', penalty: 3, phase: 'p1_address' })
    }
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.backswingHipSwayPct != null &&
    metrics.backswingHipSwayPct > 14
  ) {
    majorFaults.push({ id: 'backswing_sway', penalty: 5, phase: 'p3_backswing' })
  }

  if (
    context.cameraView === 'dtl' &&
    metrics.trailKneeTopDeg != null &&
    metrics.trailKneeTopDeg > 172 &&
    !profile.injuries.includes('knee')
  ) {
    majorFaults.push({ id: 'trail_knee_lock', penalty: 3, phase: 'p3_backswing' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.reversePivotPct != null &&
    metrics.reversePivotPct > 12
  ) {
    majorFaults.push({ id: 'reverse_pivot', penalty: 5, phase: 'p4_top' })
  }

  if (
    context.cameraView === 'dtl' &&
    metrics.flyingElbowPct != null &&
    metrics.flyingElbowPct > 18
  ) {
    majorFaults.push({ id: 'flying_elbow', penalty: 4, phase: 'p4_top' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.downswingHipSlidePct != null &&
    metrics.downswingHipSlidePct > 12
  ) {
    majorFaults.push({ id: 'downswing_hip_slide', penalty: 4, phase: 'p5_downswing' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.impactWeightOnLeadPct != null &&
    metrics.impactWeightOnLeadPct < 43
  ) {
    majorFaults.push({ id: 'impact_hang_back', penalty: 5, phase: 'p6_impact' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.followThroughLeadElbowDeg != null &&
    metrics.followThroughLeadElbowDeg < 148
  ) {
    majorFaults.push({ id: 'chicken_wing', penalty: 5, phase: 'p7_follow_through' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.finishShoulderTurnDeg != null &&
    metrics.finishShoulderTurnDeg < 55 &&
    !profile.injuries.includes('lower_back')
  ) {
    majorFaults.push({ id: 'incomplete_finish_turn', penalty: 3, phase: 'p8_finish' })
  }

  if (
    context.cameraView === 'face_on' &&
    metrics.finishReverseCPct != null &&
    metrics.finishReverseCPct > 22
  ) {
    majorFaults.push({ id: 'reverse_c_finish', penalty: 4, phase: 'p8_finish' })
  }

  const finishBalance = byId.get('5.2_finish_balance')
  if (
    finishBalance &&
    finishBalance.status !== 'unavailable' &&
    finishBalance.measuredValue !== null &&
    finishBalance.measuredValue < 0.2
  ) {
    majorFaults.push({ id: 'finish_loss_balance', penalty: 5, phase: 'p8_finish' })
  }

  if (proSimilarity) {
    const corePhases: SwingPhase[] = ['p4_top', 'p6_impact', 'p8_finish']
    let worstCorePhase: SwingPhase | null = null
    let worstCoreScore = 55
    for (const p of corePhases) {
      const sc = proSimilarity.phaseScores[p]
      if (typeof sc === 'number' && sc < worstCoreScore) {
        worstCoreScore = sc
        worstCorePhase = p
      }
    }
    if (worstCorePhase) {
      const severityPenalty = worstCoreScore < 45 ? 8 : 5
      majorFaults.push({ id: 'weak_core_phase', penalty: severityPenalty, phase: worstCorePhase })
    }
  }

  // Sort ALL detected faults by severity (highest penalty first) so top issues always appear first
  majorFaults.sort((a, b) => b.penalty - a.penalty)

  const totalDeduction = Math.min(
    18,
    majorFaults.reduce((sum, f) => sum + f.penalty, 0),
  )

  const rawTotalScore = proSimilarity
    ? Math.round(biomechanicalScore * bioWeight + proSimilarity.overallSimilarity * proWeight)
    : biomechanicalScore

  let totalScore = Math.min(100, Math.max(0, rawTotalScore - totalDeduction))
  // Grade ceiling: a swing with a severe fault (penalty >= 5) cannot receive 'excellent' (85+)
  if (majorFaults.some((f) => f.penalty >= 5) && totalScore >= 85) {
    totalScore = 84
  }

  // Pass 5: Summarize into 4 intuitive Skill Pillars (Posture, Power, Control, Rhythm)
  const catPct = (id: CategoryId) => categories.find((c) => c.id === id)?.percentage ?? 0
  const hasArmsFirst = majorFaults.some((f) => f.id === 'arms_first_sequence')
  const hasOverTheTop = majorFaults.some((f) => f.id === 'over_the_top')

  const pillars: SkillPillarScore[] = [
    {
      id: 'posture',
      score: Math.round(catPct('setup_posture') * 0.65 + catPct('rotation_spine') * 0.35),
    },
    {
      id: 'power',
      score: Math.max(0, Math.round(catPct('rotation_spine') - (hasArmsFirst ? 10 : 0))),
    },
    {
      id: 'control',
      score: Math.max(
        0,
        Math.round(
          catPct('head_neck') * 0.5 + catPct('arms_tempo_impact') * 0.5 - (hasOverTheTop ? 10 : 0),
        ),
      ),
    },
    {
      id: 'rhythm',
      score: Math.round(catPct('balance_finish') * 0.65 + catPct('arms_tempo_impact') * 0.35),
    },
  ]

  const finalAdjustments = proSimilarity
    ? [
        ...appliedAdjustments,
        `pro_reference_golfdb:${Math.round(bioWeight * 100)}_${Math.round(proWeight * 100)}`,
      ]
    : appliedAdjustments

  return {
    scoringVersion: SCORING_VERSION,
    totalScore,
    ...(proSimilarity ? { biomechanicalScore, proSimilarity } : {}),
    gradeTier: resolveGradeTier(totalScore),
    categories,
    pillars,
    majorFaults,
    totalDeduction,
    occlusionFlags,
    appliedAdjustments: finalAdjustments,
  }
}
