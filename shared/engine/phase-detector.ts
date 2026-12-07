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

// ==========================================================================
// Playback-speed-invariant swing segmentation
// --------------------------------------------------------------------------
// A full swing is: hands HIGH on one side (Top) -> hands LOW (Impact) ->
// hands HIGH on the opposite side (Finish). Every threshold below is relative
// to the clip's own body-normalised amplitude, and no step uses milliseconds,
// so real-time, phone slow-motion and coaching clips that pause at Top or
// Impact are segmented the same way.
// ==========================================================================

interface HighSegment {
  start: number
  end: number
  peakIdx: number
  medianLx: number
  kind: 'top' | 'finish'
}

interface SegmentedSwing {
  top: HighSegment
  finish: HighSegment
  /** First index this swing may claim (just after the previous swing's Finish). */
  lowerBound: number
  /** Lowest-hands index between Top and Finish (coarse Impact estimate). */
  dipIdx: number
}

interface SwingSegmentation {
  /** Hand height above hips in torso lengths (0 = hips, 1 = shoulders), median+mean smoothed. */
  h: number[]
  /** Hand height, mean-only smoothed (keeps 1-sample Impact dips in sparse coarse scans). */
  hMean: number[]
  /** Hands lateral offset from mid-hip in torso lengths. */
  lx: number[]
  lo: number
  range: number
  midLevel: number
  swings: SegmentedSwing[]
}

function median3(values: number[]): number[] {
  return values.map((v, i) => {
    const a = values[Math.max(0, i - 1)]!
    const c = values[Math.min(values.length - 1, i + 1)]!
    return Math.max(Math.min(a, v), Math.min(Math.max(a, v), c))
  })
}

function mean3(values: number[]): number[] {
  return values.map((v, i) => {
    const a = values[Math.max(0, i - 1)]!
    const c = values[Math.min(values.length - 1, i + 1)]!
    return (a + v + c) / 3
  })
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[idx]!
}

function segmentSwings(sig: BodySkeletonSignals[]): SwingSegmentation | null {
  const n = sig.length
  if (n < 5) return null

  const rawH = sig.map((s) => 1 - s.relY)
  const h = mean3(median3(rawH))
  const hMean = mean3(rawH)
  const lx = mean3(median3(sig.map((s) => s.relX)))

  const lo = percentile(h, 0.1)
  const hi = percentile(h, 0.95)
  const range = hi - lo
  if (range < 0.5) return null // hands never travel ~half a torso: no swing in this clip

  const highLevel = lo + 0.6 * range
  const midLevel = lo + 0.45 * range

  // 1. High runs; merge neighbours whose gap never drops below mid level (pose jitter at Top/Finish).
  //    The gap test uses unfiltered heights: in a 5 fps coarse scan a real-time Impact may be a
  //    single low sample, which the median filter would erase and wrongly fuse Top with Finish.
  const runs: Array<{ start: number; end: number }> = []
  for (let i = 0; i < n; i++) {
    if (h[i]! < highLevel) continue
    const last = runs[runs.length - 1]
    if (last && last.end === i - 1) {
      last.end = i
    } else if (last && rawH.slice(last.end + 1, i).every((v) => v >= midLevel)) {
      last.end = i
    } else {
      runs.push({ start: i, end: i })
    }
  }
  if (runs.length < 2) return null

  const segments: HighSegment[] = runs.map((r) => {
    let peakIdx = r.start
    for (let i = r.start; i <= r.end; i++) if (h[i]! > h[peakIdx]!) peakIdx = i
    return { ...r, peakIdx, medianLx: percentile(lx.slice(r.start, r.end + 1), 0.5), kind: 'top' as const }
  })

  // 2. Label Top vs Finish: hands finish on the opposite side of the body from where they top out.
  //    Split lateral positions into two clusters; the cluster seen first in the clip is the Top side.
  const sortedLx = segments.map((s) => s.medianLx).sort((a, b) => a - b)
  let bestSplit = -1
  let bestGap = 0
  for (let k = 0; k < sortedLx.length - 1; k++) {
    const gap = sortedLx[k + 1]! - sortedLx[k]!
    if (gap > bestGap) {
      bestGap = gap
      bestSplit = k
    }
  }

  if (bestGap >= 0.35) {
    const cut = (sortedLx[bestSplit]! + sortedLx[bestSplit + 1]!) / 2
    const firstIsLow = segments[0]!.medianLx < cut
    for (const seg of segments) {
      seg.kind = seg.medianLx < cut === firstIsLow ? 'top' : 'finish'
    }
  } else {
    // Sides not separable (e.g. some DTL angles): alternate Top / Finish in time order
    segments.forEach((seg, k) => {
      seg.kind = k % 2 === 0 ? 'top' : 'finish'
    })
  }

  // 3. Pair each Finish with the latest Top before it; hands must drop below mid level in between
  const swings: SegmentedSwing[] = []
  let lowerBound = 0
  let pendingTop: HighSegment | null = null
  for (const seg of segments) {
    if (seg.kind === 'top') {
      pendingTop = seg
      continue
    }
    if (!pendingTop) continue

    let dipIdx = pendingTop.end + 1
    for (let i = pendingTop.end + 1; i < seg.start; i++) {
      if (hMean[i]! < hMean[dipIdx]!) dipIdx = i
    }
    if (dipIdx < seg.start && hMean[dipIdx]! <= midLevel) {
      swings.push({ top: pendingTop, finish: seg, lowerBound, dipIdx })
      lowerBound = seg.end + 1
    }
    pendingTop = null
  }

  return { h, hMean, lx, lo, range, midLevel, swings }
}

