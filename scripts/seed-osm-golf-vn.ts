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
  // Filter out Chinese/Khmer/Lao character names or known Cambodia/Laos spillover from regional bboxes
  if (/[\u4e00-\u9fff\u1780-\u17ff\u0e80-\u0eff]/.test(c.name)) return true
  if (/cambodia|phnom|hun sen|vattanac|sihanouk|angkor|vientiane/i.test(`${c.name} ${c.nameEn ?? ''}`)) {
    return true
  }
  // Phnom Penh / Sihanoukville box (excluding Phu Quoc island ~10.0-10.45, 103.8-104.1)
  const isPhuQuoc = c.center.lat >= 9.95 && c.center.lat <= 10.48 && c.center.lng >= 103.8 && c.center.lng <= 104.1
  if (!isPhuQuoc && c.center.lat >= 10.4 && c.center.lat <= 13.5 && c.center.lng < 105.2) {
    return true
  }
  return false
}

const MANUAL_VN_COURSES = [
  {
    name: 'Sân Golf Tam Đảo',
    nameEn: 'Tam Dao Golf Resort',
    centerLat: 21.4098,
    centerLng: 105.6267,
  },
]

async function main() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is missing in .env')
  }

  const cleanOnly = process.argv.includes('--clean-only')
  const inputPath = resolve(process.cwd(), 'scripts/output/osm-golf-vn.json')
  const raw = await readFile(inputPath, 'utf-8')
  const parsed = JSON.parse(raw) as OsmFile

  const foreignOsmIds = parsed.courses.filter(isLikelyForeignSpillover).map((c) => c.osmId)
  const vnCourses = parsed.courses.filter((c) => !isLikelyForeignSpillover(c))
  console.log(`Loaded ${vnCourses.length} Vietnam courses (${foreignOsmIds.length} foreign spillover filtered out)`)

  const isPooled = databaseUrl.includes('-pooler.') || databaseUrl.includes('pgbouncer=true')
  const client = postgres(databaseUrl, { max: 5, prepare: !isPooled })
  const db = drizzle(client, { schema })

  let insertedCourses = 0
  let totalHolesInserted = 0

  try {
    // 1. Remove any foreign spillover courses already in DB
    for (const osmId of foreignOsmIds) {
      const removed = await db
        .delete(schema.golfCourses)
        .where(eq(schema.golfCourses.osmId, osmId))
        .returning({ name: schema.golfCourses.name })
      if (removed.length > 0) {
        console.log(`Removed foreign course: ${removed[0]!.name}`)
      }
    }

    // 2. Ensure manual Vietnam courses missing from OSM exist
    for (const mc of MANUAL_VN_COURSES) {
      const existing = await db
        .select({ id: schema.golfCourses.id })
        .from(schema.golfCourses)
        .where(eq(schema.golfCourses.name, mc.name))
        .limit(1)
      if (existing.length === 0) {
        await db.insert(schema.golfCourses).values({
          name: mc.name,
          nameEn: mc.nameEn,
          country: 'VN',
          centerLat: mc.centerLat,
          centerLng: mc.centerLng,
          status: 'boundary_only',
          holesCount: 0,
          greensCount: 0,
          bunkersCount: 0,
        })
        console.log(`Added missing VN course: ${mc.name}`)
      } else {
        await db
          .update(schema.golfCourses)
          .set({ centerLat: mc.centerLat, centerLng: mc.centerLng, updatedAt: new Date() })
          .where(eq(schema.golfCourses.id, existing[0]!.id))
        console.log(`Updated center coordinates for: ${mc.name}`)
      }
    }

    if (cleanOnly) {
      console.log('Clean & manual VN course sync complete.')
      return
    }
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
