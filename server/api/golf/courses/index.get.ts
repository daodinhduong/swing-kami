import { desc, eq, ilike, inArray, or, and } from 'drizzle-orm'
import { useDb, schema } from '../../../db'
import { haversineMeters } from '../../../../shared/engine/golf-gps'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  const status = typeof query.status === 'string' ? query.status.trim() : ''
  const playableOnly = query.playable === 'true' || query.playable === '1'
  const lat = query.lat !== undefined ? Number(query.lat) : NaN
  const lng = query.lng !== undefined ? Number(query.lng) : NaN
  const hasUserPos = Number.isFinite(lat) && Number.isFinite(lng)

  const db = useDb()
  const conditions = []

  if (q.length > 0) {
    conditions.push(
      or(
        ilike(schema.golfCourses.name, `%${q}%`),
        ilike(schema.golfCourses.nameEn, `%${q}%`),
      ),
    )
  }

  if (playableOnly) {
    conditions.push(inArray(schema.golfCourses.status, ['complete', 'verified']))
  } else if (status && ['complete', 'partial', 'boundary_only', 'verified'].includes(status)) {
    conditions.push(
      eq(
        schema.golfCourses.status,
        status as 'complete' | 'partial' | 'boundary_only' | 'verified',
      ),
    )
  }

  const rows = await db
    .select()
    .from(schema.golfCourses)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.golfCourses.holesCount), schema.golfCourses.name)

  const enriched = rows.map((c) => {
    const distanceKm = hasUserPos
      ? Number((haversineMeters({ lat, lng }, { lat: c.centerLat, lng: c.centerLng }) / 1000).toFixed(2))
      : null
    return {
      ...c,
      distanceKm,
    }
  })

  if (hasUserPos) {
    enriched.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity))
  }

  return { courses: enriched }
})
