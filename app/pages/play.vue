<script setup lang="ts">
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  computeBearingDegrees,
  computeGreenDistances,
  formatDistance,
  haversineMeters,
  normalizeViSearch,
  type LatLng,
} from '../../shared/engine/golf-gps'

definePageMeta({ layout: false })

interface CourseSummary {
  id: string
  name: string
  centerLat: number
  centerLng: number
  status: string
  holesCount: number
  greensCount: number
  distanceKm: number | null
}

interface CourseHole {
  id: string
  holeNumber: number
  par: number | null
  handicap: number | null
  teePoint: LatLng | null
  greenCenter: LatLng | null
  greenPolygon: LatLng[] | null
  holeLine: LatLng[] | null
}

interface HoleScore {
  holeNumber: number
  par: number | null
  strokes: number
  putts: number
}

interface PastRoundSummary {
  id: string
  courseId: string
  courseName: string
  status: string
  totalStrokes: number
  totalPar: number
  startedAt: string
  completedAt: string | null
}

interface PastRoundDetail {
  round: {
    id: string
    status: string
    totalStrokes: number
    totalPar: number
    startedAt: string
  }
  course: { name: string } | null
  scores: Array<{
    holeNumber: number
    par: number | null
    strokes: number
    putts: number | null
  }>
}

const { user } = useAuth()

// View state: 'select' (pick course / round history) | 'play' (active round GPS)
const mode = ref<'select' | 'play'>('select')
const selectTab = ref<'courses' | 'history'>('courses')
const activeDrawer = ref<'none' | 'scorecard'>('none')

// Course list & round history
const courses = ref<CourseSummary[]>([])
const loadingCourses = ref(true)
const searchQuery = ref('')
const locatingNearby = ref(false)
const nearbyMsg = ref<string | null>(null)
const pastRounds = ref<PastRoundSummary[]>([])
const loadingRounds = ref(false)
const selectedRoundDetail = ref<PastRoundDetail | null>(null)
const finishingRound = ref(false)

// Active round state
const selectedCourse = ref<CourseSummary | null>(null)
const holes = ref<CourseHole[]>([])
const currentHoleIdx = ref(0)
const roundId = ref<string | null>(null)
const scoresByHole = ref<Record<number, HoleScore>>({})
const unit = ref<'yards' | 'meters'>('yards')

// GPS & map interaction state
const playerPos = ref<LatLng | null>(null)
const targetPos = ref<LatLng | null>(null)
const shotStartPos = ref<LatLng | null>(null)
const gpsActive = ref(false)
const gpsAccuracyM = ref<number | null>(null)
const mapBearing = ref(0)
let gpsWatchId: number | null = null

const mapContainer = ref<HTMLDivElement | null>(null)
const overlayCanvas = ref<HTMLCanvasElement | null>(null)
let maplibregl: typeof import('maplibre-gl') | null = null
let map: import('maplibre-gl').Map | null = null
let playerMarker: import('maplibre-gl').Marker | null = null
let flagMarker: import('maplibre-gl').Marker | null = null
let targetMarker: import('maplibre-gl').Marker | null = null

const filteredCourses = computed(() => {
  const q = normalizeViSearch(searchQuery.value)
  return courses.value.filter((c) => {
    if (c.holesCount === 0) return false
    if (q && !normalizeViSearch(c.name).includes(q)) return false
    return true
  })
})

const currentHole = computed(() => holes.value[currentHoleIdx.value] ?? null)

const greenDistances = computed(() => {
  if (!playerPos.value || !currentHole.value?.greenCenter) return null
  return computeGreenDistances(
    playerPos.value,
    currentHole.value.greenCenter,
    currentHole.value.greenPolygon,
  )
})

const targetMetrics = computed(() => {
  if (!playerPos.value || !targetPos.value || !currentHole.value?.greenCenter) return null
  const toTargetM = haversineMeters(playerPos.value, targetPos.value)
  const toGreenM = haversineMeters(targetPos.value, currentHole.value.greenCenter)
  return {
    toTarget: formatDistance(toTargetM, unit.value),
    toGreen: formatDistance(toGreenM, unit.value),
  }
})

const currentShotDist = computed(() => {
  if (!shotStartPos.value || !playerPos.value) return null
  return formatDistance(haversineMeters(shotStartPos.value, playerPos.value), unit.value)
})

const unitLabel = computed(() => (unit.value === 'yards' ? 'yds' : 'm'))

const currentHoleScore = computed<HoleScore>(() => {
  const h = currentHole.value
  const num = h?.holeNumber ?? currentHoleIdx.value + 1
  return (
    scoresByHole.value[num] ?? {
      holeNumber: num,
      par: h?.par ?? 4,
      strokes: h?.par ?? 4,
      putts: 2,
    }
  )
})

const currentHoleDiff = computed(() => {
  const s = currentHoleScore.value
  return s.strokes - (s.par ?? 4)
})

const currentHoleDiffStr = computed(() => {
  const d = currentHoleDiff.value
  return d === 0 ? 'E' : d > 0 ? `+${d}` : `${d}`
})

const roundTotals = computed(() => {
  const entries = Object.values(scoresByHole.value)
  const strokes = entries.reduce((s, e) => s + e.strokes, 0)
  const par = entries.reduce((s, e) => s + (e.par ?? 0), 0)
  const putts = entries.reduce((s, e) => s + (e.putts ?? 0), 0)
  const diff = strokes - par
  const diffStr = entries.length === 0 ? 'E' : diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `${diff}`
  return { holesPlayed: entries.length, strokes, par, putts, diffStr }
})

