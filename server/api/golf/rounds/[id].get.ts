import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../db'
import { requireAuthUser } from '../../../utils/auth'

const paramsSchema = z.object({
  id: z.string().uuid(),
})

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const parsed = paramsSchema.safeParse({ id: getRouterParam(event, 'id') })
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid round ID' })
  }

  const db = useDb()
  const [round] = await db
    .select()
    .from(schema.golfRounds)
    .where(and(eq(schema.golfRounds.id, parsed.data.id), eq(schema.golfRounds.userId, user.id)))
    .limit(1)

  if (!round) {
    throw createError({ statusCode: 404, statusMessage: 'Round not found' })
  }

  const [course] = await db
    .select()
    .from(schema.golfCourses)
    .where(eq(schema.golfCourses.id, round.courseId))
    .limit(1)

  const holes = await db
    .select()
    .from(schema.golfHoles)
    .where(eq(schema.golfHoles.courseId, round.courseId))
    .orderBy(asc(schema.golfHoles.holeNumber))

  const scores = await db
    .select()
    .from(schema.golfRoundHoles)
    .where(eq(schema.golfRoundHoles.roundId, round.id))
    .orderBy(asc(schema.golfRoundHoles.holeNumber))

  return { round, course: course ?? null, holes, scores }
})
