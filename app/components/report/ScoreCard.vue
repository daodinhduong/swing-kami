<script setup lang="ts">
import { SWING_PHASES } from '../../../shared/types/pose'
import type { SwingPhase } from '../../../shared/types/pose'
import type { GradeTier, ScoringResult } from '../../../shared/types/scoring'

const props = defineProps<{
  totalScore: number
  gradeTier: GradeTier
  summary: string
  scoring?: ScoringResult
}>()

const emit = defineEmits<{
  (e: 'select-phase', phase: SwingPhase): void
}>()

const showDetails = ref(false)

const tierStyle = computed(() => {
  switch (props.gradeTier) {
    case 'excellent':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    case 'good':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40'
    case 'developing':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40'
    default:
      return 'bg-rose-500/20 text-rose-300 border-rose-500/40'
  }
})

function scoreTextClass(score: number): string {
  if (score >= 80) return 'text-emerald-400'
  if (score >= 65) return 'text-sky-400'
  if (score >= 50) return 'text-amber-400'
  return 'text-rose-400'
}

function scoreBarClass(score: number): string {
  if (score >= 80) return 'bg-emerald-400'
  if (score >= 65) return 'bg-sky-400'
  if (score >= 50) return 'bg-amber-400'
  return 'bg-rose-400'
}

