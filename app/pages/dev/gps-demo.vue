<script setup lang="ts">
import 'leaflet/dist/leaflet.css'
import {
  computeGreenDistances,
  formatDistance,
  haversineMeters,
  metersToYards,
  suggestClub,
  type LatLng,
} from '../../../shared/engine/golf-gps'

definePageMeta({ layout: false })

interface ApiHole {
  id: string
  osmId: string | null
  holeNumber: number
  par: number | null
  handicap: number | null
  teePoint: LatLng | null
  greenCenter: LatLng | null
  greenPolygon: LatLng[] | null
  holeLine: LatLng[] | null
}

interface ApiCourseSummary {
  id: string
  osmId: string | null
  name: string
  centerLat: number
  centerLng: number
  status: string
  holesCount: number
  greensCount: number
  bunkersCount: number
}

const loading = ref(true)
const errorMsg = ref<string | null>(null)
const courses = ref<ApiCourseSummary[]>([])
const courseHoles = ref<ApiHole[]>([])
const selectedCourseId = ref('')
const selectedHoleIdx = ref(0)
const unit = ref<'yards' | 'meters'>('yards')
const mapLayerMode = ref<'satellite' | 'osm'>('satellite')

// Golfer position (draggable on map or real GPS)
const playerPos = ref<LatLng | null>(null)
const targetPos = ref<LatLng | null>(null)
const gpsActive = ref(false)
const gpsStatus = ref<string | null>(null)
const gpsAccuracyM = ref<number | null>(null)
let gpsWatchId: number | null = null

// Shot tracker demo state
const shotStartPos = ref<LatLng | null>(null)

const mapContainer = ref<HTMLDivElement | null>(null)
let L: typeof import('leaflet') | null = null
let map: import('leaflet').Map | null = null
let satLayer: import('leaflet').TileLayer | null = null
let osmLayer: import('leaflet').TileLayer | null = null
let holeLayerGroup: import('leaflet').LayerGroup | null = null
let dynamicLayerGroup: import('leaflet').LayerGroup | null = null
let playerMarker: import('leaflet').Marker | null = null

const currentCourse = computed(() =>
  courses.value.find((c) => c.id === selectedCourseId.value) ?? courses.value[0] ?? null,
)

const currentHole = computed(() => {
  return courseHoles.value[selectedHoleIdx.value] ?? courseHoles.value[0] ?? null
})

const activeGreenCenter = computed<LatLng | null>(() => {
  return currentHole.value?.greenCenter ?? null
})

const greenDistances = computed(() => {
  if (!playerPos.value || !activeGreenCenter.value) return null
  return computeGreenDistances(
    playerPos.value,
    activeGreenCenter.value,
    currentHole.value?.greenPolygon ?? null,
  )
})

const centerClub = computed(() => {
  if (!greenDistances.value) return null
  return suggestClub(metersToYards(greenDistances.value.centerMeters))
})

const targetMetrics = computed(() => {
  if (!playerPos.value || !targetPos.value || !activeGreenCenter.value) return null
  const toTargetM = haversineMeters(playerPos.value, targetPos.value)
  const targetToGreenM = haversineMeters(targetPos.value, activeGreenCenter.value)
  return {
    toTarget: formatDistance(toTargetM, unit.value),
    toGreen: formatDistance(targetToGreenM, unit.value),
    club: suggestClub(metersToYards(toTargetM)),
  }
})

const currentShotDist = computed(() => {
  if (!shotStartPos.value || !playerPos.value) return null
  const m = haversineMeters(shotStartPos.value, playerPos.value)
  return formatDistance(m, unit.value)
})

const unitLabel = computed(() => (unit.value === 'yards' ? 'yds' : 'm'))

function createDivIcon(html: string, size: [number, number] = [28, 28]) {
  if (!L) return undefined
  return L.divIcon({
    html,
    className: 'golf-gps-div-icon',
    iconSize: size,
    iconAnchor: [size[0] / 2, size[1] / 2],
  })
}

