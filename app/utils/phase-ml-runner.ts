import { detectCameraView, detectHandednessFromPhases, resolveHandednessCandidate } from '../../shared/engine/camera-detector'
import { detectEightPhases, detectSwingWindows } from '../../shared/engine/phase-detector'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from '../../shared/engine/phase-ml-features'
import { decodeMonotonicPhases, decodeMultiSwingWindows } from '../../shared/engine/phase-viterbi'
import { SWING_PHASES } from '../../shared/types/pose'
import type { DetectedSwingWindow, PoseSample, SwingPhase } from '../../shared/types/pose'
import type { Handedness } from '../../shared/types/profile'

export interface PhaseDetectionOutput {
  phases: Record<SwingPhase, PoseSample>
  source: 'ml_onnx' | 'rule_kinematic'
  confidence?: number
  detectedHandedness: Handedness
}

export interface SwingWindowDetectionOutput {
  windows: DetectedSwingWindow[]
  source: 'ml_onnx' | 'rule_kinematic'
  detectedHandedness?: Handedness
}

const MODEL_PATH = '/models/swing_phase_v1.onnx'

type OrtModule = typeof import('onnxruntime-web/wasm')
type OrtSession = import('onnxruntime-web/wasm').InferenceSession

let _ortPromise: Promise<OrtModule> | null = null
let _session: OrtSession | null = null
let _modelUnavailable = false

async function getOrt(): Promise<OrtModule> {
  if (!_ortPromise) {
    _ortPromise = import('onnxruntime-web/wasm').then((ort) => {
      // Single-threaded WASM works reliably on iOS Safari without COOP/COEP headers
      ort.env.wasm.numThreads = 1
      ort.env.wasm.wasmPaths = '/onnxruntime/'
      return ort
    })
  }
  return _ortPromise
}

async function getPhaseSession(): Promise<{ ort: OrtModule; session: OrtSession } | null> {
  if (_modelUnavailable) return null
  if (_session) {
    const ort = await getOrt()
    return { ort, session: _session }
  }

  try {
    const res = await fetch(MODEL_PATH, { method: 'HEAD' })
    if (!res.ok) {
      console.warn(`[SwingKami ML] ONNX model not found at ${MODEL_PATH} (status ${res.status})`)
      _modelUnavailable = true
      return null
    }

    const ort = await getOrt()
    _session = await ort.InferenceSession.create(MODEL_PATH, {
      executionProviders: ['wasm'],
    })
    console.info('[SwingKami ML] ONNX session ready:', {
      model: MODEL_PATH,
      inputs: _session.inputNames,
      outputs: _session.outputNames,
    })
    return { ort, session: _session }
  } catch (err) {
    console.error('[SwingKami ML] Failed to initialize ONNX session -> falling back to rule_kinematic:', err)
    _modelUnavailable = true
    return null
  }
}

/**
 * Detects the 8 golf swing phases (P1-P8) AND automatically detects golfer handedness
 * by evaluating the canonical right-handed and mirrored left-handed sequences through
 * swing_phase_v1.onnx + Monotonic Viterbi DP, cross-checked with skeleton geometry.
 */
