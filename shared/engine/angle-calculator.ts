import type { ExtractedSwingMetrics, Landmark2D, Landmark3D, PoseSample, SwingPhase } from '../types/pose'
import type { CameraView, Handedness } from '../types/profile'

// MediaPipe Pose landmark indices
const NOSE = 0
const LEFT_EAR = 7
const RIGHT_EAR = 8
const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12
const LEFT_ELBOW = 13
const RIGHT_ELBOW = 14
const LEFT_WRIST = 15
const RIGHT_WRIST = 16
const LEFT_HIP = 23
const RIGHT_HIP = 24
const LEFT_KNEE = 25
const RIGHT_KNEE = 26
const LEFT_ANKLE = 27
const RIGHT_ANKLE = 28

/** Minimum MediaPipe landmark visibility required to trust a joint measurement. */
export const MIN_LANDMARK_VISIBILITY = 0.5

function isVisible(pt: { visibility?: number } | undefined | null): boolean {
  if (!pt) return false
  return (pt.visibility ?? 1) >= MIN_LANDMARK_VISIBILITY
}

function midpoint(a: Landmark2D, b: Landmark2D): Landmark2D {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function midpoint3D(a: Landmark3D, b: Landmark3D): Landmark3D {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    visibility: Math.min(a.visibility, b.visibility),
  }
}

function getMidWrist(sample: PoseSample): Landmark2D | null {
  const l = sample.landmarks2d[LEFT_WRIST]
  const r = sample.landmarks2d[RIGHT_WRIST]
  const lOk = isVisible(l)
  const rOk = isVisible(r)
  if (lOk && rOk) return midpoint(l!, r!)
  if (lOk) return l!
  if (rOk) return r!
  return null
}

function medianOf(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v))
  if (valid.length === 0) return null
  valid.sort((a, b) => a - b)
  const mid = Math.floor(valid.length / 2)
  return valid.length % 2 === 1 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2
}

/**
 * Returns up to 3 samples [prev, target, next] around a quasi-static phase (P1, P4, P8)
 * within +/-maxDeltaMs so single-frame MediaPipe jitter is rejected via median filtering.
 */
function getNeighborhoodSamples(
  target: PoseSample,
  fineSamples: PoseSample[],
  maxDeltaMs = 150,
): PoseSample[] {
  if (fineSamples.length < 3) return [target]
  let nearestIdx = -1
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = 0; i < fineSamples.length; i++) {
    const diff = Math.abs(fineSamples[i]!.timestampMs - target.timestampMs)
    if (diff < bestDiff) {
      bestDiff = diff
      nearestIdx = i
    }
  }
  if (nearestIdx < 0 || bestDiff > maxDeltaMs) return [target]

  const out: PoseSample[] = []
  for (const offset of [-1, 0, 1]) {
    const idx = nearestIdx + offset
    if (idx < 0 || idx >= fineSamples.length) continue
    const candidate = fineSamples[idx]!
    if (Math.abs(candidate.timestampMs - target.timestampMs) <= maxDeltaMs) {
      out.push(candidate)
    }
  }
  return out.length > 0 ? out : [target]
}

/**
 * Angle at vertex B formed by 2D points A - B - C (degrees, 0..180)
 */
export function angleBetweenPoints(a: Landmark2D, b: Landmark2D, c: Landmark2D): number {
  const bax = a.x - b.x
  const bay = a.y - b.y
  const bcx = c.x - b.x
  const bcy = c.y - b.y
  const magA = Math.hypot(bax, bay)
  const magC = Math.hypot(bcx, bcy)
  if (magA === 0 || magC === 0) return 0
  const cos = Math.max(-1, Math.min(1, (bax * bcx + bay * bcy) / (magA * magC)))
  return (Math.acos(cos) * 180) / Math.PI
}

/**
 * Angle at vertex B formed by 3D world points A - B - C (degrees, 0..180).
 * Camera-angle-invariant when MediaPipe worldLandmarks3d are available.
 */
export function angleBetweenPoints3D(a: Landmark3D, b: Landmark3D, c: Landmark3D): number {
  const bax = a.x - b.x
  const bay = a.y - b.y
  const baz = a.z - b.z
  const bcx = c.x - b.x
  const bcy = c.y - b.y
  const bcz = c.z - b.z
  const magA = Math.hypot(bax, bay, baz)
  const magC = Math.hypot(bcx, bcy, bcz)
  if (magA === 0 || magC === 0) return 0
  const cos = Math.max(-1, Math.min(1, (bax * bcx + bay * bcy + baz * bcz) / (magA * magC)))
  return (Math.acos(cos) * 180) / Math.PI
}

