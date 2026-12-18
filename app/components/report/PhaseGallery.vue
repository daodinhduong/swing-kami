<script setup lang="ts">
import { SWING_PHASES } from '../../../shared/types/pose'
import type { PhaseFrameData, SwingPhase } from '../../../shared/types/pose'
import type { CategoryScore, CriterionScore, MajorFault } from '../../../shared/types/scoring'

const props = defineProps<{
  frames: PhaseFrameData[]
  categories: CategoryScore[]
  totalScore?: number
  majorFaults?: MajorFault[]
  phaseScores?: Partial<Record<SwingPhase, number>>
  detectorSource?: 'ml_onnx' | 'rule_kinematic'
  detectorConfidence?: number | null
  hideAngleTable?: boolean
}>()

const { t } = useI18n()

const orderedFrames = computed(() =>
  [...props.frames].sort((a, b) => {
    const idxDiff = SWING_PHASES.indexOf(a.phase) - SWING_PHASES.indexOf(b.phase)
    return idxDiff !== 0 ? idxDiff : a.timestampMs - b.timestampMs
  }),
)

const allCriteria = computed(() => props.categories.flatMap((c) => c.criteria))

const faultsByPhase = computed(() => {
  const map = new Map<SwingPhase, MajorFault[]>()
  for (const fault of props.majorFaults ?? []) {
    if (!fault.phase) continue
    const list = map.get(fault.phase) ?? []
    list.push(fault)
    map.set(fault.phase, list)
  }
  return map
})

const unassignedFaults = computed(() =>
  (props.majorFaults ?? []).filter((f) => !f.phase),
)

function getCriterionDirection(c: CriterionScore): 'low' | 'high' | 'ok' {
  if (c.measuredValue === null) return 'ok'
  if (c.measuredValue < c.targetRange.min) return 'low'
  if (c.measuredValue > c.targetRange.max) return 'high'
  return 'ok'
}

function getCriterionKey(id: string): string {
  return id.replace(/\./g, '_')
}

// Keep phase-to-criterion display clean even for older sessions saved in DB
function getDisplayPhasesForCriterion(c: CriterionScore): SwingPhase[] {
  if (c.id === '2.2_head_stability') return ['p4_top', 'p6_impact']
  if (c.id === '3.3_maintain_spine_angle') return ['p6_impact']
  if (c.id === '4.2_impact_posture') return ['p6_impact']
  if (c.id === '4.3_tempo') return ['p4_top']
  return c.phases
}

function formatCriterionIssue(c: CriterionScore): string {
  const dir = getCriterionDirection(c)
  const keyDir = dir === 'low' ? 'low' : 'high'
  return t(`criterionIssue.${getCriterionKey(c.id)}.${keyDir}`)
}

function formatFaultLabel(fault: MajorFault): string {
  if (fault.id === 'weak_core_phase' && fault.phase) {
    return t('majorFault.weak_core_phase', { phase: t(`phaseShort.${fault.phase}`) })
  }
  return t(`majorFault.${fault.id}`)
}

interface PhaseDiagnosis {
  phase: SwingPhase
  phaseScore: number | null
  deductedPts: number
  faults: MajorFault[]
  measuredCriteria: CriterionScore[]
  failedCriteria: CriterionScore[]
  passedCriteria: CriterionScore[]
  isLowProForm: boolean
  hasIssues: boolean
  fixes: string[]
}

const totalLostPoints = computed(() => {
  if (typeof props.totalScore === 'number') {
    return Math.max(0, Math.round(100 - props.totalScore))
  }
  return 0
})

