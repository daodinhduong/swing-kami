import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  integer,
  real,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

// ==========================================
// Enums (BRD v1.3)
// ==========================================

export const languageEnum = pgEnum('language', ['vi', 'ja', 'en'])

export const genderEnum = pgEnum('gender', ['male', 'female', 'other'])

export const handednessEnum = pgEnum('handedness', ['right', 'left'])

export const skillLevelEnum = pgEnum('skill_level', [
  'beginner',
  'intermediate',
  'advanced',
])

// 13 standard clubs (excluding Putter)
export const clubTypeEnum = pgEnum('club_type', [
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

export const cameraViewEnum = pgEnum('camera_view', ['face_on', 'dtl'])

// 4-tier grading scale: 0-49, 50-69, 70-84, 85-100
export const gradeTierEnum = pgEnum('grade_tier', [
  'needs_improvement',
  'developing',
  'good',
  'excellent',
])

// 8 standard swing phases (P1 Address -> P8 Finish)
export const swingPhaseEnum = pgEnum('swing_phase', [
  'p1_address',
  'p2_takeaway',
  'p3_halfway_back',
  'p4_top',
  'p5_transition',
  'p6_delivery',
  'p7_impact',
  'p8_finish',
])

// ==========================================
// JSONB Type Definitions
// ==========================================

export type InjuryType = 'lower_back' | 'neck_shoulder' | 'knee'

export interface StructuredAdvice {
  summary: string
  strengths: string[]
  priorityFixes: string[]
  drills: string[]
}

export interface OcclusionFlag {
  criterionId: string
  reason: string
}

export interface Landmark2D {
  x: number
  y: number
  visibility?: number
}

// ==========================================
// Tables (4 core tables for Phase 1 -> 3)
// ==========================================

/**
 * 1. users (Phase 3 - Auth & cross-device sync)
 */
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  preferredLang: languageEnum('preferred_lang').default('vi').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * 2. player_profiles (Phase 1 via device_id, Phase 3 linked to user_id)
 */
export const playerProfiles = pgTable(
  'player_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    deviceId: varchar('device_id', { length: 128 }).notNull(),
    gender: genderEnum('gender').notNull(),
    age: integer('age').notNull(),
    heightCm: real('height_cm').notNull(),
    weightKg: real('weight_kg').notNull(),
    handedness: handednessEnum('handedness').default('right').notNull(),
    skillLevel: skillLevelEnum('skill_level').default('beginner').notNull(),
    injuries: jsonb('injuries').$type<InjuryType[]>().default([]).notNull(),
    preferredLang: languageEnum('preferred_lang').default('vi').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('player_profiles_device_id_idx').on(table.deviceId),
    index('player_profiles_user_id_idx').on(table.userId),
  ],
)

/**
 * 3. swing_sessions (Phase 1-2 - Analysis result, scores, and bilingual advice)
 */
export const swingSessions = pgTable(
  'swing_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => playerProfiles.id, { onDelete: 'cascade' }),
    clubType: clubTypeEnum('club_type').notNull(),
    cameraView: cameraViewEnum('camera_view').notNull(),
    goalOrIssue: varchar('goal_or_issue', { length: 64 }),
    scoringVersion: varchar('scoring_version', { length: 16 }).default('v1.0').notNull(),
    totalScore: real('total_score').notNull(),
    gradeTier: gradeTierEnum('grade_tier').notNull(),
    swingData: jsonb('swing_data').$type<Record<string, unknown>>().notNull(),
    scores: jsonb('scores').$type<Record<string, unknown>>().notNull(),
    occlusionFlags: jsonb('occlusion_flags').$type<OcclusionFlag[]>().default([]).notNull(),
    adviceVi: jsonb('advice_vi').$type<StructuredAdvice | null>(),
    adviceJa: jsonb('advice_ja').$type<StructuredAdvice | null>(),
    adviceSource: varchar('advice_source', { length: 32 }).default('rule_based').notNull(),
    // Optional video clip stored in MinIO (dev) / Cloudflare R2 (prod) via Presigned URL
    videoObjectKey: varchar('video_object_key', { length: 512 }),
    videoDurationMs: integer('video_duration_ms'),
    videoSizeBytes: integer('video_size_bytes'),
    videoMimeType: varchar('video_mime_type', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('swing_sessions_profile_created_idx').on(table.profileId, table.createdAt),
    index('swing_sessions_club_type_idx').on(table.clubType),
  ],
)

/**
 * 4. swing_frames (Phase 1-2 - 5 extracted phase images stored in MinIO/S3)
 */
export const swingFrames = pgTable(
  'swing_frames',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => swingSessions.id, { onDelete: 'cascade' }),
    phase: swingPhaseEnum('phase').notNull(),
    timestampMs: integer('timestamp_ms').notNull(),
    objectKey: varchar('object_key', { length: 512 }).notNull(),
    landmarks2d: jsonb('landmarks_2d').$type<Record<string, Landmark2D> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('swing_frames_session_phase_idx').on(table.sessionId, table.phase),
  ],
)

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type PlayerProfile = typeof playerProfiles.$inferSelect
export type NewPlayerProfile = typeof playerProfiles.$inferInsert
export type SwingSession = typeof swingSessions.$inferSelect
export type NewSwingSession = typeof swingSessions.$inferInsert
export type SwingFrame = typeof swingFrames.$inferSelect
export type NewSwingFrame = typeof swingFrames.$inferInsert
