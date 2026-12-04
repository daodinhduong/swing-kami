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

  // Shoulder turn: covers Beginner 75-95 deg AND Tour Pro 90-105 deg
  let shoulderMin = 75 + club.shoulderTurnOffset
  let shoulderMax = 105 + club.shoulderTurnOffset
  if (isSenior || hasLowerBack || isHighBmi) {
    shoulderMin = Math.min(shoulderMin, 65)
    shoulderMax = Math.min(shoulderMax, 90)
    if (isSenior) appliedAdjustments.push('age_50_plus:relaxed_rotation')
    if (hasLowerBack) appliedAdjustments.push('injury_lower_back:relaxed_rotation')
    if (isHighBmi) appliedAdjustments.push('high_bmi:relaxed_rotation')
  }

  // Neck turn baseline: 25-55 deg
  let neckMin = 25
  let neckMax = 55
  if (hasNeckShoulder) {
    neckMin = 18
    neckMax = 45
    appliedAdjustments.push('injury_neck_shoulder:relaxed_neck_turn')
  }

  // Knee flex baseline: 145-168 deg
  let kneeMin = 145
  let kneeMax = 168
  if (hasKnee) {
    kneeMin = 152
    kneeMax = 172
    appliedAdjustments.push('injury_knee:relaxed_knee_flex')
  }

  // X-Factor: covers Amateur 25-35 deg through Tour Pro 40-55 deg
  const xFactorMin = isSenior || hasLowerBack ? 20 : 25
  const xFactorMax = isSenior || hasLowerBack ? 45 : 55

  const ranges: Record<CriterionId, ThresholdRange> = {
    '1.1_spine_angle': { min: club.spineTiltMin, max: club.spineTiltMax + 6, unit: '°' },
    '1.2_knee_flex': { min: kneeMin, max: kneeMax, unit: '°' },
    '1.3_head_neck_arms_setup': { min: 15, max: 40, unit: '°' },

    '2.1_neck_turn': { min: neckMin, max: neckMax, unit: '°' },
    '2.2_head_stability': { min: 0, max: 10, unit: '%' },
    '2.3_anti_early_head_lift': { min: 0, max: 10, unit: '°' },

    '3.1_shoulder_turn': { min: shoulderMin, max: shoulderMax, unit: '°' },
    '3.2_hip_xfactor': { min: xFactorMin, max: xFactorMax, unit: '°' },
    '3.3_maintain_spine_angle': { min: 0, max: hasLowerBack ? 9 : 7, unit: '°' },

    '4.1_lead_arm_extension': { min: 158, max: 180, unit: '°' },
    '4.2_impact_posture': { min: 18, max: 45, unit: '°' },
    '4.3_tempo': { min: 2.3, max: 3.7, unit: ':1' },

    '5.1_weight_shift_finish': { min: 78, max: 100, unit: '%' },
    '5.2_finish_balance': { min: 0.3, max: 2.5, unit: 's' },
  }

  return { ranges, appliedAdjustments }
}
