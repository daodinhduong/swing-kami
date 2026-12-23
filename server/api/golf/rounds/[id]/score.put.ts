import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../../db'
import { requireAuthUser } from '../../../../utils/auth'

const paramsSchema = z.object({
  id: z.string().uuid(),
})

const upsertScoreSchema = z.object({
  holeNumber: z.number().int().min(1).max(54),
  holeId: z.string().uuid().optional().nullable(),
  par: z.number().int().min(3).max(6).optional().nullable(),
  strokes: z.number().int().min(1).max(20),
  putts: z.number().int().min(0).max(10).optional().nullable(),
  finishRound: z.boolean().optional(),
})

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const parsedParams = paramsSchema.safeParse({ id: getRouterParam(event, 'id') })
  if (!parsedParams.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid round ID' })
  }

  const body = await readBody(event)
  const parsedBody = upsertScoreSchema.safeParse(body)
  if (!parsedBody.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid score payload',
      data: parsedBody.error.flatten(),
    })
  }

  const db = useDb()
  const [round] = await db
    .select()
    .from(schema.golfRounds)
    .where(and(eq(schema.golfRounds.id, parsedParams.data.id), eq(schema.golfRounds.userId, user.id)))
    .limit(1)

  if (!round) {
    throw createError({ statusCode: 404, statusMessage: 'Round not found' })
  }

  const { holeNumber, holeId, par, strokes, putts, finishRound } = parsedBody.data

  const [holeScore] = await db
    .insert(schema.golfRoundHoles)
    .values({
      roundId: round.id,
      holeId: holeId ?? null,
      holeNumber,
      par: par ?? null,
      strokes,
      putts: putts ?? null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.golfRoundHoles.roundId, schema.golfRoundHoles.holeNumber],
      set: {
        holeId: holeId ?? null,
        par: par ?? null,
        strokes,
        putts: putts ?? null,
        updatedAt: new Date(),
      },
    })
    .returning()

  // Recalculate round totals
  const allScores = await db
    .select()
    .from(schema.golfRoundHoles)
    .where(eq(schema.golfRoundHoles.roundId, round.id))

  const totalStrokes = allScores.reduce((sum, s) => sum + s.strokes, 0)
  const totalPar = allScores.reduce((sum, s) => sum + (s.par ?? 0), 0)

  const [updatedRound] = await db
    .update(schema.golfRounds)
    .set({
      totalStrokes,
      totalPar,
      status: finishRound ? 'completed' : round.status,
      completedAt: finishRound ? new Date() : round.completedAt,
    })
    .where(eq(schema.golfRounds.id, round.id))
    .returning()

  return { round: updatedRound, holeScore }
})
