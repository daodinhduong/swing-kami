export interface AuthUser {
  id: string
  email: string
  preferredLang: 'vi' | 'ja' | 'en'
  createdAt: string
}

export function useAuth() {
  const user = useState<AuthUser | null>('auth_user', () => null)
  const initialized = useState<boolean>('auth_initialized', () => false)
  const loading = useState<boolean>('auth_loading', () => false)

  async function fetchMe(force = false): Promise<AuthUser | null> {
    if (initialized.value && !force) return user.value
    loading.value = true
    try {
      const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined
      const res = await $fetch<{ user: AuthUser | null }>('/api/auth/me', { headers })
      user.value = res.user
      initialized.value = true
      return res.user
    } catch {
      user.value = null
      initialized.value = true
      return null
    } finally {
      loading.value = false
    }
  }

  async function login(email: string, password: string): Promise<AuthUser> {
    loading.value = true
    try {
      const res = await $fetch<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      user.value = res.user
      initialized.value = true
      return res.user
    } finally {
      loading.value = false
    }
  }

  async function register(
    email: string,
    password: string,
    preferredLang: 'vi' | 'ja' | 'en' = 'vi',
  ): Promise<AuthUser> {
    loading.value = true
    try {
      const res = await $fetch<{ user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: { email, password, preferredLang },
      })
      user.value = res.user
      initialized.value = true
      return res.user
    } finally {
      loading.value = false
    }
  }

  async function logout(): Promise<void> {
    loading.value = true
    try {
      await $fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      user.value = null
      initialized.value = true
      useState('player_profile', () => null).value = null
      loading.value = false
    }
  }

  return {
    user,
    initialized,
    loading,
    fetchMe,
    login,
    register,
    logout,
  }
}