/**
 * Computes joint angle at vertex B (A-B-C) using 3D world landmarks when all 3 joints
 * pass visibility gating, falling back to 2D landmarks otherwise.
 */
function computeJointAngle(
  sample: PoseSample,
  aIdx: number,
  bIdx: number,
  cIdx: number,
): number | null {
  const w = sample.worldLandmarks3d
  if (w && isVisible(w[aIdx]) && isVisible(w[bIdx]) && isVisible(w[cIdx])) {
    return angleBetweenPoints3D(w[aIdx]!, w[bIdx]!, w[cIdx]!)
  }

  const lm = sample.landmarks2d
  if (isVisible(lm[aIdx]) && isVisible(lm[bIdx]) && isVisible(lm[cIdx])) {
    return angleBetweenPoints(lm[aIdx]!, lm[bIdx]!, lm[cIdx]!)
  }

  return null
}

/**
 * Computes spine tilt angle from vertical (degrees), preferring 3D world landmarks
 * (invariant to oblique camera angles) and falling back to 2D projection.
 */
function computeSpineTilt(sample: PoseSample): number | null {
  const w = sample.worldLandmarks3d
  if (
    w &&
    isVisible(w[LEFT_SHOULDER]) &&
    isVisible(w[RIGHT_SHOULDER]) &&
    isVisible(w[LEFT_HIP]) &&
    isVisible(w[RIGHT_HIP])
  ) {
    const midShoulder = midpoint3D(w[LEFT_SHOULDER]!, w[RIGHT_SHOULDER]!)
    const midHip = midpoint3D(w[LEFT_HIP]!, w[RIGHT_HIP]!)
    const dx = midShoulder.x - midHip.x
    const dz = midShoulder.z - midHip.z
    const dy = Math.abs(midHip.y - midShoulder.y)
    if (dy > 0.01) {
      return (Math.atan2(Math.hypot(dx, dz), dy) * 180) / Math.PI
    }
  }

  const lm = sample.landmarks2d
  if (
    !isVisible(lm[LEFT_SHOULDER]) ||
    !isVisible(lm[RIGHT_SHOULDER]) ||
    !isVisible(lm[LEFT_HIP]) ||
    !isVisible(lm[RIGHT_HIP])
  ) {
    return null
  }
  const midShoulder = midpoint(lm[LEFT_SHOULDER]!, lm[RIGHT_SHOULDER]!)
  const midHip = midpoint(lm[LEFT_HIP]!, lm[RIGHT_HIP]!)
  const dx = Math.abs(midShoulder.x - midHip.x)
  const dy = Math.abs(midHip.y - midShoulder.y)
  if (dy === 0) return null
  return (Math.atan2(dx, dy) * 180) / Math.PI
}

/**
 * Computes relative axial yaw rotation (degrees, 0..180) between Address (P1)
 * and a target phase using 3D world landmarks when available and visible, falling back to
 * 2D width foreshortening when 3D landmarks are absent.
 */
function computeRelativeYawDeg(
  addressSample: PoseSample,
  targetSample: PoseSample,
  leftIdx: number,
  rightIdx: number,
): number | null {
  const addrW = addressSample.worldLandmarks3d
  const targW = targetSample.worldLandmarks3d

  if (
    addrW &&
    targW &&
    isVisible(addrW[leftIdx]) &&
    isVisible(addrW[rightIdx]) &&
    isVisible(targW[leftIdx]) &&
    isVisible(targW[rightIdx])
  ) {
    const yawAddr = Math.atan2(addrW[rightIdx]!.z - addrW[leftIdx]!.z, addrW[rightIdx]!.x - addrW[leftIdx]!.x)
    const yawTarg = Math.atan2(targW[rightIdx]!.z - targW[leftIdx]!.z, targW[rightIdx]!.x - targW[leftIdx]!.x)
    let diffDeg = Math.abs(((yawTarg - yawAddr) * 180) / Math.PI)
    if (diffDeg > 180) diffDeg = 360 - diffDeg
    return diffDeg
  }

  const addrL = addressSample.landmarks2d[leftIdx]
  const addrR = addressSample.landmarks2d[rightIdx]
  const targL = targetSample.landmarks2d[leftIdx]
  const targR = targetSample.landmarks2d[rightIdx]
  if (!isVisible(addrL) || !isVisible(addrR) || !isVisible(targL) || !isVisible(targR)) return null

  const addrWidth = Math.abs(addrR!.x - addrL!.x)
  if (addrWidth <= 0.005) return null
  const targWidth = Math.abs(targR!.x - targL!.x)
  const ratio = Math.max(-1, Math.min(1, targWidth / addrWidth))
  return (Math.acos(ratio) * 180) / Math.PI
}

