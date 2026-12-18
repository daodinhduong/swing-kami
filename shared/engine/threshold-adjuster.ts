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
 * Dynamically adjusts scoring thresholds (Scoring Engine v2.0) based on:
 * - TPI / Sportsbox AI Pro & Amateur benchmarks + MediaPipe monocular projection margins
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

  // Shoulder turn: calibrated for monocular pose estimation while respecting age/BMI/injury safety
  let shoulderMin = 78 + club.shoulderTurnOffset
  let shoulderMax = 102 + club.shoulderTurnOffset
  if (isSenior || hasLowerBack || isHighBmi) {
    shoulderMin = Math.min(shoulderMin, 66)
    shoulderMax = Math.min(shoulderMax, 88)
    if (isSenior) appliedAdjustments.push('age_50_plus:relaxed_rotation')
    if (hasLowerBack) appliedAdjustments.push('injury_lower_back:relaxed_rotation')
    if (isHighBmi) appliedAdjustments.push('high_bmi:relaxed_rotation')
  }

  // Neck turn baseline: keeping eyes on ball during a full 80-100° shoulder turn naturally yields 30-85° separation
  let neckMin = 28
  let neckMax = 85
  if (hasNeckShoulder) {
    neckMin = 22
    neckMax = 65
    appliedAdjustments.push('injury_neck_shoulder:relaxed_neck_turn')
  }

  // Knee flex baseline: 150-164 deg
  let kneeMin = 150
  let kneeMax = 164
  if (hasKnee) {
    kneeMin = 154
    kneeMax = 170
    appliedAdjustments.push('injury_knee:relaxed_knee_flex')
  }

  // X-Factor: calibrated separation band
  const xFactorMin = isSenior || hasLowerBack ? 22 : 28
  const xFactorMax = isSenior || hasLowerBack ? 42 : 50

  const ranges: Record<CriterionId, ThresholdRange> = {
    '1.1_spine_angle': { min: club.spineTiltMin, max: club.spineTiltMax + 2, unit: '°' },
    '1.2_knee_flex': { min: kneeMin, max: kneeMax, unit: '°' },
    '1.3_head_neck_arms_setup': { min: 20, max: 34, unit: '°' },

    '2.1_neck_turn': { min: neckMin, max: neckMax, unit: '°' },
    '2.2_head_stability': { min: 0, max: 10, unit: '%' },
    '2.3_anti_early_head_lift': { min: 0, max: 5, unit: '°' },

    '3.1_shoulder_turn': { min: shoulderMin, max: shoulderMax, unit: '°' },
    '3.2_hip_xfactor': { min: xFactorMin, max: xFactorMax, unit: '°' },
    '3.3_maintain_spine_angle': { min: 0, max: hasLowerBack ? 6 : 4, unit: '°' },

    '4.1_lead_arm_extension': { min: 155, max: 180, unit: '°' },
    '4.2_impact_posture': { min: 14, max: 38, unit: '°' },
    '4.3_tempo': { min: 2.6, max: 3.4, unit: ':1' },

    '5.1_weight_shift_finish': { min: 84, max: 100, unit: '%' },
    '5.2_finish_balance': { min: 0.5, max: 2.5, unit: 's' },
  }

  return { ranges, appliedAdjustments }
}
