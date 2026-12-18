<script setup lang="ts">
import { CLUB_MAP } from '../../../shared/constants/clubs'
import type { SwingPhase } from '../../../shared/types/pose'
import type { SwingReportDto } from '../../../shared/types/scoring'

const route = useRoute()
const { locale } = useI18n()
const { phaseDetectorSource, phaseDetectorConfidence, latestReport } = useSwingFlow()
const sessionId = computed(() => String(route.params.id))

const activeDetectorSource = computed(() =>
  latestReport.value?.id === sessionId.value ? phaseDetectorSource.value : undefined,
)
const activeDetectorConfidence = computed(() =>
  latestReport.value?.id === sessionId.value ? phaseDetectorConfidence.value : undefined,
)

const { data, pending, error } = await useFetch<{ session: SwingReportDto }>(
  () => `/api/sessions/${sessionId.value}`,
)

const report = computed(() => data.value?.session ?? null)
const activeAdvice = computed(() => {
  if (!report.value) return null
  return locale.value === 'ja' ? report.value.adviceJa : report.value.adviceVi
})

const clubLabel = computed(() => {
  if (!report.value) return ''
  const club = CLUB_MAP[report.value.clubType]
  return locale.value === 'ja' ? club.labelJa : club.labelVi
})

const measuredAngleCount = computed(() => {
  if (!report.value) return { measured: 0, total: 0 }
  const all = report.value.scoring.categories.flatMap((c) => c.criteria)
  return {
    measured: all.filter((c) => c.status !== 'unavailable').length,
    total: all.length,
  }
})

const phaseGalleryRef = ref<{ openByPhase: (phase: SwingPhase) => void } | null>(null)
function handleSelectPhase(phase: SwingPhase) {
  phaseGalleryRef.value?.openByPhase(phase)
}

// Detailed breakdown panels below the 8 phase images are collapsed by default
const openPanels = reactive({
  pillars: false,
  categories: false,
  angles: false,
})

