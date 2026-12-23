import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../../db'

const paramsSchema = z.object({
  id: z.string().uuid(),
})

const pointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
})

const holeInputSchema = z.object({
  holeNumber: z.number().int().min(1).max(54),
  par: z.number().int().min(3).max(6).nullable().optional(),
  handicap: z.number().int().min(1).max(18).nullable().optional(),
  teePoint: pointSchema.nullable().optional(),
  greenCenter: pointSchema.nullable().optional(),
  greenPolygon: z.array(pointSchema).nullable().optional(),
  holeLine: z.array(pointSchema).nullable().optional(),
})

const bodySchema = z.object({
  holes: z.array(holeInputSchema).max(54),
  markVerified: z.boolean().optional(),
})

export default defineEventHandler(async (event) => {
  const parsedParams = paramsSchema.safeParse({ id: getRouterParam(event, 'id') })
  if (!parsedParams.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid course ID' })
  }

  const body = await readBody(event)
  const parsedBody = bodySchema.safeParse(body)
  if (!parsedBody.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid holes payload',
      data: parsedBody.error.flatten(),
    })
  }

  const db = useDb()
  const [course] = await db
    .select()
    .from(schema.golfCourses)
    .where(eq(schema.golfCourses.id, parsedParams.data.id))
    .limit(1)

  if (!course) {
    throw createError({ statusCode: 404, statusMessage: 'Golf course not found' })
  }

  const now = new Date()
  const { holes, markVerified } = parsedBody.data

  await db.delete(schema.golfHoles).where(eq(schema.golfHoles.courseId, course.id))

  if (holes.length > 0) {
    await db.insert(schema.golfHoles).values(
      holes.map((h) => ({
        courseId: course.id,
        holeNumber: h.holeNumber,
        par: h.par ?? null,
        handicap: h.handicap ?? null,
        teePoint: h.teePoint ?? null,
        greenCenter: h.greenCenter ?? null,
        greenPolygon: h.greenPolygon && h.greenPolygon.length >= 3 ? h.greenPolygon : null,
        holeLine:
          h.holeLine && h.holeLine.length >= 2
            ? h.holeLine
            : h.teePoint && h.greenCenter
              ? [h.teePoint, h.greenCenter]
              : null,
        updatedAt: now,
      })),
    )
  }

  const greensCount = holes.filter((h) => h.greenCenter !== null && h.greenCenter !== undefined).length
  const nextStatus: 'verified' | 'complete' | 'partial' | 'boundary_only' = markVerified
    ? 'verified'
    : holes.length >= 9 && greensCount >= 9
      ? 'complete'
      : holes.length > 0 || greensCount > 0
        ? 'partial'
        : 'boundary_only'

  const [updatedCourse] = await db
    .update(schema.golfCourses)
    .set({
      holesCount: holes.length,
      greensCount,
      status: nextStatus,
      updatedAt: now,
    })
    .where(eq(schema.golfCourses.id, course.id))
    .returning()

  const savedHoles = await db
    .select()
    .from(schema.golfHoles)
    .where(eq(schema.golfHoles.courseId, course.id))
    .orderBy(asc(schema.golfHoles.holeNumber))

  return { course: updatedCourse, holes: savedHoles }
})
