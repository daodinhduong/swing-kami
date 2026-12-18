import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { evaluateProSimilarity } from '../../../shared/engine/pro-similarity'
import { evaluateSwingScore } from '../../../shared/engine/scoring-engine'
import { useDb, schema } from '../../db'
import { generateBilingualCoachAdvice } from '../../services/llm-coach.service'
import { requireAuthUser } from '../../utils/auth'
import { getFrameSignedUrl, uploadFrameImage } from '../../utils/storage'
import { createSessionSchema } from '../../utils/validation'

function decodeDataUrl(dataUrl: string): { buffer: Buffer; contentType: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
  if (!match) return null
  return {
    contentType: match[1]!,
    buffer: Buffer.from(match[2]!, 'base64'),
  }
}

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)

  const body = await readBody(event)
  const parsed = createSessionSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid session payload',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const [profile] = await db
    .select()
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.userId, user.id))
    .limit(1)

  if (!profile) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Player profile not found. Complete onboarding first.',
    })
  }

  const { clubType, cameraView, handedness, videoAspectRatio, goalOrIssue, metrics, frames, useLlmAdvice } = parsed.data
  const effectiveHandedness = handedness ?? profile.handedness
  const safeAspectRatio = videoAspectRatio ?? 1

  // 1. Deterministic server-side verification of the 100-point score (< 5ms)
  const proSimilarity = evaluateProSimilarity(frames, effectiveHandedness, cameraView, undefined, safeAspectRatio)
  const scoring = evaluateSwingScore(
    metrics,
    profile,
    {
      clubType,
      cameraView,
      goalOrIssue: goalOrIssue ?? null,
    },
    proSimilarity,
  )

  // 2. Upload 5 phase frames to Cloudflare R2 (or MinIO) + generate bilingual advice in parallel
  const sessionId = randomUUID()

  const [advice, uploadedFrames] = await Promise.all([
    generateBilingualCoachAdvice(
      profile,
      { clubType, cameraView, goalOrIssue: goalOrIssue ?? null },
      metrics,
      scoring,
      useLlmAdvice,
    ),
    Promise.all(
      frames.map(async (frame) => {
        const objectKey = `sessions/${sessionId}/${frame.phase}.webp`
        if (frame.imageDataUrl) {
          const decoded = decodeDataUrl(frame.imageDataUrl)
          if (decoded) {
            await uploadFrameImage(objectKey, decoded.buffer, decoded.contentType)
          }
        }
        return {
          phase: frame.phase,
          timestampMs: frame.timestampMs,
          objectKey,
          landmarks2d: frame.landmarks2d,
        }
      }),
    ),
  ])

  // 3. Persist session + 5 frames in PostgreSQL
  const [savedSession] = await db
    .insert(schema.swingSessions)
    .values({
      id: sessionId,
      profileId: profile.id,
      clubType,
      cameraView,
      goalOrIssue: goalOrIssue ?? null,
      scoringVersion: scoring.scoringVersion,
      totalScore: scoring.totalScore,
      gradeTier: scoring.gradeTier,
      swingData: metrics as unknown as Record<string, unknown>,
      scores: scoring as unknown as Record<string, unknown>,
      occlusionFlags: scoring.occlusionFlags,
      adviceVi: advice.vi,
      adviceJa: advice.ja,
      adviceSource: advice.source,
    })
    .returning()

  if (uploadedFrames.length) {
    await db.insert(schema.swingFrames).values(
      uploadedFrames.map((f) => ({
        sessionId,
        phase: f.phase,
        timestampMs: f.timestampMs,
        objectKey: f.objectKey,
        landmarks2d: f.landmarks2d,
      })),
    )
  }

  const framesWithUrls = await Promise.all(
    uploadedFrames.map(async (f) => ({
      phase: f.phase,
      timestampMs: f.timestampMs,
      landmarks2d: f.landmarks2d,
      imageUrl: await getFrameSignedUrl(f.objectKey),
    })),
  )

  return {
    session: {
      id: savedSession!.id,
      profileId: savedSession!.profileId,
      clubType: savedSession!.clubType,
      cameraView: savedSession!.cameraView,
      goalOrIssue: savedSession!.goalOrIssue,
      scoringVersion: savedSession!.scoringVersion,
      totalScore: savedSession!.totalScore,
      gradeTier: savedSession!.gradeTier,
      metrics,
      scoring,
      frames: framesWithUrls,
      adviceVi: advice.vi,
      adviceJa: advice.ja,
      adviceSource: advice.source,
      createdAt: savedSession!.createdAt.toISOString(),
    },
  }
})
