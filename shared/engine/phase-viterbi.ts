import type { DetectedSwingWindow } from '../types/pose'

export interface ViterbiDecodeResult {
  indices: number[]
  avgConfidence: number
}

/**
 * Exact O(T * 8) Monotonic Viterbi Dynamic Programming decoder over model logits [T, 9]
 * (class 0 = background, classes 1..8 = P1..P8).
 *
 * Guarantees strict chronological order: 0 <= i1 < i2 < i3 < i4 < i5 < i6 < i7 < i8 < T.
 */
export function decodeMonotonicPhases(
  logits: Float32Array | number[],
  seqLen: number,
  numClasses = 9,
  timestampsMs?: number[],
): ViterbiDecodeResult | null {
  const numPhases = 8
  if (seqLen < numPhases || numClasses < numPhases + 1) return null
  if (logits.length < seqLen * numClasses) return null

  // 1. Compute row-wise log-probabilities (log-softmax) for numerical stability
  const logProbs = new Float64Array(seqLen * numPhases)
  for (let t = 0; t < seqLen; t++) {
    const rowStart = t * numClasses
    let maxVal = Number.NEGATIVE_INFINITY
    for (let c = 0; c < numClasses; c++) {
      const v = logits[rowStart + c]!
      if (v > maxVal) maxVal = v
    }

    let sumExp = 0
    for (let c = 0; c < numClasses; c++) {
      sumExp += Math.exp(logits[rowStart + c]! - maxVal)
    }
    const logZ = maxVal + Math.log(sumExp)

    for (let k = 0; k < numPhases; k++) {
      // Classes 1..8 map to phases P1..P8
      logProbs[t * numPhases + k] = logits[rowStart + (k + 1)]! - logZ
    }
  }

  // 2. DP: dp[k * seqLen + t] = max log-prob sum for placing phases 0..k with phase k at frame t
  const NEG_INF = -1e18
  const dp = new Float64Array(numPhases * seqLen).fill(NEG_INF)
  const back = new Int32Array(numPhases * seqLen).fill(-1)

  // Base case k = 0 (P1)
  for (let t = 0; t <= seqLen - numPhases; t++) {
    dp[t] = logProbs[t * numPhases]!
  }

  // Transition k = 1..7 with strict constraint t_prev < t.
  // When timestampsMs are supplied, apply soft physical timing priors so consecutive phases
  // cannot collapse onto 4-20ms adjacent frames AND P8 stays anchored within ~1s after P7.
  const hasTimestamps = Array.isArray(timestampsMs) && timestampsMs.length >= seqLen
  // Soft minimum inter-phase durations (ms): P1->P2, P2->P3, P3->P4, P4->P5, P5->P6, P6->P7, P7->P8
  const minGapMsByTransition = [0, 80, 60, 60, 40, 40, 40, 120]

  for (let k = 1; k < numPhases; k++) {
    const tMin = k
    const tMax = seqLen - (numPhases - k)

    if (hasTimestamps) {
      const minGapMs = minGapMsByTransition[k]!
      for (let t = tMin; t <= tMax; t++) {
        let bestVal = NEG_INF
        let bestPrev = -1
        const currMs = timestampsMs![t]!
        for (let prevT = k - 1; prevT < t; prevT++) {
          const prevDp = dp[(k - 1) * seqLen + prevT]!
          if (prevDp <= NEG_INF / 2) continue
          const dtMs = currMs - timestampsMs![prevT]!
          let timingPenalty = 0
          if (dtMs < minGapMs) {
            // Strongly discourage physically impossible phase pile-ups (< minGapMs)
            timingPenalty -= 4.0 * ((minGapMs - dtMs) / minGapMs)
          }
          if (k === 7 && dtMs > 850) {
            // Strongly discourage P8 Finish from drifting onto late post-swing club-drop / walk-off frames
            timingPenalty -= 4.5 * ((dtMs - 850) / 350)
          }
          const cand = prevDp + timingPenalty
          if (cand > bestVal) {
            bestVal = cand
            bestPrev = prevT
          }
        }
        if (bestPrev >= 0) {
          dp[k * seqLen + t] = bestVal + logProbs[t * numPhases + k]!
          back[k * seqLen + t] = bestPrev
        }
      }
      continue
    }

    let runningBestVal = NEG_INF
    let runningBestPrevT = -1

    for (let t = tMin; t <= tMax; t++) {
      const candidatePrev = t - 1
      const prevVal = dp[(k - 1) * seqLen + candidatePrev]!
      if (prevVal > runningBestVal) {
        runningBestVal = prevVal
        runningBestPrevT = candidatePrev
      }

      if (runningBestPrevT >= 0) {
        dp[k * seqLen + t] = runningBestVal + logProbs[t * numPhases + k]!
        back[k * seqLen + t] = runningBestPrevT
      }
    }
  }

  // 3. Find optimal ending frame for phase 7 (P8)
  let bestFinalScore = NEG_INF
  let bestLastT = -1
  for (let t = numPhases - 1; t < seqLen; t++) {
    const val = dp[(numPhases - 1) * seqLen + t]!
    if (val > bestFinalScore) {
      bestFinalScore = val
      bestLastT = t
    }
  }

  if (bestLastT < 0 || bestFinalScore <= NEG_INF / 2) return null

  // 4. Backtrack to recover exact chronological indices
  const indices = new Array<number>(numPhases)
  let currT = bestLastT
  for (let k = numPhases - 1; k >= 0; k--) {
    indices[k] = currT
    currT = back[k * seqLen + currT]!
  }

  // Geometric-mean probability across the 8 chosen frames
  const avgConfidence = Math.exp(bestFinalScore / numPhases)

  return {
    indices,
    avgConfidence: Number(avgConfidence.toFixed(4)),
  }
}

