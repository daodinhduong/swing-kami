<script setup lang="ts">
import { SWING_PHASES } from '../../../shared/types/pose'
import type { PhaseFrameData } from '../../../shared/types/pose'
import type { CategoryScore } from '../../../shared/types/scoring'

const props = defineProps<{
  frames: PhaseFrameData[]
  categories: CategoryScore[]
}>()

const orderedFrames = computed(() =>
  [...props.frames].sort((a, b) => {
    const idxDiff = SWING_PHASES.indexOf(a.phase) - SWING_PHASES.indexOf(b.phase)
    return idxDiff !== 0 ? idxDiff : a.timestampMs - b.timestampMs
  }),
)

const selectedFrame = ref<PhaseFrameData | null>(null)
const allCriteria = computed(() => props.categories.flatMap((c) => c.criteria))
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-5">
    <div class="space-y-3">
      <h2 class="text-sm font-semibold text-slate-200">{{ $t('report.eightPhases') }}</h2>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          v-for="frame in orderedFrames"
          :key="frame.phase"
          type="button"
          class="rounded-xl bg-slate-950 border border-slate-800 hover:border-emerald-500/60 overflow-hidden text-left transition"
          @click="selectedFrame = frame"
        >
          <img
            v-if="frame.imageUrl"
            :src="frame.imageUrl"
            :alt="$t(`phase.${frame.phase}`)"
            class="w-full aspect-[3/4] object-cover"
          >
          <div v-else class="w-full aspect-[3/4] flex items-center justify-center text-[10px] text-slate-500">
            {{ frame.phase }}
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

    <div class="space-y-2">
      <h3 class="text-xs font-semibold text-slate-300 uppercase tracking-wider">
        {{ $t('report.angleTable') }}
      </h3>
      <div class="divide-y divide-slate-800 text-xs">
        <div
          v-for="item in allCriteria"
          :key="item.id"
          class="py-2.5 flex items-center justify-between gap-2"
        >
          <div class="min-w-0">
            <div class="text-slate-200 font-medium">
              {{ $t(`criterion.${item.id.replace('.', '_')}`) }}
            </div>
            <div v-if="item.status !== 'unavailable'" class="text-[11px] text-slate-500">
              {{ $t('report.targetPrefix') }}: {{ item.targetRange.min }}–{{ item.targetRange.max }}{{ item.targetRange.unit }}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span v-if="item.status === 'unavailable'" class="text-slate-500 italic text-[11px]">
              {{ $t('report.occluded') }}
            </span>
            <template v-else>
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
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- Click-to-zoom Lightbox Modal -->
    <div
      v-if="selectedFrame"
      class="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
      @click="selectedFrame = null"
    >
      <div
        class="max-w-md w-full rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden"
        @click.stop
      >
        <img
          v-if="selectedFrame.imageUrl"
          :src="selectedFrame.imageUrl"
          :alt="$t(`phase.${selectedFrame.phase}`)"
          class="w-full max-h-[75vh] object-contain bg-black"
        >
        <div class="p-3.5 flex items-center justify-between">
          <div>
            <div class="text-sm font-semibold text-white">
              {{ $t(`phase.${selectedFrame.phase}`) }}
            </div>
            <div class="text-xs font-mono text-emerald-400">
              {{ (selectedFrame.timestampMs / 1000).toFixed(2) }}s
            </div>
          </div>
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            @click="selectedFrame = null"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
