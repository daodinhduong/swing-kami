import type { PoseSample, VideoQualityResult } from '../types/pose'

// MediaPipe Pose landmark indices
const NOSE = 0
const LEFT_ANKLE = 27
const RIGHT_ANKLE = 28

/**
 * Validates extracted pose samples against BRD Section 7 quality rules:
 * - Full body (head to feet) visible
 * - Sufficient landmark confidence
 * - Video long enough to contain a swing
 */
export function validatePoseQuality(samples: PoseSample[]): VideoQualityResult {
  const issues: VideoQualityResult['issues'] = []

  if (samples.length < 10) {
    issues.push('video_too_short')
    return { isValid: false, issues }
  }

  let validFullBodyCount = 0
  let totalVisibility = 0

  for (const sample of samples) {
    const lm = sample.landmarks2d
    if (!lm || lm.length < 29) continue

    const noseVis = lm[NOSE]?.visibility ?? 1
    const leftAnkleVis = lm[LEFT_ANKLE]?.visibility ?? 1
    const rightAnkleVis = lm[RIGHT_ANKLE]?.visibility ?? 1
    const feetVis = Math.max(leftAnkleVis, rightAnkleVis)

    totalVisibility += (noseVis + feetVis) / 2
    if (noseVis >= 0.45 && feetVis >= 0.4) {
      validFullBodyCount++
    }
  }

  const avgVis = totalVisibility / samples.length
  const fullBodyRatio = validFullBodyCount / samples.length

  if (avgVis < 0.45) {
    issues.push('low_visibility')
  }
  if (fullBodyRatio < 0.5) {
    issues.push('missing_head_or_feet')
  }

  return {
    isValid: issues.length === 0,
    issues,
  }
}
