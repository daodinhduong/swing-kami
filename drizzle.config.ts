import 'dotenv/config'
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './server/db/schema.ts',
  out: './server/db/migrations',
  dbCredentials: {
    url: process.env.DATABASE_URL || 'postgresql://swingkami:swingkami_dev_pw@localhost:5432/swingkami',
  },
  verbose: true,
  strict: true,
})
