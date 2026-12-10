<script setup lang="ts">
const { t } = useI18n()
const route = useRoute()
const { login, loading } = useAuth()
const { fetchProfile } = usePlayerProfile()

const email = ref('')
const password = ref('')
const errorMessage = ref<string | null>(null)

async function handleSubmit() {
  errorMessage.value = null
  try {
    await login(email.value.trim(), password.value)
    const existingProfile = await fetchProfile()
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/')
      ? route.query.redirect
      : null

    if (!existingProfile) {
      await navigateTo('/onboarding', { replace: true })
    } else {
      await navigateTo(redirect || '/analyze', { replace: true })
    }
  } catch (err: unknown) {
    const status = (err as { statusCode?: number; data?: { statusCode?: number } })?.statusCode
      ?? (err as { data?: { statusCode?: number } })?.data?.statusCode
    if (status === 401) {
      errorMessage.value = t('auth.errInvalidCredentials')
    } else {
      errorMessage.value = t('auth.errGeneric')
    }
  }
}
</script>

<template>
  <div class="max-w-md mx-auto py-8">
    <div class="rounded-2xl bg-slate-900/80 border border-slate-800 p-6 sm:p-7 space-y-6">
      <div class="space-y-1.5 text-center">
        <h1 class="text-xl font-bold text-white">{{ $t('auth.loginTitle') }}</h1>
        <p class="text-xs text-slate-400">{{ $t('auth.loginSubtitle') }}</p>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-xl bg-rose-950/60 border border-rose-800/70 px-3.5 py-2.5 text-xs text-rose-200"
      >
        {{ errorMessage }}
      </div>

      <form class="space-y-4" @submit.prevent="handleSubmit">
        <div class="space-y-1.5">
          <label for="login-email" class="block text-xs font-medium text-slate-300">
            {{ $t('auth.email') }}
          </label>
          <input
            id="login-email"
            v-model="email"
            type="email"
            required
            autocomplete="email"
            :placeholder="$t('auth.emailPlaceholder')"
            class="w-full rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
        </div>

        <div class="space-y-1.5">
          <label for="login-password" class="block text-xs font-medium text-slate-300">
            {{ $t('auth.password') }}
          </label>
          <input
            id="login-password"
            v-model="password"
            type="password"
            required
            minlength="6"
            autocomplete="current-password"
            placeholder="••••••••"
            class="w-full rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition"
        >
          {{ loading ? $t('common.loading') : $t('auth.loginButton') }}
        </button>
      </form>

      <p class="text-center text-xs text-slate-400">
        {{ $t('auth.noAccount') }}
        <NuxtLink to="/register" class="text-emerald-400 hover:text-emerald-300 font-semibold">
          {{ $t('auth.registerLink') }}
        </NuxtLink>
      </p>
    </div>
  </div>
</template>
