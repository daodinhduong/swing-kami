import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb, schema } from '../../db'
import { setSessionCookie, verifyPassword } from '../../utils/auth'

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const parsed = loginSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Please enter a valid email and password',
    })
  }

  const email = parsed.data.email.toLowerCase()
  const db = useDb()

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1)

  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Invalid email or password',
    })
  }

  setSessionCookie(event, user.id)

  return {
    user: {
      id: user.id,
      email: user.email,
      preferredLang: user.preferredLang,
      createdAt: user.createdAt.toISOString(),
    },
  }
})
