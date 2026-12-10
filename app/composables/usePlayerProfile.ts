import type { PlayerProfileDto, PlayerProfileInput } from '../../shared/types/profile'

export function usePlayerProfile() {
  const profile = useState<PlayerProfileDto | null>('player_profile', () => null)
  const loading = useState<boolean>('player_profile_loading', () => false)

  async function fetchProfile() {
    loading.value = true
    try {
      const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined
      const res = await $fetch<{ profile: PlayerProfileDto | null }>('/api/profile', { headers })
      profile.value = res.profile
      return res.profile
    } catch {
      profile.value = null
      return null
    } finally {
      loading.value = false
    }
  }

  async function saveProfile(input: PlayerProfileInput) {
    loading.value = true
    try {
      const res = await $fetch<{ profile: PlayerProfileDto }>('/api/profile', {
        method: 'PUT',
        body: input,
      })
      profile.value = res.profile
      return res.profile
    } finally {
      loading.value = false
    }
  }

  return {
    profile,
    loading,
    fetchProfile,
    saveProfile,
  }
}