const breakdown = computed(() => {
  const s = props.scoring
  if (!s) return null

  // Parse weights from appliedAdjustments (e.g. "pro_reference_golfdb:40_60")
  let bioWeight = s.proSimilarity ? 0.4 : 1
  let proWeight = s.proSimilarity ? 0.6 : 0
  for (const adj of s.appliedAdjustments ?? []) {
    const match = adj.match(/^pro_reference_golfdb:(\d+)_(\d+)$/)
    if (match) {
      const b = Number(match[1])
      const p = Number(match[2])
      if (b + p > 0) {
        bioWeight = b / (b + p)
        proWeight = p / (b + p)
      }
    }
  }

  // Parse AI Vision audit delta (e.g. "vision_audit:-4" or "vision_audit:+2")
  let visionDelta = 0
  for (const adj of s.appliedAdjustments ?? []) {
    const match = adj.match(/^vision_audit:([+-]?\d+)$/)
    if (match) {
      visionDelta = Number(match[1])
    }
  }

  const proScore = s.proSimilarity?.overallSimilarity ?? null
  const bioScore =
    s.biomechanicalScore ??
    Math.round(
      s.categories.reduce((sum, c) => sum + c.score, 0),
    )

  const baseScore =
    proScore !== null
      ? Math.round(bioScore * bioWeight + proScore * proWeight)
      : Math.round(bioScore)

  const faultDeduction = s.totalDeduction ?? 0
  const baseShortfall = Math.max(0, 100 - baseScore)
  const proShortfallPts =
    proScore !== null ? Math.min(baseShortfall, Math.round((100 - proScore) * proWeight)) : 0
  const bioShortfallPts = Math.max(0, baseShortfall - proShortfallPts)

  const expectedBeforeCap = Math.min(100, Math.max(0, baseScore - faultDeduction + visionDelta))
  const hitGradeCeiling =
    (s.majorFaults?.some((f) => f.penalty >= 5) ?? false) &&
    expectedBeforeCap >= 85 &&
    props.totalScore === 84

  const totalLost = Math.max(0, 100 - props.totalScore)

  // Weakest Pro phases (sorted ascending, show phases < 85%)
  const weakPhases: Array<{ phase: SwingPhase; score: number }> = []
  if (s.proSimilarity?.phaseScores) {
    for (const phase of SWING_PHASES) {
      const sc = s.proSimilarity.phaseScores[phase]
      if (typeof sc === 'number') {
        weakPhases.push({ phase, score: sc })
      }
    }
    weakPhases.sort((a, b) => a.score - b.score)
  }

  // Categories sorted by points lost (descending)
  const categoryLosses = s.categories
    .map((cat) => {
      const lost = Math.max(0, Math.round((cat.effectiveMaxPoints - cat.score) * 10) / 10)
      const weakCriteria = cat.criteria.filter((c) => c.status === 'needs_adjustment')
      return {
        ...cat,
        lost,
        weakCriteria,
      }
    })
    .sort((a, b) => b.lost - a.lost)

  return {
    bioWeightPct: Math.round(bioWeight * 100),
    proWeightPct: Math.round(proWeight * 100),
    proScore,
    bioScore: Math.round(bioScore),
    baseScore,
    baseShortfall,
    proShortfallPts,
    bioShortfallPts,
    faultDeduction,
    visionDelta,
    hitGradeCeiling,
    totalLost,
    weakPhases: weakPhases.slice(0, 4),
    categoryLosses,
  }
})
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
    <!-- Hero Total Score -->
    <div class="text-center space-y-2.5">
      <div class="text-5xl font-black tracking-tight text-white">
        {{ totalScore }} <span class="text-xl font-semibold text-slate-400">/ 100</span>
      </div>
      <div>
        <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold border" :class="tierStyle">
          {{ $t(`grade.${gradeTier}`) }}
        </span>
      </div>
      <p class="text-sm text-slate-300 leading-relaxed">{{ summary }}</p>
    </div>

    <!-- Transparent Score Formula Strip -->
    <div v-if="breakdown" class="space-y-3 pt-3 border-t border-slate-800/80">
      <!-- Equation pills: Base - Faults ± Vision = Final -->
      <div class="flex flex-wrap items-center justify-center gap-1.5 text-xs">
        <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
          <span class="text-slate-400">{{ $t('scoreBreakdown.baseScore') }}</span>
          <span class="font-mono font-bold text-white">{{ breakdown.baseScore }}</span>
        </div>

        <template v-if="breakdown.faultDeduction > 0">
          <span class="text-slate-500 font-bold">−</span>
          <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-950/50 border border-rose-500/35">
            <span class="text-rose-200">{{ $t('scoreBreakdown.faultPenaltyLabel') }}</span>
            <span class="font-mono font-bold text-rose-400">{{ breakdown.faultDeduction }}</span>
          </div>
        </template>

        <template v-if="breakdown.visionDelta !== 0">
          <span class="text-slate-500 font-bold">{{ breakdown.visionDelta > 0 ? '+' : '−' }}</span>
          <div
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border"
            :class="
              breakdown.visionDelta > 0
                ? 'bg-emerald-950/40 border-emerald-500/35'
                : 'bg-amber-950/40 border-amber-500/35'
            "
          >
            <span :class="breakdown.visionDelta > 0 ? 'text-emerald-200' : 'text-amber-200'">
              {{ $t('scoreBreakdown.visionAuditLabel') }}
            </span>
            <span
              class="font-mono font-bold"
              :class="breakdown.visionDelta > 0 ? 'text-emerald-400' : 'text-amber-400'"
            >
              {{ Math.abs(breakdown.visionDelta) }}
            </span>
          </div>
        </template>

        <span class="text-slate-500 font-bold">=</span>
        <div class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/90 border border-slate-700">
          <span class="font-mono font-black text-white">{{ totalScore }}</span>
        </div>
      </div>

      <p
        v-if="breakdown.hitGradeCeiling"
        class="text-center text-[11px] text-amber-300/90"
      >
        {{ $t('scoreBreakdown.ceilingNote') }}
      </p>

      <!-- Two compact pillar cards showing how Base Score (e.g. 60/100) was formed -->
      <div
        class="grid gap-2"
        :class="breakdown.proScore !== null ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <div
          v-if="breakdown.proScore !== null"
          class="rounded-xl bg-slate-950/90 border border-slate-800/90 p-2.5 space-y-1.5"
        >
          <div class="flex items-center justify-between gap-1 text-[11px]">
            <span class="text-slate-300 font-medium truncate">
              {{ $t('scoreBreakdown.proFormLabel') }}
              <span class="text-slate-500">({{ breakdown.proWeightPct }}%)</span>
            </span>
            <span class="font-mono font-bold shrink-0" :class="scoreTextClass(breakdown.proScore)">
              {{ breakdown.proScore }}%
            </span>
          </div>
          <div class="h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              class="h-full rounded-full transition-all"
              :class="scoreBarClass(breakdown.proScore)"
              :style="{ width: `${Math.min(100, breakdown.proScore)}%` }"
            />
          </div>
          <div class="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{{ $t('scoreBreakdown.proFormShortfall', { weight: breakdown.proWeightPct }).split('(')[0].trim() }}</span>
            <span v-if="breakdown.proShortfallPts > 0" class="font-mono text-rose-300/90 font-semibold">
              -{{ breakdown.proShortfallPts }}
            </span>
            <span v-else class="text-emerald-400 font-semibold">✓</span>
          </div>
        </div>

        <div class="rounded-xl bg-slate-950/90 border border-slate-800/90 p-2.5 space-y-1.5">
          <div class="flex items-center justify-between gap-1 text-[11px]">
            <span class="text-slate-300 font-medium truncate">
              {{ $t('scoreBreakdown.bioAnglesLabel') }}
              <span class="text-slate-500">({{ breakdown.bioWeightPct }}%)</span>
            </span>
            <span class="font-mono font-bold shrink-0" :class="scoreTextClass(breakdown.bioScore)">
              {{ breakdown.bioScore }}/100
            </span>
          </div>
          <div class="h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              class="h-full rounded-full transition-all"
              :class="scoreBarClass(breakdown.bioScore)"
              :style="{ width: `${Math.min(100, breakdown.bioScore)}%` }"
            />
          </div>
          <div class="text-[10px] text-slate-400 flex items-center justify-between">
            <span>{{ $t('scoreBreakdown.bioAnglesLabel') }}</span>
            <span v-if="breakdown.bioShortfallPts > 0" class="font-mono text-rose-300/90 font-semibold">
              -{{ breakdown.bioShortfallPts }}
            </span>
            <span v-else class="text-emerald-400 font-semibold">✓</span>
          </div>
        </div>
      </div>

      <!-- Expandable "Where did I lose X points?" Drawer -->
      <button
        v-if="breakdown.totalLost > 0"
        type="button"
        class="w-full py-2 px-3 rounded-xl bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-200 flex items-center justify-between transition"
        @click="showDetails = !showDetails"
      >
        <span>
          {{
            showDetails
              ? $t('scoreBreakdown.hideDetails')
              : $t('scoreBreakdown.whyLostPoints', { pts: breakdown.totalLost })
          }}
        </span>
        <span class="text-slate-400 text-[11px]">{{ showDetails ? '▴' : '▾' }}</span>
      </button>

      <div
        v-if="showDetails"
        class="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-4 text-left"
      >
        <!-- Part 1: Weakest Pro Form Phases -->
        <div v-if="breakdown.weakPhases.length" class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              {{ $t('scoreBreakdown.weakestPhasesTitle') }}
            </h3>
            <span v-if="breakdown.proShortfallPts > 0" class="text-[11px] font-mono font-bold text-rose-400">
              -{{ breakdown.proShortfallPts }}
            </span>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              v-for="item in breakdown.weakPhases"
              :key="item.phase"
              type="button"
              class="rounded-lg bg-slate-900 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-500/50 px-2.5 py-2 space-y-1 text-left transition cursor-pointer"
              @click="emit('select-phase', item.phase)"
            >
              <div class="flex items-center justify-between gap-1 text-[11px]">
                <span class="text-slate-200 font-medium truncate">{{ $t(`phaseShort.${item.phase}`) }}</span>
                <span class="font-mono font-bold" :class="scoreTextClass(item.score)">{{ item.score }}%</span>
              </div>
              <div class="h-1 rounded-full bg-slate-800 overflow-hidden">
                <div
                  class="h-full rounded-full"
                  :class="scoreBarClass(item.score)"
                  :style="{ width: `${Math.min(100, item.score)}%` }"
                />
              </div>
              <div class="text-[9px] text-emerald-400/90">
                {{ $t('phaseCoach.tapForFix') }}
              </div>
            </button>
          </div>
        </div>

        <!-- Part 2: Missing Points by 5 Biomechanical Categories -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              {{ $t('scoreBreakdown.lostByCategoryTitle') }}
            </h3>
            <span v-if="breakdown.bioShortfallPts > 0" class="text-[11px] font-mono font-bold text-rose-400">
              -{{ breakdown.bioShortfallPts }}
            </span>
          </div>
          <div class="space-y-2">
            <div
              v-for="cat in breakdown.categoryLosses"
              :key="cat.id"
              class="rounded-lg bg-slate-900/90 border border-slate-800/90 p-2.5 space-y-1.5"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="text-slate-200 font-medium truncate">{{ $t(`category.${cat.id}`) }}</span>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-[11px] font-mono text-slate-400">
                    {{ cat.score.toFixed(1) }} / {{ cat.effectiveMaxPoints.toFixed(0) }}
                  </span>
                  <span
                    v-if="cat.lost > 0"
                    class="px-1.5 py-0.5 rounded bg-rose-500/15 text-[10px] font-mono font-bold text-rose-300"
                  >
                    {{ $t('scoreBreakdown.missingPts', { pts: cat.lost.toFixed(1).replace(/\.0$/, '') }) }}
                  </span>
                  <span
                    v-else
                    class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[10px] font-semibold text-emerald-300"
                  >
                    {{ $t('scoreBreakdown.fullPts') }}
                  </span>
                </div>
              </div>
              <div class="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  class="h-full rounded-full"
                  :class="scoreBarClass(cat.percentage)"
                  :style="{ width: `${Math.min(100, cat.percentage)}%` }"
                />
              </div>
              <div v-if="cat.weakCriteria.length" class="flex flex-wrap gap-1 pt-0.5">
                <span
                  v-for="crit in cat.weakCriteria"
                  :key="crit.id"
                  class="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-amber-200/90"
                >
                  • {{ $t(`criterion.${crit.id.replace(/\./g, '_')}`) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
