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
}

export interface SwingWindowDetectionOutput {
  windows: DetectedSwingWindow[]
  source: 'ml_onnx' | 'rule_kinematic'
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
 * Detects the 8 golf swing phases (P1-P8) using the client-side BiGRU ONNX model +
 * Monotonic Viterbi DP decoder, automatically falling back to the kinematic rule detector
 * when the ONNX weights file is not yet deployed or confidence is too low.
 */
export async function detectEightPhasesWithML(
  fineSamples: PoseSample[],
  handedness: Handedness = 'right',
): Promise<PhaseDetectionOutput | null> {
  if (fineSamples.length < 8) return null

  const loaded = await getPhaseSession()
  if (loaded) {
    try {
      const { ort, session } = loaded
      const T = fineSamples.length
      const features = extractPhaseFeatureMatrix(fineSamples, handedness)
      const inputTensor = new ort.Tensor('float32', features, [1, T, PHASE_ML_FEATURE_DIM])

      const inputName = session.inputNames[0] || 'features'
      const outputName = session.outputNames[0] || 'logits'
      const results = await session.run({ [inputName]: inputTensor })
      const outputTensor = results[outputName]

      if (outputTensor && outputTensor.data instanceof Float32Array) {
        const decoded = decodeMonotonicPhases(outputTensor.data, T, 9)
        if (decoded && decoded.avgConfidence >= 0.05) {
          const phases = {} as Record<SwingPhase, PoseSample>
          const phaseSummary: Record<string, string> = {}
          for (let k = 0; k < SWING_PHASES.length; k++) {
            const frameIdx = decoded.indices[k]!
            const sample = fineSamples[frameIdx]!
            phases[SWING_PHASES[k]!] = sample
            const rowStart = frameIdx * 9
            let maxV = Number.NEGATIVE_INFINITY
            for (let c = 0; c < 9; c++) maxV = Math.max(maxV, outputTensor.data[rowStart + c]!)
            let sumE = 0
            for (let c = 0; c < 9; c++) sumE += Math.exp(outputTensor.data[rowStart + c]! - maxV)
            const prob = Math.exp(outputTensor.data[rowStart + (k + 1)]! - maxV) / sumE
            phaseSummary[`P${k + 1}`] = `${(sample.timestampMs / 1000).toFixed(2)}s (idx=${frameIdx}, p=${prob.toFixed(2)})`
          }
          console.info('[SwingKami Fine ML] decoded phases:', {
            T,
            handedness,
            avgConfidence: decoded.avgConfidence,
            phases: phaseSummary,
          })
          return {
            phases,
            source: 'ml_onnx',
            confidence: decoded.avgConfidence,
          }
        } else {
          console.warn('[SwingKami Fine ML] low confidence or null decode -> fallback rule_kinematic', {
            T,
            avgConfidence: decoded?.avgConfidence ?? null,
          })
        }
      }
    } catch (err) {
      console.warn('[SwingKami ML] ONNX inference failed -> fallback rule_kinematic:', err)
    }
  }

  const fallbackPhases = detectEightPhases(fineSamples, handedness)
  if (!fallbackPhases) return null

  return {
    phases: fallbackPhases,
    source: 'rule_kinematic',
  }
}

/**
 * Pass 1 (Coarse Scan): Detects 1 or more swing windows in a long clip (> 10s) using
 * frame-level P1..P8 probabilities from swing_phase_v1.onnx so each window cleanly captures
 * Address (P1) -> Impact (P6) -> Finish (P8) while ignoring practice waggles/walking.
 * Automatically falls back to kinematic rule segmentation if ONNX is unavailable or finds none.
 */
export async function detectSwingWindowsWithML(
  coarseSamples: PoseSample[],
  handedness: Handedness = 'right',
): Promise<SwingWindowDetectionOutput> {
  if (coarseSamples.length >= 8) {
    const loaded = await getPhaseSession()
    if (loaded) {
      try {
        const { ort, session } = loaded
        const T = coarseSamples.length
        const features = extractPhaseFeatureMatrix(coarseSamples, handedness)
        const inputTensor = new ort.Tensor('float32', features, [1, T, PHASE_ML_FEATURE_DIM])

        const inputName = session.inputNames[0] || 'features'
        const outputName = session.outputNames[0] || 'logits'
        const results = await session.run({ [inputName]: inputTensor })
        const outputTensor = results[outputName]

        if (outputTensor && outputTensor.data instanceof Float32Array) {
          const timestampsMs = coarseSamples.map((s) => s.timestampMs)
          const activeFrames: Array<{ idx: number; sec: string; topPhase: string; pTop: number; p4: number; p6: number; p8: number }> = []
          for (let t = 0; t < T; t++) {
            const rowStart = t * 9
            let maxV = Number.NEGATIVE_INFINITY
            for (let c = 0; c < 9; c++) maxV = Math.max(maxV, outputTensor.data[rowStart + c]!)
            let sumE = 0
            const p = new Array<number>(9)
            for (let c = 0; c < 9; c++) {
              p[c] = Math.exp(outputTensor.data[rowStart + c]! - maxV)
              sumE += p[c]!
            }
            for (let c = 0; c < 9; c++) p[c] = p[c]! / sumE

            let bestC = 1
            for (let c = 2; c < 9; c++) {
              if (p[c]! > p[bestC]!) bestC = c
            }
            if (p[bestC]! >= 0.2) {
              activeFrames.push({
                idx: t,
                sec: `${(timestampsMs[t]! / 1000).toFixed(2)}s`,
                topPhase: `P${bestC}`,
                pTop: Number(p[bestC]!.toFixed(2)),
                p4: Number(p[4]!.toFixed(2)),
                p6: Number(p[6]!.toFixed(2)),
                p8: Number(p[8]!.toFixed(2)),
              })
            }
          }

          const mlWindows = decodeMultiSwingWindows(outputTensor.data, timestampsMs, 9)
          console.info('[SwingKami Coarse ML] active phase frames:', activeFrames)
          console.info('[SwingKami Coarse ML] decoded windows:', mlWindows)
          if (mlWindows.length > 0) {
            return {
              windows: mlWindows,
              source: 'ml_onnx',
            }
          }
          console.warn('[SwingKami Coarse ML] 0 windows from ONNX -> fallback rule_kinematic')
        }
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