function renderHoleOnMap(fitView = true) {
  if (!L || !map || !holeLayerGroup || !currentHole.value) return
  holeLayerGroup.clearLayers()

  const h = currentHole.value

  // 1. Hole play line (Tee -> Green)
  if (h.holeLine && h.holeLine.length >= 2) {
    L.polyline(
      h.holeLine.map((p) => [p.lat, p.lng] as [number, number]),
      {
        color: '#ffffff',
        weight: 2.5,
        opacity: 0.65,
        dashArray: '6, 8',
      },
    ).addTo(holeLayerGroup)
  }

  // 2. Tee box marker
  if (h.teePoint) {
    L.circleMarker([h.teePoint.lat, h.teePoint.lng], {
      radius: 6,
      color: '#ffffff',
      weight: 2,
      fillColor: '#3b82f6',
      fillOpacity: 0.95,
    })
      .bindTooltip('Tee Box (Điểm phát bóng)', { direction: 'top' })
      .addTo(holeLayerGroup)
  }

  // 3. Green polygon
  if (h.greenPolygon && h.greenPolygon.length >= 3) {
    L.polygon(
      h.greenPolygon.map((p) => [p.lat, p.lng] as [number, number]),
      {
        color: '#34d399',
        weight: 2,
        fillColor: '#10b981',
        fillOpacity: 0.35,
      },
    ).addTo(holeLayerGroup)
  }

  // 4. Center flag marker
  const gc = activeGreenCenter.value
  if (gc) {
    L.marker([gc.lat, gc.lng], {
      interactive: false,
      icon: createDivIcon(
        `<div style="width:24px;height:24px;border-radius:9999px;background:#ef4444;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,.5)">⚑</div>`,
        [24, 24],
      ),
    }).addTo(holeLayerGroup)
  }

  if (fitView) {
    const boundsPoints: [number, number][] = []
    if (h.teePoint) boundsPoints.push([h.teePoint.lat, h.teePoint.lng])
    if (gc) boundsPoints.push([gc.lat, gc.lng])
    if (h.greenPolygon) {
      for (const p of h.greenPolygon) boundsPoints.push([p.lat, p.lng])
    }
    if (boundsPoints.length > 0) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [48, 48], maxZoom: 18 })
    }
  }
}

