/**
 * Seed Vietnam golf courses & holes from scripts/output/osm-golf-vn.json into Postgres (Neon).
 * Idempotent: safe to re-run (upserts courses by osm_id and replaces OSM-imported holes).
 *
 * Usage:
 *   npx tsx scripts/seed-osm-golf-vn.ts
 */

import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../server/db/schema'

interface OsmPoint {
  lat: number
  lng: number
}

interface OsmCourseRecord {
  osmId: string
  name: string
  nameEn: string | null
  website: string | null
  center: OsmPoint
  bounds: {
    minLat: number
    maxLat: number
    minLng: number
    maxLng: number
  }
  status: 'complete' | 'partial' | 'boundary_only'
  stats: {
    holesCount: number
    greensCount: number
    bunkersCount: number
  }
  holes: Array<{
    osmId: string
    holeNumber: number | null
    par: number | null
    handicap: number | null
    teePoint: OsmPoint | null
    greenPoint: OsmPoint | null
    line: OsmPoint[]
    matchedGreen: {
      osmId: string
      center: OsmPoint
      polygon: OsmPoint[]
    } | null
  }>
}

interface OsmFile {
  courses: OsmCourseRecord[]
}

function isLikelyForeignSpillover(c: OsmCourseRecord): boolean {
  // Filter out Chinese-character spillover from Hainan/Guangxi in northern bbox
  if (/[\u4e00-\u9fff]/.test(c.name)) return true
  return false
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is missing in .env')
  }

  const inputPath = resolve(process.cwd(), 'scripts/output/osm-golf-vn.json')
  const raw = await readFile(inputPath, 'utf-8')
  const parsed = JSON.parse(raw) as OsmFile

  const vnCourses = parsed.courses.filter((c) => !isLikelyForeignSpillover(c))
  console.log(`Loaded ${vnCourses.length} Vietnam golf courses from ${inputPath}`)

  const isPooled = databaseUrl.includes('-pooler.') || databaseUrl.includes('pgbouncer=true')
  const client = postgres(databaseUrl, { max: 5, prepare: !isPooled })
  const db = drizzle(client, { schema })

  let insertedCourses = 0
  let totalHolesInserted = 0

  try {
    for (const c of vnCourses) {
      const [upserted] = await db
        .insert(schema.golfCourses)
        .values({
          osmId: c.osmId,
          name: c.name.slice(0, 255),
          nameEn: c.nameEn ? c.nameEn.slice(0, 255) : null,
          country: 'VN',
          website: c.website ? c.website.slice(0, 512) : null,
          centerLat: c.center.lat,
          centerLng: c.center.lng,
          bounds: c.bounds,
          status: c.status,
          holesCount: c.stats.holesCount,
          greensCount: c.stats.greensCount,
          bunkersCount: c.stats.bunkersCount,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.golfCourses.osmId,
          set: {
            name: c.name.slice(0, 255),
            nameEn: c.nameEn ? c.nameEn.slice(0, 255) : null,
            website: c.website ? c.website.slice(0, 512) : null,
            centerLat: c.center.lat,
            centerLng: c.center.lng,
            bounds: c.bounds,
            status: c.status,
            holesCount: c.stats.holesCount,
            greensCount: c.stats.greensCount,
            bunkersCount: c.stats.bunkersCount,
            updatedAt: new Date(),
          },
        })
        .returning({ id: schema.golfCourses.id })

      if (!upserted) continue
      insertedCourses++

      // Replace holes for this course idempotently
      await db.delete(schema.golfHoles).where(eq(schema.golfHoles.courseId, upserted.id))

      if (c.holes.length > 0) {
        const holeValues = c.holes.map((h, idx) => ({
          courseId: upserted.id,
          osmId: h.osmId,
          holeNumber: h.holeNumber ?? idx + 1,
          par: h.par,
          handicap: h.handicap,
          teePoint: h.teePoint,
          greenCenter: h.matchedGreen?.center ?? h.greenPoint,
          greenPolygon: h.matchedGreen?.polygon ?? null,
          holeLine: h.line.length >= 2 ? h.line : null,
        }))
        await db.insert(schema.golfHoles).values(holeValues)
        totalHolesInserted += holeValues.length
      }
    }

    console.log(`Seed complete: ${insertedCourses} courses, ${totalHolesInserted} holes imported into Postgres.`)
  } finally {
    await client.end()
  }
}

main().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
