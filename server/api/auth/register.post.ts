import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../db'
import { hashPassword, setSessionCookie } from '../../utils/auth'

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
  preferredLang: z.enum(['vi', 'ja', 'en']).default('vi'),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = registerSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid email or password (minimum 6 characters)',
      data: parsed.error.flatten(),
    })
  }

  const email = parsed.data.email.toLowerCase()
  const db = useDb()

  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1)

  if (existing) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Email is already registered',
    })
  }

  const now = new Date()
  const [created] = await db
    .insert(schema.users)
    .values({
      email,
      passwordHash: hashPassword(parsed.data.password),
      preferredLang: parsed.data.preferredLang,
      createdAt: now,
      updatedAt: now,
    })
    .returning({
      id: schema.users.id,
      email: schema.users.email,
      preferredLang: schema.users.preferredLang,
      createdAt: schema.users.createdAt,
    })

  if (!created) {
    throw createError({ statusCode: 500, statusMessage: 'Failed to create account' })
  }

  setSessionCookie(event, created.id)

  return {
    user: {
      id: created.id,
      email: created.email,
      preferredLang: created.preferredLang,
      createdAt: created.createdAt.toISOString(),
    },
  }
})
