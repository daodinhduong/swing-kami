<script setup lang="ts">
import type { DetectedSwingWindow } from '../../../shared/types/pose'

const {
  videoBlob,
  clubType,
  cameraViewMode,
  cameraView,
  goalOrIssue,
  testModeNoLlm,
  restoreTestModeFromStorage,
  phaseDetectorSource,
  phaseDetectorConfidence,
  latestReport,
} = useSwingFlow()
const { profile, fetchProfile } = usePlayerProfile()
const { stage, progressPct, errorMessage, runCoarseScan, runFineScanAndPersist } = usePosePipeline()

const detectedWindows = ref<DetectedSwingWindow[]>([])
const videoDurationMs = ref(0)

const stageLabels = computed<Record<string, string>>(() => ({
  idle: 'Đang chuẩn bị...',
  loading_model: 'Đang nạp mô hình nhận diện khớp (MediaPipe)...',
  coarse_scan: 'Vòng 1: Đang lọc đoạn swing từ video...',
  selecting_swing: 'Phát hiện nhiều cú đánh — hãy chọn 1 cú để phân tích',
  fine_scan: 'Vòng 2: Đang đo chính xác góc khớp 8 pha...',
  rendering_frames: 'Đang cắt 8 ảnh pha & vẽ khung xương...',
  scoring: 'Đang chấm điểm theo hồ sơ thể trạng & loại gậy...',
  saving_and_coaching: testModeNoLlm.value
    ? 'Đang lưu 8 ảnh pha & kết quả (Chế độ Test — không gọi AI)...'
    : 'Đang gọi AI Coach tư vấn song ngữ Việt–Nhật...',
  done: 'Hoàn tất!',
  error: 'Không thể phân tích video này',
}))

async function analyzeWindow(win: DetectedSwingWindow) {
  if (!videoBlob.value) return
  const playerProfile = profile.value ?? (await fetchProfile())
  if (!playerProfile) {
    await navigateTo('/onboarding', { replace: true })
    return
  }

  try {
    restoreTestModeFromStorage()
    const { report, phaseSource, phaseConfidence } = await runFineScanAndPersist({
      videoBlob: videoBlob.value,
      window: win,
      durationMs: videoDurationMs.value,
      profile: playerProfile,
      clubType: clubType.value,
      cameraViewMode: cameraViewMode.value,
      goalOrIssue: goalOrIssue.value,
      useLlmAdvice: !testModeNoLlm.value,
    })

    cameraView.value = report.cameraView
    phaseDetectorSource.value = phaseSource
    phaseDetectorConfidence.value = phaseConfidence ?? null
    latestReport.value = report
    await navigateTo(`/result/${report.id}`, { replace: true })
  } catch (err) {
    stage.value = 'error'
    errorMessage.value = err instanceof Error ? err.message : 'Có lỗi xảy ra khi phân tích video.'
  }
}

onMounted(async () => {
  if (!videoBlob.value) {
    await navigateTo('/analyze/record', { replace: true })
    return
  }

  try {
    const playerProfile = profile.value ?? (await fetchProfile())
    const { windows, durationMs } = await runCoarseScan(
      videoBlob.value,
      playerProfile?.handedness ?? 'right',
    )
    videoDurationMs.value = durationMs

    if (!windows.length) {
      stage.value = 'error'
      errorMessage.value = 'Không phát hiện người hoặc động tác swing trong video. Hãy đảm bảo thấy rõ toàn thân và đủ sáng.'
      return
    }

    if (windows.length === 1) {
      await analyzeWindow(windows[0]!)
    } else {
      detectedWindows.value = windows
    }
  } catch (err) {
    stage.value = 'error'
    errorMessage.value = err instanceof Error ? err.message : 'Có lỗi xảy ra khi quét video.'
  }
})
</script>

<template>
  <div class="py-10 text-center space-y-6">
    <div class="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 text-2xl font-bold">
      神
    </div>

    <div class="space-y-1">
      <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">STEP 4</span>
      <h1 class="text-xl font-bold text-white">{{ $t('processing.title') }}</h1>
      <p class="text-sm text-slate-400">{{ stageLabels[stage] || $t('processing.slaHint') }}</p>
    </div>

    <!-- Swing Picker when multiple swings are detected in a 30-60s clip -->
    <div v-if="stage === 'selecting_swing' && detectedWindows.length > 1" class="space-y-3 text-left">
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <button
          v-for="(win, idx) in detectedWindows"
          :key="win.id"
          type="button"
          class="rounded-xl overflow-hidden bg-slate-900 border border-slate-700 hover:border-emerald-400 transition text-left"
          @click="analyzeWindow(win)"
        >
          <img
            v-if="win.thumbnailDataUrl"
            :src="win.thumbnailDataUrl"
            :alt="`Swing ${idx + 1}`"
            class="w-full aspect-[3/4] object-cover"
          >
          <div class="p-2.5 text-xs">
            <div class="font-semibold text-white">Cú đánh #{{ idx + 1 }}</div>
            <div class="text-slate-400 font-mono">{{ (win.impactMs / 1000).toFixed(1) }}s</div>
          </div>
        </button>
      </div>
    </div>

    <!-- Progress bar -->
    <div v-else-if="stage !== 'error'" class="max-w-sm mx-auto space-y-2">
      <div class="h-2.5 rounded-full bg-slate-800 overflow-hidden">
        <div
          class="h-full rounded-full bg-emerald-500 transition-all duration-300"
          :style="{ width: `${Math.max(8, progressPct)}%` }"
        />
      </div>
      <div class="text-xs text-slate-400 font-mono">
        {{ progressPct }}%
      </div>
    </div>

    <!-- Error state + retry -->
    <div v-if="stage === 'error' && errorMessage" class="max-w-md mx-auto space-y-4">
      <div class="rounded-xl bg-rose-950/60 border border-rose-800/60 p-4 text-sm text-rose-200 leading-relaxed">
        {{ errorMessage }}
      </div>
      <NuxtLink
        to="/analyze/record"
        class="inline-block px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white transition"
      >
        ← Quay lại / Chọn video khác
      </NuxtLink>
    </div>
  </div>
</template>
