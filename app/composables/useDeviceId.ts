const STORAGE_KEY = 'swingkami_device_id'

export function useDeviceId() {
  const deviceId = useState<string>('device_id', () => '')

  if (import.meta.client && !deviceId.value) {
    let existing = localStorage.getItem(STORAGE_KEY)
    if (!existing) {
      existing = crypto.randomUUID()
      localStorage.setItem(STORAGE_KEY, existing)
    }
    deviceId.value = existing
  }

  return deviceId
}
