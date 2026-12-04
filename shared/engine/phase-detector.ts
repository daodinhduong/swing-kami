import type { DetectedSwingWindow, PoseSample, SwingPhase } from '../types/pose'

const LEFT_WRIST = 15
const RIGHT_WRIST = 16

function getMidWrist(sample: PoseSample): { x: number; y: number } | null {
  const l = sample.landmarks2d[LEFT_WRIST]
  const r = sample.landmarks2d[RIGHT_WRIST]
  if (!l || !r) return null
  return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 }
}

/**
 * Pass 1 (Coarse Scan): Detects 1 or more swing windows in a 30-60s video
 * by finding local peaks in wrist speed (corresponding to Impact).
 */
export function detectSwingWindows(samples: PoseSample[]): DetectedSwingWindow[] {
  if (samples.length < 5) return []

  const speeds: Array<{ idx: number; timestampMs: number; speed: number }> = []
  for (let i = 1; i < samples.length; i++) {
    const prev = getMidWrist(samples[i - 1]!)
    const curr = getMidWrist(samples[i]!)
    const dt = (samples[i]!.timestampMs - samples[i - 1]!.timestampMs) / 1000
    if (!prev || !curr || dt <= 0) continue

    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y)
    speeds.push({ idx: i, timestampMs: samples[i]!.timestampMs, speed: dist / dt })
  }

  if (!speeds.length) return []

  const maxSpeed = Math.max(...speeds.map((s) => s.speed))
  const threshold = Math.max(0.8, maxSpeed * 0.55)

  // Group peaks separated by at least 2.5 seconds
  const windows: DetectedSwingWindow[] = []
  const sorted = [...speeds].filter((s) => s.speed >= threshold).sort((a, b) => b.speed - a.speed)

  for (const peak of sorted) {
    const overlaps = windows.some((w) => Math.abs(w.impactMs - peak.timestampMs) < 2500)
    if (overlaps) continue

    windows.push({
      id: `swing_${windows.length + 1}`,
      impactMs: peak.timestampMs,
      startMs: Math.max(0, peak.timestampMs - 2200),
      endMs: peak.timestampMs + 2000, // Includes +0.5s after Finish for balance check (criterion 5.2)
      peakWristSpeed: Number(peak.speed.toFixed(3)),
    })
  }

  return windows.sort((a, b) => a.impactMs - b.impactMs)
}

interface WristKinematics {
  x: number
  y: number
  smoothY: number
  speed: number
  timestampMs: number
}

function buildKinematics(samples: PoseSample[]): WristKinematics[] {
  const raw = samples.map((s, idx) => {
    const w = getMidWrist(s)
    if (w) return { x: w.x, y: w.y, timestampMs: s.timestampMs }
    // Interpolate from nearest valid neighbor if a single frame drops wrist landmarks
    for (let offset = 1; offset < samples.length; offset++) {
      const prev = idx - offset >= 0 ? getMidWrist(samples[idx - offset]!) : null
      if (prev) return { x: prev.x, y: prev.y, timestampMs: s.timestampMs }
      const next = idx + offset < samples.length ? getMidWrist(samples[idx + offset]!) : null
      if (next) return { x: next.x, y: next.y, timestampMs: s.timestampMs }
    }
    return { x: 0.5, y: 0.5, timestampMs: s.timestampMs }
  })

  // 3-point moving average on Y to remove MediaPipe frame-to-frame jitter
  const smoothYs = raw.map((pt, i) => {
    const prev = raw[Math.max(0, i - 1)]!.y
    const curr = pt.y
    const next = raw[Math.min(raw.length - 1, i + 1)]!.y
    return (prev + curr + next) / 3
  })

  return raw.map((pt, i) => {
    let speed = 0
    if (i > 0) {
      const prev = raw[i - 1]!
      const dt = (pt.timestampMs - prev.timestampMs) / 1000
      if (dt > 0) {
        speed = Math.hypot(pt.x - prev.x, pt.y - prev.y) / dt
      }
    }
    return {
      x: pt.x,
      y: pt.y,
      smoothY: smoothYs[i]!,
      speed,
      timestampMs: pt.timestampMs,
    }
  })
}

