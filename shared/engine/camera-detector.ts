import type { PoseSample } from '../types/pose'
import type { CameraView } from '../types/profile'

const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12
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
export function detectCameraView(addressSample: PoseSample): CameraDetectionResult {
  const lm = addressSample.landmarks2d
  const world = addressSample.worldLandmarks3d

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
    const torsoHeight = Math.max(0.05, Math.hypot(midShoulderX - midHipX, midShoulderY - midHipY))
    const shoulderWidth = Math.abs(rs.x - ls.x)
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
