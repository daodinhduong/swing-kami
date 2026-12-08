import { desc, eq, inArray } from 'drizzle-orm'
import { useDb, schema } from '../../db'
import { getFrameSignedUrl } from '../../utils/storage'

const THUMBNAIL_PHASE_PRIORITY = ['p6_impact', 'p4_top', 'p1_address'] as const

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
      goalOrIssue: schema.swingSessions.goalOrIssue,
      totalScore: schema.swingSessions.totalScore,
      gradeTier: schema.swingSessions.gradeTier,
      scoringVersion: schema.swingSessions.scoringVersion,
      createdAt: schema.swingSessions.createdAt,
    })
    .from(schema.swingSessions)
    .where(eq(schema.swingSessions.profileId, profile.id))
    .orderBy(desc(schema.swingSessions.createdAt))
    .limit(50)

  if (!sessions.length) {
    return { sessions: [] }
  }

  const sessionIds = sessions.map((s) => s.id)
  const frames = await db
    .select({
      sessionId: schema.swingFrames.sessionId,
      phase: schema.swingFrames.phase,
      objectKey: schema.swingFrames.objectKey,
    })
    .from(schema.swingFrames)
    .where(inArray(schema.swingFrames.sessionId, sessionIds))

  const framesBySession = new Map<string, Array<{ phase: string; objectKey: string }>>()
  for (const frame of frames) {
    const list = framesBySession.get(frame.sessionId) ?? []
    list.push({ phase: frame.phase, objectKey: frame.objectKey })
    framesBySession.set(frame.sessionId, list)
  }

  const enriched = await Promise.all(
    sessions.map(async (s) => {
      const sessionFrames = framesBySession.get(s.id) ?? []
      let chosenKey: string | null = null
      for (const preferred of THUMBNAIL_PHASE_PRIORITY) {
        const match = sessionFrames.find((f) => f.phase === preferred)
        if (match) {
          chosenKey = match.objectKey
          break
        }
      }
      if (!chosenKey && sessionFrames[0]) {
        chosenKey = sessionFrames[0].objectKey
      }

      let thumbnailUrl: string | null = null
      if (chosenKey) {
        try {
          thumbnailUrl = await getFrameSignedUrl(chosenKey)
        } catch {
          thumbnailUrl = null
        }
      }

      return {
        ...s,
        thumbnailUrl,
        createdAt: s.createdAt.toISOString(),
      }
    }),
  )

  return { sessions: enriched }
})
