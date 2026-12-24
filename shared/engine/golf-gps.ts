export interface LatLng {
  lat: number
  lng: number
}

export interface GreenDistances {
  frontMeters: number
  centerMeters: number
  backMeters: number
  frontPoint: LatLng
  centerPoint: LatLng
  backPoint: LatLng
}

export interface ClubSuggestion {
  club: string
  rangeYards: string
  note: string
}

const EARTH_RADIUS_M = 6371000
const METERS_TO_YARDS = 1.0936133

export function normalizeViSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim()
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function metersToYards(meters: number): number {
  return meters * METERS_TO_YARDS
}

/**
 * Compute initial compass bearing (0..360 deg, 0=North, 90=East) from point A to point B.
 */
export function computeBearingDegrees(from: LatLng, to: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI
  const lat1 = toRad(from.lat)
  const lat2 = toRad(to.lat)
  const dLng = toRad(to.lng - from.lng)
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

export function formatDistance(meters: number, unit: 'yards' | 'meters'): number {
  return Math.round(unit === 'yards' ? metersToYards(meters) : meters)
}

/**
 * Project LatLng to local flat tangent plane (meters) centered at origin.
 */
function toLocalXY(p: LatLng, origin: LatLng): { x: number; y: number } {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180)
  const x = ((p.lng - origin.lng) * Math.PI / 180) * EARTH_RADIUS_M * cosLat
  const y = ((p.lat - origin.lat) * Math.PI / 180) * EARTH_RADIUS_M
  return { x, y }
}

function fromLocalXY(xy: { x: number; y: number }, origin: LatLng): LatLng {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180)
  const lat = origin.lat + (xy.y / EARTH_RADIUS_M) * (180 / Math.PI)
  const lng = origin.lng + (xy.x / (EARTH_RADIUS_M * cosLat)) * (180 / Math.PI)
  return { lat, lng }
}

/**
 * Compute dynamic Front / Center / Back distances from the player's position
 * by intersecting the ray (player -> greenCenter) with the green polygon boundary.
 */
export function computeGreenDistances(
  playerPos: LatLng,
  greenCenter: LatLng,
  greenPolygon?: LatLng[] | null,
): GreenDistances {
  const centerMeters = haversineMeters(playerPos, greenCenter)

  if (!greenPolygon || greenPolygon.length < 3) {
    return {
      frontMeters: centerMeters,
      centerMeters,
      backMeters: centerMeters,
      frontPoint: greenCenter,
      centerPoint: greenCenter,
      backPoint: greenCenter,
    }
  }

  // Project player and polygon into local meter coordinates centered at greenCenter
  const p = toLocalXY(playerPos, greenCenter)
  const distToCenter = Math.hypot(p.x, p.y)

  if (distToCenter < 0.5) {
    return {
      frontMeters: 0,
      centerMeters: 0,
      backMeters: 0,
      frontPoint: greenCenter,
      centerPoint: greenCenter,
      backPoint: greenCenter,
    }
  }

  // Unit direction vector from player -> greenCenter (0, 0)
  const dx = -p.x / distToCenter
  const dy = -p.y / distToCenter

  const polyXY = greenPolygon.map((pt) => toLocalXY(pt, greenCenter))
  const intersectionsT: number[] = []

  for (let i = 0; i < polyXY.length; i++) {
    const a = polyXY[i]!
    const b = polyXY[(i + 1) % polyXY.length]!

    // Ray: R(t) = P + t * D
    // Segment: S(u) = A + u * (B - A), u in [0, 1]
    const sx = b.x - a.x
    const sy = b.y - a.y
    const denom = dx * sy - dy * sx
    if (Math.abs(denom) < 1e-9) continue

    const qpx = a.x - p.x
    const qpy = a.y - p.y
    const t = (qpx * sy - qpy * sx) / denom
    const u = (qpx * dy - qpy * dx) / denom

    if (u >= -1e-6 && u <= 1 + 1e-6 && t >= 0) {
      intersectionsT.push(t)
    }
  }

  if (intersectionsT.length < 2) {
    // Fallback: project all polygon vertices onto the ray direction
    let minT = distToCenter
    let maxT = distToCenter
    for (const v of polyXY) {
      const proj = (v.x - p.x) * dx + (v.y - p.y) * dy
      if (proj < minT) minT = Math.max(0, proj)
      if (proj > maxT) maxT = Math.max(0, proj)
    }
    return {
      frontMeters: minT,
      centerMeters,
      backMeters: maxT,
      frontPoint: fromLocalXY({ x: p.x + dx * minT, y: p.y + dy * minT }, greenCenter),
      centerPoint: greenCenter,
      backPoint: fromLocalXY({ x: p.x + dx * maxT, y: p.y + dy * maxT }, greenCenter),
    }
  }

  intersectionsT.sort((a, b) => a - b)
  const frontMeters = intersectionsT[0]!
  const backMeters = intersectionsT[intersectionsT.length - 1]!

  return {
    frontMeters,
    centerMeters,
    backMeters,
    frontPoint: fromLocalXY({ x: p.x + dx * frontMeters, y: p.y + dy * frontMeters }, greenCenter),
    centerPoint: greenCenter,
    backPoint: fromLocalXY({ x: p.x + dx * backMeters, y: p.y + dy * backMeters }, greenCenter),
  }
}

export interface ClubDistanceEntry {
  clubType: string
  carryYards: number
}

