/**
 * Fetch and normalize Vietnam golf course data from OpenStreetMap (Overpass API).
 * 100% free, no API key required.
 *
 * Usage:
 *   npx tsx scripts/fetch-osm-golf-vn.ts
 *
 * Output:
 *   scripts/output/osm-golf-vn.json
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

interface LatLng {
  lat: number
  lng: number
}

interface BBox {
  minLat: number
  maxLat: number
  minLng: number
  maxLng: number
}

interface OverpassGeomPoint {
  lat: number
  lon: number
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  bounds?: {
    minlat: number
    minlon: number
    maxlat: number
    maxlon: number
  }
  geometry?: OverpassGeomPoint[]
  members?: Array<{
    type: string
    ref: number
    role: string
    geometry?: OverpassGeomPoint[]
  }>
  tags?: Record<string, string>
}

interface NormalizedGreen {
  osmId: string
  center: LatLng
  polygon: LatLng[]
}

interface NormalizedHole {
  osmId: string
  holeNumber: number | null
  ref: string | null
  par: number | null
  handicap: number | null
  teePoint: LatLng | null
  greenPoint: LatLng | null
  line: LatLng[]
  matchedGreen: NormalizedGreen | null
}

interface NormalizedCourse {
  osmId: string
  name: string
  nameEn: string | null
  website: string | null
  center: LatLng
  bounds: BBox
  status: 'complete' | 'partial' | 'boundary_only'
  stats: {
    holesCount: number
    holesWithPar: number
    greensCount: number
    holesMatchedGreen: number
    teesCount: number
    bunkersCount: number
    waterHazardsCount: number
  }
  holes: NormalizedHole[]
  unmatchedGreens: NormalizedGreen[]
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

// 3 regional bounding boxes covering Vietnam tightly (avoids slow Overpass `area` polygon lookup)
const VIETNAM_REGIONS: Array<{ name: string; bbox: string }> = [
  { name: 'North VN', bbox: '20.0,102.14,23.40,108.20' },
  { name: 'Central VN', bbox: '11.5,105.50,20.0,109.50' },
  { name: 'South VN', bbox: '8.18,103.40,11.5,108.50' },
]

function buildCoursesQuery(bbox: string): string {
  return `
[out:json][timeout:30];
(
  node["leisure"="golf_course"](${bbox});
  way["leisure"="golf_course"](${bbox});
  relation["leisure"="golf_course"](${bbox});
);
out body geom;
`.trim()
}

function buildFeaturesQuery(bboxes: BBox[]): string {
  const pad = 0.002
  const lines: string[] = []
  for (const b of bboxes) {
    const s = (b.minLat - pad).toFixed(5)
    const w = (b.minLng - pad).toFixed(5)
    const n = (b.maxLat + pad).toFixed(5)
    const e = (b.maxLng + pad).toFixed(5)
    lines.push(`  way["golf"~"^(hole|green|tee|bunker|water_hazard)$"](${s},${w},${n},${e});`)
    lines.push(`  node["golf"~"^(hole|green|tee|pin)$"](${s},${w},${n},${e});`)
  }
  return `[out:json][timeout:45];\n(\n${lines.join('\n')}\n);\nout body geom;`
}

function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

function extractPoints(el: OverpassElement): LatLng[] {
  if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
    return [{ lat: el.lat, lng: el.lon }]
  }
  if (el.geometry && el.geometry.length > 0) {
    return el.geometry.map((p) => ({ lat: p.lat, lng: p.lon }))
  }
  if (el.members && el.members.length > 0) {
    const pts: LatLng[] = []
    for (const m of el.members) {
      if (m.geometry) {
        for (const p of m.geometry) {
          pts.push({ lat: p.lat, lng: p.lon })
        }
      }
    }
    return pts
  }
  return []
}

function computeCentroid(points: LatLng[]): LatLng {
  let sumLat = 0
  let sumLng = 0
  for (const p of points) {
    sumLat += p.lat
    sumLng += p.lng
  }
  return {
    lat: Number((sumLat / points.length).toFixed(6)),
    lng: Number((sumLng / points.length).toFixed(6)),
  }
}

function computeBounds(points: LatLng[], fallbackBounds?: OverpassElement['bounds']): BBox {
  if (fallbackBounds) {
    return {
      minLat: fallbackBounds.minlat,
      maxLat: fallbackBounds.maxlat,
      minLng: fallbackBounds.minlon,
      maxLng: fallbackBounds.maxlon,
    }
  }
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat
    if (p.lat > maxLat) maxLat = p.lat
    if (p.lng < minLng) minLng = p.lng
    if (p.lng > maxLng) maxLng = p.lng
  }
  return { minLat, maxLat, minLng, maxLng }
}

function isInsidePaddedBBox(point: LatLng, bbox: BBox, padDeg = 0.004): boolean {
  return (
    point.lat >= bbox.minLat - padDeg &&
    point.lat <= bbox.maxLat + padDeg &&
    point.lng >= bbox.minLng - padDeg &&
    point.lng <= bbox.maxLng + padDeg
  )
}

function parseIntOrNull(value?: string): number | null {
  if (!value) return null
  const match = value.match(/\d+/)
  if (!match) return null
  const n = Number.parseInt(match[0], 10)
  return Number.isFinite(n) ? n : null
}

async function queryOverpass(query: string, label: string): Promise<OverpassElement[]> {
  let lastError: unknown = null

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'swing-kami-osm-golf-fetcher/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(55_000),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`)
      }

      const text = await response.text()
      if (!text.trim().startsWith('{')) {
        throw new Error(`Non-JSON response from ${endpoint}: ${text.slice(0, 120)}`)
      }

      const json = JSON.parse(text) as { elements?: OverpassElement[] }
      if (!json.elements) {
        throw new Error('Missing elements array in Overpass response')
      }

      return json.elements
    } catch (err) {
      lastError = err
      console.warn(`[${label}] Failed on ${endpoint}:`, err instanceof Error ? err.message : err)
    }
  }

  throw new Error(`[${label}] All Overpass endpoints failed. Last error: ${String(lastError)}`)
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

async function main() {
  console.log('Step 1/2: Fetching all golf course boundaries in Vietnam (3 regional bboxes)...')
  const courseElMap = new Map<string, OverpassElement>()
  for (const region of VIETNAM_REGIONS) {
    console.log(`  Fetching ${region.name} (${region.bbox})...`)
    const els = await queryOverpass(buildCoursesQuery(region.bbox), region.name)
    for (const el of els) {
      courseElMap.set(`${el.type}/${el.id}`, el)
    }
    await sleep(1000)
  }
  const courseElements = Array.from(courseElMap.values())
  console.log(`Found ${courseElements.length} golf_course objects.`)

  const courses: NormalizedCourse[] = []

  for (const el of courseElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const bounds = computeBounds(pts, el.bounds)
    const center = computeCentroid(pts)
    const tags = el.tags ?? {}
    const name = tags.name || tags['name:vi'] || tags['name:en'] || `Unnamed Golf Course (${el.type}/${el.id})`

    courses.push({
      osmId: `${el.type}/${el.id}`,
      name,
      nameEn: tags['name:en'] ?? null,
      website: tags.website ?? tags['contact:website'] ?? null,
      center,
      bounds,
      status: 'boundary_only',
      stats: {
        holesCount: 0,
        holesWithPar: 0,
        greensCount: 0,
        holesMatchedGreen: 0,
        teesCount: 0,
        bunkersCount: 0,
        waterHazardsCount: 0,
      },
      holes: [],
      unmatchedGreens: [],
    })
  }

  console.log('Step 2/2: Fetching holes, greens, tees, bunkers inside course bounding boxes...')
  const featureMap = new Map<string, OverpassElement>()
  const batchSize = 20
  for (let i = 0; i < courses.length; i += batchSize) {
    const batch = courses.slice(i, i + batchSize)
    const batchIdx = Math.floor(i / batchSize) + 1
    const totalBatches = Math.ceil(courses.length / batchSize)
    console.log(`  Batch ${batchIdx}/${totalBatches} (${batch.length} courses)...`)
    const batchElements = await queryOverpass(
      buildFeaturesQuery(batch.map((c) => c.bounds)),
      `batch-${batchIdx}`,
    )
    for (const el of batchElements) {
      featureMap.set(`${el.type}/${el.id}`, el)
    }
    if (i + batchSize < courses.length) {
      await sleep(1200)
    }
  }

  const featureElements = Array.from(featureMap.values())
  const holeElements = featureElements.filter((e) => e.tags?.golf === 'hole')
  const greenElements = featureElements.filter((e) => e.tags?.golf === 'green')
  const teeElements = featureElements.filter((e) => e.tags?.golf === 'tee')
  const bunkerElements = featureElements.filter((e) => e.tags?.golf === 'bunker')
  const waterElements = featureElements.filter((e) => e.tags?.golf === 'water_hazard')

  console.log(
    `Raw OSM counts -> courses: ${courses.length}, holes: ${holeElements.length}, greens: ${greenElements.length}, tees: ${teeElements.length}, bunkers: ${bunkerElements.length}, water_hazards: ${waterElements.length}`,
  )

  function findCourseForPoint(pt: LatLng): NormalizedCourse | null {
    let best: NormalizedCourse | null = null
    let bestDist = Infinity
    for (const c of courses) {
      if (!isInsidePaddedBBox(pt, c.bounds)) continue
      const d = haversineMeters(pt, c.center)
      if (d < bestDist) {
        bestDist = d
        best = c
      }
    }
    return best
  }

  const courseGreensMap = new Map<string, NormalizedGreen[]>()
  for (const el of greenElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const center = computeCentroid(pts)
    const course = findCourseForPoint(center)
    if (!course) continue

    const list = courseGreensMap.get(course.osmId) ?? []
    list.push({
      osmId: `${el.type}/${el.id}`,
      center,
      polygon: pts,
    })
    courseGreensMap.set(course.osmId, list)
  }

  for (const el of holeElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const center = computeCentroid(pts)
    const course = findCourseForPoint(center)
    if (!course) continue

    const tags = el.tags ?? {}
    const teePoint = pts[0] ?? null
    const greenPoint = pts.length > 1 ? pts[pts.length - 1] : null

    course.holes.push({
      osmId: `${el.type}/${el.id}`,
      holeNumber: parseIntOrNull(tags.ref),
      ref: tags.ref ?? null,
      par: parseIntOrNull(tags.par),
      handicap: parseIntOrNull(tags.handicap),
      teePoint,
      greenPoint,
      line: pts,
      matchedGreen: null,
    })
  }

  for (const el of teeElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const course = findCourseForPoint(computeCentroid(pts))
    if (course) course.stats.teesCount++
  }

  for (const el of bunkerElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const course = findCourseForPoint(computeCentroid(pts))
    if (course) course.stats.bunkersCount++
  }

  for (const el of waterElements) {
    const pts = extractPoints(el)
    if (pts.length === 0) continue
    const course = findCourseForPoint(computeCentroid(pts))
    if (course) course.stats.waterHazardsCount++
  }

  // Match holes with nearest green polygon & compute final stats
  for (const course of courses) {
    const greens = courseGreensMap.get(course.osmId) ?? []
    const usedGreenIds = new Set<string>()

    course.holes.sort((a, b) => (a.holeNumber ?? 999) - (b.holeNumber ?? 999))

    for (const hole of course.holes) {
      if (!hole.greenPoint) continue
      let nearestGreen: NormalizedGreen | null = null
      let nearestDist = Infinity
      for (const g of greens) {
        const d = haversineMeters(hole.greenPoint, g.center)
        if (d < nearestDist) {
          nearestDist = d
          nearestGreen = g
        }
      }
      if (nearestGreen && nearestDist <= 100) {
        hole.matchedGreen = nearestGreen
        usedGreenIds.add(nearestGreen.osmId)
      }
    }

    course.unmatchedGreens = greens.filter((g) => !usedGreenIds.has(g.osmId))

    course.stats.holesCount = course.holes.length
    course.stats.holesWithPar = course.holes.filter((h) => h.par !== null).length
    course.stats.greensCount = greens.length
    course.stats.holesMatchedGreen = course.holes.filter((h) => h.matchedGreen !== null).length

    if (course.stats.holesCount >= 9 && course.stats.greensCount >= 9) {
      course.status = 'complete'
    } else if (course.stats.holesCount > 0 || course.stats.greensCount > 0) {
      course.status = 'partial'
    } else {
      course.status = 'boundary_only'
    }
  }

  courses.sort((a, b) => {
    const scoreA = a.stats.holesCount * 10 + a.stats.greensCount
    const scoreB = b.stats.holesCount * 10 + b.stats.greensCount
    return scoreB - scoreA
  })

  const summary = {
    fetchedAt: new Date().toISOString(),
    source: 'OpenStreetMap (Overpass API) — © OpenStreetMap contributors (ODbL)',
    totalCourses: courses.length,
    completeCourses: courses.filter((c) => c.status === 'complete').length,
    partialCourses: courses.filter((c) => c.status === 'partial').length,
    boundaryOnlyCourses: courses.filter((c) => c.status === 'boundary_only').length,
  }

  const outPath = resolve(process.cwd(), 'scripts/output/osm-golf-vn.json')
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, JSON.stringify({ summary, courses }, null, 2), 'utf-8')

  console.log('\n=== SUMMARY: VIETNAM GOLF COURSES ON OSM ===')
  console.log(`Total courses found : ${summary.totalCourses}`)
  console.log(`Complete (>=9h & 9g): ${summary.completeCourses}`)
  console.log(`Partial (some data) : ${summary.partialCourses}`)
  console.log(`Boundary only       : ${summary.boundaryOnlyCourses}`)

  console.log('\n=== TOP 20 COURSES WITH DETAILED DATA ===')
  for (const c of courses.slice(0, 20)) {
    console.log(
      `- [${c.status.padEnd(13)}] ${c.name} | holes: ${c.stats.holesCount} (par: ${c.stats.holesWithPar}), greens: ${c.stats.greensCount}, matched: ${c.stats.holesMatchedGreen}, bunkers: ${c.stats.bunkersCount}`,
    )
  }

  console.log(`\nSaved full JSON to: ${outPath}`)
}

main().catch((err) => {
  console.error('Error:', err)
  process.exit(1)
})
