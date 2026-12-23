import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../db'

const paramsSchema = z.object({
  id: z.string().uuid(),
})

export default defineEventHandler(async (event) => {
  const parsed = paramsSchema.safeParse({ id: getRouterParam(event, 'id') })
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid course ID' })
  }

  const db = useDb()
  const [course] = await db
    .select()
    .from(schema.golfCourses)
    .where(eq(schema.golfCourses.id, parsed.data.id))
    .limit(1)

  if (!course) {
    throw createError({ statusCode: 404, statusMessage: 'Golf course not found' })
  }

  const holes = await db
    .select()
    .from(schema.golfHoles)
    .where(eq(schema.golfHoles.courseId, course.id))
    .orderBy(asc(schema.golfHoles.holeNumber))

  return { course, holes }
})
