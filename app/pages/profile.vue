<script setup lang="ts">
import type { PlayerProfileInput } from '../../shared/types/profile'

const { profile, fetchProfile, saveProfile, loading } = usePlayerProfile()

onMounted(async () => {
  if (!profile.value) await fetchProfile()
})

async function onSubmit(payload: PlayerProfileInput) {
  await saveProfile(payload)
  await navigateTo('/analyze')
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

    <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5">
      <OnboardingProfileForm :initial-value="profile" :loading="loading" @submit="onSubmit" />
    </div>
  </div>
</template>