// Distribute total lost points (100 - totalScore) across the 8 phases proportionally
// to each phase's Pro-form deficit + biomechanical criteria shortfall, using largest-remainder
// rounding so the 8 phase deductions ALWAYS sum to exact (100 - totalScore).
const phaseDeductions = computed(() => {
  const result = new Map<SwingPhase, number>()
  const totalLost = totalLostPoints.value
  const activePhases = orderedFrames.value.length
    ? orderedFrames.value.map((f) => f.phase)
    : [...SWING_PHASES]

  if (totalLost <= 0 || activePhases.length === 0) {
    for (const phase of SWING_PHASES) result.set(phase, 0)
    return result
  }

  const weights = new Map<SwingPhase, number>()
  let weightSum = 0

  // Fast-motion transition phases (P2/P5) have higher 1-frame Pro-pose variance than key anchor phases
  const proPhaseWeight: Record<SwingPhase, number> = {
    p1_address: 0.7,
    p2_takeaway: 0.4,
    p3_backswing: 0.55,
    p4_top: 0.75,
    p5_downswing: 0.4,
    p6_impact: 0.8,
    p7_follow_through: 0.55,
    p8_finish: 0.75,
  }

  for (const phase of activePhases) {
    const rawPro = props.phaseScores?.[phase]
    const proDeficit = typeof rawPro === 'number' ? Math.max(0, 100 - rawPro) : 0

    let bioDeficit = 0
    for (const c of allCriteria.value) {
      const displayPhases = getDisplayPhasesForCriterion(c)
      if (c.status === 'unavailable' || !displayPhases.includes(phase)) continue
      const share = Math.max(0, c.effectiveMaxPoints - c.score) / Math.max(1, displayPhases.length)
      bioDeficit += share
    }

    const phaseFaults = faultsByPhase.value.get(phase) ?? []
    const faultBonus = phaseFaults.reduce((sum, f) => sum + (f.id === 'weak_core_phase' ? 8 : 14), 0)

    const w =
      (typeof rawPro === 'number'
        ? proDeficit * proPhaseWeight[phase] + bioDeficit * 2.4
        : bioDeficit * 2.4) + faultBonus
    weights.set(phase, w)
    weightSum += w
  }

  const exactShares = activePhases.map((phase) => {
    const w = weights.get(phase) ?? 0
    const exact = weightSum > 0 ? (w / weightSum) * totalLost : totalLost / activePhases.length
    const floored = Math.floor(exact)
    return { phase, floored, remainder: exact - floored }
  })

  let remaining = totalLost - exactShares.reduce((s, item) => s + item.floored, 0)
  const sortedByRem = [...exactShares].sort((a, b) => b.remainder - a.remainder)
  for (let i = 0; i < sortedByRem.length && remaining > 0; i++) {
    sortedByRem[i]!.floored += 1
    remaining -= 1
  }

  for (const phase of SWING_PHASES) result.set(phase, 0)
  for (const item of exactShares) result.set(item.phase, item.floored)
  return result
})

const diagnosisByPhase = computed(() => {
  const map = new Map<SwingPhase, PhaseDiagnosis>()
  for (const phase of SWING_PHASES) {
    const faults = faultsByPhase.value.get(phase) ?? []
    const rawScore = props.phaseScores?.[phase]
    const phaseScore = typeof rawScore === 'number' ? rawScore : null
    const deductedPts = phaseDeductions.value.get(phase) ?? 0

    const measuredCriteria = allCriteria.value.filter(
      (c) => getDisplayPhasesForCriterion(c).includes(phase) && c.status !== 'unavailable',
    )
    const failedCriteria = measuredCriteria.filter((c) => c.status === 'needs_adjustment')
    const passedCriteria = measuredCriteria.filter((c) => c.status === 'pass')
    const isLowProForm = phaseScore !== null && phaseScore < 75

    // Build deduplicated actionable fix tips for this specific phase
    const fixSet = new Set<string>()
    for (const fault of faults) {
      if (fault.id === 'weak_core_phase') {
        fixSet.add(t(`phaseProCue.${phase}`))
      } else {
        fixSet.add(t(`majorFaultFix.${fault.id}`))
      }
    }
    for (const crit of failedCriteria) {
      const dir = getCriterionDirection(crit)
      const fixDir = dir === 'low' ? 'low' : 'high'
      fixSet.add(t(`criterionFix.${getCriterionKey(crit.id)}.${fixDir}`))
    }
    if ((isLowProForm || deductedPts >= 4) && fixSet.size === 0) {
      fixSet.add(t(`phaseProCue.${phase}`))
    }

    const hasIssues =
      faults.length > 0 || failedCriteria.length > 0 || isLowProForm || deductedPts >= 4

    map.set(phase, {
      phase,
      phaseScore,
      deductedPts,
      faults,
      measuredCriteria,
      failedCriteria,
      passedCriteria,
      isLowProForm,
      hasIssues,
      fixes: Array.from(fixSet).slice(0, 4),
    })
  }
  return map
})

