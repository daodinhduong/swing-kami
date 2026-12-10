import { describe, expect, it } from 'vitest'
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from '../../server/utils/auth'

describe('Auth crypto & session tokens', () => {
  it('hashes passwords with unique salts and verifies correctly', () => {
    const h1 = hashPassword('swing123')
    const h2 = hashPassword('swing123')

    expect(h1).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/)
    expect(h1).not.toBe(h2)
    expect(verifyPassword('swing123', h1)).toBe(true)
    expect(verifyPassword('swing123', h2)).toBe(true)
    expect(verifyPassword('wrong-pw', h1)).toBe(false)
    expect(verifyPassword('swing123', 'invalid-format')).toBe(false)
  })

  it('signs and verifies HMAC session tokens and rejects tampered or expired tokens', () => {
    const secret = 'test-secret-key-32-chars-minimum'
    const token = signSessionToken('user-uuid-123', secret, 3600)

    const payload = verifySessionToken(token, secret)
    expect(payload?.uid).toBe('user-uuid-123')

    // Wrong secret
    expect(verifySessionToken(token, 'other-secret')).toBeNull()

    // Tampered payload
    const [enc, sig] = token.split('.')
    const tampered = `${enc}x.${sig}`
    expect(verifySessionToken(tampered, secret)).toBeNull()

    // Expired token
    const expired = signSessionToken('user-uuid-123', secret, -10)
    expect(verifySessionToken(expired, secret)).toBeNull()
  })
})
