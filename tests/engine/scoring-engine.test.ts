import { describe, expect, it } from 'vitest'
import { evaluateSwingScore } from '../../shared/engine/scoring-engine'
import { generateRuleBasedAdvice } from '../../shared/engine/rule-advice'
import { detectEightPhases, detectSwingWindows } from '../../shared/engine/phase-detector'
import { detectCameraView } from '../../shared/engine/camera-detector'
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
      [800, 0.66, 0.37], // ~P3 Halfway Back
      [900, 0.65, 0.30],
      [1000, 0.63, 0.25],
      [1100, 0.61, 0.21],
      [1200, 0.60, 0.20], // ~P4 Top
      [1300, 0.58, 0.31], // ~P5 Transition
      [1400, 0.56, 0.48], // ~P6 Delivery
      [1500, 0.53, 0.62],
      [1600, 0.48, 0.70], // ~P7 Impact (fast + low)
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
    expect(phases.p7_impact.timestampMs).toBeGreaterThanOrEqual(1500)
    expect(phases.p7_impact.timestampMs).toBeLessThanOrEqual(1700)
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
      [900, 0.12, 0.40, 0, 0], // P3 Halfway Back
      [1100, 0.10, 0.27, 0, 0], // P4 Top
      [1300, 0.06, 0.38, 0, 0], // P5 Transition
      [1450, 0.03, 0.52, 0, 0], // P6 Delivery
      [1600, 0.0, 0.63, 0, 0], // P7 Impact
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
    expect(phases.p7_impact.timestampMs).toBeGreaterThanOrEqual(1450)
    expect(phases.p7_impact.timestampMs).toBeLessThanOrEqual(1800)
    expect(phases.p8_finish.timestampMs).toBeGreaterThanOrEqual(1800)
    expect(phases.p8_finish.timestampMs).toBeLessThanOrEqual(2600)
  })

  it('places P3 at horizontal lead arm (shoulder height) and P6 at hip-level delivery using multi-joint skeleton', () => {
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
      [850, 0.68, 0.36], // P3 Halfway Back: wrist at shoulder Y=0.36 (~90 deg horizontal!)
      [1000, 0.62, 0.25],
      [1150, 0.55, 0.18], // P4 Top
      [1240, 0.60, 0.29], // P5 Transition
      [1310, 0.63, 0.41],
      [1380, 0.57, 0.57], // P6 Delivery: wrist at hip Y=0.57!
      [1450, 0.48, 0.66], // P7 Impact
      [1650, 0.32, 0.48],
      [1900, 0.34, 0.25], // P8 Finish
      [2200, 0.35, 0.25],
    ]

    const samples = trajectory.map(([ts, x, y]) => makeSkeletonSample(ts, x, y))
    const phases = detectEightPhases(samples, 'right')

    expect(phases).not.toBeNull()
    if (!phases) return

    // P3 should land right where lead wrist is at shoulder height (~850ms)
    expect(phases.p3_halfway_back.timestampMs).toBeGreaterThanOrEqual(700)
    expect(phases.p3_halfway_back.timestampMs).toBeLessThanOrEqual(1000)

    // P6 should land right where hands pass hip level before impact (~1380ms)
    expect(phases.p6_delivery.timestampMs).toBeGreaterThanOrEqual(1310)
    expect(phases.p6_delivery.timestampMs).toBeLessThanOrEqual(1380)
  })
})