function formatHoleDiff(strokes: number, par: number | null): string {
  const d = strokes - (par ?? 4)
  return d === 0 ? 'E' : d > 0 ? `+${d}` : `${d}`
}

async function loadPastRounds() {
  if (!user.value) {
    pastRounds.value = []
    return
  }
  loadingRounds.value = true
  try {
    const res = await fetch('/api/golf/rounds')
    if (res.ok) {
      const data = (await res.json()) as { rounds: PastRoundSummary[] }
      pastRounds.value = data.rounds
    }
  } finally {
    loadingRounds.value = false
  }
}

async function openRoundDetail(id: string) {
  try {
    const res = await fetch(`/api/golf/rounds/${id}`)
    if (res.ok) {
      selectedRoundDetail.value = (await res.json()) as PastRoundDetail
    }
  } catch {
    // ignore
  }
}

async function finishCurrentRound() {
  if (!selectedCourse.value) return
  finishingRound.value = true
  try {
    if (user.value && roundId.value && currentHole.value) {
      const cur = currentHoleScore.value
      await fetch(`/api/golf/rounds/${roundId.value}/score`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          holeNumber: currentHole.value.holeNumber,
          holeId: currentHole.value.id,
          par: currentHole.value.par,
          strokes: cur.strokes,
          putts: cur.putts,
          finishRound: true,
        }),
      })
    }
    localStorage.removeItem(`swingkami_round_${selectedCourse.value.id}`)
    activeDrawer.value = 'none'
    mode.value = 'select'
    selectTab.value = 'history'
    await loadPastRounds()
  } finally {
    finishingRound.value = false
  }
}

function saveOfflineState() {
  if (!selectedCourse.value) return
  try {
    localStorage.setItem(
      `swingkami_round_${selectedCourse.value.id}`,
      JSON.stringify({
        roundId: roundId.value,
        scoresByHole: scoresByHole.value,
        updatedAt: Date.now(),
      }),
    )
  } catch {
    // ignore storage quota errors
  }
}

async function loadCourses(lat?: number, lng?: number) {
  loadingCourses.value = true
  try {
    const params = new URLSearchParams()
    params.set('playable', 'true')
    if (lat !== undefined && lng !== undefined) {
      params.set('lat', String(lat))
      params.set('lng', String(lng))
    }
    const res = await fetch(`/api/golf/courses?${params.toString()}`)
    const data = (await res.json()) as { courses: CourseSummary[] }
    courses.value = data.courses
  } finally {
    loadingCourses.value = false
  }
}

function findNearbyCourses() {
  if (!('geolocation' in navigator)) {
    nearbyMsg.value = 'Thiết bị không hỗ trợ GPS.'
    return
  }
  locatingNearby.value = true
  nearbyMsg.value = 'Đang xác định vị trí...'
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      await loadCourses(pos.coords.latitude, pos.coords.longitude)
      locatingNearby.value = false
      nearbyMsg.value = 'Đã sắp xếp theo sân gần bạn nhất.'
    },
    (err) => {
      locatingNearby.value = false
      nearbyMsg.value = `Không lấy được vị trí: ${err.message}`
    },
    { enableHighAccuracy: true, timeout: 10000 },
  )
}

async function startCourse(course: CourseSummary) {
  selectedCourse.value = course
  mode.value = 'play'
  activeDrawer.value = 'none'
  targetPos.value = null
  shotStartPos.value = null

  // Load holes (with localStorage cache for weak 4G on course)
  let loadedHoles: CourseHole[] = []
  try {
    const res = await fetch(`/api/golf/courses/${course.id}`)
    const data = (await res.json()) as { holes: CourseHole[] }
    loadedHoles = data.holes.filter((h) => h.teePoint && h.greenCenter)
    localStorage.setItem(`swingkami_course_holes_${course.id}`, JSON.stringify(loadedHoles))
  } catch {
    const cached = localStorage.getItem(`swingkami_course_holes_${course.id}`)
    if (cached) loadedHoles = JSON.parse(cached) as CourseHole[]
  }

  holes.value = loadedHoles
  currentHoleIdx.value = 0
  scoresByHole.value = {}
  roundId.value = null

  // Restore offline scores if any
  try {
    const cachedRound = localStorage.getItem(`swingkami_round_${course.id}`)
    if (cachedRound) {
      const parsed = JSON.parse(cachedRound) as {
        roundId: string | null
        scoresByHole: Record<number, HoleScore>
      }
      scoresByHole.value = parsed.scoresByHole ?? {}
      roundId.value = parsed.roundId ?? null
    }
  } catch {
    // ignore
  }

  // Create server round if logged in and none active
  if (user.value && !roundId.value) {
    try {
      const res = await fetch('/api/golf/rounds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId: course.id }),
      })
      if (res.ok) {
        const data = (await res.json()) as { round: { id: string } }
        roundId.value = data.round.id
        saveOfflineState()
      }
    } catch {
      // offline mode still works
    }
  }

  if (holes.value[0]?.teePoint) {
    playerPos.value = { ...holes.value[0].teePoint }
  }

  await nextTick()
  await initMap()
}

