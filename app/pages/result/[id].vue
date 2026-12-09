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
      </div>
      <span>{{ new Date(report.createdAt).toLocaleString(locale === 'ja' ? 'ja-JP' : 'vi-VN') }}</span>
    </div>

    <!-- Block 2: Scorecard -->
    <ReportScoreCard
      :total-score="report.totalScore"
      :grade-tier="report.gradeTier"
      :summary="activeAdvice.summary"
    />

    <!-- Block 2a: Major Faults Deduction Callout (shown when severe flaws are detected) -->
    <section
      v-if="report.scoring.majorFaults?.length"
      class="rounded-2xl bg-rose-950/35 border border-rose-500/35 p-4 space-y-2.5"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-rose-300">
          {{ $t('majorFault.title') }}
        </h2>
        <span
          v-if="report.scoring.totalDeduction"
          class="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold font-mono text-rose-300"
        >
          {{ $t('majorFault.deductionBadge', { pts: report.scoring.totalDeduction }) }}
        </span>
      </div>
      <div class="space-y-1.5">
        <div
          v-for="fault in report.scoring.majorFaults"
          :key="`${fault.id}-${fault.phase ?? ''}`"
          class="flex items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-rose-900/50 px-3 py-2 text-xs"
        >
          <span class="text-slate-100 font-medium">
            {{
              fault.id === 'weak_core_phase' && fault.phase
                ? $t('majorFault.weak_core_phase', { phase: $t(`phaseShort.${fault.phase}`) })
                : $t(`majorFault.${fault.id}`)
            }}
          </span>
          <span class="shrink-0 font-mono text-[11px] font-bold text-rose-400">
            {{ $t('majorFault.deductionBadge', { pts: fault.penalty }) }}
          </span>
        </div>
      </div>
    </section>

    <!-- Block 2a-2: 4 Skill Pillars (Posture, Power, Control, Rhythm) -->
    <section
      v-if="report.scoring.pillars?.length"
      class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3"
    >
      <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-300">
        {{ $t('pillars.title') }}
      </h2>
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
    </section>

    <!-- Block 2b: Consumer-friendly 8-Phase Form Quality -->
    <section
      v-if="report.scoring.proSimilarity"
      class="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-4"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="space-y-0.5">
          <h2 class="text-sm font-semibold text-white">
            {{ $t('proForm.title') }}
          </h2>
          <p class="text-xs text-slate-400">
            {{ $t('proForm.subtitle') }}
          </p>
        </div>
        <span
          :class="[
            'shrink-0 px-3 py-1 rounded-full text-xs font-bold font-mono border',
            report.scoring.proSimilarity.overallSimilarity >= 80
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              : report.scoring.proSimilarity.overallSimilarity >= 65
                ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                : report.scoring.proSimilarity.overallSimilarity >= 50
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40',
          ]"
        >
          {{ report.scoring.proSimilarity.overallSimilarity }}%
        </span>
      </div>

      <!-- Quick takeaway chips: Strongest vs Needs Focus -->
      <div
        v-if="report.scoring.proSimilarity.strongestPhase || report.scoring.proSimilarity.weakestPhase"
        class="flex flex-wrap gap-2"
      >
        <div
          v-if="report.scoring.proSimilarity.strongestPhase"
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px]"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span class="text-slate-400">{{ $t('proForm.bestPhase') }}:</span>
          <span class="font-semibold text-emerald-300">
            {{ $t(`phaseShort.${report.scoring.proSimilarity.strongestPhase}`) }}
          </span>
        </div>
        <div
          v-if="report.scoring.proSimilarity.weakestPhase"
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px]"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-rose-400" />
          <span class="text-slate-400">{{ $t('proForm.focusPhase') }}:</span>
          <span class="font-semibold text-rose-300">
            {{ $t(`phaseShort.${report.scoring.proSimilarity.weakestPhase}`) }}
          </span>
        </div>
      </div>

      <!-- 8 readable phase cards with progress bars -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div
          v-for="(phase, idx) in SWING_PHASES"
          :key="phase"
          :class="[
            'rounded-xl bg-slate-950/90 border p-2.5 space-y-2 transition',
            report.scoring.proSimilarity.weakestPhase === phase && (report.scoring.proSimilarity.phaseScores[phase] ?? 100) < 80
              ? 'border-rose-500/50 bg-rose-950/20'
              : 'border-slate-800/90',
          ]"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="text-[11px] font-medium text-slate-200 truncate">
              {{ idx + 1 }}. {{ $t(`phaseShort.${phase}`) }}
            </span>
            <span
              v-if="report.scoring.proSimilarity.weakestPhase === phase && (report.scoring.proSimilarity.phaseScores[phase] ?? 100) < 80"
              class="shrink-0 px-1.5 py-0.5 rounded bg-rose-500/20 text-[9px] font-semibold text-rose-300"
            >
              {{ $t('proForm.needsFocus') }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <div class="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                :class="[
                  'h-full rounded-full transition-all',
                  (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 80
                    ? 'bg-emerald-400'
                    : (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 65
                      ? 'bg-sky-400'
                      : (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 50
                        ? 'bg-amber-400'
                        : 'bg-rose-400',
                ]"
                :style="{ width: `${Math.min(100, report.scoring.proSimilarity.phaseScores[phase] ?? 0)}%` }"
              />
            </div>
            <span
              :class="[
                'text-xs font-bold font-mono w-9 text-right',
                (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 80
                  ? 'text-emerald-400'
                  : (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 65
                    ? 'text-sky-400'
                    : (report.scoring.proSimilarity.phaseScores[phase] ?? 0) >= 50
                      ? 'text-amber-400'
                      : 'text-rose-400',
              ]"
            >
              {{ report.scoring.proSimilarity.phaseScores[phase] != null ? `${report.scoring.proSimilarity.phaseScores[phase]}%` : '—' }}
            </span>
          </div>
        </div>
      </div>
    </section>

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
