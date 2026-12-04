import { eq } from 'drizzle-orm'
import { useDb, schema } from '../../db'
import { playerProfileSchema } from '../../utils/validation'

export default defineEventHandler(async (event) => {
  const deviceId = getHeader(event, 'x-device-id')?.trim()
  if (!deviceId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing x-device-id header' })
  }

  const body = await readBody(event)
  const parsed = playerProfileSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid profile data',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const now = new Date()

  const [existing] = await db
    .select()
    .from(schema.playerProfiles)
    .where(eq(schema.playerProfiles.deviceId, deviceId))
    .limit(1)

  if (existing) {
    const [updated] = await db
      .update(schema.playerProfiles)
      .set({ ...parsed.data, updatedAt: now })
      .where(eq(schema.playerProfiles.id, existing.id))
      .returning()

    return { profile: updated }
  }

  const [created] = await db
    .insert(schema.playerProfiles)
    .values({
      deviceId,
      ...parsed.data,
      createdAt: now,
      updatedAt: now,
    })
    .returning()

  return { profile: created }
})
