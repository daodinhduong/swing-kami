<script setup lang="ts">
const { locale, setLocale } = useI18n()
const { user, logout } = useAuth()
const route = useRoute()

const mobileMenuOpen = ref(false)

watch(
  () => route.fullPath,
  () => {
    mobileMenuOpen.value = false
  },
)

function toggleLocale() {
  setLocale(locale.value === 'vi' ? 'ja' : 'vi')
}

async function handleLogout() {
  mobileMenuOpen.value = false
  await logout()
  await navigateTo('/login', { replace: true })
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
    <div class="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
      <!-- Brand Logo (always fully visible on mobile & desktop) -->
      <NuxtLink
        :to="user ? '/analyze' : '/'"
        class="flex items-center gap-2 font-bold tracking-tight shrink-0"
      >
        <span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white text-sm">
          神
        </span>
        <span class="text-sm sm:text-base text-white whitespace-nowrap">
          VHEC Golf – <span class="text-emerald-400">SwingKami</span>
        </span>
      </NuxtLink>

      <!-- Desktop Navigation (>= 640px) -->
      <div class="hidden sm:flex items-center gap-2 shrink-0">
        <NuxtLink
          to="/play"
          active-class="bg-emerald-600/20 border-emerald-500/40 text-emerald-300"
          class="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 transition"
        >
          📍 GPS Sân
        </NuxtLink>

        <button
          type="button"
          class="px-2.5 py-1 rounded-md text-xs font-semibold border border-slate-700 hover:border-emerald-500 text-slate-200 transition"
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

      <!-- Mobile Controls (< 640px): compact locale toggle + menu button -->
      <div class="flex sm:hidden items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-2 py-1.5 rounded-lg text-[11px] font-bold border border-slate-700 active:border-emerald-500 text-slate-200 transition"
          :aria-label="locale === 'vi' ? 'Switch to Japanese' : 'Chuyển sang tiếng Việt'"
          @click="toggleLocale"
        >
          {{ locale === 'vi' ? 'VI' : 'JA' }}
        </button>

        <button
          type="button"
          class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800/90 border border-slate-700 text-slate-200 active:bg-slate-700 transition"
          :aria-expanded="mobileMenuOpen"
          aria-label="Menu"
          @click="mobileMenuOpen = !mobileMenuOpen"
        >
          <svg
            v-if="!mobileMenuOpen"
            class="w-5 h-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          <svg
            v-else
            class="w-5 h-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>

    <!-- Mobile Dropdown Menu -->
    <div
      v-if="mobileMenuOpen"
      class="sm:hidden border-t border-slate-800 bg-slate-950 px-4 py-3 space-y-2 shadow-xl"
    >
      <template v-if="user">
        <div class="px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-800 text-[11px] text-slate-400 truncate">
          {{ user.email }}
        </div>

        <div class="grid grid-cols-2 gap-2">
          <NuxtLink
            to="/play"
            active-class="bg-emerald-600/20 border-emerald-500/50 text-emerald-300"
            class="col-span-2 px-3 py-2.5 rounded-xl text-xs font-bold text-center bg-emerald-500/15 border border-emerald-500/40 text-emerald-300"
          >
            📍 Golf GPS trên sân
          </NuxtLink>
          <NuxtLink
            to="/analyze"
            active-class="bg-emerald-600/20 border-emerald-500/50 text-emerald-300"
            class="px-3 py-2.5 rounded-xl text-xs font-semibold text-center bg-slate-900 border border-slate-800 text-slate-100"
          >
            {{ $t('nav.analyze') }}
          </NuxtLink>
          <NuxtLink
            to="/history"
            active-class="bg-emerald-600/20 border-emerald-500/50 text-emerald-300"
            class="px-3 py-2.5 rounded-xl text-xs font-semibold text-center bg-slate-900 border border-slate-800 text-slate-100"
          >
            {{ $t('nav.history') }}
          </NuxtLink>
          <NuxtLink
            to="/profile"
            active-class="bg-emerald-600/20 border-emerald-500/50 text-emerald-300"
            class="px-3 py-2.5 rounded-xl text-xs font-semibold text-center bg-slate-900 border border-slate-800 text-slate-100"
          >
            {{ $t('nav.profile') }}
          </NuxtLink>
          <button
            type="button"
            class="px-3 py-2.5 rounded-xl text-xs font-semibold text-center bg-rose-950/50 border border-rose-800/60 text-rose-200"
            @click="handleLogout"
          >
            {{ $t('auth.logout') }}
          </button>
        </div>
      </template>

      <template v-else>
        <div class="grid grid-cols-2 gap-2">
          <NuxtLink
            to="/play"
            class="col-span-2 px-3 py-2.5 rounded-xl text-xs font-bold text-center bg-emerald-500/15 border border-emerald-500/40 text-emerald-300"
          >
            📍 Golf GPS trên sân
          </NuxtLink>
          <NuxtLink
            to="/login"
            class="px-3 py-2.5 rounded-xl text-xs font-semibold text-center bg-slate-900 border border-slate-700 text-slate-100"
          >
            {{ $t('auth.loginLink') }}
          </NuxtLink>
          <NuxtLink
            to="/register"
            class="px-3 py-2.5 rounded-xl text-xs font-bold text-center bg-emerald-500 text-slate-950"
          >
            {{ $t('auth.registerLink') }}
          </NuxtLink>
        </div>
      </template>
    </div>
  </header>
</template>
