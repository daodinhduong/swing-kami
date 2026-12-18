import { CLUB_MAP } from '../../shared/constants/clubs'
import { generateRuleBasedAdvice } from '../../shared/engine/rule-advice'
import type { ExtractedSwingMetrics, SwingPhase } from '../../shared/types/pose'
import type { PlayerProfileInput, SwingContext } from '../../shared/types/profile'
import type { ScoringResult, StructuredAdvice } from '../../shared/types/scoring'

export interface CoachPhaseImage {
  phase: SwingPhase
  mimeType: string
  base64: string
}

export interface CoachAdviceOutput {
  vi: StructuredAdvice
  ja: StructuredAdvice
  source: 'llm' | 'rule_based'
  visualAdjustment?: number
  visualReason?: string | null
}

const VISION_CORE_PHASES: SwingPhase[] = ['p1_address', 'p4_top', 'p6_impact', 'p8_finish']
const MIN_VISION_ADJUSTMENT = -10
const MAX_VISION_ADJUSTMENT = 5

/**
 * Generates personalized bilingual (VI & JA) coaching advice from pre-scored JSON data
 * plus up to 4 core phase images (P1, P4, P6, P8) via Gemini Vision.
 * Returns a bounded visualAdjustment [-10..+5] when photos reveal real golf faults or form
 * nuances that 2D/3D skeleton landmarks alone cannot observe (club shaft, grip, walk-off finish).
 */
