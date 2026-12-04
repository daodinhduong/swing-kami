import { GetObjectCommand } from '@aws-sdk/client-s3'
import { useR2Client } from '../../utils/storage'

/**
 * Same-origin media proxy for local MinIO dev over HTTPS (mobile WiFi / Tunnel).
 * Prevents Mixed Content and localhost:9000 unreachable errors on phones.
 */
export default defineEventHandler(async (event) => {
  const key = getRouterParam(event, 'key')
  if (!key) {
    throw createError({ statusCode: 400, statusMessage: 'Missing object key' })
  }

  const config = useRuntimeConfig()
  const bucket = config.r2Bucket || process.env.R2_BUCKET || 'swingkami-media'
  const r2 = useR2Client()

  try {
    const res = await r2.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    )

    if (res.ContentType) {
      setHeader(event, 'Content-Type', res.ContentType)
    }
    setHeader(event, 'Cache-Control', 'private, max-age=3600')

    if (!res.Body) {
      throw createError({ statusCode: 404, statusMessage: 'Empty object body' })
    }

    const bytes = await res.Body.transformToByteArray()
    return Buffer.from(bytes)
  } catch (err: any) {
    if (err?.statusCode) throw err
    throw createError({ statusCode: 404, statusMessage: 'Media object not found' })
  }
})
