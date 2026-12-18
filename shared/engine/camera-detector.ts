import type { PoseSample } from '../types/pose'
import type { CameraView, Handedness } from '../types/profile'

const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12
const LEFT_WRIST = 15
const RIGHT_WRIST = 16
const LEFT_HIP = 23
const RIGHT_HIP = 24

export interface CameraDetectionResult {
  view: CameraView
  confidence: number
  isOblique: boolean
  yawDeg: number
}

/**
 * Automatically detects whether the player at P1 (Address) is filmed
 * Face-On (front view) or Down-The-Line (DTL / rear target-line view)
 * using shoulder/hip geometry from MediaPipe Pose landmarks.
 */
export function detectCameraView(addressSample: PoseSample, aspectRatio = 1): CameraDetectionResult {
  const lm = addressSample.landmarks2d
  const world = addressSample.worldLandmarks3d
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 5 ? aspectRatio : 1

  const ls = lm[LEFT_SHOULDER]
  const rs = lm[RIGHT_SHOULDER]
  const lh = lm[LEFT_HIP]
  const rh = lm[RIGHT_HIP]

  let widthRatio = 0.35
  if (ls && rs && lh && rh) {
    const midShoulderY = (ls.y + rs.y) / 2
    const midHipY = (lh.y + rh.y) / 2
    const midShoulderX = (ls.x + rs.x) / 2
    const midHipX = (lh.x + rh.x) / 2
    const torsoHeight = Math.max(
      0.05,
      Math.hypot((midShoulderX - midHipX) * safeAspect, midShoulderY - midHipY),
    )
    const shoulderWidth = Math.abs(rs.x - ls.x) * safeAspect
    widthRatio = shoulderWidth / torsoHeight
  }

  let yawDeg: number
  if (world && world[LEFT_SHOULDER] && world[RIGHT_SHOULDER]) {
    const dx = Math.abs(world[RIGHT_SHOULDER].x - world[LEFT_SHOULDER].x)
    const dz = Math.abs(world[RIGHT_SHOULDER].z - world[LEFT_SHOULDER].z)
    yawDeg = (Math.atan2(dz, dx) * 180) / Math.PI
  } else {
    // Fallback mapping from 2D shoulder foreshortening ratio
    if (widthRatio >= 0.42) yawDeg = 20
    else if (widthRatio <= 0.30) yawDeg = 72
    else yawDeg = 45
  }

  // Cross-check with strong 2D signal when 3D Z is noisy
  if (widthRatio >= 0.46 && yawDeg > 35) {
    yawDeg = Math.min(yawDeg, 30)
  } else if (widthRatio <= 0.24 && yawDeg < 55) {
    yawDeg = Math.max(yawDeg, 62)
  }

  let view: CameraView
  let isOblique = false
  let confidence = 0.85

  if (yawDeg < 35) {
    view = 'face_on'
    confidence = Math.min(0.98, 0.75 + ((35 - yawDeg) / 35) * 0.23)
  } else if (yawDeg > 55) {
    view = 'dtl'
    confidence = Math.min(0.98, 0.75 + ((yawDeg - 55) / 35) * 0.23)
  } else {
    view = yawDeg < 45 ? 'face_on' : 'dtl'
    isOblique = true
    confidence = 0.6
  }

  return {
    view,
    confidence: Number(confidence.toFixed(2)),
    isOblique,
    yawDeg: Number(yawDeg.toFixed(1)),
  }
}

export interface HandednessDetectionResult {
  handedness: Handedness
  confidence: number
}

/**
 * Geometric handedness detector from P1 (Address), P4 (Top), and P8 (Finish) landmarks:
 * - Face-On: compares whether Top wrists sit on the right-shoulder side and Finish on the left-shoulder side.
 * - DTL: compares whether hands at Address extend to the right (+X) or left (-X) of mid-hip.
 */
