<script setup lang="ts">
import { SWING_PHASES } from '../../../shared/types/pose'
import type { PhaseFrameData, SwingPhase } from '../../../shared/types/pose'
import type { CategoryScore, MajorFault } from '../../../shared/types/scoring'

const props = defineProps<{
  frames: PhaseFrameData[]
  categories: CategoryScore[]
  majorFaults?: MajorFault[]
  totalDeduction?: number
  phaseScores?: Partial<Record<SwingPhase, number>>
  detectorSource?: 'ml_onnx' | 'rule_kinematic'
  detectorConfidence?: number | null
  hideAngleTable?: boolean
}>()

const orderedFrames = computed(() =>
  [...props.frames].sort((a, b) => {
    const idxDiff = SWING_PHASES.indexOf(a.phase) - SWING_PHASES.indexOf(b.phase)
    return idxDiff !== 0 ? idxDiff : a.timestampMs - b.timestampMs
  }),
)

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

function getPhaseFaults(phase: SwingPhase): MajorFault[] {
  return faultsByPhase.value.get(phase) ?? []
}

function getPhasePenalty(phase: SwingPhase): number {
  return getPhaseFaults(phase).reduce((sum, f) => sum + f.penalty, 0)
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

function resetSwipe() {
  swipeOffsetX.value = 0
  isSwiping.value = false
}

function openLightbox(idx: number) {
  selectedIdx.value = idx
  isZoomed.value = false
  resetSwipe()
}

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

const allCriteria = computed(() => props.categories.flatMap((c) => c.criteria))
const measuredCriteria = computed(() =>
  allCriteria.value
    .filter((c) => c.status !== 'unavailable')
    .sort((a, b) => {
      if (a.status === b.status) return 0
      return a.status === 'needs_adjustment' ? -1 : 1
    }),
)
const unavailableCriteria = computed(() =>
  allCriteria.value.filter((c) => c.status === 'unavailable'),
)
const showUnavailable = ref(false)
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-5">
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <h2 class="text-sm font-semibold text-slate-200 truncate">{{ $t('report.eightPhases') }}</h2>
          <span
            v-if="detectorSource"
            class="shrink-0 px-2 py-0.5 rounded text-[10px] font-semibold border"
            :class="detectorSource === 'ml_onnx'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-slate-800 border-slate-700 text-slate-400'"
          >
            {{ detectorSource === 'ml_onnx' ? 'ML ONNX' : 'Kinematic Rule' }}
            <template v-if="detectorSource === 'ml_onnx' && detectorConfidence != null">
              · {{ Math.round(detectorConfidence * 100) }}%
            </template>
          </span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span
            v-if="totalDeduction && totalDeduction > 0"
            class="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-[11px] font-bold font-mono text-rose-300"
          >
            {{ $t('majorFault.deductionBadge', { pts: totalDeduction }) }}
          </span>
          <span class="text-[11px] text-slate-400">{{ $t('report.tapToZoom') }}</span>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-start">
        <button
          v-for="(frame, idx) in orderedFrames"
          :key="frame.phase"
          type="button"
          class="group rounded-xl border overflow-hidden text-left transition cursor-zoom-in flex flex-col h-full"
          :class="
            getPhaseFaults(frame.phase).length > 0
              ? 'bg-rose-950/25 border-rose-500/60 hover:border-rose-400'
              : 'bg-slate-950 border-slate-800 hover:border-emerald-500/60'
          "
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

            <!-- Deduction badge directly on the phase photo when faults exist -->
            <span
              v-if="getPhasePenalty(frame.phase) > 0"
              class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-rose-600/95 text-white text-[10px] font-bold font-mono shadow-sm"
            >
              {{ $t('majorFault.deductionBadge', { pts: getPhasePenalty(frame.phase) }) }}
            </span>
            <span
              v-else-if="phaseScores?.[frame.phase] != null"
              class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono backdrop-blur-sm"
              :class="
                (phaseScores[frame.phase] ?? 0) >= 75
                  ? 'bg-emerald-950/85 text-emerald-300 border border-emerald-500/35'
                  : (phaseScores[frame.phase] ?? 0) >= 55
                    ? 'bg-slate-900/85 text-sky-300 border border-sky-500/30'
                    : 'bg-amber-950/85 text-amber-300 border border-amber-500/35'
              "
            >
              {{ phaseScores[frame.phase] }}%
            </span>

            <span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-[10px] text-slate-200">
              🔍
            </span>
          </div>

          <div class="px-2 py-1.5 space-y-1 flex-1 flex flex-col">
            <div class="flex items-center justify-between gap-1">
              <div
                class="text-[11px] font-semibold truncate"
                :class="getPhaseFaults(frame.phase).length > 0 ? 'text-rose-200' : 'text-slate-200'"
              >
                {{ $t(`phase.${frame.phase}`) }}
              </div>
              <div class="text-[10px] font-mono text-emerald-400 shrink-0">
                {{ (frame.timestampMs / 1000).toFixed(2) }}s
              </div>
            </div>

            <!-- Inline faults & point deductions for this phase -->
            <div v-if="getPhaseFaults(frame.phase).length > 0" class="space-y-1 pt-0.5 border-t border-rose-500/25">
              <div
                v-for="fault in getPhaseFaults(frame.phase)"
                :key="`${fault.id}-${fault.phase ?? ''}`"
                class="flex items-start justify-between gap-1.5 text-[10px] leading-snug"
              >
                <span class="text-rose-200/95">
                  •
                  {{
                    fault.id === 'weak_core_phase' && fault.phase
                      ? $t('majorFault.weak_core_phase', { phase: $t(`phaseShort.${fault.phase}`) })
                      : $t(`majorFault.${fault.id}`)
                  }}
                </span>
                <span class="shrink-0 font-mono font-bold text-rose-400">
                  -{{ fault.penalty }}
                </span>
              </div>
            </div>
          </div>
        </button>
      </div>

      <!-- Fallback for any fault without a specific phase -->
      <div
        v-if="unassignedFaults.length > 0"
        class="rounded-xl bg-rose-950/35 border border-rose-500/35 p-3 space-y-1.5"
      >
        <div
          v-for="fault in unassignedFaults"
          :key="fault.id"
          class="flex items-center justify-between gap-2 text-xs"
        >
          <span class="text-rose-100">{{ $t(`majorFault.${fault.id}`) }}</span>
          <span class="font-mono font-bold text-rose-400">
            {{ $t('majorFault.deductionBadge', { pts: fault.penalty }) }}
          </span>
        </div>
      </div>
    </div>

    <div v-if="!hideAngleTable" class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-semibold text-slate-300 uppercase tracking-wider">
          {{ $t('report.angleTable') }}
        </h3>
        <span class="text-[11px] font-mono text-slate-500">
          {{ measuredCriteria.length }} / {{ allCriteria.length }}
        </span>
      </div>
      <ReportAngleTable :categories="categories" />
    </div>

    <!-- Full-screen Interactive Zoom Lightbox -->
    <div
      v-if="selectedFrame && selectedIdx !== null"
      class="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col"
      @click="closeLightbox"
    >
      <!-- Top Bar -->
      <div
        class="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950/80 shrink-0"
        @click.stop
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-xs font-mono font-bold">
            {{ selectedIdx + 1 }} / {{ orderedFrames.length }}
          </span>
          <div class="truncate">
            <div class="text-sm font-semibold text-white truncate">
              {{ $t(`phase.${selectedFrame.phase}`) }}
            </div>
            <div class="text-[11px] font-mono text-emerald-400">
              {{ (selectedFrame.timestampMs / 1000).toFixed(2) }}s
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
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

      <!-- Fault banner inside Lightbox when the zoomed phase has deductions -->
      <div
        v-if="getPhaseFaults(selectedFrame.phase).length > 0"
        class="px-4 py-2.5 border-b border-rose-500/30 bg-rose-950/50 shrink-0 space-y-1"
        @click.stop
      >
        <div
          v-for="fault in getPhaseFaults(selectedFrame.phase)"
          :key="`lb-${fault.id}-${fault.phase ?? ''}`"
          class="flex items-center justify-between gap-2 text-xs"
        >
          <span class="text-rose-100 font-medium">
            ⚠️
            {{
              fault.id === 'weak_core_phase' && fault.phase
                ? $t('majorFault.weak_core_phase', { phase: $t(`phaseShort.${fault.phase}`) })
                : $t(`majorFault.${fault.id}`)
            }}
          </span>
          <span class="shrink-0 px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 font-mono text-[11px] font-bold text-rose-300">
            {{ $t('majorFault.deductionBadge', { pts: fault.penalty }) }}
          </span>
        </div>
      </div>

      <!-- Scrollable / Swipeable Zoom Area -->
      <div
        class="flex-1 overflow-auto flex items-center justify-center p-4 relative select-none"
        :class="isZoomed ? '' : 'touch-pan-y'"
        @click.stop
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
              : 'max-h-[72vh] max-w-full object-contain cursor-grab active:cursor-grabbing',
          ]"
          :style="!isZoomed && swipeOffsetX !== 0 ? { transform: `translateX(${swipeOffsetX}px)` } : undefined"
          @click="onImageClick"
        >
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
            class="relative px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition"
            :class="
              idx === selectedIdx
                ? 'bg-emerald-500 text-slate-950'
                : getPhaseFaults(frame.phase).length > 0
                  ? 'bg-rose-950/80 text-rose-300 border border-rose-500/40 hover:bg-rose-900/70'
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