/**
 * Pass 1 (Coarse Scan for videos > 10s): Detects 1 or more swing windows.
 * Windows are sized from each swing's own Top/Finish structure, so a slow-motion swing
 * yields one long window instead of being split into several fake swings.
 */
export function detectSwingWindows(samples: PoseSample[]): DetectedSwingWindow[] {
  if (samples.length < 5) return []

  const sig = buildSkeletonSignals(samples, 'right')
  const seg = segmentSwings(sig)
  if (seg && seg.swings.length) {
    const t = (i: number) => sig[Math.max(0, Math.min(sig.length - 1, i))]!.timestampMs
    const lastMs = t(sig.length - 1)
    const lowLevel = seg.lo + 0.25 * seg.range

    return seg.swings.map((sw, k) => {
      // Backswing start: last low-hands sample before the Top (or the previous swing's Finish)
      let addrIdx = sw.lowerBound
      for (let i = sw.top.start - 1; i >= sw.lowerBound; i--) {
        if (seg.h[i]! <= lowLevel) {
          addrIdx = i
          break
        }
      }
      const backswingMs = Math.max(0, t(sw.top.start) - t(addrIdx))
      const throughMs = Math.max(0, t(sw.finish.start) - t(sw.top.end))
      const next = seg.swings[k + 1]

      // Pad before the backswing (scaled to this swing's own tempo) so the still Address is included
      const startMs = Math.max(t(sw.lowerBound), t(addrIdx) - Math.max(500, 0.75 * backswingMs))
      const endCap = next ? t(next.top.start) : lastMs
      const endMs = Math.min(endCap, t(sw.finish.start) + Math.max(800, throughMs))

      let peak = 0
      for (let i = sw.top.end; i <= sw.finish.start; i++) peak = Math.max(peak, sig[i]!.relSpeed)

      return {
        id: `swing_${k + 1}`,
        impactMs: t(sw.dipIdx),
        startMs: Math.round(startMs),
        endMs: Math.round(Math.max(endMs, t(sw.finish.start))),
        peakWristSpeed: Number(peak.toFixed(3)),
      }
    })
  }

  return detectSwingWindowsBySpeed(sig)
}

