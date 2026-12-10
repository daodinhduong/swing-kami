<script setup lang="ts">
const { user } = useAuth()
</script>

<template>
  <div class="py-10 sm:py-14 space-y-10">
    <!-- Hero -->
    <section class="text-center space-y-5">
      <div
        class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-xs font-medium text-emerald-300"
      >
        <span>AI Golf Swing Coach · VI / 日本語</span>
      </div>

      <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
        {{ $t('landing.heroTitle') }}
      </h1>

      <p class="max-w-xl mx-auto text-sm sm:text-base text-slate-300 leading-relaxed">
        {{ $t('landing.heroSubtitle') }}
      </p>

      <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
        <template v-if="user">
          <NuxtLink
            to="/analyze"
            class="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm transition shadow-lg shadow-emerald-500/20"
          >
            {{ $t('landing.goAnalyze') }}
          </NuxtLink>
          <NuxtLink
            to="/history"
            class="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-sm border border-slate-700 transition"
          >
            {{ $t('nav.history') }}
          </NuxtLink>
        </template>
        <template v-else>
          <NuxtLink
            to="/register"
            class="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm transition shadow-lg shadow-emerald-500/20"
          >
            {{ $t('landing.ctaRegister') }}
          </NuxtLink>
          <NuxtLink
            to="/login"
            class="px-6 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-sm border border-slate-700 transition"
          >
            {{ $t('landing.ctaLogin') }}
          </NuxtLink>
        </template>
      </div>
    </section>

    <!-- 3 Key Features -->
    <section class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5 space-y-2">
        <div class="text-lg font-bold text-emerald-400">8 Phases</div>
        <h2 class="text-sm font-semibold text-white">{{ $t('landing.feat1Title') }}</h2>
        <p class="text-xs text-slate-400 leading-relaxed">{{ $t('landing.feat1Desc') }}</p>
      </div>

      <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5 space-y-2">
        <div class="text-lg font-bold text-emerald-400">100 pts</div>
        <h2 class="text-sm font-semibold text-white">{{ $t('landing.feat2Title') }}</h2>
        <p class="text-xs text-slate-400 leading-relaxed">{{ $t('landing.feat2Desc') }}</p>
      </div>

      <div class="rounded-2xl bg-slate-900/70 border border-slate-800 p-5 space-y-2">
        <div class="text-lg font-bold text-emerald-400">Cloud Sync</div>
        <h2 class="text-sm font-semibold text-white">{{ $t('landing.feat3Title') }}</h2>
        <p class="text-xs text-slate-400 leading-relaxed">{{ $t('landing.feat3Desc') }}</p>
      </div>
    </section>
  </div>
</template>
