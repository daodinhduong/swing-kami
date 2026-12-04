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
    gradeTier: scoring.gradeTier,
    appliedAdjustments: scoring.appliedAdjustments,
    criteria: scoring.categories.flatMap((cat) =>
      cat.criteria
        .filter((c) => c.status !== 'unavailable')
        .map((c) => ({
          id: c.id,
          measured: c.measuredValue,
          target: `${c.targetRange.min}-${c.targetRange.max}${c.targetRange.unit}`,
          status: c.status,
          score: `${c.score}/${c.effectiveMaxPoints}`,
        })),
    ),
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
    'You are SwingKami, a supportive golf biomechanics coach for beginners in Vietnam and Japan.',
    'You ONLY comment on body-joint biomechanics (never guess clubface angle, clubhead speed, or ball distance).',
    'Respect any reported injuries (lower_back, neck_shoulder, knee): NEVER advise forced rotation that risks injury.',
    'Return strict JSON with keys "vi" and "ja", each containing: { "summary": string (1 sentence), "strengths": string[] (2-3 items), "priorityFixes": string[] (2-3 items), "drills": string[] (1-2 simple actionable tips) }.',
  ].join(' ')

  const model = (process.env.GEMINI_MODEL || 'gemini-flash-latest').trim()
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
        body: JSON.stringify({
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
        }),
      },
    )

    const elapsedMs = Date.now() - startedAt

    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      console.warn(
        `[SwingKami LLM] Gemini HTTP ${res.status} (${elapsedMs}ms) -> fallback rule_based. Detail:`,
        errBody.slice(0, 400),
      )
      return { ...fallback, source: 'rule_based' }
    }

    const data = (await res.json()) as any
    const usage = data?.usageMetadata
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text

    console.info(
      `[SwingKami LLM] Gemini OK in ${elapsedMs}ms | tokens:`,
      usage ? JSON.stringify(usage) : 'n/a',
    )

    if (!rawText) {
      console.warn('[SwingKami LLM] Empty text response -> fallback rule_based.')
      return { ...fallback, source: 'rule_based' }
    }

    const parsed = JSON.parse(rawText) as { vi?: StructuredAdvice; ja?: StructuredAdvice }
    if (!parsed?.vi?.summary || !parsed?.ja?.summary) {
      console.warn('[SwingKami LLM] Missing vi/ja summary in JSON -> fallback rule_based.')
      return { ...fallback, source: 'rule_based' }
    }

    return {
      vi: parsed.vi,
      ja: parsed.ja,
      source: 'llm',
    }
  } catch (err) {
    const elapsedMs = Date.now() - startedAt
    console.warn(
      `[SwingKami LLM] Request failed after ${elapsedMs}ms -> fallback rule_based:`,
      err instanceof Error ? err.message : String(err),
    )
    return { ...fallback, source: 'rule_based' }
  } finally {
    clearTimeout(timeout)
  }
}
