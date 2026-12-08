/**
 * Client-side WebRTC Camera Recorder with 60s countdown timer (BRD Step 3).
 * Handles iOS Safari / Android Chrome user-gesture & MIME-type quirks cleanly.
 */
export function useCameraRecorder(maxSeconds = 60) {
  const stream = ref<MediaStream | null>(null)
  const isCameraReady = ref(false)
  const isRecording = ref(false)
  const elapsedSeconds = ref(0)
  const error = ref<string | null>(null)

  let mediaRecorder: MediaRecorder | null = null
  let chunks: Blob[] = []
  let timerId: ReturnType<typeof setInterval> | null = null

  function pickMimeType(): string {
    const candidates = [
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ]
    return candidates.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) || ''
  }

  async function startCamera(videoEl: HTMLVideoElement) {
    error.value = null

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      error.value = 'Trình duyệt không hỗ trợ mở Camera ở ngữ cảnh này (cần HTTPS và mở bằng Safari/Chrome).'
      return false
    }

    try {
      // Stop any existing stream first
      stream.value?.getTracks().forEach((t) => t.stop())

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })

      stream.value = mediaStream
      videoEl.srcObject = mediaStream
      videoEl.setAttribute('playsinline', 'true')
      videoEl.muted = true

      try {
        await videoEl.play()
      } catch {
        // iOS Safari may block autoplay until user gesture; stream is still attached
      }

      isCameraReady.value = true
      return true
    } catch (err: any) {
      isCameraReady.value = false
      const name = err?.name || ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        error.value =
          'Camera bị trình duyệt chặn (NotAllowedError). Hãy bấm nút "Bật Camera" bên trên, cấp quyền Camera cho Safari/Chrome, hoặc dùng nút "Quay bằng Camera máy / Tải video".'
      } else if (name === 'NotFoundError') {
        error.value = 'Không tìm thấy camera trên thiết bị.'
      } else {
        error.value = err instanceof Error ? err.message : 'Không thể mở Camera'
      }
      return false
    }
  }

  function startRecording(onComplete: (blob: Blob) => void) {
    if (!stream.value || isRecording.value) return
    chunks = []
    elapsedSeconds.value = 0

    const mimeType = pickMimeType()
    mediaRecorder = new MediaRecorder(stream.value, mimeType ? { mimeType } : undefined)

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }

    mediaRecorder.onstop = () => {
      const finalBlob = new Blob(chunks, { type: mimeType || 'video/mp4' })
      isRecording.value = false
      if (timerId) clearInterval(timerId)
      onComplete(finalBlob)
    }

    mediaRecorder.start(500)
    isRecording.value = true

    timerId = setInterval(() => {
      elapsedSeconds.value++
      if (elapsedSeconds.value >= maxSeconds) {
        stopRecording()
      }
    }, 1000)
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop()
    }
    if (timerId) {
      clearInterval(timerId) 
      timerId = null
    }
  }

  function stopCamera() {
    stopRecording()
    stream.value?.getTracks().forEach((t) => t.stop())
    stream.value = null
    isCameraReady.value = false
  }

  onUnmounted(stopCamera)

  return {
    stream,
    isCameraReady,
    isRecording,
    elapsedSeconds,
    remainingSeconds: computed(() => Math.max(0, maxSeconds - elapsedSeconds.value)),
    error,
    startCamera,
    startRecording,
    stopRecording,
    stopCamera,
  }
}
