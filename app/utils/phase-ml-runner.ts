import { detectEightPhases } from '../../shared/engine/phase-detector'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from '../../shared/engine/phase-ml-features'
import { decodeMonotonicPhases } from '../../shared/engine/phase-viterbi'
import { SWING_PHASES } from '../../shared/types/pose'
import type { PoseSample, SwingPhase } from '../../shared/types/pose'
import type { Handedness } from '../../shared/types/profile'

export interface PhaseDetectionOutput {
  phases: Record<SwingPhase, PoseSample>
  source: 'ml_onnx' | 'rule_kinematic'
  confidence?: number
}

const MODEL_PATH = '/models/swing_phase_v1.onnx'

type OrtModule = typeof import('onnxruntime-web')
type OrtSession = import('onnxruntime-web').InferenceSession

let _ortPromise: Promise<OrtModule> | null = null
let _session: OrtSession | null = null
let _modelUnavailable = false

async function getOrt(): Promise<OrtModule> {
  if (!_ortPromise) {
    _ortPromise = import('onnxruntime-web').then((ort) => {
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
      _modelUnavailable = true
      return null
    }

    const ort = await getOrt()
    _session = await ort.InferenceSession.create(MODEL_PATH, {
      executionProviders: ['wasm'],
    })
    return { ort, session: _session }
  } catch {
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
          for (let k = 0; k < SWING_PHASES.length; k++) {
            const frameIdx = decoded.indices[k]!
            phases[SWING_PHASES[k]!] = fineSamples[frameIdx]!
          }
          return {
            phases,
            source: 'ml_onnx',
            confidence: decoded.avgConfidence,
          }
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
