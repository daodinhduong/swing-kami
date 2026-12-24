import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../db'

const paramsSchema = z.object({
  id: z.string().uuid(),
})

const updateCourseSchema = z.object({
  name: z.string().trim().min(2).max(255).optional(),
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
})

export default defineEventHandler(async (event) => {
  const parsedParams = paramsSchema.safeParse({ id: getRouterParam(event, 'id') })
  if (!parsedParams.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid course ID' })
  }

  const body = await readBody(event)
  const parsedBody = updateCourseSchema.safeParse(body)
  if (!parsedBody.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid coordinates payload',
      data: parsedBody.error.flatten(),
    })
  }

  const db = useDb()
  const [updated] = await db
    .update(schema.golfCourses)
    .set({
      ...(parsedBody.data.name ? { name: parsedBody.data.name } : {}),
      centerLat: parsedBody.data.centerLat,
      centerLng: parsedBody.data.centerLng,
      updatedAt: new Date(),
    })
    .where(eq(schema.golfCourses.id, parsedParams.data.id))
    .returning()

  if (!updated) {
    throw createError({ statusCode: 404, statusMessage: 'Golf course not found' })
  }

  return { course: updated }
})
