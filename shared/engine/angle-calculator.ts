import type { ExtractedSwingMetrics, Landmark2D, PoseSample, SwingPhase } from '../types/pose'
import type { Handedness } from '../types/profile'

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
 * Computes horizontal rotation proxy (degrees) using 3D world landmarks when available,
 * falling back to 2D width foreshortening.
 */
function computeAxialRotationDeg(
  sample: PoseSample,
  leftIdx: number,
  rightIdx: number,
  addressWidth2d: number,
): number | null {
  const world = sample.worldLandmarks3d
  if (world && world[leftIdx] && world[rightIdx]) {
    const dx = world[rightIdx].x - world[leftIdx].x
    const dz = world[rightIdx].z - world[leftIdx].z
    return Math.abs((Math.atan2(dz, dx) * 180) / Math.PI)
  }
  const l = sample.landmarks2d[leftIdx]
  const r = sample.landmarks2d[rightIdx]
  if (!l || !r || addressWidth2d <= 0) return null
  const ratio = Math.max(-1, Math.min(1, Math.abs(r.x - l.x) / addressWidth2d))
  return (Math.acos(ratio) * 180) / Math.PI
}

/**
 * Extracts quantitative biomechanics metrics from the 8 detected phases (P1-P8).
 */
export function extractMetricsFromPhases(
  phases: Record<SwingPhase, PoseSample>,
  handedness: Handedness,
  videoDurationMs: number,
  postFinishSamples: PoseSample[] = [],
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

  // Head pitch from ear-to-nose vector
  const computeHeadPitch = (lm: Landmark2D[]) => {
    if (!lm[NOSE] || !lm[LEFT_EAR] || !lm[RIGHT_EAR]) return null
    const midEar = midpoint(lm[LEFT_EAR], lm[RIGHT_EAR])
    return (Math.atan2(lm[NOSE].y - midEar.y, Math.abs(lm[NOSE].x - midEar.x) + 0.001) * 180) / Math.PI
  }

  const headPitchAddressDeg = computeHeadPitch(addr)
  const headPitchImpactDeg = computeHeadPitch(imp)
  const headPitchDeltaImpactDeg =
    headPitchAddressDeg !== null && headPitchImpactDeg !== null
      ? Math.abs(headPitchImpactDeg - headPitchAddressDeg)
      : null

  // Torso height reference for head stability percentages
  const midShoulderAddr = addr[LEFT_SHOULDER] && addr[RIGHT_SHOULDER] ? midpoint(addr[LEFT_SHOULDER], addr[RIGHT_SHOULDER]) : null
  const midHipAddr = addr[LEFT_HIP] && addr[RIGHT_HIP] ? midpoint(addr[LEFT_HIP], addr[RIGHT_HIP]) : null
  const torsoLen = midShoulderAddr && midHipAddr ? Math.hypot(midShoulderAddr.x - midHipAddr.x, midShoulderAddr.y - midHipAddr.y) : 0

  const headLateralSwayPct =
    torsoLen > 0 && addr[NOSE] && imp[NOSE]
      ? (Math.abs(imp[NOSE].x - addr[NOSE].x) / torsoLen) * 100
      : null

  const headVerticalBobPct =
    torsoLen > 0 && addr[NOSE] && imp[NOSE]
      ? (Math.abs(imp[NOSE].y - addr[NOSE].y) / torsoLen) * 100
      : null

  const addrShoulderW = addr[LEFT_SHOULDER] && addr[RIGHT_SHOULDER] ? Math.abs(addr[RIGHT_SHOULDER].x - addr[LEFT_SHOULDER].x) : 0
  const addrHipW = addr[LEFT_HIP] && addr[RIGHT_HIP] ? Math.abs(addr[RIGHT_HIP].x - addr[LEFT_HIP].x) : 0
  const addrHeadW = addr[LEFT_EAR] && addr[RIGHT_EAR] ? Math.abs(addr[RIGHT_EAR].x - addr[LEFT_EAR].x) : 0

  const shoulderTurnTopDeg = computeAxialRotationDeg(phases.p4_top, LEFT_SHOULDER, RIGHT_SHOULDER, addrShoulderW)
  const hipRotationTopDeg = computeAxialRotationDeg(phases.p4_top, LEFT_HIP, RIGHT_HIP, addrHipW)
  const headTurnTopDeg = computeAxialRotationDeg(phases.p4_top, LEFT_EAR, RIGHT_EAR, addrHeadW)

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

  const shoulderImpactDeg = computeAxialRotationDeg(phases.p7_impact, LEFT_SHOULDER, RIGHT_SHOULDER, addrShoulderW)
  const hipImpactDeg = computeAxialRotationDeg(phases.p7_impact, LEFT_HIP, RIGHT_HIP, addrHipW)
  const hipLeadOverShoulderImpactDeg =
    hipImpactDeg !== null && shoulderImpactDeg !== null
      ? Math.abs(hipImpactDeg - shoulderImpactDeg)
      : null

  const backswingDurationMs = Math.max(1, phases.p4_top.timestampMs - phases.p1_address.timestampMs)
  const downswingDurationMs = Math.max(1, phases.p7_impact.timestampMs - phases.p4_top.timestampMs)
  const tempoRatio = Number((backswingDurationMs / downswingDurationMs).toFixed(2))

  // Finish weight shift proxy: pelvis X relative to lead vs trail ankle
  let finishWeightOnLeadPct: number | null = null
  if (fin[LEFT_HIP] && fin[RIGHT_HIP] && fin[leadAnkleIdx] && fin[trailAnkleIdx]) {
    const midHipFin = midpoint(fin[LEFT_HIP], fin[RIGHT_HIP])
    const stanceSpan = Math.abs(fin[leadAnkleIdx].x - fin[trailAnkleIdx].x)
    if (stanceSpan > 0.01) {
      const distFromTrail = Math.abs(midHipFin.x - fin[trailAnkleIdx].x)
      finishWeightOnLeadPct = Math.min(100, Math.max(0, (distFromTrail / stanceSpan) * 100))
    }
  }

  // Finish balance stability (0.3-0.5s window after Finish)
  let finishBalanceStableSec: number | null = 0.4
  if (postFinishSamples.length >= 2 && fin[leadAnkleIdx]) {
    const refAnkle = fin[leadAnkleIdx]
    let stableMs = 0
    for (let i = 1; i < postFinishSamples.length; i++) {
      const currAnkle = postFinishSamples[i]!.landmarks2d[leadAnkleIdx]
      if (!currAnkle) break
      const drift = Math.hypot(currAnkle.x - refAnkle.x, currAnkle.y - refAnkle.y)
      if (drift > 0.04) break
      stableMs = postFinishSamples[i]!.timestampMs - phases.p8_finish.timestampMs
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