export const CLUB_LABELS_VI: Record<string, string> = {
  driver: 'Driver (1W)',
  wood_3: 'Gậy Gỗ 3 (3W)',
  wood_5: 'Gậy Gỗ 5 (5W)',
  hybrid: 'Hybrid (H)',
  iron_4: 'Gậy Sắt 4 (4I)',
  iron_5: 'Gậy Sắt 5 (5I)',
  iron_6: 'Gậy Sắt 6 (6I)',
  iron_7: 'Gậy Sắt 7 (7I)',
  iron_8: 'Gậy Sắt 8 (8I)',
  iron_9: 'Gậy Sắt 9 (9I)',
  pw: 'Pitching Wedge (PW)',
  sw: 'Sand Wedge (SW)',
  lw: 'Lob Wedge (LW)',
}

export const DEFAULT_CLUB_BAG: ClubDistanceEntry[] = [
  { clubType: 'driver', carryYards: 220 },
  { clubType: 'wood_3', carryYards: 195 },
  { clubType: 'hybrid', carryYards: 175 },
  { clubType: 'iron_6', carryYards: 160 },
  { clubType: 'iron_7', carryYards: 150 },
  { clubType: 'iron_8', carryYards: 138 },
  { clubType: 'iron_9', carryYards: 125 },
  { clubType: 'pw', carryYards: 110 },
  { clubType: 'sw', carryYards: 85 },
  { clubType: 'lw', carryYards: 60 },
]

/**
 * Pick the best club from a player's personal club bag for a target distance (in yards).
 * Falls back to suggestClub() if bag is empty or distance is very short (putting/chipping).
 */
export function suggestClubFromBag(
  distanceYards: number,
  bag: ClubDistanceEntry[],
): ClubSuggestion {
  if (distanceYards < 12) {
    return { club: 'Putter (Gậy gạt)', rangeYards: '< 12 yds', note: 'Gạt bóng vào lỗ trên Green' }
  }
  if (distanceYards < 35) {
    return { club: 'Chip / Wedge nhẹ', rangeYards: '12–35 yds', note: 'Đưa bóng lăn lên vùng Green' }
  }
  if (!bag || bag.length === 0) {
    return suggestClub(distanceYards)
  }

  const sorted = [...bag].sort((a, b) => a.carryYards - b.carryYards)
  // Pick the shortest club whose carry >= distanceYards - 3, or the longest club in bag
  const picked = sorted.find((c) => c.carryYards >= distanceYards - 3) ?? sorted[sorted.length - 1]!
  const diff = Math.round(distanceYards - picked.carryYards)
  const diffNote =
    Math.abs(diff) <= 3
      ? 'Đúng tầm gậy cá nhân'
      : diff > 0
        ? `Xa hơn tầm gậy ~${diff} yds`
        : `Ngắn hơn tầm gậy ~${Math.abs(diff)} yds (đánh nhẹ tay)`

  return {
    club: CLUB_LABELS_VI[picked.clubType] ?? picked.clubType,
    rangeYards: `${picked.carryYards} yds`,
    note: diffNote,
  }
}

/**
 * Simple amateur golf club suggestion (in yards) so non-golfers immediately understand
 * how GPS distance translates to club selection on the course.
 */
export function suggestClub(distanceYards: number): ClubSuggestion {
  if (distanceYards >= 210) {
    return { club: 'Driver (1W)', rangeYards: '210+ yds', note: 'Gậy phát bóng xa nhất' }
  }
  if (distanceYards >= 185) {
    return { club: 'Gậy Gỗ 3 (3W)', rangeYards: '185–210 yds', note: 'Đánh xa trên fairway' }
  }
  if (distanceYards >= 168) {
    return { club: 'Hybrid 5 (5H)', rangeYards: '168–185 yds', note: 'Dễ đánh từ cỏ dài/fairway' }
  }
  if (distanceYards >= 155) {
    return { club: 'Gậy Sắt 6 (6I)', rangeYards: '155–168 yds', note: 'Cú đánh trung bình–xa' }
  }
  if (distanceYards >= 142) {
    return { club: 'Gậy Sắt 7 (7I)', rangeYards: '142–155 yds', note: 'Gậy phổ biến nhất, dễ kiểm soát' }
  }
  if (distanceYards >= 130) {
    return { club: 'Gậy Sắt 8 (8I)', rangeYards: '130–142 yds', note: 'Đánh tiếp cận vùng Green' }
  }
  if (distanceYards >= 115) {
    return { club: 'Gậy Sắt 9 (9I)', rangeYards: '115–130 yds', note: 'Bóng bay cao, ít lăn khi chạm Green' }
  }
  if (distanceYards >= 95) {
    return { club: 'Pitching Wedge (PW)', rangeYards: '95–115 yds', note: 'Gậy kỹ thuật tiếp cận cờ' }
  }
  if (distanceYards >= 35) {
    return { club: 'Sand Wedge (SW)', rangeYards: '35–95 yds', note: 'Đánh ngắn/cứu bóng quanh Green' }
  }
  if (distanceYards >= 12) {
    return { club: 'Chip / Wedge nhẹ', rangeYards: '12–35 yds', note: 'Đưa bóng lăn lên vùng Green' }
  }
  return { club: 'Putter (Gậy gạt)', rangeYards: '< 12 yds', note: 'Gạt bóng vào lỗ trên Green' }
}
