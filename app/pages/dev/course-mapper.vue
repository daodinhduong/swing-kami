<script setup lang="ts">
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  formatDistance,
  haversineMeters,
  normalizeViSearch,
  type LatLng,
} from '../../../shared/engine/golf-gps'

definePageMeta({ layout: false })

interface EditableHole {
  holeNumber: number
  par: number | null
  handicap: number | null
  teePoint: LatLng | null
  greenCenter: LatLng | null
  greenPolygon: LatLng[]
}

interface CourseItem {
  id: string
  name: string
  centerLat: number
  centerLng: number
  status: 'complete' | 'partial' | 'boundary_only' | 'verified'
  holesCount: number
  greensCount: number
  distanceKm?: number | null
}

const route = useRoute()
const courses = ref<CourseItem[]>([])
const searchQuery = ref('')
const statusFilter = ref<'all' | 'approved' | 'pending'>('all')
const selectedCourseId = ref('')
const holes = ref<EditableHole[]>([])
const activeHoleIdx = ref(0)
const drawMode = ref<'tee' | 'green_poly' | 'green_point'>('tee')
const markVerified = ref(false)

const saving = ref(false)
const saveMsg = ref<string | null>(null)
const errorMsg = ref<string | null>(null)
const mobileDrawerOpen = ref(!route.query.courseId)

// Add new missing course form
const showAddCourse = ref(false)
const newCourseName = ref('')
const newCourseCoords = ref('')
const creatingCourse = ref(false)

// Edit existing course center coordinates
const editCenterCoords = ref('')
const updatingCenter = ref(false)

function parseLatLngPair(input: string): { lat: number; lng: number } | null {
  const parts = input
    .trim()
    .split(/[\s,;]+/)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n))
  if (parts.length < 2) return null
  const [lat, lng] = parts as [number, number]
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
}

function fillCenterFromCurrentMap() {
  if (!map) return
  const c = map.getCenter()
  editCenterCoords.value = `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`
}

