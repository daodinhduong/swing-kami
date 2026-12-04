<script setup lang="ts">
import type { PlayerProfileInput } from '../../shared/types/profile'

const { profile, fetchProfile, saveProfile, loading } = usePlayerProfile()
const savedNotice = ref(false)

onMounted(async () => {
  if (!profile.value) await fetchProfile()
})

async function onSubmit(payload: PlayerProfileInput) {
  await saveProfile(payload)
  savedNotice.value = true
  setTimeout(() => {
    savedNotice.value = false
  }, 2500)
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between">
      <h1 class="text-xl font-bold text-white">{{ $t('profile.editTitle') }}</h1>
      <NuxtLink to="/analyze" class="text-xs text-emerald-400 hover:underline">
        {{ $t('common.backToAnalyze') }}
      </NuxtLink>
    </div>

    <div v-if="savedNotice" class="rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-4 py-2.5 text-xs text-emerald-300">
      {{ $t('profile.savedSuccess') }}
    </div>

    <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5">
      <OnboardingProfileForm :initial-value="profile" :loading="loading" @submit="onSubmit" />
    </div>
  </div>
</template>
