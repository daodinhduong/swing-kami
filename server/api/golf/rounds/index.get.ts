import { desc, eq } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { requireAuthUser } from '../../../utils/auth'

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const db = useDb()

  const rows = await db
    .select({
      id: schema.golfRounds.id,
      courseId: schema.golfRounds.courseId,
      courseName: schema.golfCourses.name,
      status: schema.golfRounds.status,
      totalStrokes: schema.golfRounds.totalStrokes,
      totalPar: schema.golfRounds.totalPar,
      startedAt: schema.golfRounds.startedAt,
      completedAt: schema.golfRounds.completedAt,
    })
    .from(schema.golfRounds)
    .innerJoin(schema.golfCourses, eq(schema.golfRounds.courseId, schema.golfCourses.id))
    .where(eq(schema.golfRounds.userId, user.id))
    .orderBy(desc(schema.golfRounds.startedAt))
    .limit(50)

  return { rounds: rows }
})