async function persistHoleScore(strokes: number, putts: number) {
  const h = currentHole.value
  if (!h) return
  const next: HoleScore = {
    holeNumber: h.holeNumber,
    par: h.par ?? 4,
    strokes: Math.max(1, Math.min(20, Math.round(strokes))),
    putts: Math.max(0, Math.min(10, Math.round(putts))),
  }
  scoresByHole.value = { ...scoresByHole.value, [h.holeNumber]: next }
  saveOfflineState()

  if (user.value && roundId.value) {
    try {
      await fetch(`/api/golf/rounds/${roundId.value}/score`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          holeNumber: h.holeNumber,
          holeId: h.id,
          par: h.par,
          strokes: next.strokes,
          putts: next.putts,
        }),
      })
    } catch {
      // keep offline score
    }
  }
}

async function updateCurrentHoleScore(deltaStrokes: number, deltaPutts = 0) {
  const cur = currentHoleScore.value
  await persistHoleScore(cur.strokes + deltaStrokes, cur.putts + deltaPutts)
}

async function onDiffInputCommit(event: Event) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim().toUpperCase()
  const par = currentHoleScore.value.par ?? 4
  let diff: number
  if (raw === '' || raw === 'E' || raw === '0') {
    diff = 0
  } else {
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed)) {
      input.value = currentHoleDiffStr.value
      return
    }
    diff = parsed
  }
  await persistHoleScore(par + diff, currentHoleScore.value.putts)
  input.value = currentHoleDiffStr.value
}

async function onPuttsInputCommit(event: Event) {
  const input = event.target as HTMLInputElement
  const parsed = Number.parseInt(input.value.trim(), 10)
  if (!Number.isFinite(parsed)) {
    input.value = String(currentHoleScore.value.putts)
    return
  }
  await persistHoleScore(currentHoleScore.value.strokes, parsed)
  input.value = String(currentHoleScore.value.putts)
}

function createMarkerEl(html: string): HTMLDivElement {
  const el = document.createElement('div')
  el.innerHTML = html
  return el
}

function setMapRotation(deg: number, animate = true) {
  const normalized = ((deg % 360) + 360) % 360
  mapBearing.value = Math.round(normalized)
  if (!map) return
  if (animate) {
    map.easeTo({ bearing: normalized, duration: 250 })
  } else {
    map.setBearing(normalized)
  }
}

function rotateMapBy(deltaDeg: number) {
  const current = map?.getBearing() ?? mapBearing.value
  setMapRotation(current + deltaDeg, true)
}

function getHoleBearing(): number {
  const h = currentHole.value
  if (!h?.teePoint || !h?.greenCenter) return 0
  return computeBearingDegrees(h.teePoint, h.greenCenter)
}

function alignMapToHole() {
  setMapRotation(getHoleBearing(), true)
}

function resetNorth() {
  map?.easeTo({ bearing: 0, pitch: 0, duration: 300 })
  mapBearing.value = 0
}

/**
 * Draws the Green polygon, Tee->Green dashed line, Tee dot, Front/Back dots,
 * Shot line, and 2-leg Target layup lines on a HiDPI 2D canvas synced 1:1
 * with MapLibre's 60fps WebGL render loop (zero lag, zero worker issues).
 */
