import { describe, expect, it } from 'vitest'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from '../../shared/engine/phase-ml-features'
import { decodeMonotonicPhases } from '../../shared/engine/phase-viterbi'
import type { Landmark2D, PoseSample } from '../../shared/types/pose'

function buildPose(
  timestampMs: number,
  shiftX = 0,
  shiftY = 0,
  mirrorLeftHanded = false,
): PoseSample {
  const mx = (x: number) => (mirrorLeftHanded ? 1 - x : x) + shiftX
  const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({
    x: mx(0.5),
    y: 0.5 + shiftY,
    visibility: 1,
  }))

  const L = mirrorLeftHanded ? 12 : 11
  const R = mirrorLeftHanded ? 11 : 12
  const LE = mirrorLeftHanded ? 14 : 13
  const RE = mirrorLeftHanded ? 13 : 14
  const LW = mirrorLeftHanded ? 16 : 15
  const RW = mirrorLeftHanded ? 15 : 16
  const LH = mirrorLeftHanded ? 24 : 23
  const RH = mirrorLeftHanded ? 23 : 24
  const LK = mirrorLeftHanded ? 26 : 25
  const RK = mirrorLeftHanded ? 25 : 26

  // Shoulders, Elbows, Wrists
  landmarks2d[L] = { x: mx(0.45), y: 0.35 + shiftY, visibility: 1 }
  landmarks2d[R] = { x: mx(0.55), y: 0.35 + shiftY, visibility: 1 }
  landmarks2d[LE] = { x: mx(0.42), y: 0.48 + shiftY, visibility: 1 }
  landmarks2d[RE] = { x: mx(0.58), y: 0.46 + shiftY, visibility: 1 }
  landmarks2d[LW] = { x: mx(0.47), y: 0.62 + shiftY, visibility: 1 }
  landmarks2d[RW] = { x: mx(0.53), y: 0.60 + shiftY, visibility: 1 }
  // Hips, Knees
  landmarks2d[LH] = { x: mx(0.46), y: 0.58 + shiftY, visibility: 1 }
  landmarks2d[RH] = { x: mx(0.54), y: 0.58 + shiftY, visibility: 1 }
  landmarks2d[LK] = { x: mx(0.45), y: 0.74 + shiftY, visibility: 1 }
  landmarks2d[RK] = { x: mx(0.55), y: 0.74 + shiftY, visibility: 1 }

  return { timestampMs, landmarks2d }
}

describe('Phase ML Feature Extractor & Viterbi Decoder', () => {
  it('outputs [T * 32] finite, camera-pan-invariant, handedness-symmetric features', () => {
    const baseSeq = [buildPose(0), buildPose(100), buildPose(200)]
    const pannedSeq = [
      buildPose(0, 0.18, -0.10),
      buildPose(100, 0.18, -0.10),
      buildPose(200, 0.18, -0.10),
    ]
    const leftHandedMirrored = [
      buildPose(0, 0, 0, true),
      buildPose(100, 0, 0, true),
      buildPose(200, 0, 0, true),
    ]

    const featBase = extractPhaseFeatureMatrix(baseSeq, 'right')
    const featPanned = extractPhaseFeatureMatrix(pannedSeq, 'right')
    const featLeft = extractPhaseFeatureMatrix(leftHandedMirrored, 'left')

    expect(featBase.length).toBe(3 * PHASE_ML_FEATURE_DIM)
    for (let i = 0; i < featBase.length; i++) {
      expect(Number.isFinite(featBase[i])).toBe(true)
      expect(featPanned[i]!).toBeCloseTo(featBase[i]!, 4)
      expect(featLeft[i]!).toBeCloseTo(featBase[i]!, 4)
    }
  })

  it('decodes strict monotonic P1..P8 indices via Viterbi even with out-of-order noise spike', () => {
    const T = 16
    const numClasses = 9
    const logits = new Float32Array(T * numClasses).fill(0)

    // Default strong background class 0
    for (let t = 0; t < T; t++) {
      logits[t * numClasses] = 2.0
    }

    // True event positions
    const trueIdx = [1, 3, 5, 7, 9, 11, 13, 15]
    for (let k = 0; k < 8; k++) {
      logits[trueIdx[k]! * numClasses + (k + 1)] = 6.0
    }

    // Inject a false noisy P8 spike at frame 4 (BEFORE P4 at frame 7!)
    // Naive argmax would put P8 before P4; Viterbi must keep P8 at frame 15.
    logits[4 * numClasses + 8] = 8.0

    const decoded = decodeMonotonicPhases(logits, T, numClasses)
    expect(decoded).not.toBeNull()
    if (!decoded) return

    expect(decoded.indices).toEqual(trueIdx)
    for (let k = 1; k < 8; k++) {
      expect(decoded.indices[k]!).toBeGreaterThan(decoded.indices[k - 1]!)
    }
    expect(decoded.avgConfidence).toBeGreaterThan(0.5)
  })
})
