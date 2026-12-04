import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { getUploadPresignedUrl } from '../../../utils/storage'
import { videoUploadUrlSchema } from '../../../utils/validation'

/**
 * Issues a short-lived Cloudflare R2 Presigned PUT URL so the client can upload
 * the swing video directly to R2 in the background without blocking the < 10s SLA.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing session id' })
  }

  const body = await readBody(event)
  const parsed = videoUploadUrlSchema.safeParse(body ?? {})
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid video upload request' })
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

  const ext = parsed.data.contentType === 'video/webm' ? 'webm' : 'mp4'
  const objectKey = `sessions/${id}/swing.${ext}`

  const config = useRuntimeConfig()
  const endpoint = config.r2Endpoint || process.env.R2_ENDPOINT || ''
  const isLocalMinio = endpoint.includes('localhost') || endpoint.includes('127.0.0.1')

  if (isLocalMinio) {
    return {
      objectKey,
      uploadUrl: `/api/sessions/${id}/video`,
      contentType: parsed.data.contentType,
      mode: 'proxy' as const,
    }
  }

  const uploadUrl = await getUploadPresignedUrl(objectKey, parsed.data.contentType, 600)

  return {
    objectKey,
    uploadUrl,
    contentType: parsed.data.contentType,
    mode: 'presigned' as const,
  }
})
