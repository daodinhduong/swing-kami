<script setup lang="ts">
import 'leaflet/dist/leaflet.css'
import {
  CLUB_LABELS_VI,
  DEFAULT_CLUB_BAG,
  computeBearingDegrees,
  computeGreenDistances,
  formatDistance,
  haversineMeters,
  metersToYards,
  normalizeViSearch,
  suggestClubFromBag,
  type ClubDistanceEntry,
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

const { user } = useAuth()

// View state: 'select' (pick course) | 'play' (active round GPS)
const mode = ref<'select' | 'play'>('select')
const activeDrawer = ref<'none' | 'scorecard' | 'bag'>('none')

// Course list
const courses = ref<CourseSummary[]>([])
const loadingCourses = ref(true)
const searchQuery = ref('')
const locatingNearby = ref(false)
const nearbyMsg = ref<string | null>(null)

// Active round state
const selectedCourse = ref<CourseSummary | null>(null)
const holes = ref<CourseHole[]>([])
const currentHoleIdx = ref(0)
const roundId = ref<string | null>(null)
const scoresByHole = ref<Record<number, HoleScore>>({})
const unit = ref<'yards' | 'meters'>('yards')
const clubBag = ref<ClubDistanceEntry[]>([...DEFAULT_CLUB_BAG])
const bagSavedMsg = ref<string | null>(null)

// GPS & map interaction state
const playerPos = ref<LatLng | null>(null)
const targetPos = ref<LatLng | null>(null)
const shotStartPos = ref<LatLng | null>(null)
const gpsActive = ref(false)
const gpsAccuracyM = ref<number | null>(null)
const mapBearing = ref(0)
let gpsWatchId: number | null = null

type RotatableMap = import('leaflet').Map & {
  setBearing?: (theta: number) => void
  getBearing?: () => number
}

const mapContainer = ref<HTMLDivElement | null>(null)
let L: typeof import('leaflet') | null = null
let map: RotatableMap | null = null
let holeLayerGroup: import('leaflet').LayerGroup | null = null
let dynamicLayerGroup: import('leaflet').LayerGroup | null = null
let playerMarker: import('leaflet').Marker | null = null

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

const caddieSuggestion = computed(() => {
  if (!greenDistances.value) return null
  return suggestClubFromBag(metersToYards(greenDistances.value.centerMeters), clubBag.value)
})

const targetMetrics = computed(() => {
  if (!playerPos.value || !targetPos.value || !currentHole.value?.greenCenter) return null
  const toTargetM = haversineMeters(playerPos.value, targetPos.value)
  const toGreenM = haversineMeters(targetPos.value, currentHole.value.greenCenter)
  return {
    toTarget: formatDistance(toTargetM, unit.value),
    toGreen: formatDistance(toGreenM, unit.value),
    club: suggestClubFromBag(metersToYards(toTargetM), clubBag.value),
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

const roundTotals = computed(() => {
  const entries = Object.values(scoresByHole.value)
  const strokes = entries.reduce((s, e) => s + e.strokes, 0)
  const par = entries.reduce((s, e) => s + (e.par ?? 0), 0)
  const diff = strokes - par
  const diffStr = entries.length === 0 ? 'E' : diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `${diff}`
  return { holesPlayed: entries.length, strokes, par, diffStr }
})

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

async function loadClubBag() {
  try {
    const savedLocal = localStorage.getItem('swingkami_club_bag')
    if (savedLocal) {
      clubBag.value = JSON.parse(savedLocal) as ClubDistanceEntry[]
    }
  } catch {
    // ignore
  }

  if (user.value) {
    try {
      const res = await fetch('/api/golf/club-bag')
      if (res.ok) {
        const data = (await res.json()) as { clubs: ClubDistanceEntry[] }
        if (data.clubs.length > 0) {
          clubBag.value = data.clubs
        }
      }
    } catch {
      // ignore offline
    }
  }
}

async function saveClubBag() {
  bagSavedMsg.value = null
  try {
    localStorage.setItem('swingkami_club_bag', JSON.stringify(clubBag.value))
  } catch {
    // ignore
  }

  if (user.value) {
    try {
      await fetch('/api/golf/club-bag', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clubs: clubBag.value }),
      })
      bagSavedMsg.value = 'Đã đồng bộ túi gậy lên Cloud!'
    } catch {
      bagSavedMsg.value = 'Đã lưu offline trên máy.'
    }
  } else {
    bagSavedMsg.value = 'Đã lưu trên máy (đăng nhập để đồng bộ Cloud).'
  }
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

async function updateCurrentHoleScore(deltaStrokes: number, deltaPutts = 0) {
  const h = currentHole.value
  if (!h) return
  const cur = currentHoleScore.value
  const next: HoleScore = {
    holeNumber: h.holeNumber,
    par: h.par ?? 4,
    strokes: Math.max(1, Math.min(20, cur.strokes + deltaStrokes)),
    putts: Math.max(0, Math.min(10, cur.putts + deltaPutts)),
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

function createDivIcon(html: string, size: [number, number] = [28, 28]) {
  if (!L) return undefined
  return L.divIcon({
    html,
    className: 'golf-gps-div-icon',
    iconSize: size,
    iconAnchor: [size[0] / 2, size[1] / 2],
  })
}

function setMapRotation(deg: number) {
  const normalized = ((deg % 360) + 360) % 360
  mapBearing.value = Math.round(normalized)
  map?.setBearing?.(normalized)
}

function rotateMapBy(deltaDeg: number) {
  const current = map?.getBearing?.() ?? mapBearing.value
  setMapRotation(current + deltaDeg)
}

function alignMapToHole() {
  const h = currentHole.value
  if (!h?.teePoint || !h?.greenCenter) {
    setMapRotation(0)
    return
  }
  const holeBearing = computeBearingDegrees(h.teePoint, h.greenCenter)
  // Rotate counter-clockwise by holeBearing so Green points straight UP (12 o'clock)
  setMapRotation(-holeBearing)
}

function resetNorth() {
  setMapRotation(0)
}

async function initMap() {
  if (!mapContainer.value) return
  if (!L) {
    const leafletMod = await import('leaflet')
    L = (leafletMod.default ?? leafletMod) as typeof import('leaflet')
    ;(globalThis as Record<string, unknown>).L = L
    await import('leaflet-rotate')
  }

  if (map) {
    map.remove()
    map = null
    playerMarker = null
  }

  const startPt = currentHole.value?.teePoint ?? { lat: 10.86, lng: 106.9 }
  map = L.map(mapContainer.value, {
    center: [startPt.lat, startPt.lng],
    zoom: 17,
    zoomControl: false,
    // Keep markers, green polygon, and lines locked 1:1 with satellite tiles during zoom (zero lag)
    zoomAnimation: false,
    markerZoomAnimation: false,
    fadeAnimation: false,
    zoomSnap: 0.25,
    wheelDebounceTime: 10,
    // leaflet-rotate options (2-finger touch rotate on mobile + Shift-drag on desktop)
    rotate: true,
    touchRotate: true,
    shiftKeyRotate: true,
    rotateControl: false,
    bearing: 0,
  } as import('leaflet').MapOptions) as RotatableMap

  map.on('rotate', () => {
    const b = map?.getBearing?.()
    if (typeof b === 'number') {
      mapBearing.value = Math.round(((b % 360) + 360) % 360)
    }
  })

  L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      maxNativeZoom: 17,
      maxZoom: 20,
      attribution: '© Esri & © OSM',
    },
  ).addTo(map)

  holeLayerGroup = L.layerGroup().addTo(map)
  dynamicLayerGroup = L.layerGroup().addTo(map)

  map.on('click', (e: import('leaflet').LeafletMouseEvent) => {
    targetPos.value = { lat: e.latlng.lat, lng: e.latlng.lng }
  })

  renderHoleOnMap(true)
  alignMapToHole()
  renderDynamicOverlays()

  // Ensure Leaflet recalculates container size on mobile viewports before fitting bounds
  requestAnimationFrame(() => {
    map?.invalidateSize()
    renderHoleOnMap(true)
    alignMapToHole()
  })
}

function renderHoleOnMap(fitView = true) {
  if (!L || !map || !holeLayerGroup || !currentHole.value) return
  holeLayerGroup.clearLayers()
  const h = currentHole.value

  if (h.holeLine && h.holeLine.length >= 2) {
    L.polyline(
      h.holeLine.map((p) => [p.lat, p.lng] as [number, number]),
      { color: '#fff', weight: 2, opacity: 0.65, dashArray: '6, 8' },
    ).addTo(holeLayerGroup)
  }

  if (h.teePoint) {
    L.circleMarker([h.teePoint.lat, h.teePoint.lng], {
      radius: 5,
      color: '#fff',
      weight: 2,
      fillColor: '#3b82f6',
      fillOpacity: 1,
    }).addTo(holeLayerGroup)
  }

  if (h.greenPolygon && h.greenPolygon.length >= 3) {
    L.polygon(
      h.greenPolygon.map((p) => [p.lat, p.lng] as [number, number]),
      { color: '#34d399', weight: 2, fillColor: '#10b981', fillOpacity: 0.35 },
    ).addTo(holeLayerGroup)
  }

  if (h.greenCenter) {
    L.marker([h.greenCenter.lat, h.greenCenter.lng], {
      interactive: false,
      icon: createDivIcon(
        `<div style="width:22px;height:22px;border-radius:9999px;background:#ef4444;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,.5)">⚑</div>`,
        [22, 22],
      ),
    }).addTo(holeLayerGroup)
  }

  if (fitView) {
    const pts: [number, number][] = []
    if (h.teePoint) pts.push([h.teePoint.lat, h.teePoint.lng])
    if (h.greenCenter) pts.push([h.greenCenter.lat, h.greenCenter.lng])
    if (h.greenPolygon) {
      for (const p of h.greenPolygon) pts.push([p.lat, p.lng])
    }
    if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), { padding: [56, 56], maxZoom: 18 })
    }
  }
}

