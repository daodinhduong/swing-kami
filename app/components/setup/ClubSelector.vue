<script setup lang="ts">
import { CLUBS } from '../../../shared/constants/clubs'
import type { ClubType } from '../../../shared/types/profile'

const modelValue = defineModel<ClubType>({ required: true })
const { locale } = useI18n()
</script>

<template>
  <div class="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
    <button
      v-for="club in CLUBS"
      :key="club.id"
      type="button"
      class="p-3 rounded-xl border text-left transition flex flex-col justify-between"
      :class="modelValue === club.id
        ? 'bg-emerald-600/20 border-emerald-400 text-white'
        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'"
      @click="modelValue = club.id"
    >
      <span class="text-sm font-bold">{{ club.shortLabel }}</span>
      <span class="text-[11px] text-slate-400 truncate mt-1">
        {{ locale === 'ja' ? club.labelJa : club.labelVi }}
      </span>
    </button>
  </div>
</template>