/**
 * Returns anchor point for camera-shake compensation (midAnkle, falling back to midHip).
 */
function getGroundAnchor(lm: Landmark2D[]): Landmark2D | null {
  if (isVisible(lm[LEFT_ANKLE]) && isVisible(lm[RIGHT_ANKLE])) {
    return midpoint(lm[LEFT_ANKLE]!, lm[RIGHT_ANKLE]!)
  }
  if (isVisible(lm[LEFT_HIP]) && isVisible(lm[RIGHT_HIP])) {
    return midpoint(lm[LEFT_HIP]!, lm[RIGHT_HIP]!)
  }
  return null
}

/**
 * Extracts quantitative biomechanics metrics from the 8 detected phases (P1-P8),
 * using visibility gating, 3D world landmarks when available, 3-frame median smoothing
 * on quasi-static phases (P1, P4, P8), view-aware formulas, and camera-shake compensation.
 */
export function extractMetricsFromPhases(
  phases: Record<SwingPhase, PoseSample>,
  handedness: Handedness,
  videoDurationMs: number,
  postFinishSamples: PoseSample[] = [],
  cameraView: CameraView = 'dtl',
  fineSamples: PoseSample[] = [],
): ExtractedSwingMetrics {
  const isRightHanded = handedness === 'right'
  const leadShoulderIdx = isRightHanded ? LEFT_SHOULDER : RIGHT_SHOULDER
  const trailShoulderIdx = isRightHanded ? RIGHT_SHOULDER : LEFT_SHOULDER
  const leadElbowIdx = isRightHanded ? LEFT_ELBOW : RIGHT_ELBOW
  const trailElbowIdx = isRightHanded ? RIGHT_ELBOW : LEFT_ELBOW
  const leadWristIdx = isRightHanded ? LEFT_WRIST : RIGHT_WRIST
  const leadHipIdx = isRightHanded ? LEFT_HIP : RIGHT_HIP
  const trailHipIdx = isRightHanded ? RIGHT_HIP : LEFT_HIP
  const leadKneeIdx = isRightHanded ? LEFT_KNEE : RIGHT_KNEE
  const trailKneeIdx = isRightHanded ? RIGHT_KNEE : LEFT_KNEE
  const leadAnkleIdx = isRightHanded ? LEFT_ANKLE : RIGHT_ANKLE
  const trailAnkleIdx = isRightHanded ? RIGHT_ANKLE : LEFT_ANKLE

  const addr = phases.p1_address.landmarks2d
  const imp = phases.p6_impact.landmarks2d
  const fin = phases.p8_finish.landmarks2d

  // 3-frame neighborhoods for quasi-static phases (P1, P4, P8) to cancel MediaPipe single-frame jitter
  const addrWindow = getNeighborhoodSamples(phases.p1_address, fineSamples)
  const topWindow = getNeighborhoodSamples(phases.p4_top, fineSamples)
  const finishWindow = getNeighborhoodSamples(phases.p8_finish, fineSamples)

  const spineTiltAddressDeg = medianOf(addrWindow.map((s) => computeSpineTilt(s)))
  const spineTiltImpactDeg = computeSpineTilt(phases.p6_impact)
  const spineTiltDeltaImpactDeg =
    spineTiltAddressDeg !== null && spineTiltImpactDeg !== null
      ? Math.abs(spineTiltImpactDeg - spineTiltAddressDeg)
      : null

  // At Address (P1), both knees flex equally; on DTL the lead leg is often occluded behind
  // the trail leg, so fall back to the camera-facing trail leg when the lead leg is obscured.
  const kneeFlexAddressDeg = medianOf(
    addrWindow.map((s) => {
      const leadAngle = computeJointAngle(s, leadHipIdx, leadKneeIdx, leadAnkleIdx)
      if (leadAngle !== null) return leadAngle
      if (cameraView === 'dtl') {
        return computeJointAngle(s, trailHipIdx, trailKneeIdx, trailAnkleIdx)
      }
      return null
    }),
  )

  // Torso height reference for normalization & pitch stability
  const midShoulderAddr =
    isVisible(addr[LEFT_SHOULDER]) && isVisible(addr[RIGHT_SHOULDER])
      ? midpoint(addr[LEFT_SHOULDER]!, addr[RIGHT_SHOULDER]!)
      : null
  const midHipAddr =
    isVisible(addr[LEFT_HIP]) && isVisible(addr[RIGHT_HIP])
      ? midpoint(addr[LEFT_HIP]!, addr[RIGHT_HIP]!)
      : null
  const torsoLen =
    midShoulderAddr && midHipAddr
      ? Math.hypot(midShoulderAddr.x - midHipAddr.x, midShoulderAddr.y - midHipAddr.y)
      : 0.25

  // Stable Head Pitch (no division-by-zero blowup when head rotates horizontally)
  const computeHeadPitch = (lm: Landmark2D[]) => {
    if (!isVisible(lm[NOSE]) || !isVisible(lm[LEFT_EAR]) || !isVisible(lm[RIGHT_EAR])) return null
    const midEar = midpoint(lm[LEFT_EAR]!, lm[RIGHT_EAR]!)
    const deg = (Math.atan2(lm[NOSE]!.y - midEar.y, Math.max(0.04, torsoLen * 0.35)) * 180) / Math.PI
    return Math.max(0, Math.min(65, deg))
  }

  const headPitchAddressDeg = medianOf(addrWindow.map((s) => computeHeadPitch(s.landmarks2d)))
  const headPitchImpactDeg = computeHeadPitch(imp)
  const headPitchDeltaImpactDeg =
    headPitchAddressDeg !== null && headPitchImpactDeg !== null
      ? Math.abs(headPitchImpactDeg - headPitchAddressDeg)
      : null

  // Camera-shake-compensated head stability across P3 (Backswing), P4 (Top), and P6 (Impact)
  // Taking the worst displacement across P3/P4/P6 catches backswing bobbing (L-P3-02) as well as impact sway.
  const anchorAddr = getGroundAnchor(addr)

  let headLateralSwayPct: number | null = null
  let headVerticalBobPct: number | null = null

  if (torsoLen > 0 && isVisible(addr[NOSE]) && anchorAddr) {
    const relAddrX = addr[NOSE]!.x - anchorAddr.x
    const relAddrY = addr[NOSE]!.y - anchorAddr.y

    for (const checkSample of [phases.p3_backswing, phases.p4_top, phases.p6_impact]) {
      const lmCheck = checkSample.landmarks2d
      const anchorCheck = getGroundAnchor(lmCheck)
      if (!isVisible(lmCheck[NOSE]) || !anchorCheck) continue

      const relX = lmCheck[NOSE]!.x - anchorCheck.x
      const relY = lmCheck[NOSE]!.y - anchorCheck.y
      const bob = (Math.abs(relY - relAddrY) / torsoLen) * 100
      headVerticalBobPct = headVerticalBobPct === null ? bob : Math.max(headVerticalBobPct, bob)

      if (cameraView === 'face_on') {
        const sway = (Math.abs(relX - relAddrX) / torsoLen) * 100
        headLateralSwayPct = headLateralSwayPct === null ? sway : Math.max(headLateralSwayPct, sway)
      }
    }
  }

  // Relative yaw rotation (P1 Address -> P4 Top, median over 3-frame Top neighborhood)
  const shoulderTurnTopDeg = medianOf(
    topWindow.map((s) => computeRelativeYawDeg(phases.p1_address, s, LEFT_SHOULDER, RIGHT_SHOULDER)),
  )
  const hipRotationTopDeg = medianOf(
    topWindow.map((s) => computeRelativeYawDeg(phases.p1_address, s, LEFT_HIP, RIGHT_HIP)),
  )
  const headTurnTopDeg = medianOf(
    topWindow.map((s) => computeRelativeYawDeg(phases.p1_address, s, LEFT_EAR, RIGHT_EAR)),
  )

  const neckTurnRelativeDeg =
    shoulderTurnTopDeg !== null && headTurnTopDeg !== null
      ? Math.abs(shoulderTurnTopDeg - headTurnTopDeg)
      : null

  const xFactorTopDeg =
    shoulderTurnTopDeg !== null && hipRotationTopDeg !== null
      ? Math.max(0, shoulderTurnTopDeg - hipRotationTopDeg)
      : null

  // Lead arm extension across P2 (Takeaway), P3 (Backswing), and P4 (Top):
  // take the minimum (most bent) angle so early elbow collapse at P2/P3 (L-P2-01, L-P3-01) is caught too.
  const leadArmTopDeg = medianOf(
    topWindow.map((s) => computeJointAngle(s, leadShoulderIdx, leadElbowIdx, leadWristIdx)),
  )
  const leadArmP2Deg = computeJointAngle(phases.p2_takeaway, leadShoulderIdx, leadElbowIdx, leadWristIdx)
  const leadArmP3Deg = computeJointAngle(phases.p3_backswing, leadShoulderIdx, leadElbowIdx, leadWristIdx)
  const leadArmCandidates = [leadArmP2Deg, leadArmP3Deg, leadArmTopDeg].filter(
    (v): v is number => v !== null && Number.isFinite(v),
  )
  const leadArmElbowDeg = leadArmCandidates.length > 0 ? Math.min(...leadArmCandidates) : null

  const leadArmStraightImpactDeg = computeJointAngle(
    phases.p6_impact,
    leadShoulderIdx,
    leadElbowIdx,
    leadWristIdx,
  )

  // Relative yaw separation at Impact (P1 -> P6)
  const shoulderImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p6_impact, LEFT_SHOULDER, RIGHT_SHOULDER)
  const hipImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p6_impact, LEFT_HIP, RIGHT_HIP)
  const hipLeadOverShoulderImpactDeg =
    hipImpactDeg !== null && shoulderImpactDeg !== null
      ? Math.abs(hipImpactDeg - shoulderImpactDeg)
      : null

  // Accurate Tempo: measure from actual takeaway motion start (excluding idle standing before swing)
  let takeawayStartMs = Math.max(
    phases.p1_address.timestampMs,
    phases.p2_takeaway.timestampMs - (phases.p4_top.timestampMs - phases.p2_takeaway.timestampMs) * 0.45,
  )

  if (fineSamples.length >= 4) {
    const wAddr = getMidWrist(phases.p1_address)
    const wTop = getMidWrist(phases.p4_top)
    if (wAddr && wTop) {
      const totalSpan = Math.hypot(wTop.x - wAddr.x, wTop.y - wAddr.y)
      if (totalSpan > 0.03) {
        const motionThreshold = totalSpan * 0.12
        for (const s of fineSamples) {
          if (s.timestampMs < phases.p1_address.timestampMs) continue
          if (s.timestampMs > phases.p2_takeaway.timestampMs) break
          const w = getMidWrist(s)
          if (!w) continue
          if (Math.hypot(w.x - wAddr.x, w.y - wAddr.y) < motionThreshold) {
            takeawayStartMs = s.timestampMs
          }
        }
      }
    }
  }

  const backswingDurationMs = Math.max(150, Math.round(phases.p4_top.timestampMs - takeawayStartMs))
  const downswingDurationMs = Math.max(100, phases.p6_impact.timestampMs - phases.p4_top.timestampMs)
  const tempoRatio = Number((backswingDurationMs / downswingDurationMs).toFixed(2))

  // Finish weight shift proxy (Face-On): signed pelvis X progress from trail ankle -> lead ankle
  const computeFinishWeightPct = (lm: Landmark2D[]): number | null => {
    if (
      !isVisible(lm[LEFT_HIP]) ||
      !isVisible(lm[RIGHT_HIP]) ||
      !isVisible(lm[leadAnkleIdx]) ||
      !isVisible(lm[trailAnkleIdx])
    ) {
      return null
    }
    const midHipFin = midpoint(lm[LEFT_HIP]!, lm[RIGHT_HIP]!)
    const signedSpan = lm[leadAnkleIdx]!.x - lm[trailAnkleIdx]!.x
    if (Math.abs(signedSpan) <= 0.01) return null
    const progress = (midHipFin.x - lm[trailAnkleIdx]!.x) / signedSpan
    return Math.min(100, Math.max(0, progress * 100))
  }

  const finishWeightOnLeadPct = medianOf(finishWindow.map((s) => computeFinishWeightPct(s.landmarks2d)))

  // Kinematic Sequence (P4 Top -> P6 Impact): check whether Pelvis peaks before Arms/Wrists
  let kinematicSequenceOrder: 'pelvis_first' | 'simultaneous' | 'arms_first' | null = null
  const downswingSamples = fineSamples.filter(
    (s) => s.timestampMs >= phases.p4_top.timestampMs && s.timestampMs <= phases.p6_impact.timestampMs,
  )
  if (downswingSamples.length >= 4) {
    let maxHipSpeed = 0
    let peakHipMs = -1
    let maxWristSpeed = 0
    let peakWristMs = -1

    for (let i = 1; i < downswingSamples.length; i++) {
      const prev = downswingSamples[i - 1]!
      const curr = downswingSamples[i]!
      const dt = (curr.timestampMs - prev.timestampMs) / 1000
      if (dt <= 0.005) continue

      // Hip rotational speed (prefer 3D yaw change, fallback to 2D hip-width/shift change)
      const hipYawDiff = computeRelativeYawDeg(prev, curr, LEFT_HIP, RIGHT_HIP)
      if (hipYawDiff !== null) {
        const hipSpeed = hipYawDiff / dt
        if (hipSpeed > maxHipSpeed) {
          maxHipSpeed = hipSpeed
          peakHipMs = curr.timestampMs
        }
      }

      const wPrev = getMidWrist(prev)
      const wCurr = getMidWrist(curr)
      if (wPrev && wCurr) {
        const wristSpeed = Math.hypot(wCurr.x - wPrev.x, wCurr.y - wPrev.y) / dt
        if (wristSpeed > maxWristSpeed) {
          maxWristSpeed = wristSpeed
          peakWristMs = curr.timestampMs
        }
      }
    }

    if (peakHipMs >= 0 && peakWristMs >= 0 && maxHipSpeed > 15 && maxWristSpeed > 0.15) {
      if (peakHipMs < peakWristMs - 15) {
        kinematicSequenceOrder = 'pelvis_first'
      } else if (peakWristMs < peakHipMs - 15) {
        kinematicSequenceOrder = 'arms_first'
      } else {
        kinematicSequenceOrder = 'simultaneous'
      }
    }
  }

  // Over-the-Top check on DTL: compare P5 (Downswing) wrist position vs P3 (Backswing)
  // Positive % means hands shifted outward toward the ball at P5 compared to P3.
  let overTheTopShiftPct: number | null = null
  if (cameraView === 'dtl' && torsoLen > 0.03 && midHipAddr) {
    const wAddr = getMidWrist(phases.p1_address)
    const wP3 = getMidWrist(phases.p3_backswing)
    const wP5 = getMidWrist(phases.p5_downswing)
    if (wAddr && wP3 && wP5) {
      const ballDir = Math.sign(wAddr.x - midHipAddr.x)
      if (ballDir !== 0) {
        const shift = ((wP5.x - wP3.x) * ballDir) / torsoLen
        overTheTopShiftPct = Number((shift * 100).toFixed(1))
      }
    }
  }

  // =========================================================================
  // Extended per-phase fault metrics (11 feasible MediaPipe body-joint checks)
  // =========================================================================
  const midHipOf = (lm: Landmark2D[]): Landmark2D | null =>
    isVisible(lm[LEFT_HIP]) && isVisible(lm[RIGHT_HIP]) ? midpoint(lm[LEFT_HIP]!, lm[RIGHT_HIP]!) : null
  const midShoulderOf = (lm: Landmark2D[]): Landmark2D | null =>
    isVisible(lm[LEFT_SHOULDER]) && isVisible(lm[RIGHT_SHOULDER])
      ? midpoint(lm[LEFT_SHOULDER]!, lm[RIGHT_SHOULDER]!)
      : null

  // Face-On target direction (+1 or -1 along screen X pointing from trail side -> lead side)
  let targetDir = 0
  if (isVisible(addr[leadAnkleIdx]) && isVisible(addr[trailAnkleIdx])) {
    targetDir = Math.sign(addr[leadAnkleIdx]!.x - addr[trailAnkleIdx]!.x)
  } else if (isVisible(addr[leadShoulderIdx]) && isVisible(addr[trailShoulderIdx])) {
    targetDir = Math.sign(addr[leadShoulderIdx]!.x - addr[trailShoulderIdx]!.x)
  }

  // 1. L-P1-08 (DTL): Arm reach angle at Address (vertical down = 0°, positive = reaching out toward ball)
  let addressArmReachDeg: number | null = null
  if (cameraView === 'dtl' && midShoulderAddr && midHipAddr) {
    const wAddr = getMidWrist(phases.p1_address)
    if (wAddr) {
      const ballDir = Math.sign(wAddr.x - midHipAddr.x)
      const dy = wAddr.y - midShoulderAddr.y
      if (ballDir !== 0 && dy > 0.02) {
        const dxTowardBall = (wAddr.x - midShoulderAddr.x) * ballDir
        addressArmReachDeg = Number(((Math.atan2(dxTowardBall, dy) * 180) / Math.PI).toFixed(1))
      }
    }
  }

  // 2. L-P1-09 (Face-On): Stance width ratio (ankle span / shoulder width at P1)
  let stanceWidthRatio: number | null = null
  if (
    cameraView === 'face_on' &&
    isVisible(addr[LEFT_ANKLE]) &&
    isVisible(addr[RIGHT_ANKLE]) &&
    isVisible(addr[LEFT_SHOULDER]) &&
    isVisible(addr[RIGHT_SHOULDER])
  ) {
    const shoulderSpan = Math.abs(addr[RIGHT_SHOULDER]!.x - addr[LEFT_SHOULDER]!.x)
    const ankleSpan = Math.abs(addr[RIGHT_ANKLE]!.x - addr[LEFT_ANKLE]!.x)
    if (shoulderSpan > 0.03) {
      stanceWidthRatio = Number((ankleSpan / shoulderSpan).toFixed(2))
    }
  }

  // 3. L-P3-03 (Face-On): Backswing hip lateral sway away from target (P1 -> P3/P4)
  let backswingHipSwayPct: number | null = null
  if (cameraView === 'face_on' && targetDir !== 0 && torsoLen > 0.03 && midHipAddr && anchorAddr) {
    const relHipAddrX = midHipAddr.x - anchorAddr.x
    for (const s of [phases.p3_backswing, phases.p4_top]) {
      const mh = midHipOf(s.landmarks2d)
      const anc = getGroundAnchor(s.landmarks2d)
      if (!mh || !anc) continue
      const relX = mh.x - anc.x
      // Shift away from target (-targetDir)
      const sway = (((relX - relHipAddrX) * -targetDir) / torsoLen) * 100
      backswingHipSwayPct =
        backswingHipSwayPct === null ? sway : Math.max(backswingHipSwayPct, sway)
    }
    if (backswingHipSwayPct !== null) {
      backswingHipSwayPct = Number(backswingHipSwayPct.toFixed(1))
    }
  }

  // 4. L-P3-05 (DTL): Trail knee straightening/locking during backswing (P3/P4)
  let trailKneeTopDeg: number | null = null
  if (cameraView === 'dtl') {
    const kP3 = computeJointAngle(phases.p3_backswing, trailHipIdx, trailKneeIdx, trailAnkleIdx)
    const kP4 = medianOf(
      topWindow.map((s) => computeJointAngle(s, trailHipIdx, trailKneeIdx, trailAnkleIdx)),
    )
    const vals = [kP3, kP4].filter((v): v is number => v !== null && Number.isFinite(v))
    if (vals.length > 0) {
      trailKneeTopDeg = Number(Math.max(...vals).toFixed(1))
    }
  }

  // 5. L-P4-08 (Face-On): Reverse pivot at Top (upper torso leaning toward target vs P1)
  let reversePivotPct: number | null = null
  if (cameraView === 'face_on' && targetDir !== 0 && torsoLen > 0.03 && midShoulderAddr && midHipAddr) {
    const msTop = midShoulderOf(phases.p4_top.landmarks2d)
    const mhTop = midHipOf(phases.p4_top.landmarks2d)
    if (msTop && mhTop) {
      const addrLean = (midShoulderAddr.x - midHipAddr.x) * targetDir
      const topLean = (msTop.x - mhTop.x) * targetDir
      reversePivotPct = Number((((topLean - addrLean) / torsoLen) * 100).toFixed(1))
    }
  }

  // 6. L-P4-09 (DTL): Flying trail elbow at Top (trail elbow lifted above trail shoulder)
  let flyingElbowPct: number | null = null
  if (cameraView === 'dtl' && torsoLen > 0.03) {
    const topLm = phases.p4_top.landmarks2d
    if (isVisible(topLm[trailElbowIdx]) && isVisible(topLm[trailShoulderIdx])) {
      // Y increases downward, so positive = trail elbow higher than trail shoulder
      const lift = ((topLm[trailShoulderIdx]!.y - topLm[trailElbowIdx]!.y) / torsoLen) * 100
      flyingElbowPct = Number(lift.toFixed(1))
    }
  }

  // 7. L-P5-04 (Face-On): Downswing hip slide past lead ankle (P5/P6)
  let downswingHipSlidePct: number | null = null
  if (cameraView === 'face_on' && targetDir !== 0 && torsoLen > 0.03) {
    for (const s of [phases.p5_downswing, phases.p6_impact]) {
      const mh = midHipOf(s.landmarks2d)
      const leadAnk = s.landmarks2d[leadAnkleIdx]
      if (!mh || !isVisible(leadAnk)) continue
      const slide = (((mh.x - leadAnk!.x) * targetDir) / torsoLen) * 100
      downswingHipSlidePct =
        downswingHipSlidePct === null ? slide : Math.max(downswingHipSlidePct, slide)
    }
    if (downswingHipSlidePct !== null) {
      downswingHipSlidePct = Number(downswingHipSlidePct.toFixed(1))
    }
  }

  // 8. L-P6-07 (Face-On): Signed weight progress on lead foot at Impact (low % = Hang Back)
  let impactWeightOnLeadPct: number | null = null
  if (
    cameraView === 'face_on' &&
    isVisible(imp[LEFT_HIP]) &&
    isVisible(imp[RIGHT_HIP]) &&
    isVisible(imp[leadAnkleIdx]) &&
    isVisible(imp[trailAnkleIdx])
  ) {
    const mhImp = midpoint(imp[LEFT_HIP]!, imp[RIGHT_HIP]!)
    const signedSpan = imp[leadAnkleIdx]!.x - imp[trailAnkleIdx]!.x
    if (Math.abs(signedSpan) > 0.01) {
      const progress = (mhImp.x - imp[trailAnkleIdx]!.x) / signedSpan
      impactWeightOnLeadPct = Number(
        Math.min(100, Math.max(0, progress * 100)).toFixed(1),
      )
    }
  }

  // 9. L-P7-01 (Face-On): Lead arm extension at Follow-Through (Chicken Wing when < 148°)
  const followThroughLeadElbowDeg =
    cameraView === 'face_on'
      ? computeJointAngle(phases.p7_follow_through, leadShoulderIdx, leadElbowIdx, leadWristIdx)
      : null

  // 10. L-P8-04 (Face-On): Incomplete body turn at Finish (P1 -> P8 shoulder yaw)
  const finishShoulderTurnDeg =
    cameraView === 'face_on'
      ? medianOf(
          finishWindow.map((s) =>
            computeRelativeYawDeg(phases.p1_address, s, LEFT_SHOULDER, RIGHT_SHOULDER),
          ),
        )
      : null

  // 11. L-P8-05 (Face-On): Reverse-C backward lean at Finish
  let finishReverseCPct: number | null = null
  if (cameraView === 'face_on' && targetDir !== 0 && torsoLen > 0.03) {
    const msFin = midShoulderOf(fin)
    const mhFin = midHipOf(fin)
    if (msFin && mhFin) {
      const backLean = (((msFin.x - mhFin.x) * -targetDir) / torsoLen) * 100
      finishReverseCPct = Number(backLean.toFixed(1))
    }
  }

  // Finish balance stability (0.3-0.5s window after Finish, or trailing 400ms up to Finish)
  let finishBalanceStableSec: number | null = null
  const balanceSamples =
    postFinishSamples.length >= 2
      ? postFinishSamples
      : fineSamples.filter(
          (s) => s.timestampMs >= phases.p8_finish.timestampMs - 400 && s.timestampMs <= phases.p8_finish.timestampMs,
        )

  if (balanceSamples.length >= 2 && isVisible(fin[leadAnkleIdx])) {
    const refAnkle = balanceSamples[0]!.landmarks2d[leadAnkleIdx] ?? fin[leadAnkleIdx]!
    let stableMs = 0
    for (let i = 1; i < balanceSamples.length; i++) {
      const currAnkle = balanceSamples[i]!.landmarks2d[leadAnkleIdx]
      if (!isVisible(currAnkle)) break
      const drift = Math.hypot(currAnkle!.x - refAnkle.x, currAnkle!.y - refAnkle.y)
      if (drift > 0.05) break
      stableMs = balanceSamples[i]!.timestampMs - balanceSamples[0]!.timestampMs
    }
    finishBalanceStableSec = Number((stableMs / 1000).toFixed(2))
  }

  return {
    spineTiltAddressDeg,
    kneeFlexAddressDeg,
    headPitchAddressDeg,
    neckTurnRelativeDeg,
    headLateralSwayPct,
    headVerticalBobPct,
    headPitchDeltaImpactDeg,
    shoulderTurnTopDeg,
    hipRotationTopDeg,
    xFactorTopDeg,
    spineTiltDeltaImpactDeg,
    leadArmElbowDeg,
    hipLeadOverShoulderImpactDeg,
    leadArmStraightImpactDeg,
    tempoRatio,
    finishWeightOnLeadPct,
    finishBalanceStableSec,
    kinematicSequenceOrder,
    overTheTopShiftPct,
    addressArmReachDeg,
    stanceWidthRatio,
    backswingHipSwayPct,
    trailKneeTopDeg,
    reversePivotPct,
    flyingElbowPct,
    downswingHipSlidePct,
    impactWeightOnLeadPct,
    followThroughLeadElbowDeg,
    finishShoulderTurnDeg,
    finishReverseCPct,
    backswingDurationMs,
    downswingDurationMs,
    videoDurationMs,
  }
}