export async function detectEightPhasesWithML(
  fineSamples: PoseSample[],
  handednessHint?: Handedness,
  aspectRatio = 1,
): Promise<PhaseDetectionOutput | null> {
  if (fineSamples.length < 8) return null

  const loaded = await getPhaseSession()
  if (loaded) {
    try {
      const { ort, session } = loaded
      const T = fineSamples.length
      const inputName = session.inputNames[0] || 'features'
      const outputName = session.outputNames[0] || 'logits'

      const timestampsMs = fineSamples.map((s) => s.timestampMs)
      const runForSide = async (side: Handedness) => {
        const features = extractPhaseFeatureMatrix(fineSamples, side, aspectRatio)
        const inputTensor = new ort.Tensor('float32', features, [1, T, PHASE_ML_FEATURE_DIM])
        const results = await session.run({ [inputName]: inputTensor })
        const outputTensor = results[outputName]
        if (!outputTensor || !(outputTensor.data instanceof Float32Array)) return null
        const decoded = decodeMonotonicPhases(outputTensor.data, T, 9, timestampsMs)
        if (!decoded) return null
        return { side, decoded, logits: outputTensor.data }
      }

      const [rightRun, leftRun] = await Promise.all([runForSide('right'), runForSide('left')])

      let chosen = rightRun
      if (rightRun && leftRun) {
        const rightConf = rightRun.decoded.avgConfidence
        const leftConf = leftRun.decoded.avgConfidence

        // Check geometric cue from both candidates, preferring the profile-hint run first
        const primaryRun = handednessHint === 'left' ? leftRun : rightRun
        const p1Sample = fineSamples[primaryRun.decoded.indices[0]!]!
        const p4Sample = fineSamples[primaryRun.decoded.indices[3]!]!
        const p8Sample = fineSamples[primaryRun.decoded.indices[7]!]!
        const view = detectCameraView(p1Sample, aspectRatio).view
        let geo = detectHandednessFromPhases(p1Sample, p4Sample, p8Sample, view)
        if (!geo) {
          const altRun = primaryRun === rightRun ? leftRun : rightRun
          const altP1 = fineSamples[altRun.decoded.indices[0]!]!
          const altP4 = fineSamples[altRun.decoded.indices[3]!]!
          const altP8 = fineSamples[altRun.decoded.indices[7]!]!
          geo = detectHandednessFromPhases(altP1, altP4, altP8, detectCameraView(altP1, aspectRatio).view)
        }

        const resolvedSide = resolveHandednessCandidate({
          rightConf,
          leftConf,
          geo,
          handednessHint,
        })
        chosen = resolvedSide === 'left' ? leftRun : rightRun

        console.info('[SwingKami Fine ML] handedness auto-detect:', {
          rightConf,
          leftConf,
          geo: geo ? `${geo.handedness}(${geo.confidence})` : null,
          hint: handednessHint ?? 'right',
          aspectRatio: Number(aspectRatio.toFixed(3)),
          chosen: chosen.side,
        })
      } else if (leftRun && !rightRun) {
        chosen = leftRun
      }

      if (chosen && chosen.decoded.avgConfidence >= 0.05) {
        const phases = {} as Record<SwingPhase, PoseSample>
        const phaseSummary: Record<string, string> = {}
        for (let k = 0; k < SWING_PHASES.length; k++) {
          const frameIdx = chosen.decoded.indices[k]!
          const sample = fineSamples[frameIdx]!
          phases[SWING_PHASES[k]!] = sample
          const rowStart = frameIdx * 9
          let maxV = Number.NEGATIVE_INFINITY
          for (let c = 0; c < 9; c++) maxV = Math.max(maxV, chosen.logits[rowStart + c]!)
          let sumE = 0
          for (let c = 0; c < 9; c++) sumE += Math.exp(chosen.logits[rowStart + c]! - maxV)
          const prob = Math.exp(chosen.logits[rowStart + (k + 1)]! - maxV) / sumE
          phaseSummary[`P${k + 1}`] = `${(sample.timestampMs / 1000).toFixed(2)}s (idx=${frameIdx}, p=${prob.toFixed(2)})`
        }
        console.info('[SwingKami Fine ML] decoded phases:', {
          T,
          handedness: chosen.side,
          avgConfidence: chosen.decoded.avgConfidence,
          phases: phaseSummary,
        })
        return {
          phases,
          source: 'ml_onnx',
          confidence: chosen.decoded.avgConfidence,
          detectedHandedness: chosen.side,
        }
      } else {
        console.warn('[SwingKami Fine ML] low confidence or null decode -> fallback rule_kinematic', {
          T,
          avgConfidence: chosen?.decoded.avgConfidence ?? null,
        })
      }
    } catch (err) {
      console.warn('[SwingKami ML] ONNX inference failed -> fallback rule_kinematic:', err)
    }
  }

  const fallbackSide: Handedness = handednessHint ?? 'right'
  const fallbackPhases = detectEightPhases(fineSamples, fallbackSide)
  if (!fallbackPhases) return null

  const geoFallback = detectHandednessFromPhases(
    fallbackPhases.p1_address,
    fallbackPhases.p4_top,
    fallbackPhases.p8_finish,
    detectCameraView(fallbackPhases.p1_address, aspectRatio).view,
  )

  return {
    phases: fallbackPhases,
    source: 'rule_kinematic',
    detectedHandedness: geoFallback?.handedness ?? fallbackSide,
  }
}

/**
 * Pass 1 (Coarse Scan): Detects 1 or more swing windows in a long clip (> 10s) using
 * frame-level P1..P8 probabilities from swing_phase_v1.onnx (checking both right & left
 * canonical orientations automatically) so each window cleanly captures Address -> Impact -> Finish.
 */
export async function detectSwingWindowsWithML(
  coarseSamples: PoseSample[],
  aspectRatio = 1,
): Promise<SwingWindowDetectionOutput> {
  if (coarseSamples.length >= 8) {
    const loaded = await getPhaseSession()
    if (loaded) {
      try {
        const { ort, session } = loaded
        const T = coarseSamples.length
        const inputName = session.inputNames[0] || 'features'
        const outputName = session.outputNames[0] || 'logits'
        const timestampsMs = coarseSamples.map((s) => s.timestampMs)

        const runCoarse = async (side: Handedness) => {
          const features = extractPhaseFeatureMatrix(coarseSamples, side, aspectRatio)
          const inputTensor = new ort.Tensor('float32', features, [1, T, PHASE_ML_FEATURE_DIM])
          const results = await session.run({ [inputName]: inputTensor })
          const outputTensor = results[outputName]
          if (!outputTensor || !(outputTensor.data instanceof Float32Array)) return null
          const windows = decodeMultiSwingWindows(outputTensor.data, timestampsMs, 9)
          const totalScore = windows.reduce((sum, w) => sum + w.peakWristSpeed, 0)
          return { side, windows, totalScore }
        }

        const [rightRes, leftRes] = await Promise.all([runCoarse('right'), runCoarse('left')])
        const best =
          leftRes &&
          leftRes.windows.length > 0 &&
          (!rightRes ||
            rightRes.windows.length === 0 ||
            leftRes.totalScore > rightRes.totalScore + 0.15)
            ? leftRes
            : rightRes

        if (best && best.windows.length > 0) {
          console.info('[SwingKami Coarse ML] decoded windows:', {
            handedness: best.side,
            windows: best.windows,
          })
          return {
            windows: best.windows,
            source: 'ml_onnx',
            detectedHandedness: best.side,
          }
        }
        console.warn('[SwingKami Coarse ML] 0 windows from ONNX -> fallback rule_kinematic')
      } catch (err) {
        console.warn('[SwingKami ML] Coarse ONNX window detection failed -> fallback rule_kinematic:', err)
      }
    }
  }

  return {
    windows: detectSwingWindows(coarseSamples),
    source: 'rule_kinematic',
  }
}
