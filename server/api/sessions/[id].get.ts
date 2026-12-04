import { eq } from 'drizzle-orm'
import { SWING_PHASES } from '../../../shared/types/pose'
import { useDb, schema } from '../../db'
import { getFrameSignedUrl, getMediaSignedUrl } from '../../utils/storage'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing session id' })
  }

  const db = useDb()
  const [session] = await db
    .select()
    .from(schema.swingSessions)
    .where(eq(schema.swingSessions.id, id))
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

  const videoUrl = session.videoObjectKey
    ? await getMediaSignedUrl(session.videoObjectKey)
    : null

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
      videoUrl,
      createdAt: session.createdAt.toISOString(),
    },
  }
})