/** Legacy fallback (real-time speed peaks) when no Top -> Impact -> Finish structure is found. */
function detectSwingWindowsBySpeed(kin: BodySkeletonSignals[]): DetectedSwingWindow[] {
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
 * Phases follow the 8-step model: Address, Takeaway, Backswing, Top of Swing, Downswing, Impact,
 * Follow Through, Finish. Guarantees strict chronological ordering: P1 < P2 < ... < P8.
 */
export function detectEightPhases(
  fineSamples: PoseSample[],
  handedness: Handedness = 'right',
): Record<SwingPhase, PoseSample> | null {
  const n = fineSamples.length
  if (n < 8) return null

  const sig = buildSkeletonSignals(fineSamples, handedness)
  const anchors = anchorsFromSegmentation(sig) ?? legacyAnchors(sig)
  let { i1, i4, i8 } = anchors
  let i6 = anchors.iImpact
  const backswingEnd = Math.max(i1 + 2, Math.min(i4 - 1, anchors.backswingEnd))

  // 4. Anatomical intermediate phases (P2, P3, P5, P7)
  const yAddr = sig[i1]!.smoothRelY
  const yTop = sig[i4]!.smoothRelY
  const yImp = sig[i6]!.smoothRelY
  const riseSpan = Math.max(0.1, yAddr - yTop)
  const dropSpan = Math.max(0.1, yImp - yTop)

  // P2 (Takeaway): lead arm ~40° from vertical & ~30% of backswing rise
  const targetY2 = yAddr - 0.3 * riseSpan
  const maxAngleUp = Math.max(...sig.slice(i1, i4 + 1).map((s) => s.smoothArmAngleDeg))
  const useArmAngleUp = maxAngleUp >= 65
  let i2 = pickByTarget(i1 + 1, backswingEnd - 1, (idx) => {
    const yErr = Math.abs(sig[idx]!.smoothRelY - targetY2) / riseSpan
    const angErr = useArmAngleUp ? Math.abs(sig[idx]!.smoothArmAngleDeg - 40) / 90 : yErr
    const tErr = Math.abs((idx - (i1 + 1)) / Math.max(1, backswingEnd - 1 - (i1 + 1)) - 0.35)
    return 0.45 * yErr + 0.4 * angErr + 0.15 * tErr
  })

  // P3 (Backswing): lead arm horizontal (~90° & wrist near shoulder height relY ~0.08)
  const targetY3 = yAddr - 0.65 * riseSpan
  let i3 = pickByTarget(i2 + 1, backswingEnd, (idx) => {
    const shoulderLevelErr = Math.abs(sig[idx]!.smoothRelY - 0.08)
    const riseErr = Math.abs(sig[idx]!.smoothRelY - targetY3) / riseSpan
    const angErr = useArmAngleUp ? Math.abs(sig[idx]!.smoothArmAngleDeg - 90) / 90 : riseErr
    return useArmAngleUp
      ? 0.45 * shoulderLevelErr + 0.4 * angErr + 0.15 * riseErr
      : 0.55 * riseErr + 0.45 * shoulderLevelErr
  })

  // P5 (Downswing): lead arm back near parallel (~95°) on the way down, ~33% of the downswing drop
  const targetY5 = yTop + 0.33 * dropSpan
  const maxAngleDown = Math.max(...sig.slice(i4, i6 + 1).map((s) => s.smoothArmAngleDeg))
  const useArmAngleDown = maxAngleDown >= 65
  let i5 = pickByTarget(i4 + 1, i6 - 1, (idx) => {
    const yErr = Math.abs(sig[idx]!.smoothRelY - targetY5) / dropSpan
    const angErr = useArmAngleDown ? Math.abs(sig[idx]!.smoothArmAngleDeg - 95) / 90 : yErr
    const tErr = Math.abs((idx - (i4 + 1)) / Math.max(1, i6 - 1 - (i4 + 1)) - 0.33)
    return 0.45 * yErr + 0.4 * angErr + 0.15 * tErr
  })

  // P7 (Follow Through): after impact the arms extend toward the target and the hands climb back
  // past hip level, ~30% of the way from the impact low point to the finish high point.
  let i7 = i6 + 1
  if (i8 - i6 >= 2) {
    let yFinishPeak = sig[i8]!.smoothRelY
    for (let i = i6 + 1; i <= i8; i++) yFinishPeak = Math.min(yFinishPeak, sig[i]!.smoothRelY)
    const targetY7 = yImp - 0.3 * Math.max(0.1, yImp - yFinishPeak)
    i7 = i8 - 1
    for (let i = i6 + 1; i < i8; i++) {
      if (sig[i]!.smoothRelY <= targetY7) {
        i7 = i
        break
      }
    }
  }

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
    p3_backswing: fineSamples[i3]!,
    p4_top: fineSamples[i4]!,
    p5_downswing: fineSamples[i5]!,
    p6_impact: fineSamples[i6]!,
    p7_follow_through: fineSamples[i7]!,
    p8_finish: fineSamples[i8]!,
  }
}

interface PhaseAnchors {
  i1: number
  i4: number
  /** Impact (P6) */
  iImpact: number
  i8: number
  /** Last index P2/P3 may use: the backswing ends where the hands reach the Top zone. */
  backswingEnd: number
}

/**
 * P1 / P4 / P6 (Impact) / P8 anchors from the swing's own Top -> Impact -> Finish structure.
 * Scale-free: works identically for real-time, slow-motion and paused coaching clips.
 */