function drawCanvasOverlay() {
  const canvas = overlayCanvas.value
  if (!canvas || !map) return

  const rect = canvas.getBoundingClientRect()
  const dpr = window.devicePixelRatio || 1
  const targetW = Math.round(rect.width * dpr)
  const targetH = Math.round(rect.height * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, rect.width, rect.height)

  const proj = (pt: LatLng) => map!.project([pt.lng, pt.lat])
  const h = currentHole.value

  // 1. Green polygon
  if (h?.greenPolygon && h.greenPolygon.length >= 3) {
    ctx.beginPath()
    h.greenPolygon.forEach((pt, idx) => {
      const p = proj(pt)
      if (idx === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.closePath()
    ctx.fillStyle = 'rgba(16, 185, 129, 0.42)'
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = '#34d399'
    ctx.setLineDash([])
    ctx.stroke()
  }

  // 2. Hole play line (white dashed Tee -> Green)
  const linePts =
    h?.holeLine && h.holeLine.length >= 2
      ? h.holeLine
      : h?.teePoint && h?.greenCenter
        ? [h.teePoint, h.greenCenter]
        : []
  if (linePts.length >= 2) {
    ctx.beginPath()
    linePts.forEach((pt, idx) => {
      const p = proj(pt)
      if (idx === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.lineWidth = 2.2
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.setLineDash([7, 7])
    ctx.stroke()
    ctx.setLineDash([])
  }

  // 3. Tee dot (blue with white border)
  if (h?.teePoint) {
    const p = proj(h.teePoint)
    ctx.beginPath()
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2)
    ctx.fillStyle = '#3b82f6'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
  }

  // 4. Front (sky blue) & Back (amber) dots on green boundary
  const gd = greenDistances.value
  if (gd && h?.greenPolygon && h.greenPolygon.length >= 3) {
    for (const dot of [
      { pt: gd.frontPoint, color: '#38bdf8' },
      { pt: gd.backPoint, color: '#f59e0b' },
    ]) {
      const p = proj(dot.pt)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2)
      ctx.fillStyle = dot.color
      ctx.fill()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()
    }
  }

  // 5. Shot tracking line (purple solid)
  if (shotStartPos.value && playerPos.value) {
    const a = proj(shotStartPos.value)
    const b = proj(playerPos.value)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.lineWidth = 3.5
    ctx.strokeStyle = '#c084fc'
    ctx.setLineDash([])
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(a.x, a.y, 5.5, 0, Math.PI * 2)
    ctx.fillStyle = '#a855f7'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
  }

  // 6. Target layup 2-leg lines (yellow solid + yellow dashed)
  if (targetPos.value && playerPos.value && h?.greenCenter) {
    const pPlayer = proj(playerPos.value)
    const pTarget = proj(targetPos.value)
    const pGreen = proj(h.greenCenter)

    // Leg 1: Player -> Target (solid bright yellow)
    ctx.beginPath()
    ctx.moveTo(pPlayer.x, pPlayer.y)
    ctx.lineTo(pTarget.x, pTarget.y)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#facc15'
    ctx.setLineDash([])
    ctx.stroke()

    // Leg 2: Target -> Green Center (dashed yellow)
    ctx.beginPath()
    ctx.moveTo(pTarget.x, pTarget.y)
    ctx.lineTo(pGreen.x, pGreen.y)
    ctx.lineWidth = 2.5
    ctx.strokeStyle = '#fde047'
    ctx.setLineDash([6, 6])
    ctx.stroke()
    ctx.setLineDash([])
  }
}

async function initMap() {
  if (!mapContainer.value) return
  if (!maplibregl) {
    const mod = await import('maplibre-gl')
    maplibregl = (mod.default ?? mod) as typeof import('maplibre-gl')
  }

  if (map) {
    map.remove()
    map = null
    playerMarker = null
    flagMarker = null
    targetMarker = null
  }

  const startPt = currentHole.value?.teePoint ?? { lat: 10.86, lng: 106.9 }
  const initialBearing = getHoleBearing()
  mapBearing.value = Math.round(((initialBearing % 360) + 360) % 360)

  map = new maplibregl.Map({
    container: mapContainer.value,
    center: [startPt.lng, startPt.lat],
    zoom: 16.5,
    maxZoom: 20,
    bearing: initialBearing,
    pitch: 0,
    attributionControl: false,
    touchZoomRotate: true,
    dragRotate: true,
    doubleClickZoom: false,
    style: {
      version: 8,
      sources: {
        esriSat: {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 17,
          attribution: '© Esri & © OSM',
        },
      },
      layers: [
        {
          id: 'esri-sat-layer',
          type: 'raster',
          source: 'esriSat',
          minzoom: 0,
          maxzoom: 22,
        },
      ],
    },
  })

  map.on('rotate', () => {
    if (!map) return
    const b = map.getBearing()
    mapBearing.value = Math.round(((b % 360) + 360) % 360)
  })

  // Redraw vector overlay synchronously on every 60fps WebGL render frame
  map.on('render', drawCanvasOverlay)
  map.on('resize', drawCanvasOverlay)

  map.on('click', (e) => {
    targetPos.value = { lat: e.lngLat.lat, lng: e.lngLat.lng }
  })

  renderHoleOnMap(true)
  renderDynamicOverlays()
}

function renderHoleOnMap(fitView = true) {
  if (!map || !maplibregl || !currentHole.value) return
  const h = currentHole.value

  // Flag HTML marker
  if (h.greenCenter) {
    if (!flagMarker) {
      flagMarker = new maplibregl.Marker({
        element: createMarkerEl(
          `<div style="width:24px;height:24px;border-radius:9999px;background:#ef4444;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,.55);pointer-events:none">⚑</div>`,
        ),
        anchor: 'center',
      })
        .setLngLat([h.greenCenter.lng, h.greenCenter.lat])
        .addTo(map)
    } else {
      flagMarker.setLngLat([h.greenCenter.lng, h.greenCenter.lat])
    }
  } else if (flagMarker) {
    flagMarker.remove()
    flagMarker = null
  }

  if (fitView) {
    const bounds = new maplibregl.LngLatBounds()
    let hasPts = false
    if (h.teePoint) {
      bounds.extend([h.teePoint.lng, h.teePoint.lat])
      hasPts = true
    }
    if (h.greenCenter) {
      bounds.extend([h.greenCenter.lng, h.greenCenter.lat])
      hasPts = true
    }
    if (h.greenPolygon) {
      for (const p of h.greenPolygon) {
        bounds.extend([p.lng, p.lat])
        hasPts = true
      }
    }
    if (hasPts) {
      const holeBearing = getHoleBearing()
      mapBearing.value = Math.round(((holeBearing % 360) + 360) % 360)
      try {
        map.fitBounds(bounds, {
          padding: { top: 56, bottom: 56, left: 100, right: 48 },
          maxZoom: 18,
          bearing: holeBearing,
          duration: 350,
        })
      } catch {
        // Fallback if container size is not yet finalized on mobile
        if (h.teePoint) {
          map.jumpTo({ center: [h.teePoint.lng, h.teePoint.lat], zoom: 16.5, bearing: holeBearing })
        }
      }
    }
  }

  drawCanvasOverlay()
  requestAnimationFrame(drawCanvasOverlay)
}

function renderDynamicOverlays() {
  if (!map || !maplibregl || !playerPos.value) return

  // Draggable YOU marker
  if (!playerMarker) {
    const el = createMarkerEl(
      `<div style="width:32px;height:32px;border-radius:9999px;background:#0ea5e9;border:3px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:10px;box-shadow:0 3px 10px rgba(0,0,0,.6);cursor:grab">YOU</div>`,
    )
    playerMarker = new maplibregl.Marker({
      element: el,
      draggable: true,
      anchor: 'center',
    })
      .setLngLat([playerPos.value.lng, playerPos.value.lat])
      .addTo(map)

    playerMarker.on('drag', () => {
      if (!playerMarker) return
      const ll = playerMarker.getLngLat()
      playerPos.value = { lat: ll.lat, lng: ll.lng }
    })
  } else {
    playerMarker.setLngLat([playerPos.value.lng, playerPos.value.lat])
  }

  // Target layup floating badge marker
  if (targetPos.value && currentHole.value?.greenCenter && targetMetrics.value) {
    const targetHtml = `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;transform:translateY(-14px)">
        <div style="background:rgba(15,23,42,0.92);color:#fde047;border:1px solid rgba(250,204,21,0.6);border-radius:8px;padding:2px 7px;font-size:11px;font-weight:700;white-space:nowrap;margin-bottom:4px;box-shadow:0 2px 8px rgba(0,0,0,.5)">
          ${targetMetrics.value.toTarget} → ${targetMetrics.value.toGreen} ${unitLabel.value}
        </div>
        <div style="width:22px;height:22px;border-radius:9999px;background:#eab308;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#0f172a;font-weight:800;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,.5)">◎</div>
      </div>`

    if (!targetMarker) {
      targetMarker = new maplibregl.Marker({
        element: createMarkerEl(targetHtml),
        anchor: 'center',
      })
        .setLngLat([targetPos.value.lng, targetPos.value.lat])
        .addTo(map)
    } else {
      targetMarker.getElement().innerHTML = targetHtml
      targetMarker.setLngLat([targetPos.value.lng, targetPos.value.lat])
    }
  } else if (targetMarker) {
    targetMarker.remove()
    targetMarker = null
  }

  drawCanvasOverlay()
}

function goHole(idx: number) {
  const max = Math.max(0, holes.value.length - 1)
  currentHoleIdx.value = Math.max(0, Math.min(idx, max))
  targetPos.value = null
  shotStartPos.value = null
  if (!gpsActive.value && currentHole.value?.teePoint) {
    playerPos.value = { ...currentHole.value.teePoint }
  }
  renderHoleOnMap(true)
  renderDynamicOverlays()
}

function toggleRealGps() {
  if (gpsActive.value) {
    if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId)
    gpsWatchId = null
    gpsActive.value = false
    gpsAccuracyM.value = null
    shotStartPos.value = null
    targetPos.value = null
    if (currentHole.value?.teePoint) {
      playerPos.value = { ...currentHole.value.teePoint }
    }
    renderHoleOnMap(true)
    renderDynamicOverlays()
    return
  }
  if (!('geolocation' in navigator)) return
  gpsActive.value = true
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      playerPos.value = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      gpsAccuracyM.value = Math.round(pos.coords.accuracy)
      renderDynamicOverlays()
    },
    () => {
      gpsActive.value = false
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
  )
}

watch([playerPos, targetPos, shotStartPos, unit], () => {
  renderDynamicOverlays()
})

onMounted(async () => {
  await Promise.all([loadCourses(), loadPastRounds()])

  // Automatically sort nearest courses to the top if browser GPS is available
  if ('geolocation' in navigator) {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await loadCourses(pos.coords.latitude, pos.coords.longitude)
        nearbyMsg.value = 'Đã tự động đề xuất các sân gần vị trí của bạn lên trên.'
      },
      () => {
        // Silently ignore if user declines GPS permission
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    )
  }
})

onBeforeUnmount(() => {
  if (gpsWatchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(gpsWatchId)
  }
  map?.remove()
  map = null
})
</script>

<template>
  <!-- SCREEN 1: COURSE SELECTOR -->
  <div v-if="mode === 'select'" class="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
    <CommonAppHeader />
    <main class="flex-1 w-full max-w-2xl mx-auto px-4 py-6 space-y-5">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h1 class="text-xl font-extrabold text-white">Golf GPS trên sân</h1>
          <p class="text-xs text-slate-400">Chọn sân để đo khoảng cách &amp; xem lại bảng điểm các vòng</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <NuxtLink
            to="/dev/course-mapper"
            class="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold hover:border-emerald-500/50 transition"
          >
            🗺️ Vẽ sân
          </NuxtLink>
          <button
            v-if="selectTab === 'courses'"
            :disabled="locatingNearby"
            class="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold hover:bg-emerald-500/25 transition"
            @click="findNearbyCourses"
          >
            {{ locatingNearby ? 'Đang định vị...' : '📍 Gần tôi' }}
          </button>
        </div>
      </div>

      <!-- Tabs: Courses vs Round History -->
      <div class="grid grid-cols-2 gap-2 bg-slate-900 p-1 rounded-xl border border-slate-800">
        <button
          class="py-2 rounded-lg text-xs font-bold transition"
          :class="selectTab === 'courses' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'"
          @click="selectTab = 'courses'; selectedRoundDetail = null"
        >
          ⛳ Chọn sân ({{ filteredCourses.length }})
        </button>
        <button
          class="py-2 rounded-lg text-xs font-bold transition"
          :class="selectTab === 'history' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'"
          @click="selectTab = 'history'; loadPastRounds()"
        >
          📋 Lịch sử vòng ({{ pastRounds.length }})
        </button>
      </div>

      <template v-if="selectTab === 'courses'">
        <p v-if="nearbyMsg" class="text-xs text-emerald-300">{{ nearbyMsg }}</p>

        <input
          v-model="searchQuery"
          type="text"
          placeholder="Tìm tên sân golf (VD: Long Thành, Thủ Đức, BRG...)"
          class="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-emerald-400"
        >

        <div v-if="loadingCourses" class="text-center py-10 text-sm text-slate-400">
          Đang tải danh sách sân golf Việt Nam...
        </div>

        <div v-else class="space-y-2.5">
          <button
            v-for="c in filteredCourses"
            :key="c.id"
            class="w-full text-left bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-4 flex items-center justify-between gap-3 transition"
            @click="startCourse(c)"
          >
            <div class="min-w-0">
              <div class="font-bold text-white text-sm truncate">{{ c.name }}</div>
              <div class="text-xs text-slate-400 mt-1 flex items-center gap-2">
                <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">
                  {{ c.holesCount }} hố
                </span>
                <span v-if="c.distanceKm !== null" class="text-sky-300 font-semibold">
                  Cách {{ c.distanceKm }} km
                </span>
              </div>
            </div>
            <span class="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs shrink-0">
              Chơi →
            </span>
          </button>
        </div>
      </template>

      <!-- TAB: ROUND HISTORY -->
      <template v-else>
        <div v-if="!user" class="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
          <p class="text-sm text-slate-300">Đăng nhập để lưu và xem lại bảng điểm (gậy &amp; số lần gạt Putts) của từng vòng chơi.</p>
          <NuxtLink
            to="/login"
            class="inline-block px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold"
          >
            Đăng nhập ngay
          </NuxtLink>
        </div>

        <div v-else-if="selectedRoundDetail" class="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="text-sm font-extrabold text-white">{{ selectedRoundDetail.course?.name }}</h2>
              <p class="text-xs text-slate-400">
                {{ new Date(selectedRoundDetail.round.startedAt).toLocaleDateString('vi-VN') }} ·
                Tổng: <strong class="text-emerald-300">{{ selectedRoundDetail.round.totalStrokes }} gậy</strong>
                ({{ formatHoleDiff(selectedRoundDetail.round.totalStrokes, selectedRoundDetail.round.totalPar) }}) ·
                Putts: <strong class="text-sky-300">{{ selectedRoundDetail.scores.reduce((s, x) => s + (x.putts ?? 0), 0) }}</strong>
              </p>
            </div>
            <button
              class="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200"
              @click="selectedRoundDetail = null"
            >
              ← Quay lại
            </button>
          </div>

          <div class="grid grid-cols-6 gap-1.5 text-center">
            <div
              v-for="s in selectedRoundDetail.scores"
              :key="s.holeNumber"
              class="rounded-xl bg-slate-950 border border-slate-800 py-2 px-1"
            >
              <div class="text-[10px] text-slate-400">H{{ s.holeNumber }} · P{{ s.par ?? 4 }}</div>
              <div
                class="text-sm font-black mt-0.5"
                :class="
                  s.strokes < (s.par ?? 4)
                    ? 'text-emerald-300'
                    : s.strokes > (s.par ?? 4)
                      ? 'text-amber-300'
                      : 'text-white'
                "
              >
                {{ formatHoleDiff(s.strokes, s.par) }}
              </div>
              <div class="text-[10px] text-slate-400">{{ s.strokes }}g · {{ s.putts ?? 0 }}p</div>
            </div>
          </div>
        </div>

        <div v-else-if="loadingRounds" class="text-center py-10 text-sm text-slate-400">
          Đang tải lịch sử vòng chơi...
        </div>

        <div v-else-if="pastRounds.length === 0" class="text-center py-10 text-sm text-slate-400">
          Chưa có vòng chơi nào được lưu. Hãy chọn sân và ghi điểm nhé!
        </div>

        <div v-else class="space-y-2.5">
          <button
            v-for="r in pastRounds"
            :key="r.id"
            class="w-full text-left bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3 transition"
            @click="openRoundDetail(r.id)"
          >
            <div class="min-w-0">
              <div class="font-bold text-white text-sm truncate">{{ r.courseName }}</div>
              <div class="text-xs text-slate-400 mt-1 flex items-center gap-2">
                <span>{{ new Date(r.startedAt).toLocaleDateString('vi-VN') }}</span>
                <span
                  class="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                  :class="r.status === 'completed' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'"
                >
                  {{ r.status === 'completed' ? 'Hoàn thành' : 'Đang chơi' }}
                </span>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-base font-black text-emerald-300">
                {{ r.totalStrokes > 0 ? formatHoleDiff(r.totalStrokes, r.totalPar) : '—' }}
              </div>
              <div class="text-[11px] text-slate-400">{{ r.totalStrokes }} gậy</div>
            </div>
          </button>
        </div>
      </template>
    </main>
  </div>

  <!-- SCREEN 2: ACTIVE MOBILE-FIRST GPS PLAY -->
  <div v-else class="fixed inset-0 h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col overflow-hidden touch-manipulation">
    <!-- Compact Top Bar -->
    <header class="bg-slate-950/95 border-b border-slate-800 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shrink-0 z-20">
      <button
        class="px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200"
        @click="mode = 'select'"
      >
        ← Sân
      </button>

      <div class="flex items-center gap-2">
        <button
          class="w-8 h-8 rounded-lg bg-slate-800 font-bold text-sm disabled:opacity-30"
          :disabled="currentHoleIdx <= 0"
          @click="goHole(currentHoleIdx - 1)"
        >
          ‹
        </button>
        <div class="text-center min-w-[92px]">
          <div class="text-sm font-black leading-tight text-white">
            Hố {{ currentHole?.holeNumber ?? currentHoleIdx + 1 }}
            <span class="text-emerald-400 font-bold text-xs ml-1">
              P{{ currentHole?.par ?? '?' }}
            </span>
          </div>
          <div class="text-[10px] text-slate-400 truncate max-w-[140px]">
            {{ selectedCourse?.name }}
          </div>
        </div>
        <button
          class="w-8 h-8 rounded-lg bg-slate-800 font-bold text-sm disabled:opacity-30"
          :disabled="currentHoleIdx >= holes.length - 1"
          @click="goHole(currentHoleIdx + 1)"
        >
          ›
        </button>
      </div>

      <button
        class="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-emerald-300"
        @click="unit = unit === 'yards' ? 'meters' : 'yards'"
      >
        {{ unitLabel }}
      </button>
    </header>

    <!-- Satellite Map + Floating High-Contrast Distance HUD -->
    <div class="relative flex-1 min-h-0 isolate">
      <div ref="mapContainer" class="w-full h-full" />
      <canvas
        ref="overlayCanvas"
        class="absolute inset-0 w-full h-full pointer-events-none z-[10]"
      />

      <!-- Floating Left HUD (Front / Center / Back + Caddie) -->
      <div
        v-if="greenDistances"
        class="absolute top-3 left-3 z-[500] w-28 sm:w-32 bg-slate-950/88 backdrop-blur-md border border-slate-700/80 rounded-2xl p-2.5 shadow-2xl space-y-1.5 text-center"
      >
        <div>
          <div class="text-[10px] font-bold text-amber-400 tracking-wide">BACK</div>
          <div class="text-lg font-extrabold text-white leading-tight">
            {{ formatDistance(greenDistances.backMeters, unit) }}
          </div>
        </div>

        <div class="py-1.5 border-y border-slate-800">
          <div class="text-[10px] font-bold text-emerald-400 tracking-wide">CENTER</div>
          <div class="text-3xl font-black text-emerald-300 leading-none my-0.5">
            {{ formatDistance(greenDistances.centerMeters, unit) }}
          </div>
          <div class="text-[10px] text-slate-400">{{ unitLabel }}</div>
        </div>

        <div>
          <div class="text-[10px] font-bold text-sky-400 tracking-wide">FRONT</div>
          <div class="text-lg font-extrabold text-white leading-tight">
            {{ formatDistance(greenDistances.frontMeters, unit) }}
          </div>
        </div>

        <button
          type="button"
          class="w-full pt-1.5 border-t border-slate-800 hover:bg-slate-900/60 rounded-b-xl transition cursor-pointer"
          @click="activeDrawer = activeDrawer === 'scorecard' ? 'none' : 'scorecard'"
        >
          <div class="text-[9px] uppercase text-slate-400 font-semibold">± PAR</div>
          <div
            class="text-base font-black leading-tight mt-0.5"
            :class="roundTotals.diffStr.startsWith('+') ? 'text-amber-300' : 'text-emerald-300'"
          >
            {{ roundTotals.diffStr }}
          </div>
          <div class="text-[10px] text-slate-400">
            {{ roundTotals.strokes > 0 ? `${roundTotals.strokes} gậy` : `Hố: ${currentHoleDiffStr}` }}
          </div>
        </button>
      </div>

      <!-- Floating Right Quick GPS Controls -->
      <div class="absolute top-3 right-3 z-[500] flex flex-col gap-2">
        <button
          class="px-3 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur border transition"
          :class="
            gpsActive
              ? 'bg-emerald-500 text-slate-950 border-emerald-300'
              : 'bg-slate-950/85 text-sky-300 border-slate-700'
          "
          @click="toggleRealGps"
        >
          {{ gpsActive ? `GPS ±${gpsAccuracyM ?? '?'}m` : '📡 GPS thật' }}
        </button>

        <button
          class="px-3 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur border transition"
          :class="
            shotStartPos
              ? 'bg-purple-600 text-white border-purple-400'
              : 'bg-slate-950/85 text-slate-200 border-slate-700'
          "
          @click="shotStartPos = shotStartPos ? null : playerPos ? { ...playerPos } : null"
        >
          {{ shotStartPos ? `Cú đánh: ${currentShotDist}${unitLabel}` : '📍 Đo cú đánh' }}
        </button>

        <button
          v-if="targetPos"
          class="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/90 text-slate-950 shadow-lg"
          @click="targetPos = null"
        >
          ✕ Xóa điểm ngắm
        </button>
      </div>

      <!-- Drawer: Scorecard -->
      <div
        v-if="activeDrawer === 'scorecard'"
        class="absolute inset-x-3 bottom-3 z-[600] bg-slate-950/95 backdrop-blur-md border border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3 max-w-md mx-auto"
      >
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-extrabold text-white">
              Ghi điểm Hố {{ currentHole?.holeNumber }} (Par {{ currentHole?.par ?? 4 }})
            </div>
            <div class="text-xs text-slate-400">
              Tổng: <strong class="text-emerald-300">{{ roundTotals.strokes }}</strong> gậy ({{ roundTotals.diffStr }}) ·
              <strong class="text-sky-300">{{ roundTotals.putts }}</strong> putts · {{ roundTotals.holesPlayed }} hố
            </div>
          </div>
          <button class="text-xs text-slate-400 hover:text-white" @click="activeDrawer = 'none'">Đóng</button>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="bg-slate-900 rounded-xl p-3 text-center border border-slate-800">
            <div class="text-xs text-slate-400 mb-2">± Par (hố này)</div>
            <div class="flex items-center justify-center gap-2">
              <button
                class="w-9 h-9 rounded-lg bg-slate-800 text-lg font-bold shrink-0"
                @click="updateCurrentHoleScore(-1, 0)"
              >
                -
              </button>
              <input
                type="text"
                inputmode="text"
                :value="currentHoleDiffStr"
                class="w-14 h-9 rounded-lg bg-slate-950 border border-slate-700 text-center text-xl font-black focus:outline-none focus:border-emerald-400"
                :class="currentHoleDiff > 0 ? 'text-amber-300' : currentHoleDiff < 0 ? 'text-emerald-300' : 'text-white'"
                @focus="($event.target as HTMLInputElement).select()"
                @change="onDiffInputCommit"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              >
              <button
                class="w-9 h-9 rounded-lg bg-emerald-500 text-slate-950 text-lg font-bold shrink-0"
                @click="updateCurrentHoleScore(1, 0)"
              >
                +
              </button>
            </div>
            <div class="text-[10px] text-slate-500 mt-1">{{ currentHoleScore.strokes }} gậy</div>
          </div>

          <div class="bg-slate-900 rounded-xl p-3 text-center border border-slate-800">
            <div class="text-xs text-slate-400 mb-2">Số lần gạt (Putts)</div>
            <div class="flex items-center justify-center gap-2">
              <button
                class="w-9 h-9 rounded-lg bg-slate-800 text-lg font-bold shrink-0"
                @click="updateCurrentHoleScore(0, -1)"
              >
                -
              </button>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="10"
                :value="currentHoleScore.putts"
                class="w-14 h-9 rounded-lg bg-slate-950 border border-slate-700 text-center text-xl font-black text-white focus:outline-none focus:border-emerald-400"
                @focus="($event.target as HTMLInputElement).select()"
                @change="onPuttsInputCommit"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              >
              <button
                class="w-9 h-9 rounded-lg bg-slate-700 text-white text-lg font-bold shrink-0"
                @click="updateCurrentHoleScore(0, 1)"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <!-- Mini 18-hole Scorecard Grid (tap any hole to jump back & edit) -->
        <div class="space-y-1.5">
          <div class="text-[11px] font-semibold text-slate-400">Bảng điểm nhanh (chạm vào hố để quay lại sửa):</div>
          <div class="grid grid-cols-6 gap-1 max-h-36 overflow-y-auto pr-0.5">
            <button
              v-for="(h, idx) in holes"
              :key="h.id"
              class="rounded-lg py-1.5 px-1 text-center border transition"
              :class="
                idx === currentHoleIdx
                  ? 'bg-emerald-500/20 border-emerald-400'
                  : scoresByHole[h.holeNumber]
                    ? 'bg-slate-900 border-slate-700'
                    : 'bg-slate-950 border-slate-800/80 opacity-70'
              "
              @click="goHole(idx)"
            >
              <div class="text-[9px] text-slate-400">H{{ h.holeNumber }}</div>
              <div
                class="text-xs font-black"
                :class="
                  !scoresByHole[h.holeNumber]
                    ? 'text-slate-600'
                    : scoresByHole[h.holeNumber]!.strokes < (h.par ?? 4)
                      ? 'text-emerald-300'
                      : scoresByHole[h.holeNumber]!.strokes > (h.par ?? 4)
                        ? 'text-amber-300'
                        : 'text-white'
                "
              >
                {{
                  scoresByHole[h.holeNumber]
                    ? formatHoleDiff(scoresByHole[h.holeNumber]!.strokes, h.par)
                    : '·'
                }}
              </div>
              <div v-if="scoresByHole[h.holeNumber]" class="text-[9px] text-sky-300">
                {{ scoresByHole[h.holeNumber]!.putts }}p
              </div>
            </button>
          </div>
        </div>

        <button
          :disabled="finishingRound"
          class="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold transition"
          @click="finishCurrentRound"
        >
          {{ finishingRound ? 'Đang lưu vòng...' : '🏁 Kết thúc vòng & Lưu lịch sử' }}
        </button>
      </div>

    </div>

    <!-- Bottom Action Bar -->
    <footer class="bg-slate-950 border-t border-slate-800 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-3 gap-2 shrink-0 z-20">
      <button
        class="py-2 rounded-xl text-xs font-bold bg-slate-900 text-slate-200 border border-slate-800 disabled:opacity-35"
        :disabled="currentHoleIdx <= 0"
        @click="goHole(currentHoleIdx - 1)"
      >
        ← Hố trước
      </button>

      <button
        class="py-2 rounded-xl text-xs font-bold transition"
        :class="
          activeDrawer === 'scorecard'
            ? 'bg-emerald-500 text-slate-950'
            : 'bg-slate-900 text-slate-200 border border-slate-800'
        "
        @click="activeDrawer = activeDrawer === 'scorecard' ? 'none' : 'scorecard'"
      >
        📝 Điểm ({{ roundTotals.diffStr }})
      </button>

      <button
        class="py-2 rounded-xl text-xs font-bold bg-slate-900 text-slate-200 border border-slate-800 disabled:opacity-35"
        :disabled="currentHoleIdx >= holes.length - 1"
        @click="goHole(currentHoleIdx + 1)"
      >
        Hố tiếp →
      </button>
    </footer>
  </div>
</template>

<style>
.golf-gps-div-icon {
  background: transparent;
  border: none;
}
.maplibregl-marker {
  z-index: 20;
}
</style>
