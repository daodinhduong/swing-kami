<script setup lang="ts">
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { detectEightPhases } from '../../../shared/engine/phase-detector'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from '../../../shared/engine/phase-ml-features'
import { SWING_PHASES } from '../../../shared/types/pose'
import type { Landmark2D, PoseSample, SwingPhase } from '../../../shared/types/pose'
import type { Handedness } from '../../../shared/types/profile'

interface LabeledSampleRecord {
  id: string
  filename: string
  handedness: Handedness
  seqLen: number
  features: number[][]
  events: number[]
}

const FULL_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task'

let _landmarker: PoseLandmarker | null = null

async function getLandmarker(): Promise<PoseLandmarker> {
  if (_landmarker) return _landmarker
  const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      _landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: FULL_MODEL_URL, delegate },
        runningMode: 'IMAGE',
        numPoses: 1,
      })
      return _landmarker
    } catch {
      if (delegate === 'CPU') throw new Error('Không thể khởi tạo MediaPipe PoseLandmarker.')
    }
  }
  throw new Error('Không thể khởi tạo MediaPipe.')
}

const videoEl = ref<HTMLVideoElement | null>(null)
const videoUrl = ref<string | null>(null)
const videoName = ref('')
const handedness = ref<Handedness>('right')

const scanning = ref(false)
const scanPct = ref(0)
const statusMsg = ref<string | null>(null)

const samples = ref<PoseSample[]>([])
const featureRows = ref<number[][]>([])
const currentIdx = ref(0)
const events = ref<number[]>([0, 2, 4, 6, 8, 10, 12, 14])
const lastStampedIdx = ref<number | null>(null)
let stampTimer: ReturnType<typeof setTimeout> | null = null
const dataset = ref<LabeledSampleRecord[]>([])

const phaseShortLabels: Record<SwingPhase, string> = {
  p1_address: 'P1 Address',
  p2_takeaway: 'P2 Takeaway',
  p3_backswing: 'P3 Backswing',
  p4_top: 'P4 Top',
  p5_downswing: 'P5 Downswing',
  p6_impact: 'P6 Impact',
  p7_follow_through: 'P7 Follow',
  p8_finish: 'P8 Finish',
}

const currentSample = computed(() => samples.value[currentIdx.value] ?? null)

const isChronologicalValid = computed(() => {
  if (samples.value.length < 8) return false
  for (let i = 0; i < 8; i++) {
    const idx = events.value[i]!
    if (idx < 0 || idx >= samples.value.length) return false
    if (i > 0 && idx <= events.value[i - 1]!) return false
  }
  return true
})

function isPhaseInvalid(pIdx: number): boolean {
  if (samples.value.length < 8) return false
  const idx = events.value[pIdx]
  if (idx === undefined || idx < 0 || idx >= samples.value.length) return true
  if (pIdx > 0 && idx <= (events.value[pIdx - 1] ?? -1)) return true
  if (pIdx < 7 && idx >= (events.value[pIdx + 1] ?? Infinity)) return true
  return false
}

async function seekToIndex(idx: number) {
  if (!samples.value.length || !videoEl.value) return
  const clamped = Math.max(0, Math.min(samples.value.length - 1, idx))
  currentIdx.value = clamped
  const targetSec = samples.value[clamped]!.timestampMs / 1000
  videoEl.value.pause()
  videoEl.value.currentTime = targetSec
}

function stepFrames(delta: number) {
  void seekToIndex(currentIdx.value + delta)
}

function stampPhase(phaseIdx: number) {
  if (!samples.value.length) return
  const next = [...events.value]
  next[phaseIdx] = currentIdx.value
  events.value = next
  lastStampedIdx.value = phaseIdx
  if (stampTimer) clearTimeout(stampTimer)
  stampTimer = setTimeout(() => {
    lastStampedIdx.value = null
  }, 500)
  statusMsg.value = `Đã gắn P${phaseIdx + 1} tại frame ${currentIdx.value}.`
}

const UNSUPPORTED_CODEC_MSG =
  'Trình duyệt không giải mã được định dạng/codec video này (thường gặp với file mp4v trong GolfDB videos_160 hoặc HEVC). Hãy dùng file MP4 H.264 chuẩn; nếu bạn đã tải GolfDB videos_160.zip thì đã có nhãn sẵn, không cần gán nhãn tay.'

