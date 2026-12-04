<script setup lang="ts">
import type { StructuredAdvice } from '../../../shared/types/scoring'

defineProps<{
  advice: StructuredAdvice
  source: 'llm' | 'rule_based'
}>()
</script>

<template>
  <section class="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-slate-200">{{ $t('report.aiAdviceTitle') }}</h2>
      <span class="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400">
        {{ source === 'llm' ? 'AI Coach' : 'Rule Engine' }}
      </span>
    </div>

    <div class="space-y-2">
      <h3 class="text-xs font-semibold text-emerald-400">{{ $t('report.strengths') }}</h3>
      <ul class="list-disc list-inside space-y-1 text-sm text-slate-200">
        <li v-for="(s, i) in advice.strengths" :key="i">{{ s }}</li>
      </ul>
    </div>

    <div class="space-y-2">
      <h3 class="text-xs font-semibold text-amber-400">{{ $t('report.priorityFixes') }}</h3>
      <ul class="list-disc list-inside space-y-1 text-sm text-slate-200">
        <li v-for="(f, i) in advice.priorityFixes" :key="i">{{ f }}</li>
      </ul>
    </div>

    <div class="space-y-2">
      <h3 class="text-xs font-semibold text-sky-400">{{ $t('report.drills') }}</h3>
      <ul class="list-disc list-inside space-y-1 text-sm text-slate-200">
        <li v-for="(d, i) in advice.drills" :key="i">{{ d }}</li>
      </ul>
    </div>
  </section>
</template>
