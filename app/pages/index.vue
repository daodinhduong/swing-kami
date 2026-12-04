<script setup lang="ts">
const { fetchProfile } = usePlayerProfile()

onMounted(async () => {
  const existing = await fetchProfile()
  if (existing) {
    await navigateTo('/analyze', { replace: true })
  } else {
    await navigateTo('/onboarding', { replace: true })
  }
})
</script>

<template>
  <div class="py-20 text-center text-sm text-slate-400">
    {{ $t('common.loading') }}
  </div>
</template>