function renderDynamicOverlays() {
  if (!L || !map || !dynamicLayerGroup) return
  dynamicLayerGroup.clearLayers()

  if (!playerPos.value) return

  // Update or create draggable player marker
  if (!playerMarker) {
    playerMarker = L.marker([playerPos.value.lat, playerPos.value.lng], {
      draggable: true,
      zIndexOffset: 1000,
      icon: createDivIcon(
        `<div style="width:30px;height:30px;border-radius:9999px;background:#0ea5e9;border:3px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:11px;box-shadow:0 3px 10px rgba(0,0,0,.6);cursor:grab">YOU</div>`,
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

  // Draw Front / Back dots on the green polygon
  const gd = greenDistances.value
  if (gd && currentHole.value?.greenPolygon && currentHole.value.greenPolygon.length >= 3) {
    L.circleMarker([gd.frontPoint.lat, gd.frontPoint.lng], {
      radius: 5,
      color: '#fff',
      weight: 1.5,
      fillColor: '#38bdf8',
      fillOpacity: 1,
    })
      .bindTooltip(`Front: ${formatDistance(gd.frontMeters, unit.value)} ${unitLabel.value}`, {
        direction: 'left',
      })
      .addTo(dynamicLayerGroup)

    L.circleMarker([gd.backPoint.lat, gd.backPoint.lng], {
      radius: 5,
      color: '#fff',
      weight: 1.5,
      fillColor: '#f59e0b',
      fillOpacity: 1,
    })
      .bindTooltip(`Back: ${formatDistance(gd.backMeters, unit.value)} ${unitLabel.value}`, {
        direction: 'right',
      })
      .addTo(dynamicLayerGroup)
  }

  // Draw Shot Start marker & line if tracking a shot
  if (shotStartPos.value) {
    L.circleMarker([shotStartPos.value.lat, shotStartPos.value.lng], {
      radius: 6,
      color: '#fff',
      weight: 2,
      fillColor: '#a855f7',
      fillOpacity: 1,
    }).addTo(dynamicLayerGroup)

    L.polyline(
      [
        [shotStartPos.value.lat, shotStartPos.value.lng],
        [playerPos.value.lat, playerPos.value.lng],
      ],
      { color: '#c084fc', weight: 3 },
    ).addTo(dynamicLayerGroup)
  }

  // Draw Target layup point & 2-leg dashed line
  if (targetPos.value && activeGreenCenter.value && targetMetrics.value) {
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
        [activeGreenCenter.value.lat, activeGreenCenter.value.lng],
      ],
      { color: '#fde047', weight: 2.5, dashArray: '5, 6' },
    ).addTo(dynamicLayerGroup)

    L.marker([targetPos.value.lat, targetPos.value.lng], {
      icon: createDivIcon(
        `<div style="width:24px;height:24px;border-radius:9999px;background:#eab308;border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#0f172a;font-weight:800;font-size:12px;box-shadow:0 2px 8px rgba(0,0,0,.55)">◎</div>`,
        [24, 24],
      ),
    })
      .bindTooltip(
        `Tới điểm ngắm: ${targetMetrics.value.toTarget} ${unitLabel.value} | Còn tới cờ: ${targetMetrics.value.toGreen} ${unitLabel.value}`,
        { permanent: true, direction: 'top', offset: [0, -12] },
      )
      .addTo(dynamicLayerGroup)
  }
}

function selectHole(idx: number) {
  const max = Math.max(0, courseHoles.value.length - 1)
  selectedHoleIdx.value = Math.max(0, Math.min(idx, max))
  targetPos.value = null
  shotStartPos.value = null
  if (!gpsActive.value && currentHole.value?.teePoint) {
    playerPos.value = { ...currentHole.value.teePoint }
  }
  renderHoleOnMap(true)
  renderDynamicOverlays()
}

function resetToTee() {
  stopRealGps()
  if (currentHole.value?.teePoint) {
    playerPos.value = { ...currentHole.value.teePoint }
    targetPos.value = null
    shotStartPos.value = null
    renderHoleOnMap(true)
    renderDynamicOverlays()
  }
}

function toggleShotTracking() {
  if (shotStartPos.value) {
    shotStartPos.value = null
  } else if (playerPos.value) {
    shotStartPos.value = { ...playerPos.value }
  }
  renderDynamicOverlays()
}

function startRealGps() {
  if (!('geolocation' in navigator)) {
    gpsStatus.value = 'Trình duyệt không hỗ trợ Geolocation API.'
    return
  }
  gpsActive.value = true
  gpsStatus.value = 'Đang lấy tín hiệu GPS...'
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      playerPos.value = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      gpsAccuracyM.value = Math.round(pos.coords.accuracy)
      gpsStatus.value = `GPS thật hoạt động (±${gpsAccuracyM.value}m)`
      renderDynamicOverlays()
    },
    (err) => {
      gpsStatus.value = `Lỗi GPS: ${err.message}`
      gpsActive.value = false
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
  )
}

function stopRealGps(resetPos = true) {
  if (gpsWatchId !== null && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(gpsWatchId)
    gpsWatchId = null
  }
  gpsActive.value = false
  gpsStatus.value = null
  gpsAccuracyM.value = null
  if (resetPos && currentHole.value?.teePoint) {
    playerPos.value = { ...currentHole.value.teePoint }
    targetPos.value = null
    shotStartPos.value = null
    renderHoleOnMap(true)
    renderDynamicOverlays()
  }
}

function toggleMapLayer() {
  if (!map || !satLayer || !osmLayer) return
  if (mapLayerMode.value === 'satellite') {
    map.removeLayer(satLayer)
    osmLayer.addTo(map)
    mapLayerMode.value = 'osm'
  } else {
    map.removeLayer(osmLayer)
    satLayer.addTo(map)
    mapLayerMode.value = 'satellite'
  }
}

async function loadCourseHoles(courseId: string) {
  const res = await fetch(`/api/golf/courses/${courseId}`)
  if (!res.ok) throw new Error(`Không tải được danh sách hố (HTTP ${res.status})`)
  const data = (await res.json()) as { holes: ApiHole[] }
  courseHoles.value = data.holes.filter((h) => h.teePoint && h.greenCenter)
  selectedHoleIdx.value = 0
  targetPos.value = null
  shotStartPos.value = null
  if (!gpsActive.value && courseHoles.value[0]?.teePoint) {
    playerPos.value = { ...courseHoles.value[0].teePoint }
  }
}

watch(selectedCourseId, async (newId) => {
  if (!newId) return
  try {
    await loadCourseHoles(newId)
    await nextTick()
    renderHoleOnMap(true)
    renderDynamicOverlays()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  }
})

watch([playerPos, targetPos, unit], () => {
  renderDynamicOverlays()
})

onMounted(async () => {
  try {
    const res = await fetch('/api/golf/courses?status=complete')
    if (!res.ok) throw new Error(`Không tải được danh sách sân từ DB (HTTP ${res.status})`)
    const data = (await res.json()) as { courses: ApiCourseSummary[] }
    courses.value = data.courses
    if (courses.value.length > 0) {
      selectedCourseId.value = courses.value[0]!.id
      await loadCourseHoles(courses.value[0]!.id)
    }

    L = await import('leaflet')
    await nextTick()

    if (mapContainer.value && currentHole.value?.teePoint) {
      map = L.map(mapContainer.value, {
        center: [currentHole.value.teePoint.lat, currentHole.value.teePoint.lng],
        zoom: 17,
        zoomControl: true,
        zoomAnimation: false,
        markerZoomAnimation: false,
        fadeAnimation: false,
        zoomSnap: 0.25,
        wheelDebounceTime: 10,
      })

      satLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 17,
          maxZoom: 20,
          attribution: 'Tiles © Esri & © OpenStreetMap contributors',
        },
      ).addTo(map)

      osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxNativeZoom: 19,
        maxZoom: 20,
        attribution: '© OpenStreetMap contributors',
      })

      holeLayerGroup = L.layerGroup().addTo(map)
      dynamicLayerGroup = L.layerGroup().addTo(map)

      map.on('click', (e: import('leaflet').LeafletMouseEvent) => {
        targetPos.value = { lat: e.latlng.lat, lng: e.latlng.lng }
      })

      renderHoleOnMap(true)
      renderDynamicOverlays()
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  stopRealGps()
  map?.remove()
  map = null
})
</script>

