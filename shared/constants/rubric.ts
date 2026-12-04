import type { CategoryId, CriterionId, GradeTier } from '../types/scoring'
import type { SwingPhase } from '../types/pose'

export const SCORING_VERSION = 'v1.0'

export interface CategoryDefinition {
  id: CategoryId
  maxPoints: number
  weightPct: number
}

export interface CriterionDefinition {
  id: CriterionId
  categoryId: CategoryId
  maxPoints: number
  phases: SwingPhase[]
  unit: string
}

/**
 * 5 Categories = 100 points total (BRD v1.3 Section 6.1)
 */
export const CATEGORIES: CategoryDefinition[] = [
  { id: 'setup_posture', maxPoints: 20, weightPct: 20 },
  { id: 'head_neck', maxPoints: 20, weightPct: 20 },
  { id: 'rotation_spine', maxPoints: 25, weightPct: 25 },
  { id: 'arms_tempo_impact', maxPoints: 20, weightPct: 20 },
  { id: 'balance_finish', maxPoints: 15, weightPct: 15 },
]

/**
 * 14 sub-criteria definitions summing to 100 points (5 categories: 20 + 20 + 25 + 20 + 15)
 */
export const CRITERIA: CriterionDefinition[] = [
  { id: '1.1_spine_angle', categoryId: 'setup_posture', maxPoints: 8, phases: ['p1_address'], unit: '°' },
  { id: '1.2_knee_flex', categoryId: 'setup_posture', maxPoints: 6, phases: ['p1_address'], unit: '°' },
  { id: '1.3_head_neck_arms_setup', categoryId: 'setup_posture', maxPoints: 6, phases: ['p1_address'], unit: '°' },

  { id: '2.1_neck_turn', categoryId: 'head_neck', maxPoints: 7, phases: ['p2_takeaway', 'p3_halfway_back', 'p4_top'], unit: '°' },
  { id: '2.2_head_stability', categoryId: 'head_neck', maxPoints: 7, phases: ['p1_address', 'p7_impact'], unit: '%' },
  { id: '2.3_anti_early_head_lift', categoryId: 'head_neck', maxPoints: 6, phases: ['p7_impact'], unit: '°' },

  { id: '3.1_shoulder_turn', categoryId: 'rotation_spine', maxPoints: 8, phases: ['p4_top'], unit: '°' },
  { id: '3.2_hip_xfactor', categoryId: 'rotation_spine', maxPoints: 8, phases: ['p4_top'], unit: '°' },
  { id: '3.3_maintain_spine_angle', categoryId: 'rotation_spine', maxPoints: 9, phases: ['p1_address', 'p7_impact'], unit: '°' },

  { id: '4.1_lead_arm_extension', categoryId: 'arms_tempo_impact', maxPoints: 7, phases: ['p2_takeaway', 'p3_halfway_back', 'p4_top'], unit: '°' },
  { id: '4.2_impact_posture', categoryId: 'arms_tempo_impact', maxPoints: 7, phases: ['p6_delivery', 'p7_impact'], unit: '°' },
  { id: '4.3_tempo', categoryId: 'arms_tempo_impact', maxPoints: 6, phases: ['p1_address', 'p4_top', 'p7_impact'], unit: ':1' },

  { id: '5.1_weight_shift_finish', categoryId: 'balance_finish', maxPoints: 8, phases: ['p8_finish'], unit: '%' },
  { id: '5.2_finish_balance', categoryId: 'balance_finish', maxPoints: 7, phases: ['p8_finish'], unit: 's' },
]

/**
 * 4-tier grading scale (BRD v1.3 Section 6.2)
 */
export function resolveGradeTier(totalScore: number): GradeTier {
  if (totalScore >= 85) return 'excellent'
  if (totalScore >= 70) return 'good'
  if (totalScore >= 50) return 'developing'
  return 'needs_improvement'
}
