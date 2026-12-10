import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { useDb, schema } from '../db'

export const SESSION_COOKIE_NAME = 'swing_kami_session'
const SESSION_TTL_SEC = 60 * 60 * 24 * 30 // 30 days
const SCRYPT_KEY_LEN = 64

export interface AuthUserDto {
  id: string
  email: string
  preferredLang: 'vi' | 'ja' | 'en'
  createdAt: string
}

interface SessionPayload {
  uid: string
  exp: number
}

/**
 * Hashes a plaintext password using Node's built-in scrypt with a 16-byte random salt.
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, SCRYPT_KEY_LEN).toString('hex')
  return `scrypt$${salt}$${derived}`
}

/**
 * Constant-time password verification against a stored scrypt hash.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, expectedHex] = parts
  if (!salt || !expectedHex) return false

  try {
    const derived = scryptSync(password, salt, SCRYPT_KEY_LEN)
    const expected = Buffer.from(expectedHex, 'hex')
    if (derived.length !== expected.length) return false
    return timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

/**
 * Signs a compact stateless session token with HMAC-SHA256.
 */
export function signSessionToken(userId: string, secret: string, ttlSec = SESSION_TTL_SEC): string {
  const payload: SessionPayload = {
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  }
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

/**
 * Verifies a signed session token and returns its payload if valid and unexpired.
 */
export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  const dotIdx = token.indexOf('.')
  if (dotIdx <= 0 || dotIdx >= token.length - 1) return null

  const encoded = token.slice(0, dotIdx)
  const providedSig = token.slice(dotIdx + 1)
  const expectedSig = createHmac('sha256', secret).update(encoded).digest('base64url')

  const a = Buffer.from(providedSig)
  const b = Buffer.from(expectedSig)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload
    if (!parsed?.uid || typeof parsed.exp !== 'number') return null
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null
    return parsed
  } catch {
    return null
  }
}

function getAuthSecret(): string {
  const config = useRuntimeConfig()
  return (config.authSecret as string) || process.env.AUTH_SECRET || 'swingkami-local-dev-auth-secret-change-in-prod'
}

export function setSessionCookie(event: H3Event, userId: string): void {
  const token = signSessionToken(userId, getAuthSecret())
  const reqProto = getHeader(event, 'x-forwarded-proto')
  const isHttps = reqProto === 'https' || event.node.req.socket?.['encrypted' as keyof typeof event.node.req.socket] === true

  setCookie(event, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttps),
    path: '/',
    maxAge: SESSION_TTL_SEC,
  })
}

export function clearSessionCookie(event: H3Event): void {
  deleteCookie(event, SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  })
}

/**
 * Resolves the currently signed-in user from the HttpOnly session cookie, or null if guest.
 */
export async function getAuthUser(event: H3Event): Promise<AuthUserDto | null> {
  const token = getCookie(event, SESSION_COOKIE_NAME)
  if (!token) return null

  const payload = verifySessionToken(token, getAuthSecret())
  if (!payload) return null

  const db = useDb()
  const [user] = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      preferredLang: schema.users.preferredLang,
      createdAt: schema.users.createdAt,
    })
    .from(schema.users)
    .where(eq(schema.users.id, payload.uid))
    .limit(1)

  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    preferredLang: user.preferredLang,
    createdAt: user.createdAt.toISOString(),
  }
}

/**
 * Requires an authenticated user or throws HTTP 401.
 */
export async function requireAuthUser(event: H3Event): Promise<AuthUserDto> {
  const user = await getAuthUser(event)
  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized. Please log in.',
    })
  }
  return user
}
