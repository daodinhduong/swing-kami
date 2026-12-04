import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../db'

export default defineEventHandler(async (event) => {
  const deviceId = getHeader(event, 'x-device-id')?.trim()
  if (!deviceId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing x-device-id header' })
  }

  const db = useDb()
  const [profile] = await db
    .select()
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.deviceId, deviceId))
    .limit(1)

  return { profile: profile ?? null }
})
