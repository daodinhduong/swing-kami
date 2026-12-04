import { sql } from 'drizzle-orm'
import { useDb } from '../db'
import { checkStorageHealth } from '../utils/storage'

export default defineEventHandler(async () => {
  const result = {
    status: 'ok' as 'ok' | 'degraded',
    timestamp: new Date().toISOString(),
    services: {
      postgres: { status: 'unknown' as 'ok' | 'error' | 'unknown', error: undefined as string | undefined },
      storage: { status: 'unknown' as 'ok' | 'error' | 'unknown', bucket: undefined as string | undefined, error: undefined as string | undefined },
    },
  }

  try {
    const db = useDb()
    await db.execute(sql`SELECT 1`)
    result.services.postgres.status = 'ok'
  } catch (err) {
    result.status = 'degraded'
    result.services.postgres.status = 'error'
    result.services.postgres.error = err instanceof Error ? err.message : String(err)
  }

  try {
    const storage = await checkStorageHealth()
    result.services.storage.status = storage.status
    result.services.storage.bucket = storage.bucket
  } catch (err) {
    result.status = 'degraded'
    result.services.storage.status = 'error'
    result.services.storage.error = err instanceof Error ? err.message : String(err)
  }

  return result
})
