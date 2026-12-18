import { describe, expect, it } from 'vitest'
import { extractMetricsFromPhases } from '../../shared/engine/angle-calculator'
import { evaluateSwingScore } from '../../shared/engine/scoring-engine'
import { generateRuleBasedAdvice } from '../../shared/engine/rule-advice'
import { detectEightPhases, detectSwingWindows } from '../../shared/engine/phase-detector'
import { detectCameraView, detectHandednessFromPhases, resolveHandednessCandidate } from '../../shared/engine/camera-detector'
import { SWING_PHASES } from '../../shared/types/pose'
import type { ExtractedSwingMetrics, Landmark2D, PoseSample } from '../../shared/types/pose'
import type { PlayerProfileInput } from '../../shared/types/profile'

const sampleMetrics: ExtractedSwingMetrics = {
  spineTiltAddressDeg: 33,
  kneeFlexAddressDeg: 158,
  headPitchAddressDeg: 27,
  neckTurnRelativeDeg: 35,
  headLateralSwayPct: 5,
  headVerticalBobPct: 4,
  headPitchDeltaImpactDeg: 4,
  shoulderTurnTopDeg: 70, // Below healthy 75° min, but inside 65-85° senior/lower-back safe range
  hipRotationTopDeg: 40,
  xFactorTopDeg: 30,
  spineTiltDeltaImpactDeg: 4,
  leadArmElbowDeg: 168,
  hipLeadOverShoulderImpactDeg: 28,
  leadArmStraightImpactDeg: 170,
  tempoRatio: 3.0,
  finishWeightOnLeadPct: 85,
  finishBalanceStableSec: 0.5,
  backswingDurationMs: 900,
  downswingDurationMs: 300,
  videoDurationMs: 5000,
}

