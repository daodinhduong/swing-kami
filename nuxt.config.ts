import tailwindcss from '@tailwindcss/vite'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  modules: ['@nuxtjs/i18n'],

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [tailwindcss()],
  },

  i18n: {
    defaultLocale: 'vi',
    strategy: 'no_prefix',
    langDir: 'locales',
    locales: [
      { code: 'vi', name: 'Tiếng Việt', file: 'vi.json' },
      { code: 'ja', name: '日本語', file: 'ja.json' },
    ],
  },

  runtimeConfig: {
    databaseUrl: process.env.DATABASE_URL || '',
    r2Endpoint: process.env.R2_ENDPOINT || '',
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    r2Bucket: process.env.R2_BUCKET || 'swingkami-media',
    r2PublicUrl: process.env.R2_PUBLIC_URL || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    authSecret: process.env.AUTH_SECRET || 'swingkami-local-dev-auth-secret-change-in-prod',
  },
})
