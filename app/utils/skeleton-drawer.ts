import type { Landmark2D, SwingPhase } from '../../shared/types/pose'

// MediaPipe Pose connections focused on golf biomechanics
const SKELETON_EDGES: Array<[number, number]> = [
  [11, 12], // Shoulders
  [23, 24], // Hips
  [11, 23], // Left torso
  [12, 24], // Right torso
  [11, 13], // Left upper arm
  [13, 15], // Left forearm
  [12, 14], // Right upper arm
  [14, 16], // Right forearm
  [23, 25], // Left thigh
  [25, 27], // Left shin
  [24, 26], // Right thigh
  [26, 28], // Right shin
]

const KEY_JOINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]

const PHASE_BADGE: Record<SwingPhase, string> = {
  p1_address: 'P1 ADDRESS',
  p2_takeaway: 'P2 TAKEAWAY',
  p3_backswing: 'P3 BACKSWING',
  p4_top: 'P4 TOP OF SWING',
  p5_downswing: 'P5 DOWNSWING',
  p6_impact: 'P6 IMPACT',
  p7_follow_through: 'P7 FOLLOW THROUGH',
  p8_finish: 'P8 FINISH',
}

/**
 * Draws the video frame + golf skeleton overlay + spine axis onto an offscreen canvas
 * and returns a compressed WebP (or JPEG fallback) DataURL (~50-80KB).
 */
export function renderPhaseOverlayDataUrl(
  video: HTMLVideoElement,
  landmarks: Landmark2D[],
  phase: SwingPhase,
  maxSide = 640,
): string {
  const vw = video.videoWidth || 640
  const vh = video.videoHeight || 854
  const scale = Math.min(1, maxSide / Math.max(vw, vh))
  const w = Math.round(vw * scale)
  const h = Math.round(vh * scale)
  const minDim = Math.min(w, h)

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!

  // 1. Draw base video frame
  ctx.drawImage(video, 0, 0, w, h)

  // 2. Draw skeleton edges
  if (landmarks.length >= 29) {
    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(2, Math.round(minDim / 150))
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.92)' // Emerald

    for (const [aIdx, bIdx] of SKELETON_EDGES) {
      const a = landmarks[aIdx]
      const b = landmarks[bIdx]
      if (!a || !b) continue
      if ((a.visibility ?? 1) < 0.3 || (b.visibility ?? 1) < 0.3) continue
      ctx.beginPath()
      ctx.moveTo(a.x * w, a.y * h)
      ctx.lineTo(b.x * w, b.y * h)
      ctx.stroke()
    }

    // 3. Draw Spine Axis line (mid-hip -> mid-shoulder) in amber
    const ls = landmarks[11]
    const rs = landmarks[12]
    const lh = landmarks[23]
    const rh = landmarks[24]
    if (ls && rs && lh && rh) {
      ctx.save()
      ctx.setLineDash([6, 4])
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)'
      ctx.lineWidth = Math.max(2, Math.round(minDim / 170))
      ctx.beginPath()
      ctx.moveTo(((lh.x + rh.x) / 2) * w, ((lh.y + rh.y) / 2) * h)
      ctx.lineTo(((ls.x + rs.x) / 2) * w, ((ls.y + rs.y) / 2) * h)
      ctx.stroke()
      ctx.restore()
    }

    // 4. Draw joints
    const radius = Math.max(3, Math.round(minDim / 100))
    for (const idx of KEY_JOINTS) {
      const pt = landmarks[idx]
      if (!pt || (pt.visibility ?? 1) < 0.3) continue
      ctx.beginPath()
      ctx.arc(pt.x * w, pt.y * h, radius, 0, Math.PI * 2)
      ctx.fillStyle = idx === 0 ? '#f59e0b' : '#ffffff'
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#059669'
      ctx.stroke()
    }
  }

  // 5. Phase badge in top-left corner
  const badgeText = PHASE_BADGE[phase]
  ctx.font = `bold ${Math.max(11, Math.round(minDim / 28))}px sans-serif`
  const padX = 10
  const textW = ctx.measureText(badgeText).width
  ctx.fillStyle = 'rgba(2, 6, 23, 0.78)'
  ctx.fillRect(10, 10, textW + padX * 2, 26)
  ctx.fillStyle = '#34d399'
  ctx.fillText(badgeText, 10 + padX, 27)

  const webp = canvas.toDataURL('image/webp', 0.8)
  if (webp.startsWith('data:image/webp')) {
    return webp
  }
  return canvas.toDataURL('image/jpeg', 0.82)
}

export function extractNamedLandmarks(landmarks: Landmark2D[]): Record<string, Landmark2D> {
  const names: Record<number, string> = {
    0: 'nose',
    7: 'left_ear',
    8: 'right_ear',
    11: 'left_shoulder',
    12: 'right_shoulder',
    13: 'left_elbow',
    14: 'right_elbow',
    15: 'left_wrist',
    16: 'right_wrist',
    23: 'left_hip',
    24: 'right_hip',
    25: 'left_knee',
    26: 'right_knee',
    27: 'left_ankle',
    28: 'right_ankle',
  }
  const out: Record<string, Landmark2D> = {}
  for (const [idxStr, key] of Object.entries(names)) {
    const pt = landmarks[Number(idxStr)]
    if (pt) {
      out[key] = {
        x: Number(pt.x.toFixed(4)),
        y: Number(pt.y.toFixed(4)),
        visibility: pt.visibility != null ? Number(pt.visibility.toFixed(3)) : undefined,
      }
    }
  }
  return out
}
