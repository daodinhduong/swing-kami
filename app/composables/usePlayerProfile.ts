import type { PlayerProfileDto, PlayerProfileInput } from '../../shared/types/profile'

export function usePlayerProfile() {
  const deviceId = useDeviceId()
  const profile = useState<PlayerProfileDto | null>('player_profile', () => null)
  const loading = useState<boolean>('player_profile_loading', () => false)

  async function fetchProfile() {
    if (!deviceId.value) return null
    loading.value = true
    try {
      const res = await $fetch<{ profile: PlayerProfileDto | null }>('/api/profile', {
        headers: { 'x-device-id': deviceId.value },
      })
      profile.value = res.profile
      return res.profile
    } finally {
      loading.value = false
    }
  }

  async function saveProfile(input: PlayerProfileInput) {
    if (!deviceId.value) throw new Error('Device ID not initialized')
    loading.value = true
    try {
      const res = await $fetch<{ profile: PlayerProfileDto }>('/api/profile', {
        method: 'PUT',
        headers: { 'x-device-id': deviceId.value },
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