export function detectHandednessFromPhases(
  p1: PoseSample,
  p4: PoseSample,
  p8: PoseSample,
  cameraView: CameraView,
): HandednessDetectionResult | null {
  if (cameraView === 'face_on') {
    const ls = p1.landmarks2d[LEFT_SHOULDER]
    const rs = p1.landmarks2d[RIGHT_SHOULDER]
    const wTopL = p4.landmarks2d[LEFT_WRIST]
    const wTopR = p4.landmarks2d[RIGHT_WRIST]
    const wFinL = p8.landmarks2d[LEFT_WRIST]
    const wFinR = p8.landmarks2d[RIGHT_WRIST]
    if (!ls || !rs || !wTopL || !wTopR || !wFinL || !wFinR) return null

    const shoulderSpan = Math.abs(rs.x - ls.x)
    if (shoulderSpan < 0.04) return null
    const shoulderSign = Math.sign(rs.x - ls.x) // positive when right_shoulder is at larger X
    const topX = (wTopL.x + wTopR.x) / 2
    const finX = (wFinL.x + wFinR.x) / 2

    // Right-handed Face-On: Top wrists are on right_shoulder side, Finish on left_shoulder side
    const normalizedSwingDir = ((topX - finX) * shoulderSign) / shoulderSpan
    if (Math.abs(normalizedSwingDir) < 0.35) return null

    return {
      handedness: normalizedSwingDir > 0 ? 'right' : 'left',
      confidence: Number(Math.min(0.95, 0.55 + Math.abs(normalizedSwingDir) * 0.25).toFixed(2)),
    }
  }

  // DTL: right-handed golfer filmed from behind faces right (hands in front at +X relative to hips);
  // left-handed golfer filmed from behind faces left (hands at -X relative to hips).
  const lh = p1.landmarks2d[LEFT_HIP]
  const rh = p1.landmarks2d[RIGHT_HIP]
  const lw = p1.landmarks2d[LEFT_WRIST]
  const rw = p1.landmarks2d[RIGHT_WRIST]
  if (!lh || !rh || !lw || !rw) return null

  const midHipX = (lh.x + rh.x) / 2
  const midWristX = (lw.x + rw.x) / 2
  const reachX = midWristX - midHipX
  if (Math.abs(reachX) < 0.03) return null

  return {
    handedness: reachX > 0 ? 'right' : 'left',
    confidence: Number(Math.min(0.9, 0.55 + Math.abs(reachX) * 2.5).toFixed(2)),
  }
}

/**
 * Resolves final golfer handedness by combining physical skeleton geometry,
 * user profile hint, and ONNX dual-orientation confidences.
 * Strong geometric evidence (confidence >= 0.70) takes precedence so portrait
 * framing or OOD ONNX softmax noise never flips a right-handed golfer to left-handed.
 */
export function resolveHandednessCandidate(params: {
  rightConf: number
  leftConf: number
  geo: HandednessDetectionResult | null
  handednessHint?: Handedness
}): Handedness {
  const { rightConf, leftConf, geo, handednessHint } = params
  const hint: Handedness = handednessHint ?? 'right'

  // 1. Strong geometry (>= 0.70) OR geometry agreeing with user profile hint wins
  // unless its corresponding ONNX run completely collapsed
  if (geo && (geo.confidence >= 0.7 || geo.handedness === hint)) {
    const geoConf = geo.handedness === 'right' ? rightConf : leftConf
    const oppConf = geo.handedness === 'right' ? leftConf : rightConf
    const geoCollapsed = geoConf < 0.15 && oppConf > geoConf + 0.25
    if (!geoCollapsed) {
      return geo.handedness
    }
  }

  // 2. Moderate geometry agrees with ONNX margin
  if (geo) {
    const geoConf = geo.handedness === 'right' ? rightConf : leftConf
    const oppConf = geo.handedness === 'right' ? leftConf : rightConf
    if (geoConf >= oppConf - 0.08) {
      return geo.handedness
    }
  }

  // 3. Fallback to profile hint unless opposite ONNX confidence is clearly higher (+0.10)
  const hintConf = hint === 'right' ? rightConf : leftConf
  const altConf = hint === 'right' ? leftConf : rightConf
  if (altConf > hintConf + 0.1) {
    return hint === 'right' ? 'left' : 'right'
  }
  return hint
}