export async function generateBilingualCoachAdvice(
  profile: PlayerProfileInput,
  context: SwingContext,
  metrics: ExtractedSwingMetrics,
  scoring: ScoringResult,
  enableLlm = true,
  phaseImages: CoachPhaseImage[] = [],
): Promise<CoachAdviceOutput> {
  const fallback = generateRuleBasedAdvice(scoring, profile)
  const config = useRuntimeConfig()
  const apiKey = (config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim()

  const club = CLUB_MAP[context.clubType]
  const availableCriteria = scoring.categories.flatMap((cat) =>
    cat.criteria
      .filter((c) => c.status !== 'unavailable' && c.measuredValue !== null)
      .map((c) => {
        const val = c.measuredValue!
        const direction =
          val < c.targetRange.min
            ? 'too_low'
            : val > c.targetRange.max
              ? 'too_high'
              : 'in_range'
        const scorePct =
          c.effectiveMaxPoints > 0 ? Math.round((c.score / c.effectiveMaxPoints) * 100) : 0
        return {
          id: c.id,
          phases: c.phases,
          direction,
          status: c.status,
          scorePct,
          measured: val,
          target: `${c.targetRange.min}-${c.targetRange.max}${c.targetRange.unit}`,
        }
      }),
  )

  const detectedFlaws = [...availableCriteria]
    .sort((a, b) => a.scorePct - b.scorePct)
    .filter((c) => c.status === 'needs_adjustment' || c.scorePct < 92)
    .slice(0, 4)

  const payloadSummary = {
    player: {
      gender: profile.gender,
      age: profile.age,
      heightCm: profile.heightCm,
      weightKg: profile.weightKg,
      handedness: profile.handedness,
      skillLevel: profile.skillLevel,
      injuries: profile.injuries,
    },
    session: {
      club: club.labelVi,
      cameraView: context.cameraView,
      goalOrIssue: context.goalOrIssue ?? null,
    },
    totalScore: scoring.totalScore,
    biomechanicalScore: scoring.biomechanicalScore ?? scoring.totalScore,
    gradeTier: scoring.gradeTier,
    appliedAdjustments: scoring.appliedAdjustments,
    majorFaults: scoring.majorFaults ?? [],
    totalDeduction: scoring.totalDeduction ?? 0,
    pillars: scoring.pillars ?? [],
    detectedFlaws,
    criteria: availableCriteria,
    ...(scoring.proSimilarity
      ? {
          proComparison: {
            overallSimilarity: scoring.proSimilarity.overallSimilarity,
            weakestPhase: scoring.proSimilarity.weakestPhase,
            strongestPhase: scoring.proSimilarity.strongestPhase,
            phaseScores: scoring.proSimilarity.phaseScores,
          },
        }
      : {}),
    kinematicSequenceOrder: metrics.kinematicSequenceOrder ?? null,
    overTheTopShiftPct: metrics.overTheTopShiftPct ?? null,
    tempoRatio: metrics.tempoRatio,
    leadHeelLiftPct: metrics.leadHeelLiftPct ?? null,
    trailHeelFinishLiftPct: metrics.trailHeelFinishLiftPct ?? null,
  }

  console.info('[SwingKami LLM] Prepared payload:', JSON.stringify(payloadSummary, null, 2))

  if (!enableLlm || !apiKey) {
    console.info(
      `[SwingKami LLM] Skipped LLM call (enableLlm=${enableLlm}, hasApiKey=${Boolean(apiKey)}) -> using rule_based fallback.`,
    )
    return { ...fallback, source: 'rule_based' }
  }

  const visionFrames = VISION_CORE_PHASES
    .map((phase) => phaseImages.find((img) => img.phase === phase))
    .filter((img): img is CoachPhaseImage => Boolean(img && img.base64))
  const hasVision = visionFrames.length > 0

  const systemPrompt = [
    'You are SwingKami, a PGA & TPI-certified professional golf coach giving sharp, honest, practical coaching to everyday golfers in Vietnam and Japan.',
    hasVision
      ? 'MULTIMODAL INSPECTION: You are given BOTH the biomechanical JSON AND the real photos of key swing phases (P1 Address, P4 Top, P6 Impact, P8 Finish). Inspect the ACTUAL photos closely for things body landmarks miss: club shaft depth/length at P4 Top (full turn vs short arm-only swing), grip & wrist hinge, shaft lean vs flipping/scooping at P6 Impact, lead heel lifting off the ground during backswing, and whether P8 is a genuine balanced golf finish vs an aborted finish / dropped club / stepping away.'
      : 'Inspect the biomechanical JSON closely to identify the player’s highest-leverage mechanical flaws.',
    'HIGHEST PRIORITY: Find and clearly explain the real flaws/weaknesses in the swing (combine visual flaws from the photos with "majorFaults", "detectedFlaws", and "proComparison.weakestPhase") so the player immediately knows what to fix next. Do NOT flatter blindly; be an honest pro coach.',
    'HUMAN LANGUAGE RULE (CRITICAL): NEVER quote raw numbers, degree values, percentages, ratios, or internal IDs in "vi" or "ja" (do NOT write "24°", "28-38°", "85%", "3.0:1", "X-Factor", "1.1_spine_angle", or "p4_top"). Translate every visual and biomechanical finding into plain, everyday body-feel and club-feel language.',
    'Examples of GOOD natural Vietnamese: "Khi đưa gậy lên đỉnh, gậy mới lên hơi ngắn và thân bị trượt ngang sang chân sau", "Gót chân trước nhấc sớm khỏi mặt đất làm mất trụ", "Cuối cú đánh bạn chưa giữ được tư thế kết thúc cân bằng trên chân trước mà đã hạ gậy bước đi".',
    'Examples of GOOD natural Japanese: "トップでクラブが少し浅く、上体が右足側へ流れ気味です", "フィニッシュで左足に体重を乗せてピタッと止まる形を最後まで作りましょう".',
    'Scope & safety: Respect any reported injuries (lower_back, neck_shoulder, knee): NEVER advise forced rotation that risks pain. Never guess exact yardage or ball speed.',
    hasVision
      ? `VISUAL SCORE AUDIT ("visualAdjustment"): Based on comparing the 4 photos against the biomechanical "totalScore", return an integer "visualAdjustment" strictly between ${MIN_VISION_ADJUSTMENT} and ${MAX_VISION_ADJUSTMENT}: use 0 if the photos match the score; use -3 to -10 if the photos clearly expose flaws the skeleton missed (e.g., -6 to -10 if P8 has no real finish / dropped club / walked away, -4 to -7 for short arm-only backswing or severe club/grip flaw); use +1 to +5 ONLY if the real club plane, posture, and finish look clearly stronger than noisy skeleton numbers. Also include a short 1-sentence English "visualReason".`
      : 'Set "visualAdjustment" to 0 and "visualReason" to null.',
    'Return strict JSON with keys "vi", "ja", "visualAdjustment" (integer), and "visualReason" (string or null). Each of "vi" and "ja" must contain: { "summary": string (1-2 clear, honest sentences), "strengths": string[] (1-2 real strong points, no numbers), "priorityFixes": string[] (2-3 concrete flaws in plain body/club-feel language, worst first), "drills": string[] (2 simple, actionable drills they can try on the very next ball) }.',
  ].join(' ')

  const envModel = (process.env.GEMINI_MODEL || '').trim()
  const modelQueue = Array.from(
    new Set([
      ...(envModel ? [envModel] : []),
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
    ]),
  )

  const userParts: Array<Record<string, unknown>> = []
  for (const img of visionFrames) {
    userParts.push({ text: `Key phase photo: ${img.phase.toUpperCase()}` })
    userParts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    })
  }
  userParts.push({
    text: `${systemPrompt}\n\nSwing analysis JSON:\n${JSON.stringify(payloadSummary)}`,
  })

  const requestBody = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: userParts,
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.35,
    },
  })

  for (const model of modelQueue) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), hasVision ? 12000 : 8000)
    const startedAt = Date.now()

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: requestBody,
        },
      )

      const elapsedMs = Date.now() - startedAt

      if (!res.ok) {
        const errBody = await res.text().catch(() => '')
        console.warn(
          `[SwingKami LLM] ${model} HTTP ${res.status} (${elapsedMs}ms) -> trying next fallback. Detail:`,
          errBody.slice(0, 300),
        )
        continue
      }

      const data = (await res.json()) as any
      const usage = data?.usageMetadata
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text

      console.info(
        `[SwingKami LLM] ${model} OK (vision=${visionFrames.length} frames) in ${elapsedMs}ms | tokens:`,
        usage ? JSON.stringify(usage) : 'n/a',
      )

      if (!rawText) {
        console.warn(`[SwingKami LLM] ${model} empty text response -> trying next fallback.`)
        continue
      }

      const parsed = JSON.parse(rawText) as {
        vi?: StructuredAdvice
        ja?: StructuredAdvice
        visualAdjustment?: unknown
        visualReason?: unknown
      }
      if (!parsed?.vi?.summary || !parsed?.ja?.summary) {
        console.warn(`[SwingKami LLM] ${model} missing vi/ja summary in JSON -> trying next fallback.`)
        continue
      }

      let visualAdjustment = 0
      if (hasVision && typeof parsed.visualAdjustment === 'number' && Number.isFinite(parsed.visualAdjustment)) {
        visualAdjustment = Math.max(
          MIN_VISION_ADJUSTMENT,
          Math.min(MAX_VISION_ADJUSTMENT, Math.round(parsed.visualAdjustment)),
        )
      }
      const visualReason =
        typeof parsed.visualReason === 'string' && parsed.visualReason.trim()
          ? parsed.visualReason.trim().slice(0, 240)
          : null

      if (hasVision) {
        console.info('[SwingKami Vision Audit]', { model, visualAdjustment, visualReason })
      }

      return {
        vi: parsed.vi,
        ja: parsed.ja,
        source: 'llm',
        visualAdjustment,
        visualReason,
      }
    } catch (err) {
      const elapsedMs = Date.now() - startedAt
      console.warn(
        `[SwingKami LLM] ${model} failed after ${elapsedMs}ms -> trying next fallback:`,
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      clearTimeout(timeout)
    }
  }

  return { ...fallback, source: 'rule_based', visualAdjustment: 0, visualReason: null }
}
