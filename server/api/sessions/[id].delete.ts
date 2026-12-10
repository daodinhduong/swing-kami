import { and, eq } from 'drizzle-orm'
import { useDb, schema } from '../../db'
import { requireAuthUser } from '../../utils/auth'
import { deleteFrameObjects } from '../../utils/storage'

/**
 * Deletes a swing session from PostgreSQL and purges its 8 phase images
 * from Cloudflare R2 / MinIO (BRD Section 7 Privacy compliance).
 */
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
    .select({ objectKey: schema.swingFrames.objectKey })
    .from(schema.swingFrames)
    .where(eq(schema.swingFrames.sessionId, id))

  const keysToDelete = frames.map((f) => f.objectKey)

  // Purge media objects from R2/MinIO, then delete DB row (cascades swing_frames)
  if (keysToDelete.length) {
    await deleteFrameObjects(keysToDelete)
  }

  await db.delete(schema.swingSessions).where(eq(schema.swingSessions.id, id))

  return { deleted: true, purgedObjects: keysToDelete.length }
})