async function updateCourseCenter() {
  if (!currentCourse.value) return
  const parsed = parseLatLngPair(editCenterCoords.value)
  if (!parsed) {
    errorMsg.value = 'Tọa độ không hợp lệ. Dán dạng "21.4098, 105.6267" từ Google Maps.'
    return
  }
  updatingCenter.value = true
  errorMsg.value = null
  saveMsg.value = null
  try {
    const res = await fetch(`/api/golf/courses/${currentCourse.value.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ centerLat: parsed.lat, centerLng: parsed.lng }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { course: CourseItem }
    const idx = courses.value.findIndex((c) => c.id === data.course.id)
    if (idx !== -1) {
      courses.value[idx] = { ...courses.value[idx]!, centerLat: data.course.centerLat, centerLng: data.course.centerLng }
    }
    map?.jumpTo({ center: [parsed.lng, parsed.lat], zoom: 16 })
    saveMsg.value = `Đã cập nhật tọa độ tâm sân (${parsed.lat}, ${parsed.lng})!`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    updatingCenter.value = false
  }
}

async function createNewCourse() {
  const name = newCourseName.value.trim()
  const parsed = parseLatLngPair(newCourseCoords.value)
  if (!name || !parsed) {
    errorMsg.value = 'Nhập tên sân và dán tọa độ dạng "21.4098, 105.6267" (lấy từ Google Maps).'
    return
  }
  creatingCourse.value = true
  errorMsg.value = null
  try {
    const res = await fetch('/api/golf/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, centerLat: parsed.lat, centerLng: parsed.lng }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { course: CourseItem }
    courses.value.unshift(data.course)
    statusFilter.value = 'all'
    searchQuery.value = ''
    showAddCourse.value = false
    newCourseName.value = ''
    newCourseCoords.value = ''
    await selectCourse(data.course, true)
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    creatingCourse.value = false
  }
}

const mapContainer = ref<HTMLDivElement | null>(null)
const overlayCanvas = ref<HTMLCanvasElement | null>(null)
let maplibregl: typeof import('maplibre-gl') | null = null
let map: import('maplibre-gl').Map | null = null

function isCourseApproved(status: CourseItem['status']): boolean {
  return status === 'verified' || status === 'complete'
}

const approvalCounts = computed(() => {
  const approved = courses.value.filter((c) => isCourseApproved(c.status)).length
  return {
    all: courses.value.length,
    approved,
    pending: courses.value.length - approved,
  }
})

const filteredCourses = computed(() => {
  const q = normalizeViSearch(searchQuery.value)
  return courses.value.filter((c) => {
    if (statusFilter.value === 'approved' && !isCourseApproved(c.status)) return false
    if (statusFilter.value === 'pending' && isCourseApproved(c.status)) return false
    if (q && !normalizeViSearch(c.name).includes(q)) return false
    return true
  })
})

function sortCoursesByUserPos(lat: number, lng: number) {
  courses.value = courses.value
    .map((c) => ({
      ...c,
      distanceKm: Number(
        (haversineMeters({ lat, lng }, { lat: c.centerLat, lng: c.centerLng }) / 1000).toFixed(1),
      ),
    }))
    .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity))
}

const currentCourse = computed(() =>
  courses.value.find((c) => c.id === selectedCourseId.value) ?? null,
)

const activeHole = computed(() => holes.value[activeHoleIdx.value] ?? null)

const activeHoleYards = computed(() => {
  const h = activeHole.value
  if (!h?.teePoint || !h?.greenCenter) return null
  return formatDistance(haversineMeters(h.teePoint, h.greenCenter), 'yards')
})

function computeCentroid(pts: LatLng[]): LatLng {
  let lat = 0
  let lng = 0
  for (const p of pts) {
    lat += p.lat
    lng += p.lng
  }
  return {
    lat: Number((lat / pts.length).toFixed(6)),
    lng: Number((lng / pts.length).toFixed(6)),
  }
}

function init18Holes() {
  const existingMap = new Map(holes.value.map((h) => [h.holeNumber, h]))
  const next: EditableHole[] = []
  for (let i = 1; i <= 18; i++) {
    next.push(
      existingMap.get(i) ?? {
        holeNumber: i,
        par: 4,
        handicap: null,
        teePoint: null,
        greenCenter: null,
        greenPolygon: [],
      },
    )
  }
  holes.value = next
  activeHoleIdx.value = 0
  renderMapOverlays()
}

function addHole() {
  const nextNum = holes.value.length > 0 ? Math.max(...holes.value.map((h) => h.holeNumber)) + 1 : 1
  holes.value.push({
    holeNumber: nextNum,
    par: 4,
    handicap: null,
    teePoint: null,
    greenCenter: null,
    greenPolygon: [],
  })
  activeHoleIdx.value = holes.value.length - 1
  renderMapOverlays()
}

function clearActiveGreen() {
  if (!activeHole.value) return
  activeHole.value.greenPolygon = []
  activeHole.value.greenCenter = null
  renderMapOverlays()
}

function undoGreenPoint() {
  if (!activeHole.value || activeHole.value.greenPolygon.length === 0) return
  activeHole.value.greenPolygon.pop()
  activeHole.value.greenCenter =
    activeHole.value.greenPolygon.length > 0 ? computeCentroid(activeHole.value.greenPolygon) : null
  renderMapOverlays()
}

function renderMapOverlays() {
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

  // Draw inactive holes first, then active hole on top
  const orderedIndices = holes.value.map((_, i) => i).sort((a, b) => {
    if (a === activeHoleIdx.value) return 1
    if (b === activeHoleIdx.value) return -1
    return a - b
  })

  for (const i of orderedIndices) {
    const h = holes.value[i]!
    const isActive = i === activeHoleIdx.value

    // 1. Tee -> Green dashed line
    if (h.teePoint && h.greenCenter) {
      const a = proj(h.teePoint)
      const b = proj(h.greenCenter)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.lineWidth = isActive ? 2.5 : 1.5
      ctx.strokeStyle = isActive ? 'rgba(255, 255, 255, 0.9)' : 'rgba(148, 163, 184, 0.45)'
      ctx.setLineDash([6, 6])
      ctx.stroke()
      ctx.setLineDash([])
    }

    // 2. Green polygon
    if (h.greenPolygon.length >= 2) {
      ctx.beginPath()
      h.greenPolygon.forEach((pt, idx) => {
        const p = proj(pt)
        if (idx === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      })
      if (h.greenPolygon.length >= 3) ctx.closePath()
      ctx.fillStyle = isActive ? 'rgba(16, 185, 129, 0.42)' : 'rgba(16, 185, 129, 0.18)'
      if (h.greenPolygon.length >= 3) ctx.fill()
      ctx.lineWidth = isActive ? 2.5 : 1.2
      ctx.strokeStyle = isActive ? '#34d399' : '#6ee7b7'
      ctx.stroke()
    }

    // 3. Active green polygon vertex handles
    if (isActive && h.greenPolygon.length > 0) {
      for (const pt of h.greenPolygon) {
        const p = proj(pt)
        ctx.beginPath()
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = '#10b981'
        ctx.fill()
        ctx.lineWidth = 1.5
        ctx.strokeStyle = '#ffffff'
        ctx.stroke()
      }
    }

    // 4. Tee marker
    if (h.teePoint) {
      const p = proj(h.teePoint)
      ctx.beginPath()
      ctx.arc(p.x, p.y, isActive ? 7 : 4, 0, Math.PI * 2)
      ctx.fillStyle = isActive ? '#3b82f6' : '#64748b'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      if (isActive) {
        ctx.font = 'bold 11px sans-serif'
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.fillText(`T${h.holeNumber}`, p.x, p.y - 11)
      }
    }

    // 5. Green center marker
    if (h.greenCenter) {
      const p = proj(h.greenCenter)
      ctx.beginPath()
      ctx.arc(p.x, p.y, isActive ? 6.5 : 4, 0, Math.PI * 2)
      ctx.fillStyle = isActive ? '#ef4444' : '#f87171'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

      if (isActive) {
        ctx.font = 'bold 11px sans-serif'
        ctx.fillStyle = '#fef08a'
        ctx.textAlign = 'center'
        ctx.fillText(`H${h.holeNumber}`, p.x, p.y - 11)
      }
    }
  }
}

async function selectCourse(course: CourseItem, closeMobileDrawer = false) {
  selectedCourseId.value = course.id
  markVerified.value = course.status === 'verified'
  editCenterCoords.value = `${course.centerLat}, ${course.centerLng}`
  saveMsg.value = null
  errorMsg.value = null
  if (closeMobileDrawer) {
    mobileDrawerOpen.value = false
  }

  try {
    const res = await fetch(`/api/golf/courses/${course.id}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as {
      holes: Array<{
        holeNumber: number
        par: number | null
        handicap: number | null
        teePoint: LatLng | null
        greenCenter: LatLng | null
        greenPolygon: LatLng[] | null
      }>
    }

    holes.value = data.holes.map((h) => ({
      holeNumber: h.holeNumber,
      par: h.par,
      handicap: h.handicap,
      teePoint: h.teePoint,
      greenCenter: h.greenCenter,
      greenPolygon: h.greenPolygon ?? [],
    }))

    if (holes.value.length === 0) {
      init18Holes()
    } else {
      activeHoleIdx.value = 0
    }

    if (map) {
      map.jumpTo({ center: [course.centerLng, course.centerLat], zoom: 16 })
      requestAnimationFrame(() => {
        map?.resize()
        renderMapOverlays()
      })
    }
    renderMapOverlays()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  }
}

async function saveCourseHoles() {
  if (!currentCourse.value) return
  saving.value = true
  saveMsg.value = null
  errorMsg.value = null

  try {
    const validHoles = holes.value.filter((h) => h.teePoint || h.greenCenter)
    const res = await fetch(`/api/golf/courses/${currentCourse.value.id}/holes`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holes: validHoles.map((h) => ({
          holeNumber: h.holeNumber,
          par: h.par,
          handicap: h.handicap,
          teePoint: h.teePoint,
          greenCenter: h.greenCenter,
          greenPolygon: h.greenPolygon.length >= 3 ? h.greenPolygon : null,
        })),
        markVerified: markVerified.value,
      }),
    })

    if (!res.ok) {
      const txt = await res.text()
      throw new Error(`Lưu thất bại (${res.status}): ${txt}`)
    }

    const updated = (await res.json()) as { course: CourseItem }
    const idx = courses.value.findIndex((c) => c.id === updated.course.id)
    if (idx !== -1) {
      courses.value[idx] = { ...courses.value[idx]!, ...updated.course }
    }
    saveMsg.value = `Đã lưu ${validHoles.length} hố vào Neon Postgres (${updated.course.status})!`
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}

