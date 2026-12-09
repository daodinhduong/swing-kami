<script setup lang="ts">
const { clubType, testModeNoLlm, setTestModeNoLlm, restoreTestModeFromStorage } = useSwingFlow()
const { profile, fetchProfile } = usePlayerProfile()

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
        {{ $t('setup.selectClub') }}
      </h2>
      <SetupClubSelector v-model="clubType" />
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
