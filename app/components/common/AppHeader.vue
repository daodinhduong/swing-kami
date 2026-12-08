<script setup lang="ts">
const { locale, setLocale } = useI18n()

function toggleLocale() {
  setLocale(locale.value === 'vi' ? 'ja' : 'vi')
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
    <div class="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
      <NuxtLink to="/analyze" class="flex items-center gap-2 font-bold tracking-tight">
        <span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white text-sm">
          神
        </span>
        <span class="text-base text-white">VHEC Golf – <span class="text-emerald-400">SwingKami</span></span>
      </NuxtLink>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="px-2.5 py-1 rounded-md text-xs font-semibold border border-slate-700 hover:border-emerald-500 text-slate-200 transition"
          @click="toggleLocale"
        >
          {{ locale === 'vi' ? 'VI / 日本語' : '日本語 / VI' }}
        </button>
        <NuxtLink
          to="/history"
          active-class="bg-emerald-600/20 border-emerald-500/40 text-emerald-300"
          class="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-transparent text-slate-200 transition"
        >
          {{ $t('nav.history') }}
        </NuxtLink>
        <NuxtLink
          to="/profile"
          active-class="bg-emerald-600/20 border-emerald-500/40 text-emerald-300"
          class="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-transparent text-slate-200 transition"
        >
          {{ $t('nav.profile') }}
        </NuxtLink>
      </div>
    </div>
  </header>
</template>
