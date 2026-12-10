<script setup lang="ts">
const { locale, t } = useI18n()
const { register, loading } = useAuth()

const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const errorMessage = ref<string | null>(null)

async function handleSubmit() {
  errorMessage.value = null

  if (password.value.length < 6) {
    errorMessage.value = t('auth.errPasswordShort')
    return
  }
  if (password.value !== confirmPassword.value) {
    errorMessage.value = t('auth.errPasswordMismatch')
    return
  }

  try {
    const lang = locale.value === 'ja' ? 'ja' : 'vi'
    await register(email.value.trim(), password.value, lang)
    await navigateTo('/onboarding', { replace: true })
  } catch (err: unknown) {
    const status = (err as { statusCode?: number; data?: { statusCode?: number } })?.statusCode
      ?? (err as { data?: { statusCode?: number } })?.data?.statusCode
    if (status === 409) {
      errorMessage.value = t('auth.errEmailTaken')
    } else if (status === 400) {
      errorMessage.value = t('auth.errPasswordShort')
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
        <h1 class="text-xl font-bold text-white">{{ $t('auth.registerTitle') }}</h1>
        <p class="text-xs text-slate-400">{{ $t('auth.registerSubtitle') }}</p>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-xl bg-rose-950/60 border border-rose-800/70 px-3.5 py-2.5 text-xs text-rose-200"
      >
        {{ errorMessage }}
      </div>

      <form class="space-y-4" @submit.prevent="handleSubmit">
        <div class="space-y-1.5">
          <label for="reg-email" class="block text-xs font-medium text-slate-300">
            {{ $t('auth.email') }}
          </label>
          <input
            id="reg-email"
            v-model="email"
            type="email"
            required
            autocomplete="email"
            :placeholder="$t('auth.emailPlaceholder')"
            class="w-full rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
        </div>

        <div class="space-y-1.5">
          <label for="reg-password" class="block text-xs font-medium text-slate-300">
            {{ $t('auth.password') }}
          </label>
          <input
            id="reg-password"
            v-model="password"
            type="password"
            required
            minlength="6"
            autocomplete="new-password"
            :placeholder="$t('auth.passwordHint')"
            class="w-full rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
        </div>

        <div class="space-y-1.5">
          <label for="reg-confirm" class="block text-xs font-medium text-slate-300">
            {{ $t('auth.confirmPassword') }}
          </label>
          <input
            id="reg-confirm"
            v-model="confirmPassword"
            type="password"
            required
            minlength="6"
            autocomplete="new-password"
            placeholder="••••••••"
            class="w-full rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition"
        >
          {{ loading ? $t('common.loading') : $t('auth.registerButton') }}
        </button>
      </form>

      <p class="text-center text-xs text-slate-400">
        {{ $t('auth.hasAccount') }}
        <NuxtLink to="/login" class="text-emerald-400 hover:text-emerald-300 font-semibold">
          {{ $t('auth.loginLink') }}
        </NuxtLink>
      </p>
    </div>
  </div>
</template>