watch(activeHoleIdx, () => {
  const h = activeHole.value
  if (map && h) {
    const focus = h.teePoint ?? h.greenCenter
    if (focus) map.easeTo({ center: [focus.lng, focus.lat], duration: 300 })
  }
  renderMapOverlays()
})

watch(filteredCourses, (list) => {
  if (list.length > 0 && !list.some((c) => c.id === selectedCourseId.value)) {
    selectCourse(list[0]!)
  }
})

onMounted(async () => {
  try {
    const res = await fetch('/api/golf/courses')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = (await res.json()) as { courses: CourseItem[] }
    courses.value = data.courses

    const mod = await import('maplibre-gl')
    maplibregl = (mod.default ?? mod) as typeof import('maplibre-gl')
    await nextTick()

    if (mapContainer.value) {
      const first = courses.value[0]
      map = new maplibregl.Map({
        container: mapContainer.value,
        center: first ? [first.centerLng, first.centerLat] : [106.9, 10.86],
        zoom: 16,
        maxZoom: 20,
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

      map.on('render', renderMapOverlays)
      map.on('resize', renderMapOverlays)

      map.on('click', (e) => {
        const h = activeHole.value
        if (!h) return
        const pt: LatLng = {
          lat: Number(e.lngLat.lat.toFixed(6)),
          lng: Number(e.lngLat.lng.toFixed(6)),
        }

        if (drawMode.value === 'tee') {
          h.teePoint = pt
        } else if (drawMode.value === 'green_point') {
          h.greenCenter = pt
          h.greenPolygon = []
        } else if (drawMode.value === 'green_poly') {
          h.greenPolygon.push(pt)
          h.greenCenter = computeCentroid(h.greenPolygon)
        }
        renderMapOverlays()
      })

      const queryCourseId = typeof route.query.courseId === 'string' ? route.query.courseId : ''
      const initialCourse = courses.value.find((c) => c.id === queryCourseId) ?? first
      if (initialCourse) {
        await selectCourse(initialCourse)
      }

      // Automatically prioritize courses closest to current GPS location
      if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            sortCoursesByUserPos(pos.coords.latitude, pos.coords.longitude)
          },
          () => {
            // Ignore if GPS denied
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
        )
      }
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  }
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
})
</script>

<template>
  <div class="fixed inset-0 h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col overflow-hidden touch-manipulation">
    <!-- Compact Responsive Header -->
    <header class="border-b border-slate-800 bg-slate-900 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shrink-0 z-[1200]">
      <div class="flex items-center gap-2 min-w-0">
        <NuxtLink
          to="/play"
          class="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 shrink-0"
        >
          ← /play
        </NuxtLink>
        <div class="min-w-0">
          <h1 class="text-xs sm:text-sm font-bold truncate">Course Mapper</h1>
          <p class="text-[10px] text-slate-400 truncate hidden sm:block">
            Chấm Tee &amp; vẽ đa giác Green → Lưu Neon Postgres
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          class="lg:hidden px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-100"
          @click="mobileDrawerOpen = !mobileDrawerOpen"
        >
          {{ mobileDrawerOpen ? '✕ Bản đồ' : '⚙️ Sân & Hố' }}
        </button>

        <label class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer">
          <input v-model="markVerified" type="checkbox" class="accent-emerald-500">
          Duyệt
        </label>

        <button
          :disabled="saving || !currentCourse"
          class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition"
          @click="saveCourseHoles"
        >
          {{ saving ? 'Đang lưu...' : '💾 Lưu' }}
        </button>
      </div>
    </header>

    <!-- Body: Desktop 2-col, Mobile full-screen map + slide-over drawer -->
    <div class="relative flex-1 flex min-h-0">
      <!-- Sidebar (Desktop static, Mobile overlay drawer) -->
      <aside
        class="border-r border-slate-800 bg-slate-900/95 backdrop-blur-md p-3 flex flex-col gap-3 overflow-y-auto z-[1100] transition-transform duration-200 w-full max-w-sm lg:w-[360px] lg:static lg:translate-x-0 shrink-0"
        :class="
          mobileDrawerOpen
            ? 'absolute inset-y-0 left-0 translate-x-0 shadow-2xl'
            : 'absolute inset-y-0 left-0 -translate-x-full pointer-events-none lg:pointer-events-auto'
        "
      >
        <!-- Course filter & list -->
        <div class="space-y-2">
          <div class="flex gap-1.5">
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Tìm sân (không cần dấu, VD: long bien)..."
              class="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
            >
            <button
              class="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold shrink-0"
              @click="showAddCourse = !showAddCourse"
            >
              + Sân
            </button>
          </div>

          <div v-if="showAddCourse" class="p-2.5 rounded-xl bg-slate-950 border border-emerald-500/40 space-y-2">
            <div class="text-[11px] font-bold text-emerald-300">Thêm sân golf mới (nếu OSM thiếu)</div>
            <input
              v-model="newCourseName"
              type="text"
              placeholder="Tên sân (VD: Sân Golf Tam Đảo)"
              class="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
            >
            <input
              v-model="newCourseCoords"
              type="text"
              placeholder="Dán tọa độ Google Maps (VD: 21.4098, 105.6267)"
              class="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white font-mono"
            >
            <button
              :disabled="creatingCourse"
              class="w-full py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-bold"
              @click="createNewCourse"
            >
              {{ creatingCourse ? 'Đang tạo...' : 'Tạo sân & mở bản đồ' }}
            </button>
          </div>
          <div class="grid grid-cols-3 gap-1 text-[11px]">
            <button
              class="px-2 py-1.5 rounded-lg font-semibold transition text-center"
              :class="
                statusFilter === 'all'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              "
              @click="statusFilter = 'all'"
            >
              Tất cả ({{ approvalCounts.all }})
            </button>
            <button
              class="px-2 py-1.5 rounded-lg font-semibold transition text-center"
              :class="
                statusFilter === 'approved'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-emerald-300 hover:bg-slate-700'
              "
              @click="statusFilter = 'approved'"
            >
              ✅ Đã duyệt ({{ approvalCounts.approved }})
            </button>
            <button
              class="px-2 py-1.5 rounded-lg font-semibold transition text-center"
              :class="
                statusFilter === 'pending'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
              "
              @click="statusFilter = 'pending'"
            >
              ⏳ Chưa duyệt ({{ approvalCounts.pending }})
            </button>
          </div>

          <div class="max-h-48 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 divide-y divide-slate-800/80">
            <div v-if="filteredCourses.length === 0" class="p-3 text-center text-xs text-slate-500">
              Không có sân nào khớp bộ lọc
            </div>
            <button
              v-for="c in filteredCourses"
              :key="c.id"
              class="w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition"
              :class="
                c.id === selectedCourseId
                  ? 'bg-emerald-500/20 text-emerald-200 font-bold'
                  : 'text-slate-200 hover:bg-slate-800/80'
              "
              @click="selectCourse(c, true)"
            >
              <span class="truncate">{{ c.name }}</span>
              <div class="flex items-center gap-1.5 shrink-0">
                <span v-if="c.distanceKm != null" class="text-[10px] text-sky-300 font-mono">
                  {{ c.distanceKm }}km
                </span>
                <span
                  class="text-[10px] px-1.5 py-0.5 rounded font-semibold whitespace-nowrap"
                  :class="
                    c.status === 'verified'
                      ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                      : c.status === 'complete'
                        ? 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                        : c.status === 'partial'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                          : 'bg-slate-800 text-slate-400 border border-slate-700'
                  "
                >
                  {{
                    c.status === 'verified'
                      ? `✅ Duyệt · ${c.holesCount}h`
                      : c.status === 'complete'
                        ? `🌐 OSM · ${c.holesCount}h`
                        : c.status === 'partial'
                          ? `✏️ Nháp · ${c.holesCount}h`
                          : '⏳ Chưa vẽ'
                  }}
                </span>
              </div>
            </button>
          </div>
        </div>

        <div v-if="saveMsg" class="p-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-300">
          {{ saveMsg }}
        </div>
        <div v-if="errorMsg" class="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">
          {{ errorMsg }}
        </div>

        <!-- Edit Course Center Coordinates -->
        <div v-if="currentCourse" class="bg-slate-900 border border-slate-800 rounded-xl p-2.5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold text-sky-300">📍 Tọa độ tâm sân (khi bấm chọn sân)</span>
            <button
              class="text-[10px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              @click="fillCenterFromCurrentMap"
            >
              Lấy tâm map
            </button>
          </div>
          <div class="flex gap-1.5">
            <input
              v-model="editCenterCoords"
              type="text"
              placeholder="21.4098, 105.6267"
              class="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-sky-400"
            >
            <button
              :disabled="updatingCenter"
              class="px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 hover:bg-sky-500/30 text-sky-300 text-xs font-bold shrink-0"
              @click="updateCourseCenter"
            >
              {{ updatingCenter ? '...' : 'Cập nhật' }}
            </button>
          </div>
        </div>

        <!-- Hole selector -->
        <div class="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">Danh sách hố ({{ holes.length }})</span>
            <div class="flex gap-1">
              <button
                class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200"
                @click="init18Holes"
              >
                Tạo 18 hố
              </button>
              <button
                class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-emerald-300"
                @click="addHole"
              >
                + Hố
              </button>
            </div>
          </div>

          <div class="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
            <button
              v-for="(h, idx) in holes"
              :key="`${h.holeNumber}-${idx}`"
              class="w-9 h-7 rounded text-xs font-bold transition relative"
              :class="
                idx === activeHoleIdx
                  ? 'bg-emerald-500 text-slate-950'
                  : h.teePoint && h.greenCenter
                    ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              "
              @click="activeHoleIdx = idx"
            >
              {{ h.holeNumber }}
            </button>
          </div>
        </div>

        <!-- Active hole editor -->
        <div v-if="activeHole" class="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-sm font-extrabold text-white">Đang vẽ: Hố {{ activeHole.holeNumber }}</span>
            <span v-if="activeHoleYards" class="text-xs font-mono text-emerald-400">
              ~{{ activeHoleYards }} yds
            </span>
          </div>

          <!-- Par picker -->
          <div class="flex items-center gap-2">
            <span class="text-xs text-slate-400 w-12">Par:</span>
            <button
              v-for="p in [3, 4, 5]"
              :key="p"
              class="flex-1 py-1 rounded-lg text-xs font-bold transition"
              :class="
                activeHole.par === p
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              "
              @click="activeHole.par = p"
            >
              Par {{ p }}
            </button>
          </div>

          <!-- Click mode -->
          <div class="space-y-1.5">
            <div class="text-[11px] font-semibold text-slate-400 uppercase">Chế độ click trên bản đồ</div>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                class="py-2 px-1 rounded-lg text-[11px] font-bold border transition"
                :class="
                  drawMode === 'tee'
                    ? 'bg-blue-500/20 border-blue-400 text-blue-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                "
                @click="drawMode = 'tee'"
              >
                1. Chấm Tee
              </button>
              <button
                class="py-2 px-1 rounded-lg text-[11px] font-bold border transition"
                :class="
                  drawMode === 'green_poly'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                "
                @click="drawMode = 'green_poly'"
              >
                2. Vẽ Green
              </button>
              <button
                class="py-2 px-1 rounded-lg text-[11px] font-bold border transition"
                :class="
                  drawMode === 'green_point'
                    ? 'bg-red-500/20 border-red-400 text-red-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                "
                @click="drawMode = 'green_point'"
              >
                Tâm cờ nhanh
              </button>
            </div>
          </div>

          <div class="text-[11px] text-slate-400 space-y-1">
            <div>
              Tee:
              <span class="text-slate-200 font-mono">
                {{ activeHole.teePoint ? `${activeHole.teePoint.lat}, ${activeHole.teePoint.lng}` : 'Chưa chấm' }}
              </span>
            </div>
            <div>
              Green:
              <span class="text-slate-200 font-mono">
                {{
                  activeHole.greenCenter
                    ? `${activeHole.greenPolygon.length} đỉnh (${activeHole.greenCenter.lat}, ${activeHole.greenCenter.lng})`
                    : 'Chưa chấm'
                }}
              </span>
            </div>
          </div>

          <div class="flex gap-2">
            <button
              class="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
              @click="undoGreenPoint"
            >
              Hoàn tác đỉnh Green
            </button>
            <button
              class="flex-1 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/60 text-xs text-rose-300"
              @click="clearActiveGreen"
            >
              Xóa Green
            </button>
          </div>

          <button
            class="lg:hidden w-full py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold"
            @click="mobileDrawerOpen = false"
          >
            Quay lại bản đồ để chấm →
          </button>
        </div>
      </aside>

      <!-- Full-height Map -->
      <main class="relative flex-1 min-h-0 isolate">
        <div ref="mapContainer" class="w-full h-full" />
        <canvas
          ref="overlayCanvas"
          class="absolute inset-0 w-full h-full pointer-events-none z-[10]"
        />

        <!-- Mobile floating quick draw bar at bottom of map -->
        <div
          v-if="activeHole && !mobileDrawerOpen"
          class="lg:hidden absolute inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-[500] bg-slate-950/92 backdrop-blur-md border border-slate-700 rounded-2xl p-2 shadow-2xl space-y-2"
        >
          <div class="flex items-center justify-between gap-2 px-1">
            <div class="text-xs font-bold text-white truncate">
              {{ currentCourse?.name }}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                class="w-7 h-7 rounded bg-slate-800 text-xs font-bold disabled:opacity-30"
                :disabled="activeHoleIdx <= 0"
                @click="activeHoleIdx--"
              >
                ‹
              </button>
              <span class="text-xs font-extrabold text-emerald-300 px-1">
                Hố {{ activeHole.holeNumber }}
              </span>
              <button
                class="w-7 h-7 rounded bg-slate-800 text-xs font-bold disabled:opacity-30"
                :disabled="activeHoleIdx >= holes.length - 1"
                @click="activeHoleIdx++"
              >
                ›
              </button>
            </div>
          </div>

          <div class="grid grid-cols-4 gap-1.5">
            <button
              class="py-2 rounded-lg text-[11px] font-bold border"
              :class="
                drawMode === 'tee'
                  ? 'bg-blue-500/25 border-blue-400 text-blue-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              "
              @click="drawMode = 'tee'"
            >
              1. Tee
            </button>
            <button
              class="py-2 rounded-lg text-[11px] font-bold border"
              :class="
                drawMode === 'green_poly'
                  ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              "
              @click="drawMode = 'green_poly'"
            >
              2. Green
            </button>
            <button
              class="py-2 rounded-lg text-[11px] font-bold bg-slate-800 border border-slate-700 text-slate-200"
              @click="undoGreenPoint"
            >
              ↶ Undo
            </button>
            <button
              class="py-2 rounded-lg text-[11px] font-bold bg-rose-950/70 border border-rose-800/60 text-rose-300"
              @click="clearActiveGreen"
            >
              Xóa G
            </button>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>
