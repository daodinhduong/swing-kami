import 'dotenv/config'
import postgres from 'postgres'
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'

async function verify() {
  // 1. Verify PostgreSQL
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) throw new Error('DATABASE_URL is not set')

  const sql = postgres(dbUrl, { max: 1 })
  try {
    const tables = await sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `
    console.log('✅ PostgreSQL connected. Tables:', tables.map((t) => t.tablename).join(', '))
  } finally {
    await sql.end()
  }

  // 2. Verify Cloudflare R2 (or local MinIO)
  const endpoint = process.env.R2_ENDPOINT
  if (!endpoint) throw new Error('R2_ENDPOINT is not set')

  const bucket = process.env.R2_BUCKET || 'swingkami-media'
  const isLocalMinio = endpoint.includes('localhost') || endpoint.includes('127.0.0.1')

  const r2 = new S3Client({
    endpoint,
    region: 'auto',
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    },
    forcePathStyle: isLocalMinio,
  })

  try {
    await r2.send(new HeadBucketCommand({ Bucket: bucket }))
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode
    if (isLocalMinio && (status === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchBucket')) {
      await r2.send(new CreateBucketCommand({ Bucket: bucket }))
      console.log(`✅ Bucket created: ${bucket}`)
    } else {
      throw err
    }
  }

  const testKey = '_healthcheck/ping.txt'
  await r2.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: testKey,
      Body: Buffer.from('swingkami-ok'),
      ContentType: 'text/plain',
    }),
  )
  await r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: testKey }))
  console.log(`✅ Storage (R2/MinIO) verified on bucket "${bucket}" (${endpoint})`)
}

verify().catch((err) => {
  console.error('❌ Infrastructure verification failed:', err)
  process.exit(1)
})
