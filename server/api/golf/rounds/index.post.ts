import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../db'
import { requireAuthUser } from '../../../utils/auth'

const createRoundSchema = z.object({
  courseId: z.string().uuid(),
})

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const body = await readBody(event)
  const parsed = createRoundSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid courseId',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const [course] = await db
    .select({ id: schema.golfCourses.id, name: schema.golfCourses.name })
    .from(schema.golfCourses)
    .where(eq(schema.golfCourses.id, parsed.data.courseId))
    .limit(1)

  if (!course) {
    throw createError({ statusCode: 404, statusMessage: 'Golf course not found' })
  }

  const [round] = await db
    .insert(schema.golfRounds)
    .values({
      userId: user.id,
      courseId: course.id,
      status: 'in_progress',
    })
    .returning()

  return { round }
})
