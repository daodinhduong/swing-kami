import {
  S3Client,
  PutObjectCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

let _r2Client: S3Client | null = null
let _bucketReady = false

function getR2Config() {
  const config = useRuntimeConfig()
  const endpoint = config.r2Endpoint || process.env.R2_ENDPOINT || ''
  return {
    endpoint,
    accessKeyId: config.r2AccessKeyId || process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: config.r2SecretAccessKey || process.env.R2_SECRET_ACCESS_KEY || '',
    bucket: config.r2Bucket || process.env.R2_BUCKET || 'swingkami-media',
    publicUrl: (config.r2PublicUrl || process.env.R2_PUBLIC_URL || '').replace(/\/+$/, ''),
    isLocalMinio: endpoint.includes('localhost') || endpoint.includes('127.0.0.1'),
  }
}

export function useR2Client() {
  if (_r2Client) {
    return _r2Client
  }

  const { endpoint, accessKeyId, secretAccessKey, isLocalMinio } = getR2Config()

  if (!endpoint) {
    throw new Error('R2_ENDPOINT is not configured')
  }

  _r2Client = new S3Client({
    endpoint,
    region: 'auto', // Required by Cloudflare R2 (also accepted by MinIO)
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    forcePathStyle: isLocalMinio,
  })

  return _r2Client
}

export async function ensureBucketExists() {
  if (_bucketReady) return

  const r2 = useR2Client()
  const { bucket, isLocalMinio } = getR2Config()

  try {
    await r2.send(new HeadBucketCommand({ Bucket: bucket }))
    _bucketReady = true
  } catch (err: any) {
    const statusCode = err?.$metadata?.httpStatusCode
    if (isLocalMinio && (statusCode === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchBucket')) {
      await r2.send(new CreateBucketCommand({ Bucket: bucket }))
      _bucketReady = true
    } else {
      throw err
    }
  }
}

export async function uploadFrameImage(
  objectKey: string,
  body: Buffer | Uint8Array,
  contentType = 'image/webp',
) {
  await ensureBucketExists()
  const r2 = useR2Client()
  const { bucket } = getR2Config()

  await r2.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: body,
      ContentType: contentType,
      CacheControl: 'private, max-age=31536000',
    }),
  )

  return objectKey
}

/**
 * Generate a short-lived Presigned PUT URL so the browser can upload
 * swing videos directly to Cloudflare R2 without proxying through Nuxt.
 */
export async function getUploadPresignedUrl(
  objectKey: string,
  contentType: string,
  expiresInSeconds = 600,
) {
  await ensureBucketExists()
  const r2 = useR2Client()
  const { bucket } = getR2Config()

  return getSignedUrl(
    r2,
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: contentType,
    }),
    { expiresIn: expiresInSeconds },
  )
}

export async function getMediaSignedUrl(objectKey: string, expiresInSeconds = 3600) {
  const { bucket, publicUrl, isLocalMinio } = getR2Config()

  if (publicUrl) {
    return `${publicUrl}/${objectKey}`
  }

  // In local MinIO dev, proxy via Nitro so phones on WiFi/HTTPS tunnel can load images/videos
  if (isLocalMinio) {
    return `/api/media/${objectKey}`
  }

  const r2 = useR2Client()
  return getSignedUrl(
    r2,
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey,
    }),
    { expiresIn: expiresInSeconds },
  )
}

export const getFrameSignedUrl = getMediaSignedUrl

export async function deleteFrameObjects(objectKeys: string[]) {
  if (!objectKeys.length) return

  const r2 = useR2Client()
  const { bucket } = getR2Config()

  await r2.send(
    new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: {
        Objects: objectKeys.map((Key) => ({ Key })),
        Quiet: true,
      },
    }),
  )
}

export async function checkStorageHealth() {
  await ensureBucketExists()
  const r2 = useR2Client()
  const { bucket } = getR2Config()

  await r2.send(new HeadBucketCommand({ Bucket: bucket }))
  return { bucket, status: 'ok' as const }
}