function getDiagnosis(phase: SwingPhase): PhaseDiagnosis {
  return diagnosisByPhase.value.get(phase)!
}

function scoreBadgeClass(score: number): string {
  if (score >= 75) return 'bg-emerald-950/85 text-emerald-300 border-emerald-500/40'
  if (score >= 55) return 'bg-amber-950/85 text-amber-300 border-amber-500/40'
  return 'bg-rose-950/90 text-rose-300 border-rose-500/45'
}

function cardBorderClass(diag: PhaseDiagnosis): string {
  if (diag.deductedPts >= 6 || diag.faults.length > 0 || (diag.phaseScore !== null && diag.phaseScore < 55)) {
    return 'bg-rose-950/20 border-rose-500/55 hover:border-rose-400'
  }
  if (diag.hasIssues || diag.deductedPts >= 3) {
    return 'bg-amber-950/15 border-amber-500/45 hover:border-amber-400'
  }
  return 'bg-slate-950 border-slate-800 hover:border-emerald-500/60'
}

function deductionBadgeClass(pts: number): string {
  if (pts >= 6) return 'bg-rose-600/95 text-white'
  if (pts >= 3) return 'bg-amber-500/90 text-slate-950'
  return 'bg-slate-800/90 text-slate-200 border border-slate-600/70'
}

const selectedIdx = ref<number | null>(null)
const isZoomed = ref(false)

// Touch & mouse swipe state for Lightbox next/prev navigation (active at 1x zoom)
const swipeStartX = ref(0)
const swipeStartY = ref(0)
const swipeOffsetX = ref(0)
const isSwiping = ref(false)
const suppressClickAfterSwipe = ref(false)

const selectedFrame = computed(() =>
  selectedIdx.value !== null ? orderedFrames.value[selectedIdx.value] ?? null : null,
)
const selectedDiagnosis = computed(() =>
  selectedFrame.value ? getDiagnosis(selectedFrame.value.phase) : null,
)

function resetSwipe() {
  swipeOffsetX.value = 0
  isSwiping.value = false
}

function openLightbox(idx: number) {
  selectedIdx.value = idx
  isZoomed.value = false
  resetSwipe()
}

function openByPhase(phase: SwingPhase) {
  const idx = orderedFrames.value.findIndex((f) => f.phase === phase)
  if (idx !== -1) openLightbox(idx)
}

defineExpose({ openByPhase })

function closeLightbox() {
  selectedIdx.value = null
  isZoomed.value = false
  resetSwipe()
}

function selectFrame(idx: number) {
  if (!orderedFrames.value.length) return
  selectedIdx.value = idx
  isZoomed.value = false
  resetSwipe()
}

function prevFrame() {
  if (selectedIdx.value === null || !orderedFrames.value.length) return
  selectedIdx.value = (selectedIdx.value - 1 + orderedFrames.value.length) % orderedFrames.value.length
  isZoomed.value = false
  resetSwipe()
}

function nextFrame() {
  if (selectedIdx.value === null || !orderedFrames.value.length) return
  selectedIdx.value = (selectedIdx.value + 1) % orderedFrames.value.length
  isZoomed.value = false
  resetSwipe()
}

function onPointerDown(e: PointerEvent) {
  if (isZoomed.value) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  swipeStartX.value = e.clientX
  swipeStartY.value = e.clientY
  swipeOffsetX.value = 0
  isSwiping.value = true
  suppressClickAfterSwipe.value = false
}

function onPointerMove(e: PointerEvent) {
  if (!isSwiping.value || isZoomed.value) return
  const dx = e.clientX - swipeStartX.value
  const dy = e.clientY - swipeStartY.value
  if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
    swipeOffsetX.value = Math.max(-180, Math.min(180, dx))
    suppressClickAfterSwipe.value = true
  }
}

function onPointerUp() {
  if (!isSwiping.value) return
  const dx = swipeOffsetX.value
  resetSwipe()
  if (dx <= -45) {
    nextFrame()
  } else if (dx >= 45) {
    prevFrame()
  }
}

function onImageClick() {
  if (suppressClickAfterSwipe.value) {
    suppressClickAfterSwipe.value = false
    return
  }
  isZoomed.value = !isZoomed.value
}