<template>
  <div class="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
    <!-- Top bar -->
    <header class="border-b border-slate-800 bg-slate-900/90 backdrop-blur px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <div class="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 font-bold">
          GPS
        </div>
        <div>
          <h1 class="text-base font-bold leading-tight">Swing Kami — Golf GPS Demo (0đ)</h1>
          <p class="text-xs text-slate-400">
            Dữ liệu thực tế OpenStreetMap ({{ courses.length }} sân VN) • Ảnh vệ tinh Esri
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <!-- Course selector -->
        <select
          v-model="selectedCourseId"
          class="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-emerald-400 max-w-xs"
        >
          <option v-for="c in courses" :key="c.id" :value="c.id">
            {{ c.name }} ({{ c.holesCount }} hố)
          </option>
        </select>

        <!-- Unit toggle -->
        <div class="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700 text-xs font-semibold">
          <button
            class="px-2.5 py-1 rounded-md transition"
            :class="unit === 'yards' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'"
            @click="unit = 'yards'"
          >
            Yards
          </button>
          <button
            class="px-2.5 py-1 rounded-md transition"
            :class="unit === 'meters' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'"
            @click="unit = 'meters'"
          >
            Mét
          </button>
        </div>

        <button
          class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-800 hover:bg-slate-700 transition"
          @click="toggleMapLayer"
        >
          {{ mapLayerMode === 'satellite' ? 'Chuyển bản đồ OSM' : 'Chuyển ảnh vệ tinh' }}
        </button>
      </div>
    </header>

    <div v-if="errorMsg" class="p-6 text-red-400">
      {{ errorMsg }}
    </div>

    <!-- Main layout -->
    <div class="flex-1 grid grid-cols-1 lg:grid-cols-[360px_1fr] min-h-0">
      <!-- Left HUD Panel -->
      <aside class="border-r border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-4 overflow-y-auto">
        <!-- Hole navigation -->
        <div v-if="currentCourse && currentHole" class="bg-slate-900 border border-slate-800 rounded-xl p-3">
          <div class="flex items-center justify-between mb-2">
            <button
              class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold disabled:opacity-40"
              :disabled="selectedHoleIdx <= 0"
              @click="selectHole(selectedHoleIdx - 1)"
            >
              ← Hố trước
            </button>
            <div class="text-center">
              <div class="text-lg font-extrabold text-white">
                Hố {{ currentHole.holeNumber ?? selectedHoleIdx + 1 }}
              </div>
              <div class="text-xs text-emerald-400 font-semibold">
                {{ currentHole.par ? `Par ${currentHole.par}` : 'Chưa rõ Par' }}
              </div>
            </div>
            <button
              class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold disabled:opacity-40"
              :disabled="selectedHoleIdx >= courseHoles.length - 1"
              @click="selectHole(selectedHoleIdx + 1)"
            >
              Hố sau →
            </button>
          </div>

          <div class="flex flex-wrap gap-1 mt-2 max-h-24 overflow-y-auto">
            <button
              v-for="(h, idx) in courseHoles"
              :key="h.id"
              class="w-8 h-7 rounded text-xs font-bold transition"
              :class="
                idx === selectedHoleIdx
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              "
              @click="selectHole(idx)"
            >
              {{ h.holeNumber ?? idx + 1 }}
            </button>
          </div>
        </div>

        <!-- Front / Center / Back HUD -->
        <div v-if="greenDistances" class="bg-gradient-to-b from-slate-900 to-slate-950 border border-emerald-500/30 rounded-2xl p-4 shadow-lg">
          <div class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-3 flex items-center justify-between">
            <span>Khoảng cách tới Green</span>
            <span class="text-emerald-400">{{ unitLabel }}</span>
          </div>

          <div class="grid grid-cols-3 gap-2 items-end text-center">
            <div class="bg-slate-900/90 rounded-xl py-2.5 px-1 border border-slate-800">
              <div class="text-[11px] text-amber-400 font-semibold">Mép sau</div>
              <div class="text-xl font-extrabold text-white mt-0.5">
                {{ formatDistance(greenDistances.backMeters, unit) }}
              </div>
              <div class="text-[10px] text-slate-500">BACK</div>
            </div>

            <div class="bg-emerald-500/15 rounded-xl py-3 px-1 border border-emerald-400/50">
              <div class="text-[11px] text-emerald-300 font-bold">Tâm cờ</div>
              <div class="text-3xl font-black text-emerald-300 mt-0.5 leading-none">
                {{ formatDistance(greenDistances.centerMeters, unit) }}
              </div>
              <div class="text-[10px] text-emerald-400/80 mt-1">CENTER</div>
            </div>

            <div class="bg-slate-900/90 rounded-xl py-2.5 px-1 border border-slate-800">
              <div class="text-[11px] text-sky-400 font-semibold">Mép trước</div>
              <div class="text-xl font-extrabold text-white mt-0.5">
                {{ formatDistance(greenDistances.frontMeters, unit) }}
              </div>
              <div class="text-[10px] text-slate-500">FRONT</div>
            </div>
          </div>

          <!-- Caddie club suggestion -->
          <div v-if="centerClub" class="mt-3 pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
            <div>
              <div class="text-[11px] text-slate-400">Gợi ý gậy (AI Caddie mẫu)</div>
              <div class="text-sm font-bold text-white">{{ centerClub.club }}</div>
              <div class="text-[11px] text-slate-400">{{ centerClub.note }}</div>
            </div>
            <span class="text-xs px-2 py-1 rounded bg-slate-800 text-emerald-300 font-mono">
              {{ centerClub.rangeYards }}
            </span>
          </div>
        </div>

        <!-- Target layup card -->
        <div v-if="targetMetrics" class="bg-amber-500/10 border border-amber-400/40 rounded-xl p-3">
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-bold text-amber-300">◎ Điểm ngắm trên bản đồ</span>
            <button class="text-[11px] text-slate-400 hover:text-white" @click="targetPos = null">
              Xóa
            </button>
          </div>
          <div class="grid grid-cols-2 gap-2 text-center">
            <div class="bg-slate-900/80 rounded-lg p-2">
              <div class="text-[11px] text-slate-400">Từ bạn → Điểm ngắm</div>
              <div class="text-lg font-extrabold text-amber-300">
                {{ targetMetrics.toTarget }} {{ unitLabel }}
              </div>
            </div>
            <div class="bg-slate-900/80 rounded-lg p-2">
              <div class="text-[11px] text-slate-400">Điểm ngắm → Cờ</div>
              <div class="text-lg font-extrabold text-white">
                {{ targetMetrics.toGreen }} {{ unitLabel }}
              </div>
            </div>
          </div>
          <div class="text-xs text-slate-300 mt-2">
            Gợi ý đánh tới điểm ngắm: <strong class="text-amber-300">{{ targetMetrics.club.club }}</strong>
          </div>
        </div>

        <!-- Controls -->
        <div class="flex flex-col gap-2">
          <div class="grid grid-cols-2 gap-2">
            <button
              class="px-3 py-2 rounded-lg text-xs font-bold transition"
              :class="
                shotStartPos
                  ? 'bg-purple-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
              "
              @click="toggleShotTracking"
            >
              {{ shotStartPos ? `Đang đo cú đánh (${currentShotDist} ${unitLabel})` : '📍 Đo độ xa cú đánh' }}
            </button>

            <button
              class="px-3 py-2 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
              @click="resetToTee"
            >
              ↺ Đưa về Tee
            </button>
          </div>

          <button
            class="w-full px-3 py-2 rounded-lg text-xs font-bold transition"
            :class="
              gpsActive
                ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                : 'bg-sky-500/20 text-sky-300 border border-sky-500/40 hover:bg-sky-500/30'
            "
            @click="gpsActive ? stopRealGps() : startRealGps()"
          >
            {{ gpsActive ? 'Tắt GPS thật' : '📡 Dùng GPS thật của thiết bị' }}
          </button>

          <p v-if="gpsStatus" class="text-xs text-sky-300 text-center">
            {{ gpsStatus }}
          </p>
        </div>

        <!-- Beginner guide box -->
        <div class="mt-auto bg-slate-900/90 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 space-y-1.5">
          <div class="font-bold text-emerald-400">Cách thử nghiệm (dành cho người mới):</div>
          <p>1. <strong>Kéo nút xanh "YOU"</strong> dọc theo đường cỏ (Fairway) để giả lập đang đi bộ ngoài sân → xem 3 số Front / Center / Back và gợi ý gậy tự đổi theo góc đứng.</p>
          <p>2. <strong>Click bất kỳ điểm nào</strong> trên bản đồ (VD: trước hồ nước/hố cát) để đo 2 chặng (Bạn → Điểm ngắm → Cờ).</p>
          <p>3. Bấm <strong>"Đo độ xa cú đánh"</strong> rồi kéo nút "YOU" tới chỗ bóng rơi để đo cú vừa đánh xa bao nhiêu.</p>
        </div>
      </aside>

      <!-- Right Satellite Map -->
      <main class="relative min-h-[520px] lg:min-h-0">
        <div ref="mapContainer" class="w-full h-full min-h-[520px]" />

        <div
          v-if="loading"
          class="absolute inset-0 bg-slate-950/80 flex items-center justify-center z-[1000] text-sm text-emerald-300"
        >
          Đang tải bản đồ vệ tinh & dữ liệu sân golf...
        </div>
      </main>
    </div>
  </div>
</template>

<style>
.golf-gps-div-icon {
  background: transparent;
  border: none;
}
</style>
