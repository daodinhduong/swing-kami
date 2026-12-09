import type { CameraView, ClubType, GoalOrIssue } from './profile'
import type { ExtractedSwingMetrics, PhaseFrameData, SwingPhase } from './pose'

export type GradeTier = 'needs_improvement' | 'developing' | 'good' | 'excellent'

export type CategoryId =
  | 'setup_posture'
  | 'head_neck'
  | 'rotation_spine'
  | 'arms_tempo_impact'
  | 'balance_finish'

export type CriterionId =
  | '1.1_spine_angle'
  | '1.2_knee_flex'
  | '1.3_head_neck_arms_setup'
  | '2.1_neck_turn'
  | '2.2_head_stability'
  | '2.3_anti_early_head_lift'
  | '3.1_shoulder_turn'
  | '3.2_hip_xfactor'
  | '3.3_maintain_spine_angle'
  | '4.1_lead_arm_extension'
  | '4.2_impact_posture'
  | '4.3_tempo'
  | '5.1_weight_shift_finish'
  | '5.2_finish_balance'

export type MetricStatus = 'pass' | 'needs_adjustment' | 'unavailable'

export interface ThresholdRange {
  min: number
  max: number
  unit: string
}

export interface CriterionScore {
  id: CriterionId
  categoryId: CategoryId
  phases: SwingPhase[]
  baseMaxPoints: number
  effectiveMaxPoints: number // After occlusion weight redistribution
  score: number
  measuredValue: number | null
  targetRange: ThresholdRange
  status: MetricStatus
  note?: string
}

export interface CategoryScore {
  id: CategoryId
  baseMaxPoints: number
  effectiveMaxPoints: number
  score: number
  percentage: number
  criteria: CriterionScore[]
}

export interface OcclusionFlag {
  criterionId: CriterionId
  reason: string
}

export interface ProSimilarityResult {
  source: 'golfdb_1400' | 'biomechanical_prior'
  sampleCount: number
  overallSimilarity: number // 0 - 100
  phaseScores: Partial<Record<SwingPhase, number>>
  strongestPhase: SwingPhase | null
  weakestPhase: SwingPhase | null
}

export type MajorFaultId =
  | 'early_extension'
  | 'early_head_lift'
  | 'head_sway'
  | 'arms_first_sequence'
  | 'over_the_top'
  | 'weak_core_phase'
  | 'finish_loss_balance'
  | 'ball_distance_far'
  | 'ball_distance_close'
  | 'stance_too_narrow'
  | 'stance_too_wide'
  | 'backswing_sway'
  | 'trail_knee_lock'
  | 'reverse_pivot'
  | 'flying_elbow'
  | 'downswing_hip_slide'
  | 'impact_hang_back'
  | 'chicken_wing'
  | 'incomplete_finish_turn'
  | 'reverse_c_finish'

export interface MajorFault {
  id: MajorFaultId
  penalty: number
  phase?: SwingPhase
}

export type SkillPillarId = 'posture' | 'power' | 'control' | 'rhythm'

export interface SkillPillarScore {
  id: SkillPillarId
  score: number // 0 - 100
}

export interface ScoringResult {
  scoringVersion: string
  totalScore: number // 0 - 100
  biomechanicalScore?: number // 0 - 100 before blending Pro similarity
  gradeTier: GradeTier
  categories: CategoryScore[]
  pillars?: SkillPillarScore[]
  majorFaults?: MajorFault[]
  totalDeduction?: number
  occlusionFlags: OcclusionFlag[]
  appliedAdjustments: string[]
  proSimilarity?: ProSimilarityResult
}

export interface StructuredAdvice {
  summary: string
  strengths: string[]
  priorityFixes: string[]
  drills: string[]
}

export interface SwingSessionSummaryDto {
  id: string
  clubType: ClubType
  cameraView: CameraView
  goalOrIssue: GoalOrIssue | null
  totalScore: number
  gradeTier: GradeTier
  scoringVersion: string
  thumbnailUrl: string | null
  createdAt: string
}

export interface SwingReportDto {
  id: string
  profileId: string
  clubType: ClubType
  cameraView: CameraView
  goalOrIssue: GoalOrIssue | null
  scoringVersion: string
  totalScore: number
  gradeTier: GradeTier
  metrics: ExtractedSwingMetrics
  scoring: ScoringResult
  frames: PhaseFrameData[]
  adviceVi: StructuredAdvice
  adviceJa: StructuredAdvice
  adviceSource: 'rule_based' | 'llm'
  createdAt: string
}
