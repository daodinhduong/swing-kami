import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { videoConfirmSchema } from '../../../utils/validation'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing session id' })
  }

  const body = await readBody(event)
  const parsed = videoConfirmSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid video metadata',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const [updated] = await db
    .update(schema.swingSessions)
    .set({
      videoObjectKey: parsed.data.objectKey,
      videoDurationMs: parsed.data.durationMs,
      videoSizeBytes: parsed.data.sizeBytes,
      videoMimeType: parsed.data.mimeType,
    })
    .where(eq(schema.swingSessions.id, id))
    .returning({ id: schema.swingSessions.id, videoObjectKey: schema.swingSessions.videoObjectKey })

  if (!updated) {
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  }

  return { confirmed: true, videoObjectKey: updated.videoObjectKey }
})
