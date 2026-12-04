import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { uploadFrameImage } from '../../../utils/storage'

/**
 * Same-origin video upload endpoint for local MinIO dev over LAN HTTPS.
 * Allows mobile phones to upload recorded videos to MinIO without hitting localhost:9000.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing session id' })
  }

  const db = useDb()
  const [session] = await db
    .select({ id: schema.swingSessions.id })
    .from(schema.swingSessions)
    .where(eq(schema.swingSessions.id, id))
    .limit(1)

  if (!session) {
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  }

  const rawBody = await readRawBody(event, false)
  if (!rawBody || !rawBody.length) {
    throw createError({ statusCode: 400, statusMessage: 'Empty video body' })
  }

  const contentType = getHeader(event, 'content-type') || 'video/mp4'
  const durationHeader = Number(getHeader(event, 'x-video-duration-ms') || 0)
  const ext = contentType.includes('webm') ? 'webm' : 'mp4'
  const objectKey = `sessions/${id}/swing.${ext}`

  await uploadFrameImage(objectKey, rawBody, contentType)

  await db
    .update(schema.swingSessions)
    .set({
      videoObjectKey: objectKey,
      videoDurationMs: Number.isFinite(durationHeader) ? Math.round(durationHeader) : 0,
      videoSizeBytes: rawBody.length,
      videoMimeType: contentType,
    })
    .where(eq(schema.swingSessions.id, id))

  return { uploaded: true, objectKey, sizeBytes: rawBody.length }
})