function findClosestFractionIdx(
  kin: WristKinematics[],
  startIdx: number,
  endIdx: number,
  targetY: number,
): number {
  let bestIdx = startIdx
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = startIdx; i <= endIdx; i++) {
    const diff = Math.abs(kin[i]!.smoothY - targetY)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  return bestIdx
}

/**
 * Pass 2 (Fine Scan): Identifies exact chronological timestamps for all 8 golf swing phases
 * (P1 Address -> P8 Finish) inside the fine-scanned swing window.
 *
 * Guarantees strict chronological ordering: P1 < P2 < P3 < P4 < P5 < P6 < P7 < P8.
 */
export function detectEightPhases(
  fineSamples: PoseSample[],
): Record<SwingPhase, PoseSample> | null {
  const n = fineSamples.length
  if (n < 8) return null

  const kin = buildKinematics(fineSamples)

  // 1. Jointly anchor P4 (Top) and P7 (Impact) as the strongest HIGH -> LOW+FAST downswing pair.
  // In normalized image coordinates, Y increases downward: Top has small Y, Impact has large Y.
  const searchDownswingPair = (minTopIdx: number, maxImpactIdx: number, minGap: number, enforceTimeWindow: boolean) => {
    let bestScore = Number.NEGATIVE_INFINITY
    let bestTop = -1
    let bestImpact = -1

    for (let tIdx = minTopIdx; tIdx <= maxImpactIdx - minGap; tIdx++) {
      for (let impIdx = tIdx + minGap; impIdx <= maxImpactIdx; impIdx++) {
        const dtMs = kin[impIdx]!.timestampMs - kin[tIdx]!.timestampMs
        if (enforceTimeWindow && (dtMs < 120 || dtMs > 1500)) continue

        const dropY = kin[impIdx]!.smoothY - kin[tIdx]!.smoothY
        if (dropY <= 0) continue

        const score = dropY * (1 + 0.35 * kin[impIdx]!.speed)
        if (score > bestScore) {
          bestScore = score
          bestTop = tIdx
          bestImpact = impIdx
        }
      }
    }
    return bestTop >= 0 ? { topIdx: bestTop, impactIdx: bestImpact } : null
  }

  let anchors =
    searchDownswingPair(3, n - 2, 3, true) ??
    searchDownswingPair(3, n - 2, 3, false) ??
    searchDownswingPair(1, n - 2, 1, false)

  let i4 = anchors ? anchors.topIdx : Math.max(3, Math.floor(n * 0.4))
  let i7 = anchors ? anchors.impactIdx : Math.min(n - 2, Math.max(i4 + 3, Math.floor(n * 0.65)))

  // Ensure enough room for P1..P3 before P4 and P5..P6 between P4 & P7 and P8 after P7
  i4 = Math.max(3, Math.min(n - 5, i4))
  i7 = Math.max(i4 + 3, Math.min(n - 2, i7))

  // 2. Anchor P1 (Address) strictly before P4: last low-wrist / low-speed setup frame
  const topTimeMs = kin[i4]!.timestampMs
  const addrCandidates: number[] = []
  for (let i = 0; i <= i4 - 3; i++) {
    const dtBeforeTop = topTimeMs - kin[i]!.timestampMs
    if (dtBeforeTop >= 200 && dtBeforeTop <= 2200) {
      addrCandidates.push(i)
    }
  }
  const searchAddrPool = addrCandidates.length
    ? addrCandidates
    : Array.from({ length: i4 - 2 }, (_, idx) => idx)

  const maxSpeedInPool = Math.max(...searchAddrPool.map((i) => kin[i]!.speed), 0.1)
  let i1 = searchAddrPool[0] ?? 0
  let bestAddrScore = Number.NEGATIVE_INFINITY
  for (const idx of searchAddrPool) {
    // Prefer low wrist position (high Y) and stationary posture before rise begins
    const lowSpeedBonus = 1 - Math.min(1, kin[idx]!.speed / Math.max(0.5, maxSpeedInPool))
    const score = kin[idx]!.smoothY + 0.12 * lowSpeedBonus
    if (score >= bestAddrScore) {
      bestAddrScore = score
      i1 = idx
    }
  }
  i1 = Math.max(0, Math.min(i4 - 3, i1))

  // 3. Anchor P8 (Finish) strictly after P7: highest wrist point (minimum Y) after follow-through starts
  const impactTimeMs = kin[i7]!.timestampMs
  let i8 = n - 1
  let minFinishY = Number.POSITIVE_INFINITY
  let foundDelayedFinish = false

  for (let i = i7 + 1; i < n; i++) {
    if (kin[i]!.timestampMs - impactTimeMs >= 150) {
      foundDelayedFinish = true
      if (kin[i]!.smoothY < minFinishY) {
        minFinishY = kin[i]!.smoothY
        i8 = i
      }
    }
  }
  if (!foundDelayedFinish) {
    for (let i = i7 + 1; i < n; i++) {
      if (kin[i]!.smoothY < minFinishY) {
        minFinishY = kin[i]!.smoothY
        i8 = i
      }
    }
  }
  i8 = Math.max(i7 + 1, Math.min(n - 1, i8))

  // 4. Intermediate phases by vertical wrist fraction strictly between anchors
  const yAddr = kin[i1]!.smoothY
  const yTop = kin[i4]!.smoothY
  const yImp = kin[i7]!.smoothY

  // P2 (Takeaway): ~30% rise from P1 to P4
  const targetY2 = yAddr - 0.3 * (yAddr - yTop)
  let i2 = findClosestFractionIdx(kin, i1 + 1, i4 - 2, targetY2)

  // P3 (Halfway Back): ~65% rise from P1 to P4, strictly after P2
  const targetY3 = yAddr - 0.65 * (yAddr - yTop)
  let i3 = findClosestFractionIdx(kin, i2 + 1, i4 - 1, targetY3)

  // P5 (Early Downswing / Transition): ~30% drop from P4 to P7
  const targetY5 = yTop + 0.3 * (yImp - yTop)
  let i5 = findClosestFractionIdx(kin, i4 + 1, i7 - 2, targetY5)

  // P6 (Delivery): ~70% drop from P4 to P7, strictly after P5
  const targetY6 = yTop + 0.7 * (yImp - yTop)
  let i6 = findClosestFractionIdx(kin, i5 + 1, i7 - 1, targetY6)

  // 5. Final strict monotonic guard: 0 <= i1 < i2 < i3 < i4 < i5 < i6 < i7 < i8 < n
  i1 = Math.max(0, Math.min(n - 8, i1))
  i2 = Math.max(i1 + 1, Math.min(n - 7, i2))
  i3 = Math.max(i2 + 1, Math.min(n - 6, i3))
  i4 = Math.max(i3 + 1, Math.min(n - 5, i4))
  i5 = Math.max(i4 + 1, Math.min(n - 4, i5))
  i6 = Math.max(i5 + 1, Math.min(n - 3, i6))
  i7 = Math.max(i6 + 1, Math.min(n - 2, i7))
  i8 = Math.max(i7 + 1, Math.min(n - 1, i8))

  return {
    p1_address: fineSamples[i1]!,
    p2_takeaway: fineSamples[i2]!,
    p3_halfway_back: fineSamples[i3]!,
    p4_top: fineSamples[i4]!,
    p5_transition: fineSamples[i5]!,
    p6_delivery: fineSamples[i6]!,
    p7_impact: fineSamples[i7]!,
    p8_finish: fineSamples[i8]!,
  }
}