function waitForVideoMetadata(video: HTMLVideoElement, timeoutMs = 4000): Promise<void> {
  if (video.error || (video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0)) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, timeoutMs)
    function done() {
      clearTimeout(timer)
      video.removeEventListener('loadedmetadata', done)
      video.removeEventListener('error', done)
      resolve()
    }
    video.addEventListener('loadedmetadata', done)
    video.addEventListener('error', done)
  })
}

async function onFileSelected(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  videoUrl.value = URL.createObjectURL(file)
  videoName.value = file.name
  samples.value = []
  featureRows.value = []
  currentIdx.value = 0
  statusMsg.value = null

  await nextTick()
  const video = videoEl.value
  if (video) {
    await waitForVideoMetadata(video, 4000)
    if (video.error) {
      statusMsg.value = UNSUPPORTED_CODEC_MSG
      return
    }
  }
  await scanAndSuggest()
}

async function scanAndSuggest() {
  if (!videoEl.value || !videoUrl.value) return
  scanning.value = true
  scanPct.value = 5
  statusMsg.value = null

  try {
    const video = videoEl.value
    if (video.error) {
      statusMsg.value = UNSUPPORTED_CODEC_MSG
      return
    }
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      await waitForVideoMetadata(video, 4000)
    }
    if (video.error || !Number.isFinite(video.duration) || video.duration <= 0) {
      statusMsg.value = UNSUPPORTED_CODEC_MSG
      return
    }

    const landmarker = await getLandmarker()
    const durationSec = Math.min(video.duration || 5, 15)
    const totalSteps = Math.min(90, Math.max(16, Math.round(durationSec * 16)))
    const stepSec = durationSec / totalSteps

    const canvas = document.createElement('canvas')
    const extracted: PoseSample[] = []

    for (let i = 0; i <= totalSteps; i++) {
      const t = Math.min(i * stepSec, durationSec)
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }, 600)
        const onSeeked = () => {
          clearTimeout(timeout)
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }
        video.addEventListener('seeked', onSeeked)
        video.currentTime = Math.max(0, Math.min(t, Math.max(0, durationSec - 0.02)))
      })

      const vw = video.videoWidth || 640
      const vh = video.videoHeight || 854
      const scale = Math.min(1, 480 / vw)
      canvas.width = Math.max(2, Math.round(vw * scale))
      canvas.height = Math.max(2, Math.round(vh * scale))
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)

      const res = landmarker.detect(canvas)
      const lm2d = (res.landmarks[0] ?? []) as Landmark2D[]
      if (lm2d.length > 0) {
        extracted.push({
          timestampMs: Math.round(t * 1000),
          landmarks2d: lm2d,
        })
      }

      scanPct.value = 10 + Math.round((i / totalSteps) * 85)
      if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0))
    }

    if (extracted.length < 8) {
      statusMsg.value = 'Video không phát hiện đủ khung xương người (>= 8 frame).'
      return
    }

    samples.value = extracted

    // Build exact [T, 32] feature matrix matching runtime & Python training
    const flat = extractPhaseFeatureMatrix(extracted, handedness.value)
    const rows: number[][] = []
    for (let t = 0; t < extracted.length; t++) {
      const row: number[] = []
      const off = t * PHASE_ML_FEATURE_DIM
      for (let d = 0; d < PHASE_ML_FEATURE_DIM; d++) {
        row.push(Number(flat[off + d]!.toFixed(5)))
      }
      rows.push(row)
    }
    featureRows.value = rows

    // Auto-suggest initial P1-P8 indices using kinematic detector
    const suggested = detectEightPhases(extracted, handedness.value)
    if (suggested) {
      events.value = SWING_PHASES.map((p) => {
        const ts = suggested[p].timestampMs
        const found = extracted.findIndex((s) => s.timestampMs === ts)
        return found >= 0 ? found : 0
      })
    }

    scanPct.value = 100
    await seekToIndex(events.value[0] ?? 0)
    statusMsg.value = `Đã quét ${extracted.length} frame & gợi ý sẵn 8 pha. Hãy kiểm tra/chỉnh lại nếu cần.`
  } catch (err) {
    statusMsg.value = `Lỗi khi quét video: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    scanning.value = false
  }
}

function saveCurrentToDataset() {
  if (!isChronologicalValid.value || !featureRows.value.length) return
  dataset.value.push({
    id: crypto.randomUUID(),
    filename: videoName.value || `swing_${dataset.value.length + 1}.mp4`,
    handedness: handedness.value,
    seqLen: featureRows.value.length,
    features: featureRows.value,
    events: [...events.value],
  })
  statusMsg.value = `Đã lưu "${videoName.value}" vào Dataset (tổng ${dataset.value.length} video).`
}

function removeFromDataset(id: string) {
  dataset.value = dataset.value.filter((d) => d.id !== id)
}

function downloadDatasetJson() {
  if (!dataset.value.length) return
  const payload = dataset.value.map((item) => ({
    filename: item.filename,
    handedness: item.handedness,
    events: item.events,
    features: item.features,
  }))
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'swing_features_dataset.json'
  a.click()
  URL.revokeObjectURL(url)
}

async function importExistingJson(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text()) as Array<{
      filename?: string
      handedness?: Handedness
      features: number[][]
      events: number[]
    }>
    let added = 0
    for (const item of parsed) {
      if (Array.isArray(item.features) && Array.isArray(item.events) && item.events.length === 8) {
        dataset.value.push({
          id: crypto.randomUUID(),
          filename: item.filename || `imported_${dataset.value.length + 1}`,
          handedness: item.handedness === 'left' ? 'left' : 'right',
          seqLen: item.features.length,
          features: item.features,
          events: item.events,
        })
        added++
      }
    }
    statusMsg.value = `Đã nạp thêm ${added} mẫu từ file JSON.`
  } catch {
    statusMsg.value = 'File JSON không hợp lệ.'
  }
}

function onKeydown(e: KeyboardEvent) {
  if (!samples.value.length) return
  if (
    e.target instanceof HTMLSelectElement ||
    e.target instanceof HTMLTextAreaElement ||
    (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'file')
  ) {
    return
  }

  if (e.key === 'ArrowLeft') {
    e.preventDefault()
    stepFrames(-1)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    stepFrames(1)
  } else if (e.key === ' ') {
    e.preventDefault()
    if (videoEl.value?.paused) void videoEl.value.play()
    else videoEl.value?.pause()
  } else if (e.key >= '1' && e.key <= '8') {
    e.preventDefault()
    stampPhase(Number(e.key) - 1)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
})
</script>

<template>
  <div class="space-y-5 pb-12">
    <div class="flex items-center justify-between">
      <div>
        <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">ML DATASET TOOL</span>
        <h1 class="text-xl font-bold text-white">Gán nhãn nhanh 8 pha P1–P8</h1>
      </div>
      <NuxtLink to="/analyze" class="text-xs text-slate-400 hover:text-white">
        ← Về trang phân tích
      </NuxtLink>
    </div>

    <div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
      <div class="flex flex-wrap items-center gap-3">
        <label class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer transition">
          Chọn video swing
          <input type="file" accept="video/*" class="hidden" @change="onFileSelected">
        </label>

        <select v-model="handedness" class="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-200">
          <option value="right">Tay phải (Right)</option>
          <option value="left">Tay trái (Left)</option>
        </select>

        <button
          type="button"
          :disabled="!videoUrl || scanning"
          class="px-4 py-2 rounded-xl bg-emerald-600/20 border border-emerald-500/60 hover:bg-emerald-600/30 disabled:opacity-40 text-xs font-semibold text-emerald-200 transition"
          @click="scanAndSuggest"
        >
          {{
            scanning
              ? `Đang quét ${scanPct}%...`
              : samples.length
                ? 'Quét lại khung xương & Gợi ý 8 pha'
                : 'Quét khung xương & Gợi ý 8 pha'
          }}
        </button>
      </div>

      <p class="text-[11px] text-slate-400">
        Phím tắt trên máy tính: <kbd class="px-1 py-0.5 rounded bg-slate-800">←</kbd>/<kbd class="px-1 py-0.5 rounded bg-slate-800">→</kbd> lùi/tiến 1 frame · Phím <kbd class="px-1 py-0.5 rounded bg-slate-800">1</kbd>–<kbd class="px-1 py-0.5 rounded bg-slate-800">8</kbd> gắn nhanh pha P1–P8 tại frame đang xem.
      </p>
    </div>

    <div v-if="videoUrl" class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-4">
      <div class="rounded-xl overflow-hidden bg-black aspect-video max-h-[45vh] mx-auto">
        <video ref="videoEl" :src="videoUrl" playsinline muted class="w-full h-full object-contain" />
      </div>

      <div v-if="samples.length" class="space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="font-mono text-emerald-400">
            Frame {{ currentIdx }} / {{ samples.length - 1 }} · {{ ((currentSample?.timestampMs ?? 0) / 1000).toFixed(2) }}s
          </span>
          <div class="flex items-center gap-1.5">
            <button type="button" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs" @click="stepFrames(-5)">-5f</button>
            <button type="button" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs" @click="stepFrames(-1)">-1f</button>
            <button type="button" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs" @click="stepFrames(1)">+1f</button>
            <button type="button" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs" @click="stepFrames(5)">+5f</button>
          </div>
        </div>

        <input
          type="range"
          :min="0"
          :max="samples.length - 1"
          :value="currentIdx"
          class="w-full accent-emerald-500"
          @input="seekToIndex(Number(($event.target as HTMLInputElement).value))"
        >

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div
            v-for="(phase, pIdx) in SWING_PHASES"
            :key="phase"
            :class="[
              'p-2.5 rounded-xl bg-slate-950 border space-y-1.5 transition',
              lastStampedIdx === pIdx
                ? 'border-emerald-400 ring-1 ring-emerald-400/50 bg-emerald-950/30'
                : isPhaseInvalid(pIdx)
                  ? 'border-amber-500/80 bg-amber-950/20'
                  : 'border-slate-800',
            ]"
          >
            <div class="flex items-center justify-between">
              <button
                type="button"
                class="text-[11px] font-semibold text-white hover:text-emerald-400 truncate text-left"
                @click="seekToIndex(events[pIdx] ?? 0)"
              >
                {{ phaseShortLabels[phase] }}
              </button>
              <span
                :class="[
                  'text-[10px] font-mono',
                  isPhaseInvalid(pIdx) ? 'text-amber-400 font-semibold' : 'text-emerald-400',
                ]"
              >
                f{{ events[pIdx] }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-mono text-slate-400">
                {{ ((samples[events[pIdx] ?? 0]?.timestampMs ?? 0) / 1000).toFixed(2) }}s
              </span>
              <button
                type="button"
                class="px-2 py-0.5 rounded bg-emerald-600/25 hover:bg-emerald-600/40 text-[10px] font-semibold text-emerald-300"
                @click="stampPhase(pIdx)"
              >
                Đặt đây
              </button>
            </div>
          </div>
        </div>

        <div v-if="!isChronologicalValid" class="text-xs text-amber-400">
          Thứ tự frame phải tăng dần nghiêm ngặt: P1 &lt; P2 &lt; P3 &lt; P4 &lt; P5 &lt; P6 &lt; P7 &lt; P8.
        </div>

        <button
          type="button"
          :disabled="!isChronologicalValid"
          :class="[
            'w-full py-3 rounded-xl font-semibold text-sm transition',
            isChronologicalValid
              ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
              : 'bg-slate-800 text-slate-400 cursor-not-allowed border border-slate-700',
          ]"
          @click="saveCurrentToDataset"
        >
          {{ isChronologicalValid ? 'Lưu mẫu này vào Dataset' : 'Chưa thể lưu — cần chỉnh P1 < P2 < ... < P8' }}
        </button>
      </div>
    </div>

    <div v-if="statusMsg" class="rounded-xl bg-slate-900 border border-slate-700 px-4 py-2.5 text-xs text-emerald-300">
      {{ statusMsg }}
    </div>

    <div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold text-white">Dataset đã gán nhãn ({{ dataset.length }} video)</h2>
        <div class="flex items-center gap-2">
          <label class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer">
            Nạp JSON cũ
            <input type="file" accept=".json,application/json" class="hidden" @change="importExistingJson">
          </label>
          <button
            type="button"
            :disabled="!dataset.length"
            :class="[
              'px-3 py-1.5 rounded-lg text-xs font-semibold transition',
              dataset.length
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700',
            ]"
            @click="downloadDatasetJson"
          >
            Tải xuống swing_features_dataset.json
          </button>
        </div>
      </div>

      <div v-if="dataset.length" class="divide-y divide-slate-800 text-xs">
        <div v-for="item in dataset" :key="item.id" class="py-2 flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="font-medium text-slate-200 truncate">{{ item.filename }}</div>
            <div class="text-[11px] text-slate-400 font-mono">
              {{ item.handedness }} · {{ item.seqLen }} frames · [{{ item.events.join(', ') }}]
            </div>
          </div>
          <button
            type="button"
            class="px-2 py-1 rounded bg-rose-950/70 text-rose-300 text-[11px]"
            @click="removeFromDataset(item.id)"
          >
            Xóa
          </button>
        </div>
      </div>
      <p v-else class="text-xs text-slate-500">
        Chưa có mẫu nào. Chọn video → Quét & Gợi ý → Chỉnh P1–P8 → Lưu mẫu (khuyên gán ~20–50 video để train ONNX chuẩn).
      </p>
    </div>
  </div>
</template>