const deleting = ref(false)
async function handleDelete() {
  if (!report.value || deleting.value) return
  deleting.value = true
  try {
    await $fetch(`/api/sessions/${report.value.id}`, { method: 'DELETE' })
    await navigateTo('/analyze')
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div v-if="pending" class="py-20 text-center text-sm text-slate-400">
    {{ $t('common.loading') }}
  </div>

  <div v-else-if="error || !report || !activeAdvice" class="py-16 text-center space-y-4">
    <p class="text-sm text-rose-400">{{ $t('report.notFound') }}</p>
    <NuxtLink to="/analyze" class="inline-block px-4 py-2 rounded-lg bg-emerald-600 text-sm font-semibold text-white">
      {{ $t('report.newSwing') }}
    </NuxtLink>
  </div>

  <div v-else class="space-y-4 pb-10">
    <!-- Block 1: Header -->
    <div class="flex items-center justify-between text-xs text-slate-400">
      <div>
        <span class="font-semibold text-white">{{ clubLabel }}</span>
      </div>
      <span>{{ new Date(report.createdAt).toLocaleString(locale === 'ja' ? 'ja-JP' : 'vi-VN') }}</span>
    </div>

    <!-- Block 2: Scorecard with transparent score breakdown -->
    <ReportScoreCard
      :total-score="report.totalScore"
      :grade-tier="report.gradeTier"
      :summary="activeAdvice.summary"
      :scoring="report.scoring"
      @select-phase="handleSelectPhase"
    />

    <!-- Block 3: 8 Phase Images with unified Pro %, Faults, Angle Issues & Per-Phase Fixes -->
    <ReportPhaseGallery
      ref="phaseGalleryRef"
      :frames="report.frames"
      :categories="report.scoring.categories"
      :major-faults="report.scoring.majorFaults"
      :total-deduction="report.scoring.totalDeduction"
      :phase-scores="report.scoring.proSimilarity?.phaseScores"
      :detector-source="activeDetectorSource"
      :detector-confidence="activeDetectorConfidence"
      hide-angle-table
    />

    <!-- Block 5: Bilingual AI Advice (Priority Fixes -> Drills -> Strengths) -->
    <ReportAiAdviceCard :advice="activeAdvice" :source="report.adviceSource" />

    <!-- Block 6: Collapsible Detailed Breakdown Sections -->
    <div class="space-y-2.5">
      <!-- 6a. 4 Skill Pillars (Toggle) -->
      <section
        v-if="report.scoring.pillars?.length"
        class="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden"
      >
        <button
          type="button"
          class="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition"
          @click="openPanels.pillars = !openPanels.pillars"
        >
          <span class="text-sm font-semibold text-white">{{ $t('pillars.title') }}</span>
          <span class="text-slate-400 text-xs">{{ openPanels.pillars ? '▴' : '▾' }}</span>
        </button>

        <div v-if="openPanels.pillars" class="px-4 pb-4 pt-3 border-t border-slate-800/80">
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div
              v-for="pillar in report.scoring.pillars"
              :key="pillar.id"
              class="rounded-xl bg-slate-950/85 border border-slate-800/90 p-3 space-y-2"
            >
              <div class="flex items-center justify-between gap-1">
                <span class="text-[11px] font-medium text-slate-300">
                  {{ $t(`pillars.${pillar.id}`) }}
                </span>
                <span
                  class="text-sm font-black font-mono"
                  :class="
                    pillar.score >= 85
                      ? 'text-emerald-400'
                      : pillar.score >= 70
                        ? 'text-sky-400'
                        : pillar.score >= 55
                          ? 'text-amber-400'
                          : 'text-rose-400'
                  "
                >
                  {{ pillar.score }}
                </span>
              </div>
              <div class="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  class="h-full rounded-full transition-all"
                  :class="
                    pillar.score >= 85
                      ? 'bg-emerald-400'
                      : pillar.score >= 70
                        ? 'bg-sky-400'
                        : pillar.score >= 55
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                  "
                  :style="{ width: `${Math.min(100, pillar.score)}%` }"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 6c. 5 Category Bars (Toggle) -->
      <section class="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
        <button
          type="button"
          class="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition"
          @click="openPanels.categories = !openPanels.categories"
        >
          <span class="text-sm font-semibold text-white">{{ $t('report.categoryBreakdown') }}</span>
          <span class="text-slate-400 text-xs">{{ openPanels.categories ? '▴' : '▾' }}</span>
        </button>

        <div v-if="openPanels.categories" class="px-4 pb-4 pt-3 border-t border-slate-800/80">
          <ReportCategoryBars :categories="report.scoring.categories" bare />
        </div>
      </section>

      <!-- 6d. Angle Measurements Table (Toggle) -->
      <section class="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
        <button
          type="button"
          class="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition"
          @click="openPanels.angles = !openPanels.angles"
        >
          <span class="text-sm font-semibold text-white">{{ $t('report.angleTable') }}</span>
          <div class="flex items-center gap-2 shrink-0">
            <span class="text-[11px] font-mono text-slate-400">
              {{ measuredAngleCount.measured }} / {{ measuredAngleCount.total }}
            </span>
            <span class="text-slate-400 text-xs">{{ openPanels.angles ? '▴' : '▾' }}</span>
          </div>
        </button>

        <div v-if="openPanels.angles" class="px-4 pb-4 pt-2 border-t border-slate-800/80">
          <ReportAngleTable :categories="report.scoring.categories" />
        </div>
      </section>
    </div>

    <!-- Block 7: Actions & Disclaimer -->
    <div class="grid grid-cols-3 gap-2.5 pt-1">
      <NuxtLink
        to="/analyze/record"
        class="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-center text-xs font-semibold text-white transition"
      >
        {{ $t('report.newSwing') }}
      </NuxtLink>
      <NuxtLink
        to="/analyze"
        class="py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-center text-xs font-semibold text-slate-200 transition"
      >
        {{ $t('report.changeClub') }}
      </NuxtLink>
      <button
        type="button"
        :disabled="deleting"
        class="py-3 rounded-xl bg-rose-950/70 hover:bg-rose-900 border border-rose-800/60 text-xs font-semibold text-rose-300 transition"
        @click="handleDelete"
      >
        {{ deleting ? '...' : $t('report.deleteSession') }}
      </button>
    </div>

    <CommonMedicalDisclaimer />
  </div>
</template>
