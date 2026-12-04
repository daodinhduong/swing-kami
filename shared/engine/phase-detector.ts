import type { DetectedSwingWindow, PoseSample, SwingPhase } from '../types/pose'
import type { Handedness } from '../types/profile'

const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12
const LEFT_WRIST = 15
const RIGHT_WRIST = 16
const LEFT_HIP = 23
const RIGHT_HIP = 24

interface BodySkeletonSignals {
  relX: number
  relY: number
  leadArmAngleDeg: number
  smoothRelX: number
  smoothRelY: number
  smoothArmAngleDeg: number
  relSpeed: number
  armAngVelDegPerSec: number
  timestampMs: number
}

function extractSkeletonFrame(
  sample: PoseSample,
  handedness: Handedness,
): { relX: number; relY: number; leadArmAngleDeg: number } | null {
  const lm = sample.landmarks2d
  const lw = lm[LEFT_WRIST]
  const rw = lm[RIGHT_WRIST]
  if (!lw || !rw) return null

  const wristX = (lw.x + rw.x) / 2
  const wristY = (lw.y + rw.y) / 2

  const ls = lm[LEFT_SHOULDER]
  const rs = lm[RIGHT_SHOULDER]
  const lh = lm[LEFT_HIP]
  const rh = lm[RIGHT_HIP]

  const leadShoulder = handedness === 'right' ? ls : rs
  const leadWrist = handedness === 'right' ? lw : rw

  let relX = (wristX - 0.5) / 0.25
  let relY = (wristY - 0.35) / 0.25
  let leadArmAngleDeg = 0

  if (ls && rs && lh && rh) {
    const midShoulderX = (ls.x + rs.x) / 2
    const midShoulderY = (ls.y + rs.y) / 2
    const midHipX = (lh.x + rh.x) / 2
    const midHipY = (lh.y + rh.y) / 2
    const rawTorsoH = Math.hypot(midShoulderX - midHipX, midShoulderY - midHipY)
    const torsoH = rawTorsoH >= 0.03 ? rawTorsoH : 0.25

    relX = (wristX - midHipX) / torsoH
    relY = (wristY - midShoulderY) / torsoH

    if (leadShoulder && leadWrist && rawTorsoH >= 0.03) {
      const dx = Math.abs(leadWrist.x - leadShoulder.x)
      const dy = leadWrist.y - leadShoulder.y // >0 below shoulder, 0 horizontal, <0 overhead
      leadArmAngleDeg = (Math.atan2(dx, dy) * 180) / Math.PI
    } else {
      // Fallback elevation estimate from relY when shoulders/hips are synthetic
      const clamped = Math.max(-0.5, Math.min(1.4, relY))
      leadArmAngleDeg = ((1.4 - clamped) / 1.9) * 150
    }
  } else {
    const clamped = Math.max(-0.5, Math.min(1.4, relY))
    leadArmAngleDeg = ((1.4 - clamped) / 1.9) * 150
  }

  return { relX, relY, leadArmAngleDeg }
}

function buildSkeletonSignals(
  samples: PoseSample[],
  handedness: Handedness,
): BodySkeletonSignals[] {
  const raw = samples.map((s, idx) => {
    const pt = extractSkeletonFrame(s, handedness)
    if (pt) return { ...pt, timestampMs: s.timestampMs }
    for (let offset = 1; offset < samples.length; offset++) {
      const prev = idx - offset >= 0 ? extractSkeletonFrame(samples[idx - offset]!, handedness) : null
      if (prev) return { ...prev, timestampMs: s.timestampMs }
      const next = idx + offset < samples.length ? extractSkeletonFrame(samples[idx + offset]!, handedness) : null
      if (next) return { ...next, timestampMs: s.timestampMs }
    }
    return { relX: 0, relY: 0.8, leadArmAngleDeg: 15, timestampMs: s.timestampMs }
  })

  // 3-point moving average to remove MediaPipe frame-to-frame jitter
  const smoothX = raw.map((pt, i) => {
    const prev = raw[Math.max(0, i - 1)]!.relX
    const next = raw[Math.min(raw.length - 1, i + 1)]!.relX
    return (prev + pt.relX + next) / 3
  })
  const smoothY = raw.map((pt, i) => {
    const prev = raw[Math.max(0, i - 1)]!.relY
    const next = raw[Math.min(raw.length - 1, i + 1)]!.relY
    return (prev + pt.relY + next) / 3
  })
  const smoothAngle = raw.map((pt, i) => {
    const prev = raw[Math.max(0, i - 1)]!.leadArmAngleDeg
    const next = raw[Math.min(raw.length - 1, i + 1)]!.leadArmAngleDeg
    return (prev + pt.leadArmAngleDeg + next) / 3
  })

  return raw.map((pt, i) => {
    let relSpeed = 0
    let armAngVelDegPerSec = 0
    if (i > 0) {
      const dt = (pt.timestampMs - raw[i - 1]!.timestampMs) / 1000
      if (dt > 0) {
        relSpeed = Math.hypot(smoothX[i]! - smoothX[i - 1]!, smoothY[i]! - smoothY[i - 1]!) / dt
        armAngVelDegPerSec = (smoothAngle[i]! - smoothAngle[i - 1]!) / dt
      }
    }
    return {
      relX: pt.relX,
      relY: pt.relY,
      leadArmAngleDeg: pt.leadArmAngleDeg,
      smoothRelX: smoothX[i]!,
      smoothRelY: smoothY[i]!,
      smoothArmAngleDeg: smoothAngle[i]!,
      relSpeed,
      armAngVelDegPerSec,
      timestampMs: pt.timestampMs,
    }
  })
}

