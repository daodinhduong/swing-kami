import { desc, eq } from 'drizzle-orm'
import { useDb, schema } from '../../db'

export default defineEventHandler(async (event) => {
  const deviceId = getHeader(event, 'x-device-id')?.trim()
  if (!deviceId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing x-device-id header' })
  }

  const db = useDb()
  const [profile] = await db
    .select()
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.deviceId, deviceId))
    .limit(1)

  if (!profile) {
    return { sessions: [] }
  }

  const sessions = await db
    .select({
      id: schema.swingSessions.id,
      clubType: schema.swingSessions.clubType,
      cameraView: schema.swingSessions.cameraView,
      totalScore: schema.swingSessions.totalScore,
      gradeTier: schema.swingSessions.gradeTier,
      scoringVersion: schema.swingSessions.scoringVersion,
      hasVideo: schema.swingSessions.videoObjectKey,
      createdAt: schema.swingSessions.createdAt,
    })
    .from(schema.swingSessions)
    .where(eq(schema.swingSessions.profileId, profile.id))
    .orderBy(desc(schema.swingSessions.createdAt))
    .limit(50)

  return {
    sessions: sessions.map((s) => ({
      ...s,
      hasVideo: Boolean(s.hasVideo),
      createdAt: s.createdAt.toISOString(),
    })),
  }
})
