<script setup lang="ts">
import type { GradeTier } from '../../../shared/types/scoring'

const props = defineProps<{
  totalScore: number
  gradeTier: GradeTier
  summary: string
}>()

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
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-5 text-center space-y-3">
    <div class="text-5xl font-black tracking-tight text-white">
      {{ totalScore }} <span class="text-xl font-semibold text-slate-400">/ 100</span>
    </div>
    <div>
      <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold border" :class="tierStyle">
        {{ $t(`grade.${gradeTier}`) }}
      </span>
    </div>
    <p class="text-sm text-slate-300 leading-relaxed">{{ summary }}</p>
  </section>
</template>
