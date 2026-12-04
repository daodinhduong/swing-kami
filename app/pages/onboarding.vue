<script setup lang="ts">
import type { PlayerProfileInput } from '../../shared/types/profile'

const { saveProfile, loading } = usePlayerProfile()

async function onSubmit(payload: PlayerProfileInput) {
  await saveProfile(payload)
  await navigateTo('/analyze')
}
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-1">
      <h1 class="text-xl font-bold text-white">{{ $t('onboarding.title') }}</h1>
      <p class="text-sm text-slate-400">{{ $t('onboarding.subtitle') }}</p>
    </div>

    <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5">
      <OnboardingProfileForm :loading="loading" @submit="onSubmit" />
    </div>
  </div>
</template>