function renderDynamicOverlays() {
  if (!L || !map || !dynamicLayerGroup || !playerPos.value) return
  dynamicLayerGroup.clearLayers()

  if (!playerMarker) {
    playerMarker = L.marker([playerPos.value.lat, playerPos.value.lng], {
      draggable: true,
      zIndexOffset: 1000,
      icon: createDivIcon(
        `<div style="width:30px;height:30px;border-radius:9999px;background:#0ea5e9;border:3px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:10px;box-shadow:0 3px 10px rgba(0,0,0,.6)">YOU</div>`,
        [30, 30],
      ),
    }).addTo(map)

    playerMarker.on('drag', () => {
      if (!playerMarker) return
      const ll = playerMarker.getLatLng()
      playerPos.value = { lat: ll.lat, lng: ll.lng }
    })
  } else {
    playerMarker.setLatLng([playerPos.value.lat, playerPos.value.lng])
  }

  const gd = greenDistances.value
  if (gd && currentHole.value?.greenPolygon && currentHole.value.greenPolygon.length >= 3) {
    L.circleMarker([gd.frontPoint.lat, gd.frontPoint.lng], {
      radius: 4.5,
      color: '#fff',
      weight: 1.5,
      fillColor: '#38bdf8',
      fillOpacity: 1,
    }).addTo(dynamicLayerGroup)

    L.circleMarker([gd.backPoint.lat, gd.backPoint.lng], {
      radius: 4.5,
      color: '#fff',
      weight: 1.5,
      fillColor: '#f59e0b',
      fillOpacity: 1,
    }).addTo(dynamicLayerGroup)
  }

  if (shotStartPos.value) {
    L.polyline(
      [
        [shotStartPos.value.lat, shotStartPos.value.lng],
        [playerPos.value.lat, playerPos.value.lng],
      ],
      { color: '#c084fc', weight: 3 },
    ).addTo(dynamicLayerGroup)
  }

  if (targetPos.value && currentHole.value?.greenCenter && targetMetrics.value) {
    L.polyline(
      [
        [playerPos.value.lat, playerPos.value.lng],
        [targetPos.value.lat, targetPos.value.lng],
      ],
      { color: '#facc15', weight: 3 },
    ).addTo(dynamicLayerGroup)

    L.polyline(
      [
        [targetPos.value.lat, targetPos.value.lng],
        [currentHole.value.greenCenter.lat, currentHole.value.greenCenter.lng],
      ],
      { color: '#fde047', weight: 2, dashArray: '5, 6' },
    ).addTo(dynamicLayerGroup)

    L.marker([targetPos.value.lat, targetPos.value.lng], {
      icon: createDivIcon(
        `<div style="width:22px;height:22px;border-radius:9999px;background:#eab308;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#0f172a;font-weight:800;font-size:11px">◎</div>`,
        [22, 22],
      ),
    })
      .bindTooltip(`${targetMetrics.value.toTarget} → ${targetMetrics.value.toGreen} ${unitLabel.value}`, {
        permanent: true,
        direction: 'top',
        offset: [0, -10],
      })
      .addTo(dynamicLayerGroup)
  }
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
  alignMapToHole()
  renderDynamicOverlays()

  // Ensure Leaflet recalculates container size on mobile viewports before fitting bounds
  requestAnimationFrame(() => {
    map?.invalidateSize()
    renderHoleOnMap(true)
    alignMapToHole()
  })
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

watch([playerPos, targetPos, unit], () => {
  renderDynamicOverlays()
})

onMounted(async () => {
  await Promise.all([loadCourses(), loadClubBag()])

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
          <p class="text-xs text-slate-400">Chọn sân để bắt đầu đo khoảng cách &amp; ghi điểm Scorecard</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <NuxtLink
            to="/dev/course-mapper"
            class="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold hover:border-emerald-500/50 transition"
          >
            🗺️ Vẽ sân
          </NuxtLink>
          <button
            :disabled="locatingNearby"
            class="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold hover:bg-emerald-500/25 transition"
            @click="findNearbyCourses"
          >
            {{ locatingNearby ? 'Đang định vị...' : '📍 Gần tôi' }}
          </button>
        </div>
      </div>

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
    </main>
  </div>

  <!-- SCREEN 2: ACTIVE MOBILE-FIRST GPS PLAY -->
  <div v-else class="fixed inset-0 h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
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

        <div v-if="caddieSuggestion" class="pt-1.5 border-t border-slate-800">
          <div class="text-[9px] uppercase text-slate-400 font-semibold">Gợi ý gậy</div>
          <div class="text-[11px] font-bold text-emerald-300 leading-tight mt-0.5">
            {{ caddieSuggestion.club }}
          </div>
        </div>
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

        <!-- Map Rotation Controls -->
        <div class="flex items-center justify-end gap-1">
          <button
            class="w-9 h-9 rounded-xl bg-slate-950/85 border border-slate-700 text-slate-200 text-sm font-bold shadow-lg backdrop-blur active:bg-slate-800"
            title="Xoay trái 30°"
            @click="rotateMapBy(-30)"
          >
            ⟲
          </button>
          <button
            class="w-9 h-9 rounded-xl bg-slate-950/85 border border-slate-700 text-emerald-300 text-xs font-bold shadow-lg backdrop-blur active:bg-slate-800"
            title="Xoay thẳng hướng cờ (Tee → Green)"
            @click="alignMapToHole"
          >
            ⚑
          </button>
          <button
            class="w-9 h-9 rounded-xl bg-slate-950/85 border border-slate-700 text-slate-200 text-sm font-bold shadow-lg backdrop-blur active:bg-slate-800"
            title="Xoay phải 30°"
            @click="rotateMapBy(30)"
          >
            ⟳
          </button>
        </div>

        <button
          v-if="mapBearing !== 0"
          class="px-2.5 py-1.5 rounded-xl bg-slate-950/85 border border-slate-700 text-[11px] font-semibold text-slate-300 shadow-lg backdrop-blur"
          @click="resetNorth"
        >
          🧭 Bắc ({{ mapBearing }}°)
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
              Tổng vòng: <strong class="text-emerald-300">{{ roundTotals.strokes }}</strong> gậy ({{ roundTotals.diffStr }}) · {{ roundTotals.holesPlayed }} hố
            </div>
          </div>
          <button class="text-xs text-slate-400 hover:text-white" @click="activeDrawer = 'none'">Đóng</button>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="bg-slate-900 rounded-xl p-3 text-center border border-slate-800">
            <div class="text-xs text-slate-400 mb-2">Số gậy (Strokes)</div>
            <div class="flex items-center justify-center gap-3">
              <button
                class="w-9 h-9 rounded-lg bg-slate-800 text-lg font-bold"
                @click="updateCurrentHoleScore(-1, 0)"
              >
                -
              </button>
              <span class="text-2xl font-black text-white w-8">{{ currentHoleScore.strokes }}</span>
              <button
                class="w-9 h-9 rounded-lg bg-emerald-500 text-slate-950 text-lg font-bold"
                @click="updateCurrentHoleScore(1, 0)"
              >
                +
              </button>
            </div>
          </div>

          <div class="bg-slate-900 rounded-xl p-3 text-center border border-slate-800">
            <div class="text-xs text-slate-400 mb-2">Số lần gạt (Putts)</div>
            <div class="flex items-center justify-center gap-3">
              <button
                class="w-9 h-9 rounded-lg bg-slate-800 text-lg font-bold"
                @click="updateCurrentHoleScore(0, -1)"
              >
                -
              </button>
              <span class="text-2xl font-black text-white w-8">{{ currentHoleScore.putts }}</span>
              <button
                class="w-9 h-9 rounded-lg bg-slate-700 text-white text-lg font-bold"
                @click="updateCurrentHoleScore(0, 1)"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Drawer: Personal Club Bag -->
      <div
        v-if="activeDrawer === 'bag'"
        class="absolute inset-x-3 bottom-3 z-[600] bg-slate-950/95 backdrop-blur-md border border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3 max-w-md mx-auto max-h-[65vh] flex flex-col"
      >
        <div class="flex items-center justify-between">
          <div>
            <div class="text-sm font-extrabold text-white">Túi gậy cá nhân (Caddie)</div>
            <div class="text-xs text-slate-400">Chỉnh khoảng cách đánh trung bình (Yards) từng cây gậy</div>
          </div>
          <button class="text-xs text-slate-400 hover:text-white" @click="activeDrawer = 'none'">Đóng</button>
        </div>

        <div class="overflow-y-auto space-y-2 pr-1">
          <div
            v-for="item in clubBag"
            :key="item.clubType"
            class="flex items-center justify-between gap-2 bg-slate-900 rounded-lg px-3 py-1.5 border border-slate-800"
          >
            <span class="text-xs font-semibold text-slate-200">
              {{ CLUB_LABELS_VI[item.clubType] ?? item.clubType }}
            </span>
            <div class="flex items-center gap-1.5">
              <input
                v-model.number="item.carryYards"
                type="number"
                min="20"
                max="350"
                class="w-16 bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-right font-mono text-emerald-300"
              >
              <span class="text-[11px] text-slate-400">yds</span>
            </div>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 pt-1">
          <span v-if="bagSavedMsg" class="text-xs text-emerald-300">{{ bagSavedMsg }}</span>
          <button
            class="ml-auto px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold"
            @click="saveClubBag"
          >
            Lưu túi gậy
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Action Bar -->
    <footer class="bg-slate-950 border-t border-slate-800 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-3 gap-2 shrink-0 z-20">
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
        class="py-2 rounded-xl text-xs font-bold transition"
        :class="
          activeDrawer === 'bag'
            ? 'bg-emerald-500 text-slate-950'
            : 'bg-slate-900 text-slate-200 border border-slate-800'
        "
        @click="activeDrawer = activeDrawer === 'bag' ? 'none' : 'bag'"
      >
        🏌️ Túi gậy
      </button>

      <button
        class="py-2 rounded-xl text-xs font-bold bg-slate-900 text-slate-200 border border-slate-800"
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
</style>