describe('SwingKami Scoring Engine (BRD v1.3)', () => {
  it('personalizes shoulder turn threshold: Case B (58yo + lower_back) scores higher than Case A (30yo healthy) on same swing', () => {
    const caseA: PlayerProfileInput = {
      gender: 'male',
      age: 30,
      heightCm: 172,
      weightKg: 70,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: [],
      preferredLang: 'vi',
    }

    const caseB: PlayerProfileInput = {
      gender: 'male',
      age: 58,
      heightCm: 170,
      weightKg: 74,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: ['lower_back'],
      preferredLang: 'vi',
    }

    const resA = evaluateSwingScore(sampleMetrics, caseA, { clubType: 'iron_7', cameraView: 'dtl' })
    const resB = evaluateSwingScore(sampleMetrics, caseB, { clubType: 'iron_7', cameraView: 'dtl' })

    const shoulderA = resA.categories
      .flatMap((c) => c.criteria)
      .find((c) => c.id === '3.1_shoulder_turn')!
    const shoulderB = resB.categories
      .flatMap((c) => c.criteria)
      .find((c) => c.id === '3.1_shoulder_turn')!

    expect(shoulderB.score).toBeGreaterThan(shoulderA.score)
    expect(resB.totalScore).toBeGreaterThanOrEqual(resA.totalScore)
    expect(resB.appliedAdjustments).toContain('injury_lower_back:relaxed_rotation')
  })

  it('redistributes occluded criteria weights on Face-On so effective max score stays 100', () => {
    const profile: PlayerProfileInput = {
      gender: 'female',
      age: 28,
      heightCm: 162,
      weightKg: 54,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: [],
      preferredLang: 'ja',
    }

    const res = evaluateSwingScore(sampleMetrics, profile, { clubType: 'driver', cameraView: 'face_on' })
    const totalEffectiveMax = res.categories.reduce((sum, c) => sum + c.effectiveMaxPoints, 0)

    expect(Math.round(totalEffectiveMax)).toBe(100)
    expect(res.occlusionFlags.some((f) => f.criterionId === '1.1_spine_angle')).toBe(true)
    expect(res.occlusionFlags.some((f) => f.criterionId === '3.3_maintain_spine_angle')).toBe(true)
  })

  it('generates bilingual VI & JA rule-based fallback advice', () => {
    const profile: PlayerProfileInput = {
      gender: 'male',
      age: 35,
      heightCm: 175,
      weightKg: 72,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: ['neck_shoulder'],
      preferredLang: 'vi',
    }

    const scoring = evaluateSwingScore(sampleMetrics, profile, { clubType: 'iron_7', cameraView: 'dtl' })
    const advice = generateRuleBasedAdvice(scoring, profile)

    expect(advice.vi.summary.length).toBeGreaterThan(10)
    expect(advice.ja.summary.length).toBeGreaterThan(10)
    expect(advice.vi.strengths.length).toBeGreaterThan(0)
    expect(advice.ja.drills.length).toBeGreaterThan(0)
  })

  it('detects P1-P8 in strict chronological order with Top before Impact and Finish after Impact', () => {
    const makeSample = (timestampMs: number, wristX: number, wristY: number): PoseSample => {
      const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      landmarks2d[15] = { x: wristX, y: wristY, visibility: 1 }
      landmarks2d[16] = { x: wristX + 0.02, y: wristY, visibility: 1 }
      return { timestampMs, landmarks2d }
    }

    // Synthetic swing trajectory (every 100ms, 0ms -> 2400ms):
    // Address ~0-400ms (low Y=0.68), Top ~1200ms (high Y=0.20), Impact ~1600ms (low Y=0.70, fast), Finish ~2200ms (high Y=0.22)
    const trajectory: Array<[number, number, number]> = [
      [0, 0.50, 0.68],
      [100, 0.50, 0.68],
      [200, 0.50, 0.68],
      [300, 0.50, 0.68],
      [400, 0.51, 0.67], // ~P1 Address
      [500, 0.55, 0.60],
      [600, 0.60, 0.53], // ~P2 Takeaway
      [700, 0.64, 0.45],
      [800, 0.66, 0.37], // ~P3 Backswing
      [900, 0.65, 0.30],
      [1000, 0.63, 0.25],
      [1100, 0.61, 0.21],
      [1200, 0.60, 0.20], // ~P4 Top
      [1300, 0.58, 0.31], // ~P5 Downswing
      [1400, 0.56, 0.48],
      [1500, 0.53, 0.62],
      [1600, 0.48, 0.70], // ~P6 Impact (fast + low)
      [1700, 0.38, 0.60],
      [1800, 0.34, 0.47],
      [1900, 0.33, 0.35],
      [2000, 0.35, 0.27],
      [2100, 0.38, 0.23],
      [2200, 0.40, 0.22], // ~P8 Finish
      [2300, 0.40, 0.22],
      [2400, 0.40, 0.22],
    ]

    const samples = trajectory.map(([ts, x, y]) => makeSample(ts, x, y))
    const phases = detectEightPhases(samples)

    expect(phases).not.toBeNull()
    if (!phases) return

    for (let i = 1; i < SWING_PHASES.length; i++) {
      const prev = phases[SWING_PHASES[i - 1]!]
      const curr = phases[SWING_PHASES[i]!]
      expect(curr.timestampMs).toBeGreaterThan(prev.timestampMs)
    }

    expect(phases.p4_top.timestampMs).toBeGreaterThanOrEqual(1100)
    expect(phases.p4_top.timestampMs).toBeLessThanOrEqual(1300)
    expect(phases.p6_impact.timestampMs).toBeGreaterThanOrEqual(1500)
    expect(phases.p6_impact.timestampMs).toBeLessThanOrEqual(1700)
    expect(phases.p8_finish.timestampMs).toBeGreaterThanOrEqual(2100)
  })

  it('auto-detects face_on, dtl, and oblique camera views from P1 shoulders', () => {
    const buildAddress = (lsX: number, rsX: number, lsZ: number, rsZ: number): PoseSample => {
      const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      landmarks2d[11] = { x: lsX, y: 0.30, visibility: 1 }
      landmarks2d[12] = { x: rsX, y: 0.30, visibility: 1 }
      landmarks2d[23] = { x: 0.48, y: 0.55, visibility: 1 }
      landmarks2d[24] = { x: 0.52, y: 0.55, visibility: 1 }

      const worldLandmarks3d = Array.from({ length: 29 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }))
      worldLandmarks3d[11] = { x: -(rsX - lsX), y: -0.2, z: lsZ, visibility: 1 }
      worldLandmarks3d[12] = { x: rsX - lsX, y: -0.2, z: rsZ, visibility: 1 }
      return { timestampMs: 0, landmarks2d, worldLandmarks3d }
    }

    const faceOn = detectCameraView(buildAddress(0.42, 0.58, 0.01, -0.01))
    expect(faceOn.view).toBe('face_on')
    expect(faceOn.isOblique).toBe(false)

    const dtl = detectCameraView(buildAddress(0.49, 0.51, -0.18, 0.18))
    expect(dtl.view).toBe('dtl')
    expect(dtl.isOblique).toBe(false)

    const oblique = detectCameraView(buildAddress(0.45, 0.54, -0.09, 0.09))
    expect(oblique.isOblique).toBe(true)
  })

  it('auto-detects right vs left handedness from Face-On and DTL swing geometry', () => {
    const makePose = (wristX: number): PoseSample => {
      const lm: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      lm[11] = { x: 0.42, y: 0.35, visibility: 1 } // left shoulder
      lm[12] = { x: 0.58, y: 0.35, visibility: 1 } // right shoulder
      lm[15] = { x: wristX, y: 0.5, visibility: 1 }
      lm[16] = { x: wristX, y: 0.5, visibility: 1 }
      lm[23] = { x: 0.46, y: 0.6, visibility: 1 }
      lm[24] = { x: 0.54, y: 0.6, visibility: 1 }
      return { timestampMs: 0, landmarks2d: lm }
    }

    // Face-On right-handed: Top wrists on right_shoulder side (+X), Finish on left_shoulder side (-X)
    expect(detectHandednessFromPhases(makePose(0.5), makePose(0.65), makePose(0.35), 'face_on')?.handedness).toBe('right')
    // Face-On left-handed: mirrored
    expect(detectHandednessFromPhases(makePose(0.5), makePose(0.35), makePose(0.65), 'face_on')?.handedness).toBe('left')

    // DTL right-handed: hands extend to +X of hips; left-handed: hands extend to -X of hips
    expect(detectHandednessFromPhases(makePose(0.62), makePose(0.5), makePose(0.5), 'dtl')?.handedness).toBe('right')
    expect(detectHandednessFromPhases(makePose(0.38), makePose(0.5), makePose(0.5), 'dtl')?.handedness).toBe('left')
  })

  it('scores a PGA/LPGA Pro Golfer DTL benchmark >= 88/100 (excellent)', () => {
    const proProfile: PlayerProfileInput = {
      gender: 'male',
      age: 29,
      heightCm: 178,
      weightKg: 75,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: [],
      preferredLang: 'vi',
    }

    const proDtlMetrics: ExtractedSwingMetrics = {
      ...sampleMetrics,
      spineTiltAddressDeg: 36,
      kneeFlexAddressDeg: 152,
      headPitchAddressDeg: 28,
      headLateralSwayPct: null,
      headVerticalBobPct: 4,
      headPitchDeltaImpactDeg: 3,
      shoulderTurnTopDeg: 95,
      spineTiltDeltaImpactDeg: 3,
      tempoRatio: 3.0,
      finishBalanceStableSec: 0.6,
    }

    const res = evaluateSwingScore(proDtlMetrics, proProfile, { clubType: 'iron_7', cameraView: 'dtl' })
    expect(res.scoringVersion).toBe('v2.0')
    expect(res.totalScore).toBeGreaterThanOrEqual(88)
    expect(res.gradeTier).toBe('excellent')
  })

  it('scores a PGA/LPGA Pro Golfer Face-On benchmark >= 88/100 (excellent)', () => {
    const proProfile: PlayerProfileInput = {
      gender: 'male',
      age: 29,
      heightCm: 178,
      weightKg: 75,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: [],
      preferredLang: 'ja',
    }

    const proFaceOnMetrics: ExtractedSwingMetrics = {
      ...sampleMetrics,
      headPitchAddressDeg: 26,
      neckTurnRelativeDeg: 40,
      headLateralSwayPct: 4,
      headVerticalBobPct: 3,
      headPitchDeltaImpactDeg: 3,
      shoulderTurnTopDeg: 95,
      hipRotationTopDeg: 50,
      xFactorTopDeg: 45,
      leadArmElbowDeg: 172,
      hipLeadOverShoulderImpactDeg: 30,
      tempoRatio: 3.0,
      finishWeightOnLeadPct: 88,
      finishBalanceStableSec: 0.6,
    }

    const res = evaluateSwingScore(proFaceOnMetrics, proProfile, { clubType: 'iron_7', cameraView: 'face_on' })
    expect(res.scoringVersion).toBe('v2.0')
    expect(res.totalScore).toBeGreaterThanOrEqual(88)
    expect(res.gradeTier).toBe('excellent')
  })

  it('ignores camera pan spike at clip end and locks P1-P8 onto the real swing', () => {
    const makeBodySample = (
      timestampMs: number,
      wristOffsetX: number,
      wristY: number,
      cameraShiftX = 0,
      cameraShiftY = 0,
    ): PoseSample => {
      const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({
        x: 0.5 + cameraShiftX,
        y: 0.5 + cameraShiftY,
        visibility: 1,
      }))
      // Realistic torso from Y=0.35 (shoulders) to Y=0.58 (hips)
      landmarks2d[11] = { x: 0.45 + cameraShiftX, y: 0.35 + cameraShiftY, visibility: 1 }
      landmarks2d[12] = { x: 0.55 + cameraShiftX, y: 0.35 + cameraShiftY, visibility: 1 }
      landmarks2d[23] = { x: 0.46 + cameraShiftX, y: 0.58 + cameraShiftY, visibility: 1 }
      landmarks2d[24] = { x: 0.54 + cameraShiftX, y: 0.58 + cameraShiftY, visibility: 1 }
      landmarks2d[15] = { x: 0.5 + wristOffsetX + cameraShiftX, y: wristY + cameraShiftY, visibility: 1 }
      landmarks2d[16] = { x: 0.52 + wristOffsetX + cameraShiftX, y: wristY + cameraShiftY, visibility: 1 }
      return { timestampMs, landmarks2d }
    }

    // Real swing between 500ms and 2400ms, followed by static Finish, then sudden camera pan at 4600-4800ms
    const frames: Array<[number, number, number, number, number]> = [
      [0, 0.0, 0.62, 0, 0],
      [200, 0.0, 0.62, 0, 0],
      [400, 0.0, 0.62, 0, 0],
      [500, 0.0, 0.62, 0, 0], // P1 Address
      [700, 0.08, 0.52, 0, 0], // P2 Takeaway
      [900, 0.12, 0.40, 0, 0], // P3 Backswing
      [1100, 0.10, 0.27, 0, 0], // P4 Top
      [1300, 0.06, 0.38, 0, 0], // P5 Downswing
      [1450, 0.03, 0.52, 0, 0],
      [1600, 0.0, 0.63, 0, 0], // P6 Impact
      [1800, -0.08, 0.46, 0, 0],
      [2100, -0.10, 0.28, 0, 0], // P8 Finish
      [2600, -0.10, 0.28, 0, 0],
      [3200, -0.10, 0.28, 0, 0],
      [3800, -0.10, 0.28, 0, 0],
      [4600, -0.10, 0.28, 0.25, 0.15], // Sudden phone pan!
      [4800, -0.10, 0.28, -0.20, 0.20], // Sudden phone pan!
    ]

    const samples = frames.map(([ts, wx, wy, cx, cy]) => makeBodySample(ts, wx, wy, cx, cy))
    const windows = detectSwingWindows(samples)
    expect(windows.length).toBe(1)
    expect(windows[0]!.impactMs).toBeLessThan(2500)

    const phases = detectEightPhases(samples)
    expect(phases).not.toBeNull()
    if (!phases) return

    expect(phases.p1_address.timestampMs).toBeLessThanOrEqual(700)
    expect(phases.p4_top.timestampMs).toBeGreaterThanOrEqual(900)
    expect(phases.p4_top.timestampMs).toBeLessThanOrEqual(1300)
    expect(phases.p6_impact.timestampMs).toBeGreaterThanOrEqual(1450)
    expect(phases.p6_impact.timestampMs).toBeLessThanOrEqual(1800)
    expect(phases.p8_finish.timestampMs).toBeGreaterThanOrEqual(1800)
    expect(phases.p8_finish.timestampMs).toBeLessThanOrEqual(2600)
  })

  it('places P3 at horizontal lead arm, P5 in the downswing and P7 Follow Through between Impact and Finish', () => {
    const makeSkeletonSample = (timestampMs: number, leadWristX: number, leadWristY: number): PoseSample => {
      const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      // Right-handed Face-On: lead shoulder (11) at (0.45, 0.35), hips (23, 24) at Y=0.58
      landmarks2d[11] = { x: 0.45, y: 0.35, visibility: 1 }
      landmarks2d[12] = { x: 0.55, y: 0.35, visibility: 1 }
      landmarks2d[23] = { x: 0.46, y: 0.58, visibility: 1 }
      landmarks2d[24] = { x: 0.54, y: 0.58, visibility: 1 }
      landmarks2d[15] = { x: leadWristX, y: leadWristY, visibility: 1 }
      landmarks2d[16] = { x: leadWristX + 0.02, y: leadWristY, visibility: 1 }
      return { timestampMs, landmarks2d }
    }

    // Lead shoulder Y = 0.35, Hip Y = 0.58, Address wrist Y = 0.65
    const trajectory: Array<[number, number, number]> = [
      [0, 0.47, 0.65],
      [200, 0.47, 0.65],
      [400, 0.47, 0.65], // P1 Address
      [550, 0.56, 0.56], // P2 Takeaway (~40 deg)
      [700, 0.63, 0.44],
      [850, 0.68, 0.36], // P3 Backswing: wrist at shoulder Y=0.36 (~90 deg horizontal!)
      [1000, 0.62, 0.25],
      [1150, 0.55, 0.18], // P4 Top
      [1240, 0.60, 0.29], // P5 Downswing
      [1310, 0.63, 0.41],
      [1380, 0.57, 0.57], // hands pass hip level on the way down
      [1450, 0.48, 0.66], // P6 Impact
      [1650, 0.32, 0.48],
      [1900, 0.34, 0.25], // P8 Finish
      [2200, 0.35, 0.25],
    ]

    const samples = trajectory.map(([ts, x, y]) => makeSkeletonSample(ts, x, y))
    const phases = detectEightPhases(samples, 'right')

    expect(phases).not.toBeNull()
    if (!phases) return

    // P3 should land right where lead wrist is at shoulder height (~850ms)
    expect(phases.p3_backswing.timestampMs).toBeGreaterThanOrEqual(700)
    expect(phases.p3_backswing.timestampMs).toBeLessThanOrEqual(1000)

    // P5 Downswing: between Top and Impact
    expect(phases.p5_downswing.timestampMs).toBeGreaterThan(phases.p4_top.timestampMs)
    expect(phases.p5_downswing.timestampMs).toBeLessThan(phases.p6_impact.timestampMs)

    // P7 Follow Through: hands rising back past hip level after impact (~1650ms), before Finish
    expect(phases.p7_follow_through.timestampMs).toBeGreaterThan(phases.p6_impact.timestampMs)
    expect(phases.p7_follow_through.timestampMs).toBeLessThanOrEqual(1650)
    expect(phases.p8_finish.timestampMs).toBeGreaterThan(phases.p7_follow_through.timestampMs)
  })

  // Body with shoulders at Y=0.35 and hips at Y=0.58; wrists offset laterally from mid-hip.
  // Top is on the +X (trail) side and Finish on the -X (lead) side, as in a right-handed Face-On clip.
  const SWING_KEYFRAMES: Array<[number, number, number]> = [
    [0, 0.0, 0.62],
    [500, 0.0, 0.62], // Address
    [700, 0.08, 0.52],
    [900, 0.12, 0.4],
    [1100, 0.1, 0.27], // Top
    [1300, 0.06, 0.38],
    [1450, 0.03, 0.52],
    [1600, 0.0, 0.63], // Impact
    [1800, -0.08, 0.46],
    [2100, -0.1, 0.28], // Finish
    [2600, -0.1, 0.28],
  ]

  const sampleTrajectory = (keys: Array<[number, number, number]>, stepMs: number): PoseSample[] => {
    const endMs = keys[keys.length - 1]![0]
    const out: PoseSample[] = []
    for (let t = 0; t <= endMs; t += stepMs) {
      const k = Math.max(0, keys.findIndex(([kt]) => kt >= t) - 1)
      const [t0, x0, y0] = keys[k]!
      const [t1, x1, y1] = keys[Math.min(keys.length - 1, k + 1)]!
      const f = t1 > t0 ? Math.min(1, (t - t0) / (t1 - t0)) : 0
      const wx = x0 + f * (x1 - x0)
      const wy = y0 + f * (y1 - y0)
      const landmarks2d: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      landmarks2d[11] = { x: 0.45, y: 0.35, visibility: 1 }
      landmarks2d[12] = { x: 0.55, y: 0.35, visibility: 1 }
      landmarks2d[23] = { x: 0.46, y: 0.58, visibility: 1 }
      landmarks2d[24] = { x: 0.54, y: 0.58, visibility: 1 }
      landmarks2d[15] = { x: 0.5 + wx, y: wy, visibility: 1 }
      landmarks2d[16] = { x: 0.52 + wx, y: wy, visibility: 1 }
      out.push({ timestampMs: t, landmarks2d })
    }
    return out
  }

  it('segments a 6x slow-motion coaching swing that pauses at Top and Impact as ONE swing with correct anchors', () => {
    // Stretch time x6, then hold the Top pose 1.5s and the Impact pose 1.2s (coaching-video style)
    const slow: Array<[number, number, number]> = []
    let shift = 0
    for (const [t, x, y] of SWING_KEYFRAMES) {
      slow.push([t * 6 + shift, x, y])
      if (t === 1100) {
        shift += 1500
        slow.push([t * 6 + shift, x, y])
      }
      if (t === 1600) {
        shift += 1200
        slow.push([t * 6 + shift, x, y])
      }
    }
    // Top hold: 6600-8100ms, Impact hold: 11100-12300ms, Finish pose reached at 15300ms

    const windows = detectSwingWindows(sampleTrajectory(slow, 200))
    expect(windows.length).toBe(1)
    expect(windows[0]!.startMs).toBeLessThanOrEqual(3000)
    expect(windows[0]!.endMs).toBeGreaterThanOrEqual(14100)

    const phases = detectEightPhases(sampleTrajectory(slow, 100), 'right')
    expect(phases).not.toBeNull()
    if (!phases) return

    for (let i = 1; i < SWING_PHASES.length; i++) {
      expect(phases[SWING_PHASES[i]!].timestampMs).toBeGreaterThan(phases[SWING_PHASES[i - 1]!].timestampMs)
    }
    expect(phases.p1_address.timestampMs).toBeLessThanOrEqual(3400)
    // Top = end of the pause (downswing about to start), not its first frame
    expect(phases.p4_top.timestampMs).toBeGreaterThanOrEqual(7600)
    expect(phases.p4_top.timestampMs).toBeLessThanOrEqual(8300)
    expect(phases.p6_impact.timestampMs).toBeGreaterThanOrEqual(11100)
    expect(phases.p6_impact.timestampMs).toBeLessThanOrEqual(12500)
    // Follow Through: after the impact hold, hands climbing toward the finish
    expect(phases.p7_follow_through.timestampMs).toBeGreaterThan(12300)
    expect(phases.p7_follow_through.timestampMs).toBeLessThanOrEqual(14500)
    expect(phases.p8_finish.timestampMs).toBeGreaterThanOrEqual(14300)
    expect(phases.p8_finish.timestampMs).toBeLessThanOrEqual(15500)
  })

  it('finds two real-time swings in a 5 fps coarse scan even when Impact is a single low sample', () => {
    const twoSwings: Array<[number, number, number]> = [
      ...SWING_KEYFRAMES,
      ...SWING_KEYFRAMES.map(([t, x, y]): [number, number, number] => [t + 4600, x, y]),
    ]
    // Hands drop from Finish back to Address between the swings
    twoSwings.splice(SWING_KEYFRAMES.length, 0, [3400, 0.0, 0.62])

    const windows = detectSwingWindows(sampleTrajectory(twoSwings, 200))
    expect(windows.length).toBe(2)
    expect(windows[0]!.impactMs).toBeGreaterThanOrEqual(1400)
    expect(windows[0]!.impactMs).toBeLessThanOrEqual(1800)
    expect(windows[1]!.impactMs).toBeGreaterThanOrEqual(6000)
    expect(windows[1]!.impactMs).toBeLessThanOrEqual(6400)
    expect(windows[0]!.endMs).toBeLessThanOrEqual(windows[1]!.startMs + 1)
  })

  it('rejects low-visibility joints (< 0.5) and smooths single-frame jitter via 3-frame median in angle-calculator', () => {
    const makePose = (timestampMs: number, elbowX: number, kneeVis = 1): PoseSample => {
      const lm: Landmark2D[] = Array.from({ length: 29 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
      lm[0] = { x: 0.5, y: 0.22, visibility: 1 }
      lm[7] = { x: 0.48, y: 0.2, visibility: 1 }
      lm[8] = { x: 0.52, y: 0.2, visibility: 1 }
      lm[11] = { x: 0.45, y: 0.35, visibility: 1 }
      lm[12] = { x: 0.55, y: 0.35, visibility: 1 }
      lm[13] = { x: elbowX, y: 0.48, visibility: 1 }
      lm[15] = { x: 0.45, y: 0.62, visibility: 1 }
      lm[16] = { x: 0.55, y: 0.62, visibility: 1 }
      lm[23] = { x: 0.46, y: 0.58, visibility: 1 }
      lm[24] = { x: 0.54, y: 0.58, visibility: 1 }
      lm[25] = { x: 0.46, y: 0.74, visibility: kneeVis }
      lm[26] = { x: 0.54, y: 0.74, visibility: 1 }
      lm[27] = { x: 0.46, y: 0.9, visibility: 1 }
      lm[28] = { x: 0.54, y: 0.9, visibility: 1 }
      return { timestampMs, landmarks2d: lm }
    }

    // P1 knee has low visibility (0.2) -> kneeFlexAddressDeg must be null
    const p1 = makePose(200, 0.45, 0.2)
    // P4 neighborhood: prev & next have straight lead arm (elbowX=0.45 -> 180 deg),
    // while P4 frame itself has a 1-frame MediaPipe jitter spike (elbowX=0.30 -> bent!)
    const p4Prev = makePose(940, 0.45, 1)
    const p4Jitter = makePose(1000, 0.30, 1)
    const p4Next = makePose(1060, 0.45, 1)

    const phases: Record<(typeof SWING_PHASES)[number], PoseSample> = {
      p1_address: p1,
      p2_takeaway: makePose(400, 0.45),
      p3_backswing: makePose(700, 0.45),
      p4_top: p4Jitter,
      p5_downswing: makePose(1150, 0.45),
      p6_impact: makePose(1300, 0.45),
      p7_follow_through: makePose(1550, 0.45),
      p8_finish: makePose(1900, 0.45),
    }

    const fineSamples = [p1, phases.p2_takeaway, phases.p3_backswing, p4Prev, p4Jitter, p4Next, phases.p5_downswing, phases.p6_impact, phases.p7_follow_through, phases.p8_finish]
    const metrics = extractMetricsFromPhases(phases, 'right', 2500, [], 'face_on', fineSamples)

    expect(metrics.kneeFlexAddressDeg).toBeNull()
    // 3-frame median around P4 must cancel the single-frame spike and stay ~180 deg
    expect(metrics.leadArmElbowDeg).toBeGreaterThan(175)
  })

  it('detects extended per-phase faults (sway, chicken wing, hang back, flying elbow, stance/ball distance) and surfaces human advice', () => {
    const profile: PlayerProfileInput = {
      gender: 'male',
      age: 30,
      heightCm: 175,
      weightKg: 72,
      handedness: 'right',
      skillLevel: 'beginner',
      injuries: [],
      preferredLang: 'vi',
    }

    const faceOnFaults = evaluateSwingScore(
      {
        ...sampleMetrics,
        stanceWidthRatio: 0.72,
        backswingHipSwayPct: 19,
        reversePivotPct: 16,
        impactWeightOnLeadPct: 42,
        followThroughLeadElbowDeg: 132,
        finishReverseCPct: 28,
      },
      profile,
      { clubType: 'iron_7', cameraView: 'face_on' },
    )

    const faceOnIds = faceOnFaults.majorFaults?.map((f) => f.id) ?? []
    expect(faceOnIds).toEqual(
      expect.arrayContaining([
        'stance_too_narrow',
        'backswing_sway',
        'reverse_pivot',
        'impact_hang_back',
        'chicken_wing',
        'reverse_c_finish',
      ]),
    )
    expect(faceOnFaults.totalDeduction).toBe(18) // capped at 18
    expect(faceOnFaults.gradeTier).not.toBe('excellent')

    const dtlFaults = evaluateSwingScore(
      {
        ...sampleMetrics,
        addressArmReachDeg: 34,
        trailKneeTopDeg: 176,
        flyingElbowPct: 22,
      },
      profile,
      { clubType: 'iron_7', cameraView: 'dtl' },
    )
    expect(dtlFaults.majorFaults?.map((f) => f.id)).toEqual(
      expect.arrayContaining(['ball_distance_far', 'trail_knee_lock', 'flying_elbow']),
    )

    const advice = generateRuleBasedAdvice(faceOnFaults, profile)
    expect(advice.vi.priorityFixes.length).toBeGreaterThanOrEqual(2)
    expect(advice.ja.priorityFixes.length).toBeGreaterThanOrEqual(2)
  })

  it('prevents ONNX softmax noise from flipping handedness against skeleton geometry and removes neck/shoulder rubric contradiction', () => {
    // Strong right-handed geometry must NOT be flipped by +0.05 noisy leftConf
    expect(
      resolveHandednessCandidate({
        rightConf: 0.38,
        leftConf: 0.44,
        geo: { handedness: 'right', confidence: 0.92 },
        handednessHint: 'right',
      }),
    ).toBe('right')

    // Moderate geometry agreeing with profile hint also stays 'right'
    expect(
      resolveHandednessCandidate({
        rightConf: 0.35,
        leftConf: 0.45,
        geo: { handedness: 'right', confidence: 0.64 },
        handednessHint: 'right',
      }),
    ).toBe('right')

    // Genuine left-handed geometry overrides a default 'right' profile hint
    expect(
      resolveHandednessCandidate({
        rightConf: 0.32,
        leftConf: 0.41,
        geo: { handedness: 'left', confidence: 0.9 },
        handednessHint: 'right',
      }),
    ).toBe('left')

    // Full 90° shoulder turn while keeping eyes steady on ball (10° head turn -> 80° neck separation) must pass BOTH criteria
    const steadyEyePro = evaluateSwingScore(
      {
        ...sampleMetrics,
        shoulderTurnTopDeg: 90,
        hipRotationTopDeg: 48,
        xFactorTopDeg: 42,
        neckTurnRelativeDeg: 80,
      },
      {
        gender: 'male',
        age: 32,
        heightCm: 175,
        weightKg: 72,
        handedness: 'right',
        skillLevel: 'intermediate',
        injuries: [],
        preferredLang: 'vi',
      },
      { clubType: 'iron_7', cameraView: 'face_on' },
    )
    const criteria = steadyEyePro.categories.flatMap((c) => c.criteria)
    expect(criteria.find((c) => c.id === '3.1_shoulder_turn')?.status).toBe('pass')
    expect(criteria.find((c) => c.id === '2.1_neck_turn')?.status).toBe('pass')
  })
})