function onKeydown(e: KeyboardEvent) {
  if (selectedIdx.value === null) return
  if (e.key === 'Escape') closeLightbox()
  else if (e.key === 'ArrowLeft') prevFrame()
  else if (e.key === 'ArrowRight') nextFrame()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})

const measuredCriteriaCount = computed(
  () => allCriteria.value.filter((c) => c.status !== 'unavailable').length,
)
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-4">
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <h2 class="text-sm font-semibold text-slate-100 truncate">{{ $t('report.eightPhases') }}</h2>
          <span
            v-if="detectorSource"
            class="shrink-0 px-2 py-0.5 rounded text-[10px] font-semibold border"
            :class="detectorSource === 'ml_onnx'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-800 border-slate-700 text-slate-400'"
          >
            {{ detectorSource === 'ml_onnx' ? 'ML ONNX' : 'Kinematic' }}
            <template v-if="detectorSource === 'ml_onnx' && detectorConfidence != null">
              · {{ Math.round(detectorConfidence * 100) }}%
            </template>
          </span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span
            v-if="totalLostPoints > 0"
            class="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold font-mono text-rose-300"
          >
            {{ $t('majorFault.deductionBadge', { pts: totalLostPoints }) }}
          </span>
          <span class="text-[11px] text-slate-400 hidden sm:inline">{{ $t('report.tapToZoom') }}</span>
        </div>
      </div>

      <!-- Unified 8-Phase Cards: Photo + % Pro Form + Faults + Angle Issues + Tap for Fix -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-stretch">
        <button
          v-for="(frame, idx) in orderedFrames"
          :key="frame.phase"
          type="button"
          class="group rounded-xl border overflow-hidden text-left transition cursor-pointer flex flex-col"
          :class="cardBorderClass(getDiagnosis(frame.phase))"
          @click="openLightbox(idx)"
        >
          <div class="relative overflow-hidden bg-black">
            <img
              v-if="frame.imageUrl"
              :src="frame.imageUrl"
              :alt="$t(`phase.${frame.phase}`)"
              class="w-full aspect-square object-contain group-hover:scale-105 transition duration-200"
            >
            <div v-else class="w-full aspect-square flex items-center justify-center text-[10px] text-slate-500">
              {{ frame.phase }}
            </div>

            <!-- Top-left phase index -->
            <span class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-950/80 text-[10px] font-mono font-bold text-slate-200">
              P{{ idx + 1 }}
            </span>

            <!-- Top-right: Phase deduction from 100 (exact sum = 100 - totalScore) + Pro % -->
            <div class="absolute top-1.5 right-1.5 flex items-center gap-1">
              <span
                v-if="getDiagnosis(frame.phase).phaseScore !== null"
                class="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono border backdrop-blur-sm"
                :class="scoreBadgeClass(getDiagnosis(frame.phase).phaseScore!)"
              >
                {{ getDiagnosis(frame.phase).phaseScore }}%
              </span>
              <span
                v-if="getDiagnosis(frame.phase).deductedPts > 0"
                class="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono shadow-sm"
                :class="deductionBadgeClass(getDiagnosis(frame.phase).deductedPts)"
              >
                {{ $t('majorFault.deductionBadge', { pts: getDiagnosis(frame.phase).deductedPts }) }}
              </span>
            </div>

            <span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-[10px] text-slate-200">
              {{ (frame.timestampMs / 1000).toFixed(2) }}s
            </span>
          </div>

          <div class="px-2.5 py-2 space-y-1.5 flex-1 flex flex-col justify-between">
            <div class="space-y-1">
              <div class="text-[11px] font-semibold text-slate-100 truncate">
                {{ $t(`phaseShort.${frame.phase}`) }}
              </div>

              <!-- Compact reason summary right under photo -->
              <div v-if="getDiagnosis(frame.phase).faults.length > 0" class="space-y-0.5">
                <div
                  v-for="fault in getDiagnosis(frame.phase).faults.slice(0, 2)"
                  :key="`${fault.id}-${fault.phase ?? ''}`"
                  class="text-[10px] leading-snug text-rose-200/95 line-clamp-2"
                >
                  • {{ formatFaultLabel(fault) }}
                </div>
              </div>

              <div
                v-if="getDiagnosis(frame.phase).failedCriteria.length > 0"
                class="space-y-0.5"
              >
                <div
                  v-for="crit in getDiagnosis(frame.phase).failedCriteria.slice(0, getDiagnosis(frame.phase).faults.length > 0 ? 1 : 2)"
                  :key="crit.id"
                  class="text-[10px] leading-snug text-amber-200/90 line-clamp-2"
                >
                  • {{ formatCriterionIssue(crit) }}
                </div>
              </div>

              <div
                v-if="
                  getDiagnosis(frame.phase).faults.length === 0 &&
                  getDiagnosis(frame.phase).failedCriteria.length === 0 &&
                  getDiagnosis(frame.phase).isLowProForm
                "
                class="text-[10px] leading-snug text-amber-200/85"
              >
                • {{ $t('phaseCoach.proFormLabel') }}: {{ getDiagnosis(frame.phase).phaseScore }}%
              </div>
            </div>

            <!-- Footer CTA -->
            <div
              class="pt-1 border-t border-slate-800/70 text-[10px] font-medium flex items-center justify-between"
              :class="
                getDiagnosis(frame.phase).hasIssues
                  ? getDiagnosis(frame.phase).faults.length > 0
                    ? 'text-rose-300'
                    : 'text-amber-300'
                  : 'text-emerald-400'
              "
            >
              <span>
                {{
                  getDiagnosis(frame.phase).hasIssues
                    ? $t('phaseCoach.tapForFix')
                    : $t('phaseCoach.statusGood')
                }}
              </span>
            </div>
          </div>
        </button>
      </div>

      <!-- Fallback for any fault without a specific phase -->
      <div
        v-if="unassignedFaults.length > 0"
        class="rounded-xl bg-rose-950/35 border border-rose-500/35 p-3 space-y-2"
      >
        <div
          v-for="fault in unassignedFaults"
          :key="fault.id"
          class="space-y-0.5"
        >
          <div class="text-xs text-rose-100 font-medium">• {{ $t(`majorFault.${fault.id}`) }}</div>
          <p class="text-[11px] text-emerald-300/90 pl-3">
            → {{ $t(`majorFaultFix.${fault.id}`) }}
          </p>
        </div>
      </div>
    </div>

    <div v-if="!hideAngleTable" class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-semibold text-slate-300 uppercase tracking-wider">
          {{ $t('report.angleTable') }}
        </h3>
        <span class="text-[11px] font-mono text-slate-500">
          {{ measuredCriteriaCount }} / {{ allCriteria.length }}
        </span>
      </div>
      <ReportAngleTable :categories="categories" />
    </div>

    <!-- Full-screen Interactive Swipeable Lightbox with Per-Phase Diagnosis & Fixes -->
    <div
      v-if="selectedFrame && selectedIdx !== null && selectedDiagnosis"
      class="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col"
      @click="closeLightbox"
    >
      <!-- Top Bar -->
      <div
        class="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-slate-950/90 shrink-0"
        @click.stop
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-xs font-mono font-bold shrink-0">
            P{{ selectedIdx + 1 }} / {{ orderedFrames.length }}
          </span>
          <div class="truncate">
            <div class="text-sm font-semibold text-white truncate">
              {{ $t(`phase.${selectedFrame.phase}`) }}
            </div>
            <div class="flex items-center gap-2 text-[11px]">
              <span class="font-mono text-emerald-400">
                {{ (selectedFrame.timestampMs / 1000).toFixed(2) }}s
              </span>
              <span
                v-if="selectedDiagnosis.phaseScore !== null"
                class="px-1.5 py-0.2 rounded font-mono font-bold border text-[10px]"
                :class="scoreBadgeClass(selectedDiagnosis.phaseScore)"
              >
                {{ $t('phaseCoach.proFormLabel') }}: {{ selectedDiagnosis.phaseScore }}%
              </span>
              <span
                v-if="selectedDiagnosis.deductedPts > 0"
                class="px-1.5 py-0.2 rounded font-mono font-bold text-[10px]"
                :class="deductionBadgeClass(selectedDiagnosis.deductedPts)"
              >
                {{ $t('majorFault.deductionBadge', { pts: selectedDiagnosis.deductedPts }) }}
              </span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            @click="isZoomed = !isZoomed"
          >
            {{ isZoomed ? '1x' : '2x 🔍' }}
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            @click="closeLightbox"
          >
            ✕
          </button>
        </div>
      </div>

      <!-- Main Body: Image + Per-Phase Coaching Card -->
      <div
        class="flex-1 overflow-y-auto flex flex-col"
        @click.stop
      >
        <!-- Swipeable Image Stage -->
        <div
          class="flex items-center justify-center px-3 py-3 relative select-none shrink-0"
          :class="isZoomed ? 'overflow-auto flex-1' : 'touch-pan-y bg-black/50'"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="resetSwipe"
        >
          <img
            v-if="selectedFrame.imageUrl"
            :src="selectedFrame.imageUrl"
            :alt="$t(`phase.${selectedFrame.phase}`)"
            draggable="false"
            class="rounded-xl select-none"
            :class="[
              isSwiping ? '' : 'transition-transform duration-200',
              isZoomed
                ? 'max-w-none w-[170vw] sm:w-[760px] cursor-zoom-out'
                : 'max-h-[42vh] sm:max-h-[46vh] max-w-full object-contain cursor-grab active:cursor-grabbing',
            ]"
            :style="!isZoomed && swipeOffsetX !== 0 ? { transform: `translateX(${swipeOffsetX}px)` } : undefined"
            @click="onImageClick"
          >
        </div>

        <!-- Per-Phase Detailed Diagnosis & Actionable Fix Panel (hidden when zoomed 2x for unobstructed inspection) -->
        <div
          v-if="!isZoomed"
          class="px-4 py-3.5 space-y-3 max-w-2xl w-full mx-auto"
        >
          <!-- Case A: Phase has issues -> explain WHY + HOW TO FIX -->
          <template v-if="selectedDiagnosis.hasIssues">
            <!-- Section 1: WHY this phase lost points -->
            <div class="rounded-xl bg-slate-900 border border-slate-800 p-3.5 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-xs font-bold text-white">
                  {{
                    selectedDiagnosis.phaseScore !== null
                      ? $t('phaseCoach.whyThisScore', { score: selectedDiagnosis.phaseScore })
                      : $t('phaseCoach.majorFaultsTitle')
                  }}
                </h3>
                <span
                  v-if="selectedDiagnosis.deductedPts > 0"
                  class="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold"
                  :class="deductionBadgeClass(selectedDiagnosis.deductedPts)"
                >
                  {{ $t('majorFault.deductionBadge', { pts: selectedDiagnosis.deductedPts }) }}
                </span>
              </div>

              <!-- Detected faults in this phase (coaching indicators) -->
              <div v-if="selectedDiagnosis.faults.length > 0" class="space-y-1.5">
                <div
                  v-for="fault in selectedDiagnosis.faults"
                  :key="`lb-f-${fault.id}-${fault.phase ?? ''}`"
                  class="px-2.5 py-1.5 rounded-lg bg-rose-950/55 border border-rose-500/35 text-xs text-rose-100 font-medium"
                >
                  ⚠️ {{ formatFaultLabel(fault) }}
                </div>
              </div>

              <!-- Human-friendly body-feel checks in this phase (no raw degree clutter) -->
              <div v-if="selectedDiagnosis.measuredCriteria.length > 0" class="space-y-1.5">
                <div class="text-[11px] font-semibold text-slate-400">
                  {{ $t('phaseCoach.angleCheckTitle') }}
                </div>
                <div class="space-y-1.5">
                  <div
                    v-for="crit in selectedDiagnosis.measuredCriteria"
                    :key="`lb-c-${crit.id}`"
                    class="rounded-lg px-2.5 py-2 border text-xs flex items-start gap-2"
                    :class="
                      crit.status === 'needs_adjustment'
                        ? 'bg-amber-950/30 border-amber-500/35 text-amber-100'
                        : 'bg-slate-950/70 border-slate-800 text-slate-200'
                    "
                  >
                    <span
                      class="shrink-0 mt-0.5"
                      :class="crit.status === 'needs_adjustment' ? 'text-amber-300' : 'text-emerald-400'"
                    >
                      {{ crit.status === 'needs_adjustment' ? '●' : '✓' }}
                    </span>
                    <span class="leading-snug">
                      {{
                        crit.status === 'needs_adjustment'
                          ? formatCriterionIssue(crit)
                          : $t(`criterion.${getCriterionKey(crit.id)}`)
                      }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- Pro form gap explanation when phaseScore < 75% -->
              <div
                v-if="selectedDiagnosis.isLowProForm && selectedDiagnosis.phaseScore !== null"
                class="rounded-lg bg-slate-950/80 border border-slate-800 px-3 py-2 text-xs text-slate-300 space-y-1"
              >
                <div class="text-amber-300/95 font-medium">
                  {{
                    $t('phaseCoach.proGapNote', {
                      score: selectedDiagnosis.phaseScore,
                      gap: Math.max(0, 100 - selectedDiagnosis.phaseScore),
                    })
                  }}
                </div>
                <p class="text-slate-300 leading-relaxed">
                  {{ $t(`phaseProCue.${selectedFrame.phase}`) }}
                </p>
              </div>
            </div>

            <!-- Section 2: HOW TO FIX this phase immediately -->
            <div
              v-if="selectedDiagnosis.fixes.length > 0"
              class="rounded-xl bg-emerald-950/35 border border-emerald-500/40 p-3.5 space-y-2"
            >
              <h3 class="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                <span>🎯</span>
                <span>{{ $t('phaseCoach.howToFixTitle') }}</span>
              </h3>
              <ul class="space-y-1.5 text-xs text-slate-100 leading-relaxed">
                <li
                  v-for="(fix, fIdx) in selectedDiagnosis.fixes"
                  :key="`fix-${fIdx}`"
                  class="flex items-start gap-2"
                >
                  <span class="text-emerald-400 font-bold shrink-0">→</span>
                  <span>{{ fix }}</span>
                </li>
              </ul>
            </div>
          </template>

          <!-- Case B: Phase is solid -->
          <div
            v-else
            class="rounded-xl bg-emerald-950/25 border border-emerald-500/35 p-3.5 space-y-2"
          >
            <div class="text-xs font-bold text-emerald-300">
              ✓ {{ $t('phaseCoach.goodPhaseTitle') }}
            </div>
            <p class="text-xs text-slate-300 leading-relaxed">
              {{ $t('phaseCoach.goodPhaseDesc') }}
            </p>
            <div v-if="selectedDiagnosis.passedCriteria.length > 0" class="flex flex-wrap gap-1.5 pt-1">
              <span
                v-for="crit in selectedDiagnosis.passedCriteria"
                :key="`ok-${crit.id}`"
                class="px-2 py-0.5 rounded-md bg-slate-900 border border-emerald-500/30 text-[11px] text-emerald-200"
              >
                ✓ {{ $t(`criterion.${getCriterionKey(crit.id)}`) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom Phase Dots + Prev/Next Controls -->
      <div
        class="px-4 py-2.5 border-t border-slate-800 bg-slate-950/90 shrink-0 space-y-2"
        @click.stop
      >
        <div class="flex items-center justify-center gap-1.5 flex-wrap">
          <button
            v-for="(frame, idx) in orderedFrames"
            :key="`dot-${frame.phase}`"
            type="button"
            class="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition"
            :class="
              idx === selectedIdx
                ? 'bg-emerald-500 text-slate-950'
                : getDiagnosis(frame.phase).faults.length > 0
                  ? 'bg-rose-950/80 text-rose-300 border border-rose-500/40 hover:bg-rose-900/70'
                  : getDiagnosis(frame.phase).hasIssues
                    ? 'bg-amber-950/70 text-amber-300 border border-amber-500/40 hover:bg-amber-900/60'
                    : 'bg-slate-800/80 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
            "
            @click="selectFrame(idx)"
          >
            P{{ idx + 1 }}
          </button>
        </div>

        <div class="flex items-center justify-between gap-3">
          <button
            type="button"
            class="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
            @click="prevFrame"
          >
            ‹ {{ $t('report.prevPhase') }}
          </button>
          <span v-if="!isZoomed" class="hidden sm:inline text-[11px] text-slate-500 shrink-0">
            {{ $t('report.swipeHint') }}
          </span>
          <button
            type="button"
            class="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
            @click="nextFrame"
          >
            {{ $t('report.nextPhase') }} ›
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
