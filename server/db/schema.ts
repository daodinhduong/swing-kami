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
  'p3_backswing',
  'p4_top',
  'p5_downswing',
  'p6_impact',
  'p7_follow_through',
  'p8_finish',
])

export const courseStatusEnum = pgEnum('course_status', [
  'complete',
  'partial',
  'boundary_only',
  'verified',
])

export const roundStatusEnum = pgEnum('round_status', [
  'in_progress',
  'completed',
  'abandoned',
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

export interface GpsPoint {
  lat: number
  lng: number
}

export interface GpsBounds {
  minLat: number
  maxLat: number
  minLng: number
  maxLng: number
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
 * 2. player_profiles (Linked 1:1 to users.id)
 */
export const playerProfiles = pgTable(
  'player_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    deviceId: varchar('device_id', { length: 128 }),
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
    uniqueIndex('player_profiles_user_id_idx').on(table.userId),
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

// ==========================================
// Golf GPS Tables (Courses, Holes, Rounds, Club Bag)
// ==========================================

/**
 * 5. golf_courses (Imported from OSM or created via internal course mapper)
 */
export const golfCourses = pgTable(
  'golf_courses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    osmId: varchar('osm_id', { length: 64 }).unique(),
    name: varchar('name', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }),
    country: varchar('country', { length: 8 }).default('VN').notNull(),
    website: varchar('website', { length: 512 }),
    centerLat: real('center_lat').notNull(),
    centerLng: real('center_lng').notNull(),
    bounds: jsonb('bounds').$type<GpsBounds | null>(),
    status: courseStatusEnum('status').default('boundary_only').notNull(),
    holesCount: integer('holes_count').default(0).notNull(),
    greensCount: integer('greens_count').default(0).notNull(),
    bunkersCount: integer('bunkers_count').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('golf_courses_status_idx').on(table.status),
    index('golf_courses_country_idx').on(table.country),
  ],
)

/**
 * 6. golf_holes (Per-hole tee, green polygon, par, and play line)
 */
export const golfHoles = pgTable(
  'golf_holes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    courseId: uuid('course_id')
      .notNull()
      .references(() => golfCourses.id, { onDelete: 'cascade' }),
    osmId: varchar('osm_id', { length: 64 }),
    holeNumber: integer('hole_number').notNull(),
    par: integer('par'),
    handicap: integer('handicap'),
    teePoint: jsonb('tee_point').$type<GpsPoint | null>(),
    greenCenter: jsonb('green_center').$type<GpsPoint | null>(),
    greenPolygon: jsonb('green_polygon').$type<GpsPoint[] | null>(),
    holeLine: jsonb('hole_line').$type<GpsPoint[] | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('golf_holes_course_num_idx').on(table.courseId, table.holeNumber),
  ],
)

/**
 * 7. golf_rounds (User scorecard sessions on a course)
 */
export const golfRounds = pgTable(
  'golf_rounds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id')
      .notNull()
      .references(() => golfCourses.id, { onDelete: 'cascade' }),
    status: roundStatusEnum('status').default('in_progress').notNull(),
    totalStrokes: integer('total_strokes').default(0).notNull(),
    totalPar: integer('total_par').default(0).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('golf_rounds_user_started_idx').on(table.userId, table.startedAt),
  ],
)

/**
 * 8. golf_round_holes (Hole-by-hole scores within a round)
 */
export const golfRoundHoles = pgTable(
  'golf_round_holes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roundId: uuid('round_id')
      .notNull()
      .references(() => golfRounds.id, { onDelete: 'cascade' }),
    holeId: uuid('hole_id').references(() => golfHoles.id, { onDelete: 'set null' }),
    holeNumber: integer('hole_number').notNull(),
    par: integer('par'),
    strokes: integer('strokes').notNull(),
    putts: integer('putts'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('golf_round_holes_round_hole_idx').on(table.roundId, table.holeNumber),
  ],
)

/**
 * 9. player_club_distances (Personal club bag carry distances for Caddie suggestions)
 */
export const playerClubDistances = pgTable(
  'player_club_distances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clubType: clubTypeEnum('club_type').notNull(),
    carryYards: integer('carry_yards').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('player_club_distances_user_club_idx').on(table.userId, table.clubType),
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
export type GolfCourse = typeof golfCourses.$inferSelect
export type NewGolfCourse = typeof golfCourses.$inferInsert
export type GolfHole = typeof golfHoles.$inferSelect
export type NewGolfHole = typeof golfHoles.$inferInsert
export type GolfRound = typeof golfRounds.$inferSelect
export type NewGolfRound = typeof golfRounds.$inferInsert
export type GolfRoundHole = typeof golfRoundHoles.$inferSelect
export type NewGolfRoundHole = typeof golfRoundHoles.$inferInsert
export type PlayerClubDistance = typeof playerClubDistances.$inferSelect
export type NewPlayerClubDistance = typeof playerClubDistances.$inferInsert
