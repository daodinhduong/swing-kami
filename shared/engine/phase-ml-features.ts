import type { Landmark2D, PoseSample } from '../types/pose'
import type { Handedness } from '../types/profile'

export const PHASE_ML_FEATURE_DIM = 32

// MediaPipe Pose landmark indices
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

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function getJoint(lm: Landmark2D[], idx: number, fallbackX = 0.5, fallbackY = 0.5): { x: number; y: number } {
  const pt = lm[idx]
  if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
    return { x: pt.x, y: pt.y }
  }
  return { x: fallbackX, y: fallbackY }
}

/**
 * Extracts a [T, 32] Float32 feature matrix (flattened row-major) from MediaPipe PoseSamples.
 * Features are body-relative (normalized by midHip & torsoH), camera-pan-invariant,
 * and handedness-canonicalized (left-handed X coordinates mirrored) so one ONNX model
 * handles both right-handed and left-handed golfers.
 *
 * Layout per frame (32 floats):
 * - [0..19]: 10 canonical joints (lead/trail shoulder, elbow, wrist, hip, knee) relX, relY
 * - [20..27]: velocities (dRelX/dt, dRelY/dt) clamped [-10, 10] for lead_wrist, trail_wrist, lead_elbow, lead_shoulder
 * - [28..31]: [leadArmAngleDeg/180, trailArmAngleDeg/180, spineTiltDeg/90, midWristRelShoulderY]
 */
export function extractPhaseFeatureMatrix(
  samples: PoseSample[],
  handedness: Handedness = 'right',
  aspectRatio = 1,
): Float32Array {
  const T = samples.length
  const out = new Float32Array(T * PHASE_ML_FEATURE_DIM)
  if (T === 0) return out

  const isRight = handedness === 'right'
  const xSign = isRight ? 1 : -1
  // Normalize horizontal coordinates into isotropic 1:1 space (matching 160x160 GolfDB training frames)
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 5 ? aspectRatio : 1

  // Canonical joint indices ordered as:
  // 0: lead_shoulder, 1: trail_shoulder, 2: lead_elbow, 3: trail_elbow,
  // 4: lead_wrist, 5: trail_wrist, 6: lead_hip, 7: trail_hip, 8: lead_knee, 9: trail_knee
  const jointIndices = isRight
    ? [
        LEFT_SHOULDER,
        RIGHT_SHOULDER,
        LEFT_ELBOW,
        RIGHT_ELBOW,
        LEFT_WRIST,
        RIGHT_WRIST,
        LEFT_HIP,
        RIGHT_HIP,
        LEFT_KNEE,
        RIGHT_KNEE,
      ]
    : [
        RIGHT_SHOULDER,
        LEFT_SHOULDER,
        RIGHT_ELBOW,
        LEFT_ELBOW,
        RIGHT_WRIST,
        LEFT_WRIST,
        RIGHT_HIP,
        LEFT_HIP,
        RIGHT_KNEE,
        LEFT_KNEE,
      ]

  const normPositions: Array<Array<{ x: number; y: number }>> = []

  for (let t = 0; t < T; t++) {
    const lm = samples[t]!.landmarks2d
    const ls = getJoint(lm, LEFT_SHOULDER, 0.45, 0.35)
    const rs = getJoint(lm, RIGHT_SHOULDER, 0.55, 0.35)
    const lh = getJoint(lm, LEFT_HIP, 0.46, 0.58)
    const rh = getJoint(lm, RIGHT_HIP, 0.54, 0.58)

    const midShoulderX = (ls.x + rs.x) / 2
    const midShoulderY = (ls.y + rs.y) / 2
    const midHipX = (lh.x + rh.x) / 2
    const midHipY = (lh.y + rh.y) / 2

    const rawTorsoH = Math.hypot((midShoulderX - midHipX) * safeAspect, midShoulderY - midHipY)
    const torsoH = rawTorsoH >= 0.03 ? rawTorsoH : 0.25

    const frameJoints: Array<{ x: number; y: number }> = []
    const baseOffset = t * PHASE_ML_FEATURE_DIM

    for (let j = 0; j < jointIndices.length; j++) {
      const pt = getJoint(lm, jointIndices[j]!, midHipX, midHipY)
      const rx = clamp((((pt.x - midHipX) * safeAspect) / torsoH) * xSign, -4, 4)
      const ry = clamp((pt.y - midHipY) / torsoH, -4, 4)
      frameJoints.push({ x: rx, y: ry })
      out[baseOffset + j * 2] = rx
      out[baseOffset + j * 2 + 1] = ry
    }
    normPositions.push(frameJoints)

    // Biomechanics scalars [28..31]
    const leadShoulder = frameJoints[0]!
    const trailShoulder = frameJoints[1]!
    const leadWrist = frameJoints[4]!
    const trailWrist = frameJoints[5]!

    const leadArmAngleDeg =
      (Math.atan2(Math.abs(leadWrist.x - leadShoulder.x), leadWrist.y - leadShoulder.y) * 180) / Math.PI
    const trailArmAngleDeg =
      (Math.atan2(Math.abs(trailWrist.x - trailShoulder.x), trailWrist.y - trailShoulder.y) * 180) / Math.PI

    const spineDx = Math.abs(midShoulderX - midHipX) * safeAspect
    const spineDy = Math.abs(midHipY - midShoulderY)
    const spineTiltDeg = spineDy > 0.001 ? (Math.atan2(spineDx, spineDy) * 180) / Math.PI : 0

    const midWristY = (leadWrist.y + trailWrist.y) / 2
    const midShoulderRelY = (leadShoulder.y + trailShoulder.y) / 2
    const midWristRelShoulderY = clamp(midWristY - midShoulderRelY, -3, 3)

    out[baseOffset + 28] = leadArmAngleDeg / 180
    out[baseOffset + 29] = trailArmAngleDeg / 180
    out[baseOffset + 30] = spineTiltDeg / 90
    out[baseOffset + 31] = midWristRelShoulderY
  }

  // Compute velocities [20..27] for: lead_wrist(4), trail_wrist(5), lead_elbow(2), lead_shoulder(0)
  const velJointOrder = [4, 5, 2, 0]
  for (let t = 1; t < T; t++) {
    const rawDt = (samples[t]!.timestampMs - samples[t - 1]!.timestampMs) / 1000
    if (rawDt <= 0) continue
    // Guard against tiny inter-frame gaps (< 30ms) amplifying pose jitter into +/-10 velocity spikes
    const dt = Math.max(0.03, rawDt)

    const baseOffset = t * PHASE_ML_FEATURE_DIM
    const curr = normPositions[t]!
    const prev = normPositions[t - 1]!

    for (let k = 0; k < velJointOrder.length; k++) {
      const jIdx = velJointOrder[k]!
      const vx = clamp((curr[jIdx]!.x - prev[jIdx]!.x) / dt, -10, 10)
      const vy = clamp((curr[jIdx]!.y - prev[jIdx]!.y) / dt, -10, 10)
      out[baseOffset + 20 + k * 2] = vx
      out[baseOffset + 20 + k * 2 + 1] = vy
    }
  }

  return out
}
