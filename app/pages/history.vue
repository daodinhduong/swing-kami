<script setup lang="ts">
import { CLUB_MAP } from '../../shared/constants/clubs'
import type { ClubType } from '../../shared/types/profile'
import type { GradeTier, SwingSessionSummaryDto } from '../../shared/types/scoring'

const { locale, t } = useI18n()
const deviceId = useDeviceId()

const sessions = ref<SwingSessionSummaryDto[]>([])
const loading = ref(true)
const errorMessage = ref<string | null>(null)

const selectedClub = ref<'all' | ClubType>('all')

const pendingDeleteId = ref<string | null>(null)
const deletingId = ref<string | null>(null)

async function loadSessions() {
  loading.value = true
  errorMessage.value = null
  try {
    if (!deviceId.value) {
      sessions.value = []
      return
    }
    const res = await $fetch<{ sessions: SwingSessionSummaryDto[] }>('/api/sessions', {
      headers: { 'x-device-id': deviceId.value },
    })
    sessions.value = res.sessions ?? []
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Failed to load history'
  } finally {
    loading.value = false
  }
}

onMounted(loadSessions)

// Clubs actually present in user history, sorted by standard club order
const availableClubs = computed<ClubType[]>(() => {
  const unique = new Set<ClubType>(sessions.value.map((s) => s.clubType))
  return Array.from(unique).sort((a, b) => CLUB_MAP[a].order - CLUB_MAP[b].order)
})

const filteredSessions = computed(() =>
  sessions.value.filter((s) => {
    if (selectedClub.value !== 'all' && s.clubType !== selectedClub.value) return false
    return true
  }),
)

const hasActiveFilter = computed(() => selectedClub.value !== 'all')

function clearFilters() {
  selectedClub.value = 'all'
}

// Compute score delta vs the immediately previous session with the same club
const deltaBySessionId = computed(() => {
  const map = new Map<string, number>()
  const lastScoreByClub = new Map<ClubType, number>()
  // Iterate oldest -> newest so each session compares against its chronological predecessor
  const chronological = [...sessions.value].reverse()
  for (const s of chronological) {
    const prev = lastScoreByClub.get(s.clubType)
    if (prev != null) {
      map.set(s.id, Math.round(s.totalScore - prev))
    }
    lastScoreByClub.set(s.clubType, s.totalScore)
  }
  return map
})

// Summary KPIs for the currently filtered sessions (including Consistency Index when >= 3 swings)
const stats = computed(() => {
  const list = filteredSessions.value
  if (!list.length) {
    return { count: 0, avg: 0, best: 0, consistency: null as number | null }
  }
  const sum = list.reduce((acc, s) => acc + s.totalScore, 0)
  const best = Math.max(...list.map((s) => s.totalScore))

  let consistency: number | null = null
  if (list.length >= 3) {
    const window = list.slice(0, 10).map((s) => s.totalScore)
    const mean = window.reduce((a, b) => a + b, 0) / window.length
    const variance = window.reduce((acc, v) => acc + (v - mean) ** 2, 0) / window.length
    const stdDev = Math.sqrt(variance)
    consistency = Math.min(100, Math.max(0, Math.round(100 - stdDev * 4.5)))
  }

  return {
    count: list.length,
    avg: Math.round(sum / list.length),
    best: Math.round(best),
    consistency,
  }
})

// Sparkline points (oldest -> newest, up to 15 latest filtered sessions)
const sparkline = computed(() => {
  const recent = [...filteredSessions.value].slice(0, 15).reverse()
  if (recent.length < 2) return null

  const width = 320
  const height = 72
  const padX = 12
  const padY = 10
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const scores = recent.map((s) => s.totalScore)
  const minVal = Math.max(0, Math.min(...scores, 45) - 5)
  const maxVal = Math.min(100, Math.max(...scores, 85) + 5)
  const span = Math.max(10, maxVal - minVal)

  const points = recent.map((s, idx) => {
    const x = padX + (idx / (recent.length - 1)) * innerW
    const y = padY + innerH - ((s.totalScore - minVal) / span) * innerH
    return {
      id: s.id,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      score: Math.round(s.totalScore),
      tier: s.gradeTier,
    }
  })

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ')
  const area = `${padX},${height - padY} ${polyline} ${width - padX},${height - padY}`

  return { width, height, points, polyline, area }
})

