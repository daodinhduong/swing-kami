<script setup lang="ts">
import type { CategoryScore } from '../../../shared/types/scoring'

const props = defineProps<{
  categories: CategoryScore[]
}>()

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
  <div class="space-y-2.5">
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
</template>
