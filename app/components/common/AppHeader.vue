<script setup lang="ts">
const { locale, setLocale } = useI18n()
const { user, logout } = useAuth()

function toggleLocale() {
  setLocale(locale.value === 'vi' ? 'ja' : 'vi')
}

async function handleLogout() {
  await logout()
  await navigateTo('/login', { replace: true })
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
    <div class="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
      <NuxtLink :to="user ? '/analyze' : '/'" class="flex items-center gap-2 font-bold tracking-tight min-w-0">
        <span class="shrink-0 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white text-sm">
          神
        </span>
        <span class="text-sm sm:text-base text-white truncate">
          VHEC Golf – <span class="text-emerald-400">SwingKami</span>
        </span>
      </NuxtLink>

      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          class="px-2 py-1 rounded-md text-xs font-semibold border border-slate-700 hover:border-emerald-500 text-slate-200 transition"
          @click="toggleLocale"
        >
          {{ locale === 'vi' ? 'VI / 日本語' : '日本語 / VI' }}
        </button>

        <template v-if="user">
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
          <button
            type="button"
            class="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-900 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-700 text-slate-300 hover:text-rose-200 transition"
            :title="user.email"
            @click="handleLogout"
          >
            {{ $t('auth.logout') }}
          </button>
        </template>

        <template v-else>
          <NuxtLink
            to="/login"
            class="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
          >
            {{ $t('auth.loginLink') }}
          </NuxtLink>
          <NuxtLink
            to="/register"
            class="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition"
          >
            {{ $t('auth.registerLink') }}
          </NuxtLink>
        </template>
      </div>
    </div>
  </header>
</template>
