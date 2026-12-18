import { describe, expect, it } from 'vitest'
import { extractPhaseFeatureMatrix, PHASE_ML_FEATURE_DIM } from '../../shared/engine/phase-ml-features'
import { decodeMonotonicPhases, decodeMultiSwingWindows } from '../../shared/engine/phase-viterbi'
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

  it('produces identical isotropic features for 9:16 portrait vs 1:1 square framing when aspectRatio is provided', () => {
    const aspect = 9 / 16
    const squareSeq = [buildPose(0), buildPose(100), buildPose(200)]
    // Stretch X coordinates around 0.5 by 1/aspect (simulating recording the same golfer in 9:16 portrait)
    const portraitSeq: PoseSample[] = squareSeq.map((s) => ({
      timestampMs: s.timestampMs,
      landmarks2d: s.landmarks2d.map((pt) => ({
        ...pt,
        x: 0.5 + (pt.x - 0.5) / aspect,
      })),
    }))

    const featSquare = extractPhaseFeatureMatrix(squareSeq, 'right', 1)
    const featPortrait = extractPhaseFeatureMatrix(portraitSeq, 'right', aspect)

    for (let i = 0; i < featSquare.length; i++) {
      expect(featPortrait[i]!).toBeCloseTo(featSquare[i]!, 4)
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

  it('keeps P8 Finish anchored within ~1s after P7 instead of drifting onto late post-swing walking frames', () => {
    const T = 18
    const numClasses = 9
    // 200ms per frame (0ms .. 3400ms)
    const timestampsMs = Array.from({ length: T }, (_, i) => i * 200)
    const logits = new Float32Array(T * numClasses).fill(0)
    for (let t = 0; t < T; t++) logits[t * numClasses] = 2.0

    // P1..P7 at frames 1..7 (200ms .. 1400ms)
    for (let k = 0; k < 7; k++) {
      logits[(k + 1) * numClasses + (k + 1)] = 6.0
    }
    // Real P8 Finish at frame 9 (1800ms, +400ms after P7)
    logits[9 * numClasses + 8] = 5.5
    // Slightly higher noisy P8 spike at frame 17 (3400ms, +2000ms after P7 — walking toward camera!)
    logits[17 * numClasses + 8] = 6.2

    const decoded = decodeMonotonicPhases(logits, T, numClasses, timestampsMs)
    expect(decoded).not.toBeNull()
    expect(decoded!.indices[7]).toBe(9)
  })

  it('detects multiple swings from ONNX logits and bounds each window by P1_address and P8_finish', () => {
    // 80 coarse frames at 5fps (200ms/frame -> 16 seconds)
    const T = 80
    const numClasses = 9
    const timestampsMs = Array.from({ length: T }, (_, i) => i * 200)
    const logits = new Float32Array(T * numClasses).fill(0)

    // Strong background everywhere by default
    for (let t = 0; t < T; t++) {
      logits[t * numClasses] = 3.0
    }

    // Swing 1: P1 at frame 10 (2000ms), P4 at 14, P6 at 16 (3200ms), P8 at 21 (4200ms)
    logits[10 * numClasses + 1] = 6.0
    logits[14 * numClasses + 4] = 6.0
    logits[16 * numClasses + 6] = 7.0
    logits[21 * numClasses + 8] = 6.5

    // Swing 2: P1 at frame 45 (9000ms), P4 at 50, P6 at 52 (10400ms), P8 at 58 (11600ms)
    logits[45 * numClasses + 1] = 6.0
    logits[50 * numClasses + 4] = 6.0
    logits[52 * numClasses + 6] = 7.0
    logits[58 * numClasses + 8] = 6.5

    // Isolated false spike at frame 33 (6600ms) with NO backswing or finish context -> must be rejected
    logits[33 * numClasses + 6] = 4.0

    const windows = decodeMultiSwingWindows(logits, timestampsMs, numClasses)
    expect(windows).toHaveLength(2)

    // Swing 1 checks: impact ~3200ms, start <= 2000ms (P1), end >= 4200ms (P8 + pad)
    expect(windows[0]!.impactMs).toBe(3200)
    expect(windows[0]!.startMs).toBeLessThanOrEqual(2000)
    expect(windows[0]!.endMs).toBeGreaterThanOrEqual(4200)

    // Swing 2 checks: impact ~10400ms, start <= 9000ms (P1), end >= 11600ms (P8 + pad)
    expect(windows[1]!.impactMs).toBe(10400)
    expect(windows[1]!.startMs).toBeLessThanOrEqual(9000)
    expect(windows[1]!.endMs).toBeGreaterThanOrEqual(11600)
    // Windows do not overlap
    expect(windows[1]!.startMs).toBeGreaterThanOrEqual(windows[0]!.impactMs)
  })
})
