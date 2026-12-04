<script setup lang="ts">
import { CLUB_MAP } from '../../../shared/constants/clubs'

const { clubType, cameraViewMode, setVideoFile } = useSwingFlow()
const {
  isCameraReady,
  isRecording,
  remainingSeconds,
  error: cameraError,
  startCamera,
  startRecording,
  stopRecording,
} = useCameraRecorder(60)

const videoEl = ref<HTMLVideoElement | null>(null)
const isLandscape = ref(false)
const { locale } = useI18n()

function updateOrientation() {
  if (typeof window === 'undefined') return
  isLandscape.value = window.innerWidth > window.innerHeight
}

onMounted(() => {
  updateOrientation()
  window.addEventListener('resize', updateOrientation)
  window.addEventListener('orientationchange', updateOrientation)
})

onUnmounted(() => {
  window.removeEventListener('resize', updateOrientation)
  window.removeEventListener('orientationchange', updateOrientation)
})

const clubLabel = computed(() =>
  locale.value === 'ja' ? CLUB_MAP[clubType.value].labelJa : CLUB_MAP[clubType.value].labelVi,
)

async function handleEnableCamera() {
  if (videoEl.value) {
    await startCamera(videoEl.value)
  }
}

async function handleToggleRecord() {
  if (!isCameraReady.value) {
    const ok = videoEl.value ? await startCamera(videoEl.value) : false
    if (!ok) return
  }

  if (isRecording.value) {
    stopRecording()
  } else {
    startRecording(async (blob) => {
      setVideoFile(blob)
      await navigateTo('/analyze/processing')
    })
  }
}

async function handleFileUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  setVideoFile(file)
  await navigateTo('/analyze/processing')
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between">
      <div>
        <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">STEP 3</span>
        <h1 class="text-lg font-bold text-white">{{ clubLabel }} · {{ cameraViewMode.toUpperCase() }}</h1>
      </div>
      <NuxtLink to="/analyze" class="text-xs text-slate-400 hover:text-white">
        {{ $t('capture.changeClub') }}
      </NuxtLink>
    </div>

    <div
      class="relative rounded-2xl overflow-hidden bg-black border border-slate-800 mx-auto transition-all"
      :class="isLandscape ? 'aspect-video max-h-[60vh] w-full' : 'aspect-[3/4] max-h-[65vh]'"
    >
      <video ref="videoEl" autoplay playsinline muted class="w-full h-full object-contain bg-black" />

      <!-- Tap-to-enable Camera overlay (required by iOS Safari user-gesture policy) -->
      <div
        v-if="!isCameraReady"
        class="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <button
          type="button"
          class="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-semibold text-sm text-white transition"
          @click="handleEnableCamera"
        >
          Bật Camera trực tiếp
        </button>
        <p class="text-xs text-slate-400">
          Chạm để cấp quyền Camera trên Safari / Chrome
        </p>
      </div>

      <!-- Full-body alignment guide frame -->
      <div
        v-if="isCameraReady"
        class="pointer-events-none absolute inset-6 border-2 border-dashed border-emerald-400/60 rounded-2xl flex items-end justify-center pb-3"
      >
        <span class="px-2.5 py-1 rounded bg-slate-950/75 text-[11px] text-emerald-300">
          {{ $t('capture.guideHint') }}
        </span>
      </div>

      <!-- Countdown Timer Badge -->
      <div class="absolute top-3 right-3 px-3 py-1 rounded-full bg-slate-950/80 text-xs font-mono font-bold text-white">
        {{ isRecording ? `REC · ${remainingSeconds}s` : 'MAX 60s' }}
      </div>
    </div>

    <p v-if="cameraError" class="text-xs text-amber-400 text-center leading-relaxed">
      {{ cameraError }}
    </p>

    <div class="grid grid-cols-2 gap-3">
      <button
        type="button"
        class="py-3.5 rounded-xl font-semibold text-sm text-white transition"
        :class="isRecording ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'"
        @click="handleToggleRecord"
      >
        {{ isRecording ? $t('capture.stopRecord') : $t('capture.startRecord') }}
      </button>

      <label class="py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 font-semibold text-sm text-slate-100 text-center cursor-pointer transition">
        {{ $t('capture.uploadVideo') }}
        <input type="file" accept="video/*" class="hidden" @change="handleFileUpload">
      </label>
    </div>

    <!-- Native mobile camera fallback (works 100% even if WebRTC is blocked on self-signed HTTPS) -->
    <label class="block w-full py-2.5 rounded-xl border border-slate-700 hover:border-emerald-500 text-xs font-medium text-slate-300 text-center cursor-pointer transition">
      Quay bằng app Camera gốc của điện thoại (dự phòng)
      <input type="file" accept="video/*" capture="environment" class="hidden" @change="handleFileUpload">
    </label>
  </div>
</template>
