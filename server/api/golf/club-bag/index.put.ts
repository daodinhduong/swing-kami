import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../../db'
import { requireAuthUser } from '../../../utils/auth'

const clubTypeValues = [
  'driver',
  'wood_3',
  'wood_5',
  'hybrid',
  'iron_4',
  'iron_5',
  'iron_6',
  'iron_7',
  'iron_8',
  'iron_9',
  'pw',
  'sw',
  'lw',
] as const

const clubBagSchema = z.object({
  clubs: z
    .array(
      z.object({
        clubType: z.enum(clubTypeValues),
        carryYards: z.number().int().min(20).max(380),
      }),
    )
    .min(1)
    .max(13),
})

export default defineEventHandler(async (event) => {
  const user = await requireAuthUser(event)
  const body = await readBody(event)
  const parsed = clubBagSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid club bag payload',
      data: parsed.error.flatten(),
    })
  }

  const db = useDb()
  const now = new Date()

  for (const item of parsed.data.clubs) {
    await db
      .insert(schema.playerClubDistances)
      .values({
        userId: user.id,
        clubType: item.clubType,
        carryYards: item.carryYards,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.playerClubDistances.userId, schema.playerClubDistances.clubType],
        set: {
          carryYards: item.carryYards,
          updatedAt: now,
        },
      })
  }

  const clubs = await db
    .select()
    .from(schema.playerClubDistances)
    .where(eq(schema.playerClubDistances.userId, user.id))

  return { clubs }
})