export interface MultiSwingDecodeOptions {
  minImpactScore?: number
  minSwingGapMs?: number
  maxBackswingLookbackMs?: number
  maxFinishLookaheadMs?: number
  addressPadMs?: number
  finishPadMs?: number
}

/**
 * Multi-swing window detector over frame-level ONNX logits [T, 9]
 * (class 0 = background, classes 1..8 = P1_address..P8_finish).
 *
 * Uses P5/P6/P7 probability peaks to locate every real swing's impact,
 * verifies swing context (backswing P1..P4 or finish P7..P8), and uses
 * P1_address & P8_finish probability peaks to accurately bound [startMs, endMs]
 * so each window captures the full Address -> Finish (+ post-finish balance) arc.
 */
export function decodeMultiSwingWindows(
  logits: Float32Array | number[],
  timestampsMs: number[],
  numClasses = 9,
  options: MultiSwingDecodeOptions = {},
): DetectedSwingWindow[] {
  const T = timestampsMs.length
  if (T < 8 || numClasses < 9 || logits.length < T * numClasses) return []

  const minImpactScore = options.minImpactScore ?? 0.14
  const minSwingGapMs = options.minSwingGapMs ?? 2200
  const maxBackswingLookbackMs = options.maxBackswingLookbackMs ?? 6000
  const maxFinishLookaheadMs = options.maxFinishLookaheadMs ?? 5000
  const addressPadMs = options.addressPadMs ?? 500
  const finishPadMs = options.finishPadMs ?? 700

  // 1. Row-wise softmax probabilities [T, 9]
  const probs = new Float32Array(T * numClasses)
  for (let t = 0; t < T; t++) {
    const rowStart = t * numClasses
    let maxVal = Number.NEGATIVE_INFINITY
    for (let c = 0; c < numClasses; c++) {
      const v = logits[rowStart + c]!
      if (v > maxVal) maxVal = v
    }
    let sumExp = 0
    for (let c = 0; c < numClasses; c++) {
      const e = Math.exp(logits[rowStart + c]! - maxVal)
      probs[rowStart + c] = e
      sumExp += e
    }
    const inv = sumExp > 0 ? 1 / sumExp : 0
    for (let c = 0; c < numClasses; c++) {
      probs[rowStart + c] = probs[rowStart + c]! * inv
    }
  }

  const pAt = (t: number, cls: number) => probs[t * numClasses + cls]!

  // 2. Swing-impact core score: weighted P5 (downswing) + P6 (impact) + P7 (follow-through)
  const rawImpact = new Float32Array(T)
  for (let t = 0; t < T; t++) {
    rawImpact[t] = pAt(t, 5) + 1.5 * pAt(t, 6) + pAt(t, 7)
  }

  // Light 3-point smoothing [0.25, 0.5, 0.25] to bridge 5fps coarse sampling gaps
  const impactScore = new Float32Array(T)
  for (let t = 0; t < T; t++) {
    const prev = rawImpact[Math.max(0, t - 1)]!
    const curr = rawImpact[t]!
    const next = rawImpact[Math.min(T - 1, t + 1)]!
    impactScore[t] = 0.25 * prev + 0.5 * curr + 0.25 * next
  }

  // 3. Collect local maxima that have genuine swing context (nearby backswing P1..P4 AND finish P7..P8)
  const contextLookbackMs = Math.min(2800, maxBackswingLookbackMs)
  const contextLookaheadMs = Math.min(2800, maxFinishLookaheadMs)
  const candidates: Array<{ idx: number; score: number }> = []
  for (let t = 1; t < T - 1; t++) {
    const s = impactScore[t]!
    if (s < minImpactScore) continue
    if (s < impactScore[t - 1]! || s < impactScore[t + 1]!) continue

    const ts = timestampsMs[t]!
    let maxBackswing = 0
    let maxFinish = 0

    for (let j = t - 1; j >= 0 && ts - timestampsMs[j]! <= contextLookbackMs; j--) {
      const bs = pAt(j, 1) + pAt(j, 2) + pAt(j, 3) + pAt(j, 4)
      if (bs > maxBackswing) maxBackswing = bs
    }
    for (let j = t + 1; j < T && timestampsMs[j]! - ts <= contextLookaheadMs; j++) {
      const fin = pAt(j, 7) + pAt(j, 8)
      if (fin > maxFinish) maxFinish = fin
    }

    // Require both nearby backswing and finish confirmation to reject practice waggles / noise spikes
    if (maxBackswing < 0.08 || maxFinish < 0.08) continue

    // Refine exact impact frame within +/-1 around local peak using raw P6 + P5/P7
    let bestIdx = t
    let bestRaw = rawImpact[t]!
    for (let offset = -1; offset <= 1; offset++) {
      const k = t + offset
      if (k >= 0 && k < T && rawImpact[k]! > bestRaw) {
        bestRaw = rawImpact[k]!
        bestIdx = k
      }
    }

    candidates.push({ idx: bestIdx, score: s + 0.15 * (maxBackswing + maxFinish) })
  }

  if (!candidates.length) return []

  // 4. Temporal Non-Maximum Suppression (keep highest-scoring peak per >= minSwingGapMs window)
  candidates.sort((a, b) => b.score - a.score)
  const kept: Array<{ idx: number; score: number }> = []
  for (const cand of candidates) {
    const ts = timestampsMs[cand.idx]!
    const overlaps = kept.some((k) => Math.abs(timestampsMs[k.idx]! - ts) < minSwingGapMs)
    if (!overlaps) {
      kept.push(cand)
    }
  }
  kept.sort((a, b) => a.idx - b.idx)

  // 5. Bound each swing cleanly using P1_address (before impact) and P8_finish (after impact)
  const firstMs = timestampsMs[0]!
  const lastMs = timestampsMs[T - 1]!
  const windows: DetectedSwingWindow[] = []
  let prevEndMs = firstMs

  for (let k = 0; k < kept.length; k++) {
    const impactIdx = kept[k]!.idx
    const impactMs = timestampsMs[impactIdx]!
    const nextImpactMs = k + 1 < kept.length ? timestampsMs[kept[k + 1]!.idx]! : lastMs

    const leftCapMs = Math.max(firstMs, prevEndMs, impactMs - maxBackswingLookbackMs)
    const rightCapMs =
      k + 1 < kept.length
        ? Math.min(lastMs, impactMs + (nextImpactMs - impactMs) * 0.6, impactMs + maxFinishLookaheadMs)
        : Math.min(lastMs, impactMs + maxFinishLookaheadMs)

    // Locate P1_address peak before impact
    let bestAddrIdx = -1
    let bestAddrProb = 0.06
    for (let j = impactIdx - 1; j >= 0; j--) {
      const tj = timestampsMs[j]!
      if (tj < leftCapMs) break
      const addrProb = pAt(j, 1) + 0.3 * pAt(j, 2)
      if (addrProb > bestAddrProb) {
        bestAddrProb = addrProb
        bestAddrIdx = j
      }
    }

    // Locate P8_finish peak after impact
    let bestFinishIdx = -1
    let bestFinishProb = 0.06
    for (let j = impactIdx + 1; j < T; j++) {
      const tj = timestampsMs[j]!
      if (tj > rightCapMs) break
      const finProb = pAt(j, 8) + 0.35 * pAt(j, 7)
      if (finProb > bestFinishProb) {
        bestFinishProb = finProb
        bestFinishIdx = j
      }
    }

    const rawStartMs =
      bestAddrIdx >= 0 ? timestampsMs[bestAddrIdx]! - addressPadMs : impactMs - 1800
    const rawEndMs =
      bestFinishIdx >= 0 ? timestampsMs[bestFinishIdx]! + finishPadMs : impactMs + 1400

    const startMs = Math.round(Math.max(leftCapMs, Math.min(impactMs - 400, rawStartMs)))
    const endMs = Math.round(Math.min(lastMs, Math.max(impactMs + 500, Math.min(rightCapMs + finishPadMs, rawEndMs))))

    windows.push({
      id: `swing_${k + 1}`,
      impactMs: Math.round(impactMs),
      startMs,
      endMs,
      peakWristSpeed: Number(Math.min(1, kept[k]!.score).toFixed(3)),
    })

    prevEndMs = bestFinishIdx >= 0 ? timestampsMs[bestFinishIdx]! : Math.min(endMs, impactMs + 800)
  }

  return windows
}
