import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { requireAuthUser } from '../../../utils/auth'

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const db = useDb()

  const clubs = await db
    .select()
    .from(schema.playerClubDistances)
    .where(eq(schema.playerClubDistances.userId, user.id))

  return { clubs }
})
