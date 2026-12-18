import { z } from 'zod'

export const clubTypeSchema = z.enum([
  'driver',
  'wood_3',
  'wood_5',
  'hybrid',
  'iron_4',
  'iron_5',
  'iron_6',
  'iron_7',
  'iron_8',
  'iron_9',
  'pw',
  'sw',
  'lw',
])

export const cameraViewSchema = z.enum(['face_on', 'dtl'])
export const injurySchema = z.enum(['lower_back', 'neck_shoulder', 'knee'])

export const playerProfileSchema = z.object({
  gender: z.enum(['male', 'female', 'other']),
  age: z.number().int().min(8).max(100),
  heightCm: z.number().min(100).max(230),
  weightKg: z.number().min(30).max(200),
  handedness: z.enum(['right', 'left']).default('right'),
  skillLevel: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  injuries: z.array(injurySchema).default([]),
  preferredLang: z.enum(['vi', 'ja', 'en']).default('vi'),
})

export const extractedMetricsSchema = z.object({
  spineTiltAddressDeg: z.number().nullable(),
  kneeFlexAddressDeg: z.number().nullable(),
  headPitchAddressDeg: z.number().nullable(),
  neckTurnRelativeDeg: z.number().nullable(),
  headLateralSwayPct: z.number().nullable(),
  headVerticalBobPct: z.number().nullable(),
  headSwayPhase: z
    .enum([
      'p1_address',
      'p2_takeaway',
      'p3_backswing',
      'p4_top',
      'p5_downswing',
      'p6_impact',
      'p7_follow_through',
      'p8_finish',
    ])
    .nullable()
    .optional(),
  headPitchDeltaImpactDeg: z.number().nullable(),
  shoulderTurnTopDeg: z.number().nullable(),
  hipRotationTopDeg: z.number().nullable(),
  xFactorTopDeg: z.number().nullable(),
  spineTiltDeltaImpactDeg: z.number().nullable(),
  leadArmElbowDeg: z.number().nullable(),
  hipLeadOverShoulderImpactDeg: z.number().nullable(),
  leadArmStraightImpactDeg: z.number().nullable(),
  tempoRatio: z.number().nullable(),
  finishWeightOnLeadPct: z.number().nullable(),
  finishBalanceStableSec: z.number().nullable(),
  kinematicSequenceOrder: z.enum(['pelvis_first', 'simultaneous', 'arms_first']).nullable().optional(),
  overTheTopShiftPct: z.number().nullable().optional(),
  addressArmReachDeg: z.number().nullable().optional(),
  stanceWidthRatio: z.number().nullable().optional(),
  backswingHipSwayPct: z.number().nullable().optional(),
  trailKneeTopDeg: z.number().nullable().optional(),
  reversePivotPct: z.number().nullable().optional(),
  flyingElbowPct: z.number().nullable().optional(),
  downswingHipSlidePct: z.number().nullable().optional(),
  impactWeightOnLeadPct: z.number().nullable().optional(),
  followThroughLeadElbowDeg: z.number().nullable().optional(),
  finishShoulderTurnDeg: z.number().nullable().optional(),
  finishReverseCPct: z.number().nullable().optional(),
  leadHeelLiftPct: z.number().nullable().optional(),
  trailHeelFinishLiftPct: z.number().nullable().optional(),
  backswingDurationMs: z.number().nullable(),
  downswingDurationMs: z.number().nullable(),
  videoDurationMs: z.number().nullable(),
})

export const phaseFrameInputSchema = z.object({
  phase: z.enum([
    'p1_address',
    'p2_takeaway',
    'p3_backswing',
    'p4_top',
    'p5_downswing',
    'p6_impact',
    'p7_follow_through',
    'p8_finish',
  ]),
  timestampMs: z.number().int().min(0),
  landmarks2d: z.record(
    z.string(),
    z.object({
      x: z.number(),
      y: z.number(),
      visibility: z.number().optional(),
    }),
  ),
  imageDataUrl: z.string().optional(),
})

export const createSessionSchema = z.object({
  clubType: clubTypeSchema,
  cameraView: cameraViewSchema,
  handedness: z.enum(['right', 'left']).optional(),
  videoAspectRatio: z.number().min(0.2).max(5).optional(),
  goalOrIssue: z
    .enum(['fix_slice', 'fix_hook', 'increase_distance', 'keep_head_steady', 'general_consistency'])
    .nullable()
    .optional(),
  metrics: extractedMetricsSchema,
  frames: z.array(phaseFrameInputSchema).min(1).max(8),
  useLlmAdvice: z.boolean().default(true),
})
