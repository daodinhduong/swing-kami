<script setup lang="ts">
import type { GoalOrIssue } from '../../../shared/types/profile'

const { clubType, cameraViewMode, goalOrIssue, testModeNoLlm, setTestModeNoLlm, restoreTestModeFromStorage } = useSwingFlow()
const { profile, fetchProfile } = usePlayerProfile()

const goals: Array<{ id: GoalOrIssue | null; key: string }> = [
  { id: null, key: 'goal.none' },
  { id: 'fix_slice', key: 'goal.fix_slice' },
  { id: 'fix_hook', key: 'goal.fix_hook' },
  { id: 'increase_distance', key: 'goal.increase_distance' },
  { id: 'keep_head_steady', key: 'goal.keep_head_steady' },
]

onMounted(async () => {
  restoreTestModeFromStorage()
  const p = profile.value ?? (await fetchProfile())
  if (!p) await navigateTo('/onboarding')
})
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-1">
      <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">STEP 1 – 2</span>
      <h1 class="text-xl font-bold text-white">{{ $t('setup.title') }}</h1>
      <p class="text-sm text-slate-400">{{ $t('setup.subtitle') }}</p>
    </div>

    <section class="space-y-2.5">
      <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-300">
        {{ $t('setup.cameraView') }}
      </h2>
      <div class="space-y-2.5">
        <button
          type="button"
          class="w-full p-3.5 rounded-xl border text-left transition flex items-center justify-between gap-3"
          :class="cameraViewMode === 'auto'
            ? 'bg-emerald-600/20 border-emerald-400 text-white'
            : 'bg-slate-900 border-slate-800 text-slate-300'"
          @click="cameraViewMode = 'auto'"
        >
          <div>
            <div class="text-sm font-semibold">{{ $t('setup.autoView') }}</div>
            <div class="text-xs text-slate-400 mt-0.5">{{ $t('setup.autoViewDesc') }}</div>
          </div>
          <span class="shrink-0 px-2 py-0.5 rounded bg-emerald-500/20 text-[10px] font-semibold text-emerald-300">
            AUTO
          </span>
        </button>

        <div class="grid grid-cols-2 gap-3">
          <button
            type="button"
            class="p-3.5 rounded-xl border text-left transition"
            :class="cameraViewMode === 'dtl'
              ? 'bg-emerald-600/20 border-emerald-400 text-white'
              : 'bg-slate-900 border-slate-800 text-slate-300'"
            @click="cameraViewMode = 'dtl'"
          >
            <div class="text-sm font-semibold">Down-The-Line (DTL)</div>
            <div class="text-xs text-slate-400 mt-0.5">{{ $t('setup.dtlDesc') }}</div>
          </button>

          <button
            type="button"
            class="p-3.5 rounded-xl border text-left transition"
            :class="cameraViewMode === 'face_on'
              ? 'bg-emerald-600/20 border-emerald-400 text-white'
              : 'bg-slate-900 border-slate-800 text-slate-300'"
            @click="cameraViewMode = 'face_on'"
          >
            <div class="text-sm font-semibold">Face-On</div>
            <div class="text-xs text-slate-400 mt-0.5">{{ $t('setup.faceOnDesc') }}</div>
          </button>
        </div>
      </div>
    </section>

    <section class="space-y-2.5">
      <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-300">
        {{ $t('setup.selectClub') }}
      </h2>
      <SetupClubSelector v-model="clubType" />
    </section>

    <section class="space-y-2">
      <label class="block text-xs font-semibold uppercase tracking-wider text-slate-300">
        {{ $t('setup.goalLabel') }}
      </label>
      <select
        v-model="goalOrIssue"
        class="w-full rounded-xl bg-slate-900 border border-slate-800 px-3 py-2.5 text-sm text-slate-200"
      >
        <option v-for="g in goals" :key="String(g.id)" :value="g.id">
          {{ $t(g.key) }}
        </option>
      </select>
    </section>

    <section>
      <button
        type="button"
        class="w-full p-3.5 rounded-xl border text-left transition flex items-center justify-between gap-3"
        :class="testModeNoLlm
          ? 'bg-amber-500/15 border-amber-400 text-white'
          : 'bg-slate-900 border-slate-800 text-slate-300'"
        @click="setTestModeNoLlm(!testModeNoLlm)"
      >
        <div>
          <div class="text-sm font-semibold">{{ $t('setup.testModeTitle') }}</div>
          <div class="text-xs text-slate-400 mt-0.5">{{ $t('setup.testModeDesc') }}</div>
        </div>
        <span
          class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold"
          :class="testModeNoLlm ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-400'"
        >
          {{ testModeNoLlm ? 'ON' : 'OFF' }}
        </span>
      </button>
    </section>

    <NuxtLink
      to="/analyze/record"
      class="block w-full text-center py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold text-white transition"
    >
      {{ $t('setup.nextToCamera') }}
    </NuxtLink>
  </div>
</template>
