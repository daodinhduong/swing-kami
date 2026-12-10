import { and, eq } from 'drizzle-orm'
import { SWING_PHASES } from '../../../shared/types/pose'
import { useDb, schema } from '../../db'
import { requireAuthUser } from '../../utils/auth'
import { getFrameSignedUrl } from '../../utils/storage'

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing session id' })
  }

  const db = useDb()
  const [profile] = await db
    .select({ id: schema.playerProfiles.id })
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.userId, user.id))
    .limit(1)

  if (!profile) {
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  }

  const [session] = await db
    .select()
    .from(schema.swingSessions)
    .where(and(eq(schema.swingSessions.id, id), eq(schema.swingSessions.profileId, profile.id)))
    .limit(1)

  if (!session) {
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  }

  const frames = await db
    .select()
    .from(schema.swingFrames)
    .where(eq(schema.swingFrames.sessionId, id))

  const orderedFrames = [...frames].sort(
    (a, b) => SWING_PHASES.indexOf(a.phase) - SWING_PHASES.indexOf(b.phase),
  )

  const framesWithUrls = await Promise.all(
    orderedFrames.map(async (f) => ({
      phase: f.phase,
      timestampMs: f.timestampMs,
      landmarks2d: f.landmarks2d ?? {},
      imageUrl: await getFrameSignedUrl(f.objectKey),
    })),
  )

  return {
    session: {
      id: session.id,
      profileId: session.profileId,
      clubType: session.clubType,
      cameraView: session.cameraView,
      goalOrIssue: session.goalOrIssue,
      scoringVersion: session.scoringVersion,
      totalScore: session.totalScore,
      gradeTier: session.gradeTier,
      metrics: session.swingData,
      scoring: session.scores,
      frames: framesWithUrls,
      adviceVi: session.adviceVi,
      adviceJa: session.adviceJa,
      adviceSource: session.adviceSource,
      createdAt: session.createdAt.toISOString(),
    },
  }
})
