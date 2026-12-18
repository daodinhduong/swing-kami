import { CLUB_MAP } from '../../shared/constants/clubs'
import { generateRuleBasedAdvice } from '../../shared/engine/rule-advice'
import type { ExtractedSwingMetrics } from '../../shared/types/pose'
import type { PlayerProfileInput, SwingContext } from '../../shared/types/profile'
import type { ScoringResult, StructuredAdvice } from '../../shared/types/scoring'

export interface CoachAdviceOutput {
  vi: StructuredAdvice
  ja: StructuredAdvice
  source: 'llm' | 'rule_based'
}

/**
 * Generates personalized bilingual (VI & JA) coaching advice from pre-scored JSON data.
 * Only sends ~2KB of structured numbers (never raw video) to Gemini API.
 * Logs payload, latency, token usage, and any fallback reason on the server console.
 */
export async function generateBilingualCoachAdvice(
  profile: PlayerProfileInput,
  context: SwingContext,
  metrics: ExtractedSwingMetrics,
  scoring: ScoringResult,
  enableLlm = true,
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
  }

  console.info('[SwingKami LLM] Prepared payload:', JSON.stringify(payloadSummary, null, 2))

  if (!enableLlm || !apiKey) {
    console.info(
      `[SwingKami LLM] Skipped LLM call (enableLlm=${enableLlm}, hasApiKey=${Boolean(apiKey)}) -> using rule_based fallback.`,
    )
    return { ...fallback, source: 'rule_based' }
  }

  const systemPrompt = [
    'You are SwingKami, a sharp, practical, and friendly personal golf coach speaking to everyday golfers in Vietnam and Japan.',
    'HIGHEST PRIORITY: Find and clearly explain the real flaws/weaknesses in the swing (ALWAYS address "majorFaults" first, then "detectedFlaws" and "proComparison.weakestPhase") so the player immediately knows what to fix next. Do NOT flatter blindly; even on a good swing, point out 2 concrete habits that can be sharper.',
    'HUMAN LANGUAGE RULE (CRITICAL): NEVER quote raw numbers, degree values, percentages, ratios, or internal IDs in your response (do NOT write things like "24°", "28-38°", "85%", "3.0:1", "X-Factor", "1.1_spine_angle", or "p4_top"). Instead, translate every measurement and direction ("too_low" / "too_high") into plain, everyday body-feel and visual language that any amateur instantly understands.',
    'Examples of GOOD natural Vietnamese: "Khi đứng vào bóng lưng bạn hơi thẳng quá, hãy cúi nhẹ từ phần hông để hai tay buông thoải mái hơn", "Đầu bị nhổm lên hơi sớm ngay trước lúc chạm bóng nên dễ đánh hụt tâm", "Nhịp đưa gậy lên hơi vội so với lúc đánh xuống", "Cánh tay trước hơi bị gập lại ở đỉnh cú đánh".',
    'Examples of GOOD natural Japanese: "アドレスで少し上体が起き気味なので、股関節から軽く前傾して腕を自然に垂らしましょう", "インパクト直前に頭が少し早く上がりやすいので、打った後も一呼吸ボールの跡を見続けましょう".',
    'Scope & safety: ONLY comment on body posture, rotation, head/neck stability, arms, tempo, and balance (never guess clubface angle, clubhead speed, or carry distance). Strictly respect any reported injuries (lower_back, neck_shoulder, knee): NEVER advise forced rotation that risks pain.',
    'Return strict JSON with keys "vi" and "ja", each containing: { "summary": string (1-2 clear, honest sentences in everyday language), "strengths": string[] (1-2 real strong points, no numbers), "priorityFixes": string[] (2-3 concrete flaws explained in plain body-feel language, worst first), "drills": string[] (2 simple, easy-to-feel drills they can try on the very next ball) }.',
  ].join(' ')

  const envModel = (process.env.GEMINI_MODEL || '').trim()
  const modelQueue = Array.from(
    new Set([
      ...(envModel ? [envModel] : []),
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
    ]),
  )

  const requestBody = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `${systemPrompt}\n\nSwing analysis JSON:\n${JSON.stringify(payloadSummary)}`,
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.4,
    },
  })

  for (const model of modelQueue) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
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
        `[SwingKami LLM] ${model} OK in ${elapsedMs}ms | tokens:`,
        usage ? JSON.stringify(usage) : 'n/a',
      )

      if (!rawText) {
        console.warn(`[SwingKami LLM] ${model} empty text response -> trying next fallback.`)
        continue
      }

      const parsed = JSON.parse(rawText) as { vi?: StructuredAdvice; ja?: StructuredAdvice }
      if (!parsed?.vi?.summary || !parsed?.ja?.summary) {
        console.warn(`[SwingKami LLM] ${model} missing vi/ja summary in JSON -> trying next fallback.`)
        continue
      }

      return {
        vi: parsed.vi,
        ja: parsed.ja,
        source: 'llm',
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

  return { ...fallback, source: 'rule_based' }
}
