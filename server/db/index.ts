import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

let _client: ReturnType<typeof postgres> | null = null
let _db: ReturnType<typeof drizzle<typeof schema>> | null = null

export function useDb() {
  if (_db) {
    return _db
  }

  const config = useRuntimeConfig()
  const databaseUrl = config.databaseUrl || process.env.DATABASE_URL

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured')
  }

  const isPooled = databaseUrl.includes('-pooler.') || databaseUrl.includes('pgbouncer=true')
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)

  _client = postgres(databaseUrl, {
    max: isServerless ? 5 : 10,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: !isPooled,
  })

  _db = drizzle(_client, { schema })
  return _db
}

export { schema }
