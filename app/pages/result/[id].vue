<script setup lang="ts">
import { CLUB_MAP } from '../../../shared/constants/clubs'
import { SWING_PHASES } from '../../../shared/types/pose'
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

  <div v-else class="space-y-5 pb-10">
    <!-- Block 1: Header -->
    <div class="flex items-center justify-between text-xs text-slate-400">
      <div>
        <span class="font-semibold text-white">{{ clubLabel }}</span>
        · {{ report.cameraView.toUpperCase() }}
      </div>
      <span>{{ new Date(report.createdAt).toLocaleString(locale === 'ja' ? 'ja-JP' : 'vi-VN') }}</span>
    </div>

    <!-- Block 2: Scorecard -->
    <ReportScoreCard
      :total-score="report.totalScore"
      :grade-tier="report.gradeTier"
      :summary="activeAdvice.summary"
    />

    <!-- Block 2b: GolfDB Pro Similarity (shown when Pro reference scoring is active) -->
    <div
      v-if="report.scoring.proSimilarity"
      class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3"
    >
      <div class="flex items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-semibold text-white">
            Độ giống chuẩn Pro GolfDB ({{ report.scoring.proSimilarity.sampleCount }} video)
          </h2>
          <p v-if="report.scoring.biomechanicalScore != null" class="text-[11px] text-slate-400">
            Sinh cơ học: <span class="font-mono text-slate-200">{{ report.scoring.biomechanicalScore }}</span>
            · Chuẩn Pro: <span class="font-mono text-emerald-300">{{ report.scoring.proSimilarity.overallSimilarity }}%</span>
          </p>
        </div>
        <span
          :class="[
            'px-2.5 py-1 rounded-full text-xs font-bold font-mono',
            report.scoring.proSimilarity.overallSimilarity >= 80
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              : report.scoring.proSimilarity.overallSimilarity >= 60
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                : 'bg-rose-500/15 text-rose-300 border border-rose-500/40',
          ]"
        >
          {{ report.scoring.proSimilarity.overallSimilarity }}%
        </span>
      </div>

      <div class="grid grid-cols-4 sm:grid-cols-8 gap-2">
        <div
          v-for="(phase, idx) in SWING_PHASES"
          :key="phase"
          class="rounded-xl bg-slate-950 border border-slate-800 px-2 py-2 text-center"
        >
          <div class="text-[10px] font-semibold text-slate-400">P{{ idx + 1 }}</div>
          <div
            :class="[
              'text-xs font-bold font-mono mt-0.5',
              (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 80
                ? 'text-emerald-400'
                : (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 60
                  ? 'text-amber-400'
                  : 'text-rose-400',
            ]"
          >
            {{ report.scoring.proSimilarity.phaseScores[phase] != null ? `${report.scoring.proSimilarity.phaseScores[phase]}%` : '—' }}
          </div>
        </div>
      </div>
    </div>

    <!-- Block 3: 5 Category Bars -->
    <ReportCategoryBars :categories="report.scoring.categories" />

    <!-- Block 4: 8 Phase Images & Angle Table -->
    <ReportPhaseGallery
      :frames="report.frames"
      :categories="report.scoring.categories"
      :detector-source="activeDetectorSource"
      :detector-confidence="activeDetectorConfidence"
    />

    <!-- Block 5: Bilingual AI Advice -->
    <ReportAiAdviceCard :advice="activeAdvice" :source="report.adviceSource" />

    <!-- Block 6: Actions & Disclaimer -->
    <div class="grid grid-cols-3 gap-2.5">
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
