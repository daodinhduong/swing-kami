import type { ExtractedSwingMetrics, Landmark2D, PoseSample, SwingPhase } from '../types/pose'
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

function midpoint(a: Landmark2D, b: Landmark2D): Landmark2D {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function getMidWrist(sample: PoseSample): Landmark2D | null {
  const l = sample.landmarks2d[LEFT_WRIST]
  const r = sample.landmarks2d[RIGHT_WRIST]
  if (!l || !r) return null
  return midpoint(l, r)
}

/**
 * Angle at vertex B formed by points A - B - C (degrees, 0..180)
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
 * Computes forward spine tilt angle from vertical (degrees)
 */
function computeSpineTilt(sample: PoseSample): number | null {
  const lm = sample.landmarks2d
  if (!lm[LEFT_SHOULDER] || !lm[RIGHT_SHOULDER] || !lm[LEFT_HIP] || !lm[RIGHT_HIP]) return null
  const midShoulder = midpoint(lm[LEFT_SHOULDER], lm[RIGHT_SHOULDER])
  const midHip = midpoint(lm[LEFT_HIP], lm[RIGHT_HIP])
  const dx = Math.abs(midShoulder.x - midHip.x)
  const dy = Math.abs(midHip.y - midShoulder.y)
  if (dy === 0) return null
  return (Math.atan2(dx, dy) * 180) / Math.PI
}

/**
 * Computes relative axial yaw rotation (degrees, 0..180) between Address (P1)
 * and a target phase using 3D world landmarks when available, falling back to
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

  if (addrW?.[leftIdx] && addrW?.[rightIdx] && targW?.[leftIdx] && targW?.[rightIdx]) {
    const yawAddr = Math.atan2(addrW[rightIdx].z - addrW[leftIdx].z, addrW[rightIdx].x - addrW[leftIdx].x)
    const yawTarg = Math.atan2(targW[rightIdx].z - targW[leftIdx].z, targW[rightIdx].x - targW[leftIdx].x)
    let diffDeg = Math.abs(((yawTarg - yawAddr) * 180) / Math.PI)
    if (diffDeg > 180) diffDeg = 360 - diffDeg
    return diffDeg
  }

  const addrL = addressSample.landmarks2d[leftIdx]
  const addrR = addressSample.landmarks2d[rightIdx]
  const targL = targetSample.landmarks2d[leftIdx]
  const targR = targetSample.landmarks2d[rightIdx]
  if (!addrL || !addrR || !targL || !targR) return null

  const addrWidth = Math.abs(addrR.x - addrL.x)
  if (addrWidth <= 0.005) return null
  const targWidth = Math.abs(targR.x - targL.x)
  const ratio = Math.max(-1, Math.min(1, targWidth / addrWidth))
  return (Math.acos(ratio) * 180) / Math.PI
}

/**
 * Returns anchor point for camera-shake compensation (midAnkle, falling back to midHip).
 */
function getGroundAnchor(lm: Landmark2D[]): Landmark2D | null {
  if (lm[LEFT_ANKLE] && lm[RIGHT_ANKLE]) {
    return midpoint(lm[LEFT_ANKLE], lm[RIGHT_ANKLE])
  }
  if (lm[LEFT_HIP] && lm[RIGHT_HIP]) {
    return midpoint(lm[LEFT_HIP], lm[RIGHT_HIP])
  }
  return null
}

/**
 * Extracts quantitative biomechanics metrics from the 8 detected phases (P1-P8),
 * using view-aware formulas and camera-shake compensation.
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
  const leadElbowIdx = isRightHanded ? LEFT_ELBOW : RIGHT_ELBOW
  const leadWristIdx = isRightHanded ? LEFT_WRIST : RIGHT_WRIST
  const leadHipIdx = isRightHanded ? LEFT_HIP : RIGHT_HIP
  const leadKneeIdx = isRightHanded ? LEFT_KNEE : RIGHT_KNEE
  const leadAnkleIdx = isRightHanded ? LEFT_ANKLE : RIGHT_ANKLE
  const trailAnkleIdx = isRightHanded ? RIGHT_ANKLE : LEFT_ANKLE

  const addr = phases.p1_address.landmarks2d
  const top = phases.p4_top.landmarks2d
  const imp = phases.p7_impact.landmarks2d
  const fin = phases.p8_finish.landmarks2d

  const spineTiltAddressDeg = computeSpineTilt(phases.p1_address)
  const spineTiltImpactDeg = computeSpineTilt(phases.p7_impact)
  const spineTiltDeltaImpactDeg =
    spineTiltAddressDeg !== null && spineTiltImpactDeg !== null
      ? Math.abs(spineTiltImpactDeg - spineTiltAddressDeg)
      : null

  const kneeFlexAddressDeg =
    addr[leadHipIdx] && addr[leadKneeIdx] && addr[leadAnkleIdx]
      ? angleBetweenPoints(addr[leadHipIdx], addr[leadKneeIdx], addr[leadAnkleIdx])
      : null

  // Torso height reference for normalization & pitch stability
  const midShoulderAddr = addr[LEFT_SHOULDER] && addr[RIGHT_SHOULDER] ? midpoint(addr[LEFT_SHOULDER], addr[RIGHT_SHOULDER]) : null
  const midHipAddr = addr[LEFT_HIP] && addr[RIGHT_HIP] ? midpoint(addr[LEFT_HIP], addr[RIGHT_HIP]) : null
  const torsoLen = midShoulderAddr && midHipAddr ? Math.hypot(midShoulderAddr.x - midHipAddr.x, midShoulderAddr.y - midHipAddr.y) : 0.25

  // Stable Head Pitch (no division-by-zero blowup when head rotates horizontally)
  const computeHeadPitch = (lm: Landmark2D[]) => {
    if (!lm[NOSE] || !lm[LEFT_EAR] || !lm[RIGHT_EAR]) return null
    const midEar = midpoint(lm[LEFT_EAR], lm[RIGHT_EAR])
    const deg = (Math.atan2(lm[NOSE].y - midEar.y, Math.max(0.04, torsoLen * 0.35)) * 180) / Math.PI
    return Math.max(0, Math.min(65, deg))
  }

  const headPitchAddressDeg = computeHeadPitch(addr)
  const headPitchImpactDeg = computeHeadPitch(imp)
  const headPitchDeltaImpactDeg =
    headPitchAddressDeg !== null && headPitchImpactDeg !== null
      ? Math.abs(headPitchImpactDeg - headPitchAddressDeg)
      : null

  // Camera-shake-compensated head stability relative to ground anchor (midAnkle)
  const anchorAddr = getGroundAnchor(addr)
  const anchorImp = getGroundAnchor(imp)

  let headLateralSwayPct: number | null = null
  let headVerticalBobPct: number | null = null

  if (torsoLen > 0 && addr[NOSE] && imp[NOSE] && anchorAddr && anchorImp) {
    const relAddrX = addr[NOSE].x - anchorAddr.x
    const relAddrY = addr[NOSE].y - anchorAddr.y
    const relImpX = imp[NOSE].x - anchorImp.x
    const relImpY = imp[NOSE].y - anchorImp.y

    headVerticalBobPct = (Math.abs(relImpY - relAddrY) / torsoLen) * 100
    // On DTL, screen X is forward/back (not lateral sway toward/away from target)
    headLateralSwayPct =
      cameraView === 'face_on'
        ? (Math.abs(relImpX - relAddrX) / torsoLen) * 100
        : null
  }

  // Relative yaw rotation (P1 Address -> P4 Top)
  const shoulderTurnTopDeg = computeRelativeYawDeg(phases.p1_address, phases.p4_top, LEFT_SHOULDER, RIGHT_SHOULDER)
  const hipRotationTopDeg = computeRelativeYawDeg(phases.p1_address, phases.p4_top, LEFT_HIP, RIGHT_HIP)
  const headTurnTopDeg = computeRelativeYawDeg(phases.p1_address, phases.p4_top, LEFT_EAR, RIGHT_EAR)

  const neckTurnRelativeDeg =
    shoulderTurnTopDeg !== null && headTurnTopDeg !== null
      ? Math.abs(shoulderTurnTopDeg - headTurnTopDeg)
      : null

  const xFactorTopDeg =
    shoulderTurnTopDeg !== null && hipRotationTopDeg !== null
      ? Math.max(0, shoulderTurnTopDeg - hipRotationTopDeg)
      : null

  const leadArmElbowDeg =
    top[leadShoulderIdx] && top[leadElbowIdx] && top[leadWristIdx]
      ? angleBetweenPoints(top[leadShoulderIdx], top[leadElbowIdx], top[leadWristIdx])
      : null

  const leadArmStraightImpactDeg =
    imp[leadShoulderIdx] && imp[leadElbowIdx] && imp[leadWristIdx]
      ? angleBetweenPoints(imp[leadShoulderIdx], imp[leadElbowIdx], imp[leadWristIdx])
      : null

  // Relative yaw separation at Impact (P1 -> P7)
  const shoulderImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p7_impact, LEFT_SHOULDER, RIGHT_SHOULDER)
  const hipImpactDeg = computeRelativeYawDeg(phases.p1_address, phases.p7_impact, LEFT_HIP, RIGHT_HIP)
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
  const downswingDurationMs = Math.max(100, phases.p7_impact.timestampMs - phases.p4_top.timestampMs)
  const tempoRatio = Number((backswingDurationMs / downswingDurationMs).toFixed(2))

  // Finish weight shift proxy (Face-On): pelvis X relative to lead vs trail ankle
  let finishWeightOnLeadPct: number | null = null
  if (fin[LEFT_HIP] && fin[RIGHT_HIP] && fin[leadAnkleIdx] && fin[trailAnkleIdx]) {
    const midHipFin = midpoint(fin[LEFT_HIP], fin[RIGHT_HIP])
    const stanceSpan = Math.abs(fin[leadAnkleIdx].x - fin[trailAnkleIdx].x)
    if (stanceSpan > 0.01) {
      const distFromTrail = Math.abs(midHipFin.x - fin[trailAnkleIdx].x)
      finishWeightOnLeadPct = Math.min(100, Math.max(0, (distFromTrail / stanceSpan) * 100))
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

  if (balanceSamples.length >= 2 && fin[leadAnkleIdx]) {
    const refAnkle = balanceSamples[0]!.landmarks2d[leadAnkleIdx] ?? fin[leadAnkleIdx]
    let stableMs = 0
    for (let i = 1; i < balanceSamples.length; i++) {
      const currAnkle = balanceSamples[i]!.landmarks2d[leadAnkleIdx]
      if (!currAnkle) break
      const drift = Math.hypot(currAnkle.x - refAnkle.x, currAnkle.y - refAnkle.y)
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
    backswingDurationMs,
    downswingDurationMs,
    videoDurationMs,
  }
}
