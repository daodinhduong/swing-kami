<script setup lang="ts">
import type { CategoryScore } from '../../../shared/types/scoring'

defineProps<{
  categories: CategoryScore[]
  bare?: boolean
}>()
</script>

<template>
  <component
    :is="bare ? 'div' : 'section'"
    :class="bare ? 'space-y-3' : 'rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4'"
  >
    <h2 v-if="!bare" class="text-sm font-semibold text-slate-200">{{ $t('report.categoryBreakdown') }}</h2>
    <div class="space-y-3">
      <div v-for="cat in categories" :key="cat.id" class="space-y-1">
        <div class="flex justify-between text-xs">
          <span class="text-slate-300">{{ $t(`category.${cat.id}`) }}</span>
          <span class="font-semibold text-white">
            {{ cat.score.toFixed(1) }} / {{ cat.effectiveMaxPoints.toFixed(1) }} ({{ cat.percentage }}%)
          </span>
        </div>
        <div class="h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            class="h-full rounded-full transition-all"
            :class="
              cat.percentage >= 85
                ? 'bg-emerald-500'
                : cat.percentage >= 70
                  ? 'bg-sky-400'
                  : cat.percentage >= 50
                    ? 'bg-amber-400'
                    : 'bg-rose-500'
            "
            :style="{ width: `${Math.min(100, cat.percentage)}%` }"
          />
        </div>
      </div>
    </div>
  </component>
</template>
