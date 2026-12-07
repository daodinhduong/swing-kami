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

  // Transition k = 1..7 with strict constraint t_prev < t
  for (let k = 1; k < numPhases; k++) {
    const tMin = k
    const tMax = seqLen - (numPhases - k)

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