function anchorsFromSegmentation(sig: BodySkeletonSignals[]): PhaseAnchors | null {
  const seg = segmentSwings(sig)
  if (!seg || !seg.swings.length) return null

  const { h, range } = seg
  const n = sig.length

  // The fine window is centred on one swing; prefer the largest, most complete arc
  const sw = [...seg.swings].sort((a, b) => {
    const amp = (s: SegmentedSwing) => h[s.top.peakIdx]! + h[s.finish.peakIdx]! - 2 * h[s.dipIdx]!
    return amp(b) - amp(a)
  })[0]!

  // P4 Top: the last local maximum of the Top zone, i.e. the instant the downswing begins.
  // (A coaching clip that pauses at the top must not pick the first frame of the pause.)
  let i4 = sw.top.end
  while (i4 > sw.top.start && h[i4 - 1]! > h[i4]!) i4--

  // P6 Impact: lowest-hands band between Top and Finish. The clubhead lags the hands,
  // so impact sits in the later part of that band (the hands bottom out just before the ball).
  let dip = i4 + 1
  for (let i = i4 + 1; i < sw.finish.start; i++) if (h[i]! < h[dip]!) dip = i
  const bandLevel = h[dip]! + 0.08 * range
  let bandStart = dip
  let bandEnd = dip
  while (bandStart - 1 > i4 && h[bandStart - 1]! <= bandLevel) bandStart--
  while (bandEnd + 1 < sw.finish.start && h[bandEnd + 1]! <= bandLevel) bandEnd++
  const i7 = Math.min(sw.finish.start - 1, Math.max(i4 + 1, bandStart + Math.round(0.65 * (bandEnd - bandStart))))

  // P8 Finish: the completed, balanced finish pose. The hands arrive in the Finish zone while still
  // moving (that climb is the Follow Through); Finish is the first frame there where they come to rest.
  const finishPeak = h[sw.finish.peakIdx]!
  let zoneEntry = sw.finish.peakIdx
  for (let i = sw.finish.start; i <= sw.finish.peakIdx; i++) {
    if (h[i]! >= finishPeak - 0.1 * range) {
      zoneEntry = i
      break
    }
  }
  let swingVmax = 0
  for (let i = i4; i <= sw.finish.end; i++) swingVmax = Math.max(swingVmax, sig[i]!.relSpeed)
  let i8 = Math.max(zoneEntry, sw.finish.peakIdx)
  for (let i = zoneEntry; i <= sw.finish.end; i++) {
    if (sig[i]!.relSpeed <= 0.2 * swingVmax) {
      i8 = i
      break
    }
  }

  // P1 Address: last calm low-hands frame before the backswing. If the clip starts mid-takeaway
  // there is no such frame and the earliest frame is the best available Address.
  const lowLevel = seg.lo + 0.2 * range
  let lastLow = -1
  for (let i = sw.top.start - 1; i >= sw.lowerBound; i--) {
    if (h[i]! <= lowLevel) {
      lastLow = i
      break
    }
  }
  let i1 = sw.lowerBound
  if (lastLow >= 0) {
    let vmax = 0
    for (let i = lastLow; i <= i8; i++) vmax = Math.max(vmax, sig[i]!.relSpeed)
    i1 = lastLow
    for (let i = lastLow; i >= sw.lowerBound; i--) {
      if (sig[i]!.relSpeed <= 0.15 * vmax) {
        i1 = i
        break
      }
    }
  }

  if (!(i1 < sw.top.start && i4 < i7 && i7 < i8 && i8 < n)) return null
  return { i1, i4, iImpact: i7, i8, backswingEnd: sw.top.start }
}

/** Original real-time anchor search, kept as a fallback when the swing structure is incomplete. */
function legacyAnchors(sig: BodySkeletonSignals[]): PhaseAnchors {
  const n = sig.length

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

  const arc =
    searchArcPair(3, n - 2, 3, true) ??
    searchArcPair(3, n - 2, 3, false) ??
    searchArcPair(1, n - 2, 1, false)

  let i4 = arc ? arc.topIdx : Math.max(3, Math.floor(n * 0.4))
  let i7 = arc ? arc.impactIdx : Math.min(n - 2, Math.max(i4 + 3, Math.floor(n * 0.65)))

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

  return { i1, i4, iImpact: i7, i8, backswingEnd: i4 - 1 }
}
