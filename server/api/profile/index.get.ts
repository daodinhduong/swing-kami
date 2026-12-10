import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../db'
import { requireAuthUser } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)

  const db = useDb()
  const [profile] = await db
    .select()
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.userId, user.id))
    .limit(1)

  return { profile: profile ?? null }
})
