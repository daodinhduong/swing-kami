import { CLUB_MAP } from '../constants/clubs'
import type { ClubType, PlayerProfileInput } from '../types/profile'
import type { CriterionId, ThresholdRange } from '../types/scoring'

export interface AdjustedThresholds {
  ranges: Record<CriterionId, ThresholdRange>
  appliedAdjustments: string[]
}

export function calculateBmi(heightCm: number, weightKg: number): number {
  const heightM = heightCm / 100
  if (heightM <= 0) return 22
  return weightKg / (heightM * heightM)
}

/**
 * Dynamically adjusts scoring thresholds based on:
 * - 13 standard clubs (Driver -> Lob Wedge)
 * - Age (> 50 relaxes rotation expectations)
 * - BMI (>= 27 relaxes rotation expectations)
 * - Injury history (lower_back, neck_shoulder, knee)
 */
export function buildAdjustedThresholds(
  profile: PlayerProfileInput,
  clubType: ClubType,
): AdjustedThresholds {
  const club = CLUB_MAP[clubType]
  const bmi = calculateBmi(profile.heightCm, profile.weightKg)
  const hasLowerBack = profile.injuries.includes('lower_back')
  const hasNeckShoulder = profile.injuries.includes('neck_shoulder')
  const hasKnee = profile.injuries.includes('knee')
  const isSenior = profile.age >= 50
  const isHighBmi = bmi >= 27

  const appliedAdjustments: string[] = [`club:${club.shortLabel}`]

  // Shoulder turn baseline: 75-95 deg (7-Iron healthy)
  let shoulderMin = 75 + club.shoulderTurnOffset
  let shoulderMax = 95 + club.shoulderTurnOffset
  if (isSenior || hasLowerBack || isHighBmi) {
    shoulderMin = Math.min(shoulderMin, 65)
    shoulderMax = Math.min(shoulderMax, 85)
    if (isSenior) appliedAdjustments.push('age_50_plus:relaxed_rotation')
    if (hasLowerBack) appliedAdjustments.push('injury_lower_back:relaxed_rotation')
    if (isHighBmi) appliedAdjustments.push('high_bmi:relaxed_rotation')
  }

  // Neck turn baseline: 30-50 deg
  let neckMin = 30
  let neckMax = 50
  if (hasNeckShoulder) {
    neckMin = 20
    neckMax = 45
    appliedAdjustments.push('injury_neck_shoulder:relaxed_neck_turn')
  }

  // Knee flex baseline: 150-165 deg
  let kneeMin = 150
  let kneeMax = 165
  if (hasKnee) {
    kneeMin = 155
    kneeMax = 172
    appliedAdjustments.push('injury_knee:relaxed_knee_flex')
  }

  // X-Factor baseline: 30-45 deg
  const xFactorMin = isSenior || hasLowerBack ? 20 : 30
  const xFactorMax = isSenior || hasLowerBack ? 40 : 45

  const ranges: Record<CriterionId, ThresholdRange> = {
    '1.1_spine_angle': { min: club.spineTiltMin, max: club.spineTiltMax, unit: '°' },
    '1.2_knee_flex': { min: kneeMin, max: kneeMax, unit: '°' },
    '1.3_head_neck_arms_setup': { min: 20, max: 35, unit: '°' },

    '2.1_neck_turn': { min: neckMin, max: neckMax, unit: '°' },
    '2.2_head_stability': { min: 0, max: 8, unit: '%' },
    '2.3_anti_early_head_lift': { min: 0, max: 8, unit: '°' },

    '3.1_shoulder_turn': { min: shoulderMin, max: shoulderMax, unit: '°' },
    '3.2_hip_xfactor': { min: xFactorMin, max: xFactorMax, unit: '°' },
    '3.3_maintain_spine_angle': { min: 0, max: hasLowerBack ? 8 : 5, unit: '°' },

    '4.1_lead_arm_extension': { min: 160, max: 180, unit: '°' },
    '4.2_impact_posture': { min: 20, max: 40, unit: '°' },
    '4.3_tempo': { min: 2.5, max: 3.5, unit: ':1' },

    '5.1_weight_shift_finish': { min: 80, max: 100, unit: '%' },
    '5.2_finish_balance': { min: 0.3, max: 2.0, unit: 's' },
  }

  return { ranges, appliedAdjustments }
}
