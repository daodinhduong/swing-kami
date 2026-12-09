<script setup lang="ts">
import { SWING_PHASES } from '../../../shared/types/pose'
import type { PhaseFrameData } from '../../../shared/types/pose'
import type { CategoryScore } from '../../../shared/types/scoring'

const props = defineProps<{
  frames: PhaseFrameData[]
  categories: CategoryScore[]
  detectorSource?: 'ml_onnx' | 'rule_kinematic'
  detectorConfidence?: number | null
}>()

const orderedFrames = computed(() =>
  [...props.frames].sort((a, b) => {
    const idxDiff = SWING_PHASES.indexOf(a.phase) - SWING_PHASES.indexOf(b.phase)
    return idxDiff !== 0 ? idxDiff : a.timestampMs - b.timestampMs
  }),
)

const selectedIdx = ref<number | null>(null)
const isZoomed = ref(false)

const selectedFrame = computed(() =>
  selectedIdx.value !== null ? orderedFrames.value[selectedIdx.value] ?? null : null,
)

function openLightbox(idx: number) {
  selectedIdx.value = idx
  isZoomed.value = false
}

function closeLightbox() {
  selectedIdx.value = null
  isZoomed.value = false
}

function prevFrame() {
  if (selectedIdx.value === null || !orderedFrames.value.length) return
  selectedIdx.value = (selectedIdx.value - 1 + orderedFrames.value.length) % orderedFrames.value.length
  isZoomed.value = false
}

function nextFrame() {
  if (selectedIdx.value === null || !orderedFrames.value.length) return
  selectedIdx.value = (selectedIdx.value + 1) % orderedFrames.value.length
  isZoomed.value = false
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
        <span class="shrink-0 text-[11px] text-slate-400">Chạm ảnh để phóng to</span>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          v-for="(frame, idx) in orderedFrames"
          :key="frame.phase"
          type="button"
          class="group rounded-xl bg-slate-950 border border-slate-800 hover:border-emerald-500/60 overflow-hidden text-left transition cursor-zoom-in"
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
            <span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-[10px] text-slate-200">
              🔍
            </span>
          </div>
          <div class="px-2 py-1.5 space-y-0.5">
            <div class="text-[11px] font-semibold text-slate-200 truncate">
              {{ $t(`phase.${frame.phase}`) }}
            </div>
            <div class="text-[10px] font-mono text-emerald-400">
              {{ (frame.timestampMs / 1000).toFixed(2) }}s
            </div>
          </div>
        </button>
      </div>
    </div>

    <div class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-semibold text-slate-300 uppercase tracking-wider">
          {{ $t('report.angleTable') }}
        </h3>
        <span class="text-[11px] font-mono text-slate-500">
          {{ measuredCriteria.length }} / {{ allCriteria.length }}
        </span>
      </div>

      <div class="divide-y divide-slate-800 text-xs">
        <div
          v-for="item in measuredCriteria"
          :key="item.id"
          class="py-2.5 flex items-center justify-between gap-2"
        >
          <div class="min-w-0">
            <div class="text-slate-200 font-medium">
              {{ $t(`criterion.${item.id.replace('.', '_')}`) }}
            </div>
            <div class="text-[11px] text-slate-500">
              {{ $t('report.targetPrefix') }}: {{ item.targetRange.min }}–{{ item.targetRange.max }}{{ item.targetRange.unit }}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="font-mono text-white">
              {{ item.measuredValue }}{{ item.targetRange.unit }}
            </span>
            <span
              class="px-2 py-0.5 rounded text-[10px] font-semibold"
              :class="item.status === 'pass'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'"
            >
              {{ item.status === 'pass' ? $t('report.pass') : $t('report.needsAdjust') }}
            </span>
          </div>
        </div>
      </div>

      <div v-if="unavailableCriteria.length" class="pt-1">
        <button
          type="button"
          class="text-[11px] text-slate-500 hover:text-slate-300 transition flex items-center gap-1"
          @click="showUnavailable = !showUnavailable"
        >
          <span>{{ $t('report.unavailableToggle', { count: unavailableCriteria.length }) }}</span>
          <span>{{ showUnavailable ? '▴' : '▾' }}</span>
        </button>

        <div
          v-if="showUnavailable"
          class="mt-2 rounded-xl bg-slate-950/60 border border-slate-800/80 px-3 divide-y divide-slate-800/60 text-[11px]"
        >
          <div
            v-for="item in unavailableCriteria"
            :key="item.id"
            class="py-2 flex items-center justify-between gap-2 text-slate-500"
          >
            <span class="truncate">{{ $t(`criterion.${item.id.replace('.', '_')}`) }}</span>
            <span class="shrink-0 italic">{{ $t('report.occluded') }}</span>
          </div>
        </div>
      </div>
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

      <!-- Scrollable Zoom Area -->
      <div
        class="flex-1 overflow-auto flex items-center justify-center p-4 relative"
        @click.stop
      >
        <img
          v-if="selectedFrame.imageUrl"
          :src="selectedFrame.imageUrl"
          :alt="$t(`phase.${selectedFrame.phase}`)"
          class="rounded-xl transition-transform duration-200 select-none"
          :class="isZoomed
            ? 'max-w-none w-[170vw] sm:w-[760px] cursor-zoom-out'
            : 'max-h-[76vh] max-w-full object-contain cursor-zoom-in'"
          @click="isZoomed = !isZoomed"
        >
      </div>

      <!-- Bottom Prev/Next Controls -->
      <div
        class="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-800 bg-slate-950/80 shrink-0"
        @click.stop
      >
        <button
          type="button"
          class="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
          @click="prevFrame"
        >
          ‹ Pha trước
        </button>
        <button
          type="button"
          class="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
          @click="nextFrame"
        >
          Pha tiếp ›
        </button>
      </div>
    </div>
  </section>
</template>