/**
 * Pass 1 (Coarse Scan for videos > 10s): Detects 1 or more swing windows
 * using body-relative wrist speed & vertical arc range (immune to camera pan/shake).
 */
export function detectSwingWindows(samples: PoseSample[]): DetectedSwingWindow[] {
  if (samples.length < 5) return []

  const kin = buildSkeletonSignals(samples, 'right')
  const candidates: Array<{ idx: number; timestampMs: number; score: number; relSpeed: number }> = []

  for (let i = 1; i < kin.length; i++) {
    const t = kin[i]!.timestampMs
    let minY = Number.POSITIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (let j = 0; j < kin.length; j++) {
      if (Math.abs(kin[j]!.timestampMs - t) <= 1800) {
        if (kin[j]!.smoothRelY < minY) minY = kin[j]!.smoothRelY
        if (kin[j]!.smoothRelY > maxY) maxY = kin[j]!.smoothRelY
      }
    }
    const arcRange = maxY - minY
    if (arcRange < 0.25) continue

    candidates.push({
      idx: i,
      timestampMs: t,
      score: kin[i]!.relSpeed * (0.5 + arcRange),
      relSpeed: kin[i]!.relSpeed,
    })
  }

  if (!candidates.length) return []

  const maxScore = Math.max(...candidates.map((c) => c.score))
  const threshold = Math.max(0.8, maxScore * 0.45)

  const windows: DetectedSwingWindow[] = []
  const sorted = [...candidates]
    .filter((c) => c.score >= threshold)
    .sort((a, b) => b.score - a.score)

  for (const peak of sorted) {
    const overlaps = windows.some((w) => Math.abs(w.impactMs - peak.timestampMs) < 2500)
    if (overlaps) continue

    windows.push({
      id: `swing_${windows.length + 1}`,
      impactMs: peak.timestampMs,
      startMs: Math.max(0, peak.timestampMs - 2200),
      endMs: peak.timestampMs + 2000,
      peakWristSpeed: Number(peak.relSpeed.toFixed(3)),
    })
  }

  return windows.sort((a, b) => a.impactMs - b.impactMs)
}

function pickByTarget(
  startIdx: number,
  endIdx: number,
  scoreFn: (idx: number) => number,
): number {
  let bestIdx = startIdx
  let bestCost = Number.POSITIVE_INFINITY
  for (let i = startIdx; i <= endIdx; i++) {
    const cost = scoreFn(i)
    if (cost < bestCost) {
      bestCost = cost
      bestIdx = i
    }
  }
  return bestIdx
}

/**
 * Pass 2 (Fine Scan): Multi-joint anatomical P1-P8 detector combining:
 * - Body-relative wrist height (relY: 0=shoulder, 1=hip, >1=below hip)
 * - Lead-arm elevation angle (0°=vertical down, 90°=parallel to ground, >110°=top)
 * - Body-relative wrist speed & angular reversal
 *
 * Guarantees strict chronological ordering: P1 < P2 < P3 < P4 < P5 < P6 < P7 < P8.
 */
