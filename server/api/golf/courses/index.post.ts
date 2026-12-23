import { z } from 'zod'
import { useDb, schema } from '../../../db'

const createCourseSchema = z.object({
  name: z.string().trim().min(2).max(255),
  nameEn: z.string().trim().max(255).optional().nullable(),
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = createCourseSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid course payload',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const [course] = await db
    .insert(schema.golfCourses)
    .values({
      name: parsed.data.name,
      nameEn: parsed.data.nameEn ?? null,
      country: 'VN',
      centerLat: parsed.data.centerLat,
      centerLng: parsed.data.centerLng,
      status: 'boundary_only',
      holesCount: 0,
      greensCount: 0,
      bunkersCount: 0,
    })
    .returning()

  return { course }
})