// Group filtered sessions by calendar date (Today / Yesterday / formatted date)
interface SessionGroup {
  key: string
  label: string
  items: SwingSessionSummaryDto[]
}

const groupedSessions = computed<SessionGroup[]>(() => {
  const groups = new Map<string, SessionGroup>()
  const now = new Date()
  const todayKey = toDateKey(now)
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = toDateKey(yesterday)

  for (const s of filteredSessions.value) {
    const d = new Date(s.createdAt)
    const key = toDateKey(d)
    if (!groups.has(key)) {
      let label: string
      if (key === todayKey) {
        label = t('history.today')
      } else if (key === yesterdayKey) {
        label = t('history.yesterday')
      } else {
        label = d.toLocaleDateString(locale.value === 'ja' ? 'ja-JP' : 'vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      }
      groups.set(key, { key, label, items: [] })
    }
    groups.get(key)!.items.push(s)
  }

  return Array.from(groups.values())
})

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(locale.value === 'ja' ? 'ja-JP' : 'vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function clubLabel(clubType: ClubType): string {
  const club = CLUB_MAP[clubType]
  return locale.value === 'ja' ? club.labelJa : club.labelVi
}

function tierTextClass(tier: GradeTier): string {
  switch (tier) {
    case 'excellent':
      return 'text-emerald-400'
    case 'good':
      return 'text-sky-400'
    case 'developing':
      return 'text-amber-400'
    default:
      return 'text-rose-400'
  }
}

function tierBadgeClass(tier: GradeTier): string {
  switch (tier) {
    case 'excellent':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
    case 'good':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/35'
    case 'developing':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35'
    default:
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35'
  }
}

function tierDotColor(tier: GradeTier): string {
  switch (tier) {
    case 'excellent':
      return '#34d399'
    case 'good':
      return '#38bdf8'
    case 'developing':
      return '#fbbf24'
    default:
      return '#fb7185'
  }
}

async function handleDelete(id: string) {
  if (deletingId.value) return
  if (pendingDeleteId.value !== id) {
    pendingDeleteId.value = id
    setTimeout(() => {
      if (pendingDeleteId.value === id) pendingDeleteId.value = null
    }, 3500)
    return
  }

  deletingId.value = id
  try {
    await $fetch(`/api/sessions/${id}`, { method: 'DELETE' })
    sessions.value = sessions.value.filter((s) => s.id !== id)
    pendingDeleteId.value = null
  } finally {
    deletingId.value = null
  }
}
</script>

<template>
  <div class="space-y-5 pb-10">
    <!-- Header -->
    <div class="flex items-start justify-between gap-3">
      <div class="space-y-1">
        <h1 class="text-xl font-bold text-white">{{ $t('history.title') }}</h1>
        <p class="text-xs text-slate-400">{{ $t('history.subtitle') }}</p>
      </div>
      <NuxtLink
        to="/analyze/record"
        class="shrink-0 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition"
      >
        + {{ $t('report.newSwing') }}
      </NuxtLink>
    </div>

    <!-- Skeleton Loading -->
    <div v-if="loading" class="space-y-3">
      <div class="grid grid-cols-3 gap-2.5">
        <div v-for="i in 3" :key="i" class="h-18 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
      </div>
      <div
        v-for="i in 4"
        :key="`sk-${i}`"
        class="h-24 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse"
      />
    </div>

    <!-- Error State -->
    <div
      v-else-if="errorMessage"
      class="rounded-2xl bg-rose-950/50 border border-rose-800/60 p-5 text-center space-y-3"
    >
      <p class="text-sm text-rose-200">{{ errorMessage }}</p>
      <button
        type="button"
        class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
        @click="loadSessions"
      >
        Thử lại
      </button>
    </div>

    <!-- Empty State (no sessions at all) -->
    <div
      v-else-if="!sessions.length"
      class="rounded-2xl bg-slate-900 border border-slate-800 p-8 text-center space-y-4"
    >
      <div class="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 text-xl font-bold">
        神
      </div>
      <div class="space-y-1">
        <h2 class="text-base font-semibold text-white">{{ $t('history.emptyTitle') }}</h2>
        <p class="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
          {{ $t('history.emptyDesc') }}
        </p>
      </div>
      <NuxtLink
        to="/analyze/record"
        class="inline-block px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white transition"
      >
        {{ $t('history.emptyCta') }}
      </NuxtLink>
    </div>

    <!-- Populated History -->
    <template v-else>
      <!-- Block 1: Progress Summary + Sparkline -->
      <section class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3.5">
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
          <div class="rounded-xl bg-slate-950/80 border border-slate-800/80 py-2.5 px-2">
            <div class="text-[11px] text-slate-400">{{ $t('history.totalSwings') }}</div>
            <div class="text-xl font-black font-mono text-white mt-0.5">{{ stats.count }}</div>
          </div>
          <div class="rounded-xl bg-slate-950/80 border border-slate-800/80 py-2.5 px-2">
            <div class="text-[11px] text-slate-400">{{ $t('history.avgScore') }}</div>
            <div class="text-xl font-black font-mono text-sky-400 mt-0.5">{{ stats.avg }}</div>
          </div>
          <div class="rounded-xl bg-slate-950/80 border border-slate-800/80 py-2.5 px-2">
            <div class="text-[11px] text-slate-400">{{ $t('history.bestScore') }}</div>
            <div class="text-xl font-black font-mono text-emerald-400 mt-0.5">{{ stats.best }}</div>
          </div>
          <div class="rounded-xl bg-slate-950/80 border border-slate-800/80 py-2.5 px-2">
            <div class="text-[11px] text-slate-400">{{ $t('history.consistency') }}</div>
            <div
              class="text-xl font-black font-mono mt-0.5"
              :class="
                stats.consistency == null
                  ? 'text-slate-600'
                  : stats.consistency >= 80
                    ? 'text-emerald-400'
                    : stats.consistency >= 65
                      ? 'text-sky-400'
                      : stats.consistency >= 50
                        ? 'text-amber-400'
                        : 'text-rose-400'
              "
            >
              {{ stats.consistency != null ? `${stats.consistency}%` : '—' }}
            </div>
          </div>
        </div>

        <div v-if="sparkline" class="space-y-1.5">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <span>{{ $t('history.trendTitle') }}</span>
            <span class="font-mono text-slate-500">{{ sparkline.points.length }} swings</span>
          </div>
          <svg
            :viewBox="`0 0 ${sparkline.width} ${sparkline.height}`"
            class="w-full h-18 overflow-visible"
            role="img"
            :aria-label="$t('history.trendTitle')"
          >
            <defs>
              <linearGradient id="historySparkFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#10b981" stop-opacity="0.28" />
                <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
              </linearGradient>
            </defs>
            <polygon :points="sparkline.area" fill="url(#historySparkFill)" />
            <polyline
              :points="sparkline.polyline"
              fill="none"
              stroke="#34d399"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle
              v-for="pt in sparkline.points"
              :key="pt.id"
              :cx="pt.x"
              :cy="pt.y"
              r="3.2"
              :fill="tierDotColor(pt.tier)"
              stroke="#020617"
              stroke-width="1.2"
            >
              <title>{{ pt.score }} / 100</title>
            </circle>
          </svg>
        </div>
      </section>

      <!-- Block 2: Club Filter Chips -->
      <section v-if="availableClubs.length > 1">
        <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition"
            :class="selectedClub === 'all'
              ? 'bg-emerald-600/20 border-emerald-400 text-emerald-300'
              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'"
            @click="selectedClub = 'all'"
          >
            {{ $t('history.allClubs') }}
          </button>
          <button
            v-for="club in availableClubs"
            :key="club"
            type="button"
            class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition"
            :class="selectedClub === club
              ? 'bg-emerald-600/20 border-emerald-400 text-emerald-300'
              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'"
            @click="selectedClub = club"
          >
            {{ CLUB_MAP[club].shortLabel }}
          </button>
        </div>
      </section>

      <!-- Filtered Empty -->
      <div
        v-if="!groupedSessions.length"
        class="rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center space-y-3"
      >
        <p class="text-sm text-slate-400">{{ $t('history.noFilterMatch') }}</p>
        <button
          v-if="hasActiveFilter"
          type="button"
          class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
          @click="clearFilters"
        >
          {{ $t('history.clearFilters') }}
        </button>
      </div>

      <!-- Block 3: Date-Grouped Session Cards -->
      <div v-else class="space-y-5">
        <section v-for="group in groupedSessions" :key="group.key" class="space-y-2.5">
          <div class="flex items-center justify-between px-1">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {{ group.label }}
            </h2>
            <span class="text-[11px] font-mono text-slate-500">{{ group.items.length }}</span>
          </div>

          <div class="space-y-2.5">
            <NuxtLink
              v-for="item in group.items"
              :key="item.id"
              :to="`/result/${item.id}`"
              class="flex items-center gap-3 rounded-2xl bg-slate-900 hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 p-3 transition"
            >
              <!-- Left: Thumbnail -->
              <div class="shrink-0 w-14 aspect-[3/4] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                <img
                  v-if="item.thumbnailUrl"
                  :src="item.thumbnailUrl"
                  :alt="clubLabel(item.clubType)"
                  loading="lazy"
                  class="w-full h-full object-cover"
                >
                <span v-else class="text-sm font-bold text-slate-600">神</span>
              </div>

              <!-- Middle: Context -->
              <div class="min-w-0 flex-1 space-y-1.5">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-sm font-semibold text-white truncate">
                    {{ clubLabel(item.clubType) }}
                  </span>
                </div>

                <div class="flex items-center gap-2 flex-wrap text-[11px] text-slate-400">
                  <span class="font-mono">{{ formatTime(item.createdAt) }}</span>
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                    :class="tierBadgeClass(item.gradeTier)"
                  >
                    {{ $t(`grade.${item.gradeTier}`) }}
                  </span>
                </div>

                <div v-if="item.goalOrIssue" class="text-[11px] text-slate-500 truncate">
                  {{ $t(`goal.${item.goalOrIssue}`) }}
                </div>
              </div>

              <!-- Right: Score + Delta + Delete -->
              <div class="shrink-0 flex flex-col items-end justify-between self-stretch gap-1">
                <div class="text-right">
                  <div class="text-2xl font-black font-mono leading-none" :class="tierTextClass(item.gradeTier)">
                    {{ Math.round(item.totalScore) }}
                  </div>
                  <div
                    v-if="deltaBySessionId.get(item.id) != null && deltaBySessionId.get(item.id) !== 0"
                    class="text-[10px] font-mono font-semibold mt-1"
                    :class="(deltaBySessionId.get(item.id) ?? 0) > 0 ? 'text-emerald-400' : 'text-rose-400'"
                  >
                    {{ (deltaBySessionId.get(item.id) ?? 0) > 0 ? `+${deltaBySessionId.get(item.id)} ↑` : `${deltaBySessionId.get(item.id)} ↓` }}
                  </div>
                </div>

                <button
                  type="button"
                  :disabled="deletingId === item.id"
                  class="px-2 py-0.5 rounded-md text-[10px] font-semibold transition"
                  :class="pendingDeleteId === item.id
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-500 hover:text-rose-300 hover:bg-rose-950/60'"
                  @click.prevent.stop="handleDelete(item.id)"
                >
                  {{
                    deletingId === item.id
                      ? '...'
                      : pendingDeleteId === item.id
                        ? $t('history.confirmDelete')
                        : $t('history.delete')
                  }}
                </button>
              </div>
            </NuxtLink>
          </div>
        </section>
      </div>

      <!-- Subtle device-storage note -->
      <p class="text-[11px] text-slate-500 text-center pt-2">
        {{ $t('history.deviceNote') }}
      </p>
    </template>
  </div>
</template>