export function detectEightPhases(
  fineSamples: PoseSample[],
  handedness: Handedness = 'right',
): Record<SwingPhase, PoseSample> | null {
  const n = fineSamples.length
  if (n < 8) return null

  const sig = buildSkeletonSignals(fineSamples, handedness)

  const prefixMaxY = new Array<number>(n)
  prefixMaxY[0] = sig[0]!.smoothRelY
  for (let i = 1; i < n; i++) {
    prefixMaxY[i] = Math.max(prefixMaxY[i - 1]!, sig[i]!.smoothRelY)
  }

  const suffixMinY = new Array<number>(n)
  suffixMinY[n - 1] = sig[n - 1]!.smoothRelY
  for (let i = n - 2; i >= 0; i--) {
    suffixMinY[i] = Math.min(suffixMinY[i + 1]!, sig[i]!.smoothRelY)
  }

  // 1. Jointly anchor P4 (Top) and P7 (Impact) using full vertical arc + lead-arm angular sweep
  const searchArcPair = (minTop: number, maxImp: number, minGap: number, enforceTimeCap: boolean) => {
    let bestScore = Number.NEGATIVE_INFINITY
    let bestTop = -1
    let bestImpact = -1

    for (let tIdx = minTop; tIdx <= maxImp - minGap; tIdx++) {
      const riseBeforeTop = Math.max(0, prefixMaxY[tIdx]! - sig[tIdx]!.smoothRelY)
      if (riseBeforeTop < 0.08) continue

      for (let impIdx = tIdx + minGap; impIdx <= maxImp; impIdx++) {
        const dtMs = sig[impIdx]!.timestampMs - sig[tIdx]!.timestampMs
        if (enforceTimeCap && (dtMs < 120 || dtMs > 1400)) continue

        const dropDownswing = sig[impIdx]!.smoothRelY - sig[tIdx]!.smoothRelY
        if (dropDownswing <= 0.1) continue

        const armAngleDrop = Math.max(0, sig[tIdx]!.smoothArmAngleDeg - sig[impIdx]!.smoothArmAngleDeg) / 90
        const riseAfterImpact = Math.max(0, sig[impIdx]!.smoothRelY - suffixMinY[impIdx]!)

        const arcScore =
          riseBeforeTop +
          1.4 * dropDownswing * (1 + 0.25 * Math.min(8, sig[impIdx]!.relSpeed)) +
          0.6 * armAngleDrop +
          0.8 * riseAfterImpact

        if (arcScore > bestScore) {
          bestScore = arcScore
          bestTop = tIdx
          bestImpact = impIdx
        }
      }
    }

    return bestTop >= 0 ? { topIdx: bestTop, impactIdx: bestImpact } : null
  }

  const anchors =
    searchArcPair(3, n - 2, 3, true) ??
    searchArcPair(3, n - 2, 3, false) ??
    searchArcPair(1, n - 2, 1, false)

  let i4 = anchors ? anchors.topIdx : Math.max(3, Math.floor(n * 0.4))
  let i7 = anchors ? anchors.impactIdx : Math.min(n - 2, Math.max(i4 + 3, Math.floor(n * 0.65)))

  i4 = Math.max(3, Math.min(n - 5, i4))
  i7 = Math.max(i4 + 3, Math.min(n - 2, i7))

  // 2. Anchor P1 (Address): last calm low-wrist / near-vertical-arm frame before backswing starts
  const topTimeMs = sig[i4]!.timestampMs
  const addrPool: number[] = []
  for (let i = 0; i <= i4 - 3; i++) {
    const dtBeforeTop = topTimeMs - sig[i]!.timestampMs
    if (dtBeforeTop >= 250 && dtBeforeTop <= 2500) {
      addrPool.push(i)
    }
  }
  const searchAddrPool = addrPool.length
    ? addrPool
    : Array.from({ length: i4 - 2 }, (_, idx) => idx)

  const maxYAddr = Math.max(...searchAddrPool.map((i) => sig[i]!.smoothRelY))
  const minYAddr = Math.min(...searchAddrPool.map((i) => sig[i]!.smoothRelY))
  const lowSetupCutoff = maxYAddr - 0.14 * Math.max(0.05, maxYAddr - minYAddr)

  let i1 = searchAddrPool[0] ?? 0
  for (let k = searchAddrPool.length - 1; k >= 0; k--) {
    const idx = searchAddrPool[k]!
    if (sig[idx]!.smoothRelY >= lowSetupCutoff) {
      i1 = idx
      break
    }
  }
  i1 = Math.max(0, Math.min(i4 - 3, i1))

  // 3. Anchor P8 (Finish): high follow-through hold within [t[P7] + 180ms, t[P7] + 1500ms]
  const impactTimeMs = sig[i7]!.timestampMs
  const finishPool: number[] = []
  for (let i = i7 + 1; i < n; i++) {
    const dtAfter = sig[i]!.timestampMs - impactTimeMs
    if (dtAfter >= 180 && dtAfter <= 1500) {
      finishPool.push(i)
    }
  }
  const searchFinishPool = finishPool.length
    ? finishPool
    : Array.from({ length: n - 1 - i7 }, (_, idx) => i7 + 1 + idx)

  let i8 = searchFinishPool[searchFinishPool.length - 1] ?? n - 1
  let bestFinishScore = Number.POSITIVE_INFINITY
  for (const idx of searchFinishPool) {
    const finishScore = sig[idx]!.smoothRelY + 0.08 * Math.min(6, sig[idx]!.relSpeed)
    if (finishScore < bestFinishScore) {
      bestFinishScore = finishScore
      i8 = idx
    }
  }
  i8 = Math.max(i7 + 1, Math.min(n - 1, i8))

  // 4. Anatomical intermediate phases (P2, P3, P5, P6)
  const yAddr = sig[i1]!.smoothRelY
  const yTop = sig[i4]!.smoothRelY
  const yImp = sig[i7]!.smoothRelY
  const riseSpan = Math.max(0.1, yAddr - yTop)
  const dropSpan = Math.max(0.1, yImp - yTop)

  // P2 (Takeaway): lead arm ~40° from vertical & ~30% of backswing rise
  const targetY2 = yAddr - 0.3 * riseSpan
  const maxAngleUp = Math.max(...sig.slice(i1, i4 + 1).map((s) => s.smoothArmAngleDeg))
  const useArmAngleUp = maxAngleUp >= 65
  let i2 = pickByTarget(i1 + 1, i4 - 2, (idx) => {
    const yErr = Math.abs(sig[idx]!.smoothRelY - targetY2) / riseSpan
    const angErr = useArmAngleUp ? Math.abs(sig[idx]!.smoothArmAngleDeg - 40) / 90 : yErr
    const tErr = Math.abs((idx - (i1 + 1)) / Math.max(1, i4 - 2 - (i1 + 1)) - 0.35)
    return 0.45 * yErr + 0.4 * angErr + 0.15 * tErr
  })

  // P3 (Halfway Back): lead arm horizontal (~90° & wrist near shoulder height relY ~0.08)
  const targetY3 = yAddr - 0.65 * riseSpan
  let i3 = pickByTarget(i2 + 1, i4 - 1, (idx) => {
    const shoulderLevelErr = Math.abs(sig[idx]!.smoothRelY - 0.08)
    const riseErr = Math.abs(sig[idx]!.smoothRelY - targetY3) / riseSpan
    const angErr = useArmAngleUp ? Math.abs(sig[idx]!.smoothArmAngleDeg - 90) / 90 : riseErr
    return useArmAngleUp
      ? 0.45 * shoulderLevelErr + 0.4 * angErr + 0.15 * riseErr
      : 0.55 * riseErr + 0.45 * shoulderLevelErr
  })

  // P5 (Early Downswing / Transition): descending lead arm near ~95° / ~33% of downswing drop
  const targetY5 = yTop + 0.33 * dropSpan
  const maxAngleDown = Math.max(...sig.slice(i4, i7 + 1).map((s) => s.smoothArmAngleDeg))
  const useArmAngleDown = maxAngleDown >= 65
  let i5 = pickByTarget(i4 + 1, i7 - 2, (idx) => {
    const yErr = Math.abs(sig[idx]!.smoothRelY - targetY5) / dropSpan
    const angErr = useArmAngleDown ? Math.abs(sig[idx]!.smoothArmAngleDeg - 95) / 90 : yErr
    const tErr = Math.abs((idx - (i4 + 1)) / Math.max(1, i7 - 2 - (i4 + 1)) - 0.33)
    return 0.45 * yErr + 0.4 * angErr + 0.15 * tErr
  })

  // P6 (Delivery): hands at hip level (relY ~0.95) & lead arm ~40° right before impact
  const targetY6 = yTop + 0.68 * dropSpan
  let i6 = pickByTarget(i5 + 1, i7 - 1, (idx) => {
    const hipLevelErr = Math.abs(sig[idx]!.smoothRelY - 0.95)
    const dropErr = Math.abs(sig[idx]!.smoothRelY - targetY6) / dropSpan
    const angErr = useArmAngleDown ? Math.abs(sig[idx]!.smoothArmAngleDeg - 40) / 90 : dropErr
    return useArmAngleDown
      ? 0.45 * hipLevelErr + 0.35 * angErr + 0.2 * dropErr
      : 0.5 * hipLevelErr + 0.5 * dropErr
  })

  // 5. Strict monotonic guard: 0 <= i1 < i2 < i3 < i4 < i5 < i6 < i7 < i8 < n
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
