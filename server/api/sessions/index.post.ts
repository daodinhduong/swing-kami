import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { resolveGradeTier } from '../../../shared/constants/rubric'
import { evaluateProSimilarity } from '../../../shared/engine/pro-similarity'
import { evaluateSwingScore } from '../../../shared/engine/scoring-engine'
import { useDb, schema } from '../../db'
import { generateBilingualCoachAdvice } from '../../services/llm-coach.service'
import type { CoachPhaseImage } from '../../services/llm-coach.service'
import { requireAuthUser } from '../../utils/auth'
import { getFrameSignedUrl, uploadFrameImage } from '../../utils/storage'
import { createSessionSchema } from '../../utils/validation'

function decodeDataUrl(dataUrl: string): { buffer: Buffer; contentType: string; base64: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
  if (!match) return null
  return {
    contentType: match[1]!,
    base64: match[2]!,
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

  // 2. Decode phase images once -> pass 4 core frames (P1, P4, P6, P8) to Gemini Vision & upload all to R2 in parallel
  const sessionId = randomUUID()
  const decodedFrames = frames.map((frame) => ({
    frame,
    decoded: frame.imageDataUrl ? decodeDataUrl(frame.imageDataUrl) : null,
  }))

  const visionImages: CoachPhaseImage[] = decodedFrames
    .filter((item) => item.decoded !== null)
    .map((item) => ({
      phase: item.frame.phase,
      mimeType: item.decoded!.contentType,
      base64: item.decoded!.base64,
    }))

  const [advice, uploadedFrames] = await Promise.all([
    generateBilingualCoachAdvice(
      profile,
      { clubType, cameraView, goalOrIssue: goalOrIssue ?? null },
      metrics,
      scoring,
      useLlmAdvice,
      visionImages,
    ),
    Promise.all(
      decodedFrames.map(async ({ frame, decoded }) => {
        const objectKey = `sessions/${sessionId}/${frame.phase}.webp`
        if (decoded) {
          await uploadFrameImage(objectKey, decoded.buffer, decoded.contentType)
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

  // Apply bounded Pro Golf Coach Vision adjustment [-10..+5] only when AI Coach Vision succeeded
  if (advice.source === 'llm' && advice.visualAdjustment && advice.visualAdjustment !== 0) {
    let adjustedScore = Math.min(100, Math.max(0, scoring.totalScore + advice.visualAdjustment))
    if (scoring.majorFaults?.some((f) => f.penalty >= 5) && adjustedScore >= 85) {
      adjustedScore = 84
    }
    scoring.totalScore = adjustedScore
    scoring.gradeTier = resolveGradeTier(adjustedScore)
    const sign = advice.visualAdjustment > 0 ? '+' : ''
    scoring.appliedAdjustments = [
      ...scoring.appliedAdjustments,
      `vision_audit:${sign}${advice.visualAdjustment}`,
    ]
  }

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
