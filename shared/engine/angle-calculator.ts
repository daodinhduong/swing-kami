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
const LEFT_HEEL = 29
const RIGHT_HEEL = 30

/** Minimum MediaPipe landmark visibility required to trust a joint measurement. */
export const MIN_LANDMARK_VISIBILITY = 0.5

function isVisible(pt: { visibility?: number } | undefined | null, minVis = MIN_LANDMARK_VISIBILITY): boolean {
  if (!pt) return false
  return (pt.visibility ?? 1) >= minVis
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
export function angleBetweenPoints(a: Landmark2D, b: Landmark2D, c: Landmark2D, aspectRatio = 1): number {
  const bax = (a.x - b.x) * aspectRatio
  const bay = a.y - b.y
  const bcx = (c.x - b.x) * aspectRatio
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
  aspectRatio = 1,
  minVis = MIN_LANDMARK_VISIBILITY,
): number | null {
  const w = sample.worldLandmarks3d
  if (w && isVisible(w[aIdx], minVis) && isVisible(w[bIdx], minVis) && isVisible(w[cIdx], minVis)) {
    return angleBetweenPoints3D(w[aIdx]!, w[bIdx]!, w[cIdx]!)
  }

  const lm = sample.landmarks2d
  if (isVisible(lm[aIdx], minVis) && isVisible(lm[bIdx], minVis) && isVisible(lm[cIdx], minVis)) {
    return angleBetweenPoints(lm[aIdx]!, lm[bIdx]!, lm[cIdx]!, aspectRatio)
  }

  return null
}

/**
 * Computes spine tilt angle from vertical (degrees), preferring 3D world landmarks
 * (invariant to oblique camera angles) and falling back to aspect-corrected 2D projection.
 */
function computeSpineTilt(sample: PoseSample, aspectRatio = 1): number | null {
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
  const dx = Math.abs(midShoulder.x - midHip.x) * aspectRatio
  const dy = Math.abs(midHip.y - midShoulder.y)
  if (dy === 0) return null
  return (Math.atan2(dx, dy) * 180) / Math.PI
}

/**
 * Computes relative axial yaw rotation (degrees, 0..180) between Address (P1)
 * and a target phase using 3D world landmarks and 2D width foreshortening.
 * On Face-On views, MediaPipe's monocular 3D Z-depth frequently underestimates
 * torso rotation when the golfer keeps their back turned cleanly to camera, so
 * combining with calibrated 2D foreshortening prevents false 0-score rotation penalties.
 */
function computeRelativeYawDeg(
  addressSample: PoseSample,
  targetSample: PoseSample,
  leftIdx: number,
  rightIdx: number,
  options?: {
    cameraView?: CameraView
    preferMaxWith2D?: boolean
    faceOnScaleFactor?: number
  },
): number | null {
  const addrW = addressSample.worldLandmarks3d
  const targW = targetSample.worldLandmarks3d

  let yaw3D: number | null = null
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
    yaw3D = diffDeg
  }

  const addrL = addressSample.landmarks2d[leftIdx]
  const addrR = addressSample.landmarks2d[rightIdx]
  const targL = targetSample.landmarks2d[leftIdx]
  const targR = targetSample.landmarks2d[rightIdx]
  let yaw2D: number | null = null
  if (isVisible(addrL) && isVisible(addrR) && isVisible(targL) && isVisible(targR)) {
    const addrWidth = Math.abs(addrR!.x - addrL!.x)
    if (addrWidth > 0.005) {
      const targWidth = Math.abs(targR!.x - targL!.x)
      const ratio = Math.max(-1, Math.min(1, targWidth / addrWidth))
      yaw2D = (Math.acos(ratio) * 180) / Math.PI
    }
  }

  if (options?.cameraView === 'face_on' && options.preferMaxWith2D && yaw2D !== null) {
    const scale = options.faceOnScaleFactor ?? 1
    const calibrated2D = scale > 1 ? Math.min(108, yaw2D * scale) : yaw2D
    return yaw3D !== null ? Math.max(yaw3D, calibrated2D) : calibrated2D
  }

  return yaw3D ?? yaw2D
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
  aspectRatio = 1,
): ExtractedSwingMetrics {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 5 ? aspectRatio : 1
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
  const leadHeelIdx = isRightHanded ? LEFT_HEEL : RIGHT_HEEL
  const trailHeelIdx = isRightHanded ? RIGHT_HEEL : LEFT_HEEL

  const addr = phases.p1_address.landmarks2d
  const imp = phases.p6_impact.landmarks2d
  const fin = phases.p8_finish.landmarks2d

  // 3-frame neighborhoods for quasi-static phases (P1, P4, P8) to cancel MediaPipe single-frame jitter
  const addrWindow = getNeighborhoodSamples(phases.p1_address, fineSamples)
  const topWindow = getNeighborhoodSamples(phases.p4_top, fineSamples)
  const finishWindow = getNeighborhoodSamples(phases.p8_finish, fineSamples)

  const spineTiltAddressDeg = medianOf(addrWindow.map((s) => computeSpineTilt(s, safeAspect)))
  const spineTiltImpactDeg = computeSpineTilt(phases.p6_impact, safeAspect)
  const spineTiltDeltaImpactDeg =
    spineTiltAddressDeg !== null && spineTiltImpactDeg !== null
      ? Math.abs(spineTiltImpactDeg - spineTiltAddressDeg)
      : null

  // At Address (P1), both knees flex equally; on DTL the lead leg is often occluded behind
  // the trail leg, so fall back to the camera-facing trail leg when the lead leg is obscured.
  const kneeFlexAddressDeg = medianOf(
    addrWindow.map((s) => {
      const leadAngle = computeJointAngle(s, leadHipIdx, leadKneeIdx, leadAnkleIdx, safeAspect)
      if (leadAngle !== null) return leadAngle
      if (cameraView === 'dtl') {
        return computeJointAngle(s, trailHipIdx, trailKneeIdx, trailAnkleIdx, safeAspect)
      }
      return null
    }),
  )

  // Aspect-corrected torso height reference for normalization & pitch stability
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
      ? Math.hypot((midShoulderAddr.x - midHipAddr.x) * safeAspect, midShoulderAddr.y - midHipAddr.y)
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

  // Camera-shake-compensated head center (midEar, falling back to nose) stability across P3, P4, P6,
  // normalized by standing body height (midAnkle -> head center) in isotropic 1:1 coordinates.
  const getHeadCenter = (lm: Landmark2D[]): Landmark2D | null => {
    if (isVisible(lm[LEFT_EAR]) && isVisible(lm[RIGHT_EAR])) {
      return midpoint(lm[LEFT_EAR]!, lm[RIGHT_EAR]!)
    }
    if (isVisible(lm[NOSE])) return lm[NOSE]!
    return null
  }

  const anchorAddr = getGroundAnchor(addr)
  const headAddr = getHeadCenter(addr)
  const bodyHeight =
    anchorAddr && headAddr && Math.abs(anchorAddr.y - headAddr.y) >= 0.15
      ? Math.abs(anchorAddr.y - headAddr.y)
      : torsoLen * 3.0

  let headLateralSwayPct: number | null = null
  let headVerticalBobPct: number | null = null
  let headSwayPhase: SwingPhase | null = null
  let worstHeadMove = -1

  if (bodyHeight > 0 && headAddr && anchorAddr) {
    const relAddrX = headAddr.x - anchorAddr.x
    const relAddrY = headAddr.y - anchorAddr.y

    const checkEntries: Array<{ phase: SwingPhase; sample: PoseSample }> = [
      { phase: 'p3_backswing', sample: phases.p3_backswing },
      { phase: 'p4_top', sample: phases.p4_top },
      { phase: 'p6_impact', sample: phases.p6_impact },
    ]

    for (const { phase: pKey, sample: checkSample } of checkEntries) {
      const lmCheck = checkSample.landmarks2d
      const headCheck = getHeadCenter(lmCheck)
      const anchorCheck = getGroundAnchor(lmCheck)
      if (!headCheck || !anchorCheck) continue

      const relX = headCheck.x - anchorCheck.x
      const relY = headCheck.y - anchorCheck.y
      const bob = (Math.abs(relY - relAddrY) / bodyHeight) * 100
      headVerticalBobPct = headVerticalBobPct === null ? bob : Math.max(headVerticalBobPct, bob)

      let phaseMove = bob
      if (cameraView === 'face_on') {
        const sway = ((Math.abs(relX - relAddrX) * safeAspect) / bodyHeight) * 100
        headLateralSwayPct = headLateralSwayPct === null ? sway : Math.max(headLateralSwayPct, sway)
        phaseMove = Math.max(phaseMove, sway)
      }

      if (phaseMove > worstHeadMove) {
        worstHeadMove = phaseMove
        headSwayPhase = pKey
      }
    }
  }

  // Relative yaw rotation (P1 Address -> P4 Top, median over 3-frame Top neighborhood)
  // On Face-On, calibrate 2D shoulder foreshortening against GolfDB 566-pro median (60.2° * 1.45 ≈ 87.3°)
  const shoulderTurnTopDeg = medianOf(
    topWindow.map((s) =>
      computeRelativeYawDeg(phases.p1_address, s, LEFT_SHOULDER, RIGHT_SHOULDER, {
        cameraView,
        preferMaxWith2D: true,
        faceOnScaleFactor: 1.45,
      }),
    ),
  )
  const hipRotationTopDeg = medianOf(
    topWindow.map((s) =>
      computeRelativeYawDeg(phases.p1_address, s, LEFT_HIP, RIGHT_HIP, {
        cameraView,
        preferMaxWith2D: true,
        faceOnScaleFactor: 1,
      }),
    ),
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
  // require stricter visibility (>= 0.70) at P4 Top where the lead wrist is often occluded behind the head,
  // and take the median across P2/P3/P4 so a single foreshortened frame cannot zero out a straight lead arm.
  const leadArmTopDeg = medianOf(
    topWindow.map((s) => computeJointAngle(s, leadShoulderIdx, leadElbowIdx, leadWristIdx, safeAspect, 0.7)),
  )
  const leadArmP2Deg = computeJointAngle(phases.p2_takeaway, leadShoulderIdx, leadElbowIdx, leadWristIdx, safeAspect)
  const leadArmP3Deg = computeJointAngle(phases.p3_backswing, leadShoulderIdx, leadElbowIdx, leadWristIdx, safeAspect)
  const leadArmElbowDeg = medianOf([leadArmP2Deg, leadArmP3Deg, leadArmTopDeg])

  const leadArmStraightImpactDeg = computeJointAngle(
    phases.p6_impact,
    leadShoulderIdx,
    leadElbowIdx,
    leadWristIdx,
    safeAspect,
  )

  // Signed relative yaw separation at Impact (P1 -> P6): positive = hips leading shoulders
  const shoulderImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p6_impact, LEFT_SHOULDER, RIGHT_SHOULDER)
  const hipImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p6_impact, LEFT_HIP, RIGHT_HIP)
  const hipLeadOverShoulderImpactDeg =
    hipImpactDeg !== null && shoulderImpactDeg !== null
      ? Number((hipImpactDeg - shoulderImpactDeg).toFixed(2))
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
  // Guard against false 95-100% finish scores when the player drops the club or steps/walks out of stance.
  const addrAnkleSpan =
    isVisible(addr[LEFT_ANKLE]) && isVisible(addr[RIGHT_ANKLE])
      ? Math.abs(addr[LEFT_ANKLE]!.x - addr[RIGHT_ANKLE]!.x)
      : 0
  const finAnkleSpan =
    isVisible(fin[LEFT_ANKLE]) && isVisible(fin[RIGHT_ANKLE])
      ? Math.abs(fin[LEFT_ANKLE]!.x - fin[RIGHT_ANKLE]!.x)
      : 0
  const finishAnkleCollapsed =
    cameraView === 'face_on' && addrAnkleSpan > 0.05 && finAnkleSpan > 0 && finAnkleSpan < addrAnkleSpan * 0.45

  const finMidWrist = getMidWrist(phases.p8_finish)
  const finMidHipForGuard =
    isVisible(fin[LEFT_HIP]) && isVisible(fin[RIGHT_HIP]) ? midpoint(fin[LEFT_HIP]!, fin[RIGHT_HIP]!) : null
  const finishHandsDropped =
    finMidWrist !== null && finMidHipForGuard !== null && finMidWrist.y > finMidHipForGuard.y + torsoLen * 0.15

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

  let finishWeightOnLeadPct = medianOf(finishWindow.map((s) => computeFinishWeightPct(s.landmarks2d)))
  if (finishWeightOnLeadPct !== null) {
    if (finishAnkleCollapsed && finishHandsDropped) {
      finishWeightOnLeadPct = 0
    } else if (finishAnkleCollapsed || finishHandsDropped) {
      finishWeightOnLeadPct = Math.min(finishWeightOnLeadPct, 45)
    }
  }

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
        const shift = ((wP5.x - wP3.x) * ballDir * safeAspect) / torsoLen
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
        const dxTowardBall = (wAddr.x - midShoulderAddr.x) * ballDir * safeAspect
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
      // Shift away from target (-targetDir) in aspect-corrected coordinates
      const sway = (((relX - relHipAddrX) * -targetDir * safeAspect) / torsoLen) * 100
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
    const kP3 = computeJointAngle(phases.p3_backswing, trailHipIdx, trailKneeIdx, trailAnkleIdx, safeAspect)
    const kP4 = medianOf(
      topWindow.map((s) => computeJointAngle(s, trailHipIdx, trailKneeIdx, trailAnkleIdx, safeAspect)),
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
      const addrLean = (midShoulderAddr.x - midHipAddr.x) * targetDir * safeAspect
      const topLean = (msTop.x - mhTop.x) * targetDir * safeAspect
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
      const slide = (((mh.x - leadAnk!.x) * targetDir * safeAspect) / torsoLen) * 100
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
      ? computeJointAngle(phases.p7_follow_through, leadShoulderIdx, leadElbowIdx, leadWristIdx, safeAspect)
      : null

  // 10. L-P8-04 (Face-On): Incomplete body turn at Finish (P1 -> P8 shoulder yaw)
  const finishShoulderTurnDeg =
    cameraView === 'face_on'
      ? medianOf(
          finishWindow.map((s) =>
            computeRelativeYawDeg(phases.p1_address, s, LEFT_SHOULDER, RIGHT_SHOULDER, {
              cameraView,
              preferMaxWith2D: true,
              faceOnScaleFactor: 1.45,
            }),
          ),
        )
      : null

  // 11. L-P8-05 (Face-On): Reverse-C backward lean at Finish
  let finishReverseCPct: number | null = null
  if (cameraView === 'face_on' && targetDir !== 0 && torsoLen > 0.03) {
    const msFin = midShoulderOf(fin)
    const mhFin = midHipOf(fin)
    if (msFin && mhFin) {
      const backLean = (((msFin.x - mhFin.x) * -targetDir * safeAspect) / torsoLen) * 100
      finishReverseCPct = Number(backLean.toFixed(1))
    }
  }

  // 12. Footwork (MediaPipe HEEL 29/30): lead heel lifting off ground during P3/P4 backswing
  // and trail heel releasing onto toe at P8 Finish (% of standing bodyHeight)
  let leadHeelLiftPct: number | null = null
  if (bodyHeight > 0 && isVisible(addr[leadHeelIdx]) && isVisible(addr[trailHeelIdx])) {
    const addrDeltaY = addr[trailHeelIdx]!.y - addr[leadHeelIdx]!.y
    for (const s of [phases.p3_backswing, phases.p4_top]) {
      const lm = s.landmarks2d
      if (!isVisible(lm[leadHeelIdx]) || !isVisible(lm[trailHeelIdx])) continue
      // Y increases downward: lead heel rising relative to planted trail heel increases (trail.y - lead.y)
      const lift = ((lm[trailHeelIdx]!.y - lm[leadHeelIdx]!.y - addrDeltaY) / bodyHeight) * 100
      leadHeelLiftPct = leadHeelLiftPct === null ? lift : Math.max(leadHeelLiftPct, lift)
    }
    if (leadHeelLiftPct !== null) {
      leadHeelLiftPct = Number(Math.max(0, leadHeelLiftPct).toFixed(1))
    }
  }

  let trailHeelFinishLiftPct: number | null = null
  if (
    bodyHeight > 0 &&
    isVisible(addr[leadHeelIdx]) &&
    isVisible(addr[trailHeelIdx]) &&
    isVisible(fin[leadHeelIdx]) &&
    isVisible(fin[trailHeelIdx])
  ) {
    const addrDeltaY = addr[leadHeelIdx]!.y - addr[trailHeelIdx]!.y
    const lift = ((fin[leadHeelIdx]!.y - fin[trailHeelIdx]!.y - addrDeltaY) / bodyHeight) * 100
    trailHeelFinishLiftPct = Number(Math.max(0, lift).toFixed(1))
  }

  // Finish balance stability: use postFinishSamples if it spans >= 500ms, otherwise expand
  // backward up to 600ms before P8 Finish so clips ending right after Finish aren't artificially capped at 0.4s
  let finishBalanceStableSec: number | null = null
  const postFinishSpanMs =
    postFinishSamples.length >= 2
      ? postFinishSamples[postFinishSamples.length - 1]!.timestampMs - postFinishSamples[0]!.timestampMs
      : 0

  const balanceSamples =
    postFinishSpanMs >= 500
      ? postFinishSamples
      : fineSamples.filter(
          (s) =>
            s.timestampMs >= phases.p8_finish.timestampMs - 600 &&
            s.timestampMs <= phases.p8_finish.timestampMs + 600,
        )

  if (balanceSamples.length >= 2 && isVisible(fin[leadAnkleIdx])) {
    const refAnkle = balanceSamples[0]!.landmarks2d[leadAnkleIdx] ?? fin[leadAnkleIdx]!
    let stableMs = 0
    for (let i = 1; i < balanceSamples.length; i++) {
      const currAnkle = balanceSamples[i]!.landmarks2d[leadAnkleIdx]
      if (!isVisible(currAnkle)) break
      const drift = Math.hypot((currAnkle!.x - refAnkle.x) * safeAspect, currAnkle!.y - refAnkle.y)
      if (drift > 0.05) break
      stableMs = balanceSamples[i]!.timestampMs - balanceSamples[0]!.timestampMs
    }
    finishBalanceStableSec = Number((stableMs / 1000).toFixed(2))
  }
  // If the golfer stepped/walked out of their stance at P8, balance was not held in Finish
  if (finishAnkleCollapsed && finishBalanceStableSec !== null) {
    finishBalanceStableSec = Math.min(finishBalanceStableSec, 0.15)
  }

  return {
    spineTiltAddressDeg,
    kneeFlexAddressDeg,
    headPitchAddressDeg,
    neckTurnRelativeDeg,
    headLateralSwayPct,
    headVerticalBobPct,
    headSwayPhase,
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
    leadHeelLiftPct,
    trailHeelFinishLiftPct,
    backswingDurationMs,
    downswingDurationMs,
    videoDurationMs,
  }
}
