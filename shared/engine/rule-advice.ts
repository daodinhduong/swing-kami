import type { PlayerProfileInput } from '../types/profile'
import type { CriterionId, ScoringResult, StructuredAdvice } from '../types/scoring'

const CRITERION_LABELS: Record<CriterionId, { vi: string; ja: string; drillVi: string; drillJa: string }> = {
  '1.1_spine_angle': {
    vi: 'Góc nghiêng cột sống khi chuẩn bị',
    ja: 'アドレス時の前傾角度',
    drillVi: 'Đứng trước gương, đặt gậy dọc sống lưng để cảm nhận góc gập hông tự nhiên.',
    drillJa: '鏡の前で背中にクラブを当て、自然な前傾姿勢を確認しましょう。',
  },
  '1.2_knee_flex': {
    vi: 'Độ khuỵu đầu gối tư thế chuẩn bị',
    ja: 'アドレス時の膝の曲げ具合',
    drillVi: 'Hơi chùng gối nhẹ như tư thế thủ môn, giữ trọng tâm vào phần ức bàn chân.',
    drillJa: '膝を軽く緩め、母指球にバランスよく体重を乗せましょう。',
  },
  '1.3_head_neck_arms_setup': {
    vi: 'Tư thế đầu, cổ và thả lỏng tay',
    ja: '頭・首の角度と腕のリラックス',
    drillVi: 'Thả lỏng vai và cánh tay rơi tự nhiên dưới cằm trước khi cầm gậy.',
    drillJa: '肩の力を抜き、腕が自然に真下に垂れる位置でグリップしましょう。',
  },
  '2.1_neck_turn': {
    vi: 'Góc quay cổ tương đối khi đưa gậy lên',
    ja: 'バックスイング時の首の回旋角度',
    drillVi: 'Tập xoay vai dưới cằm ổn định, tránh vặn cổ quá mức hoặc quay đầu theo gậy.',
    drillJa: '顎の下で肩を回す意識を持ち、首を過度にひねらないようにしましょう。',
  },
  '2.2_head_stability': {
    vi: 'Độ ổn định trục đầu',
    ja: '頭の位置の安定性',
    drillVi: 'Tập vung nửa biên độ và giữ mắt cố định vào vị trí bóng đến sau khi chạm bóng.',
    drillJa: 'ハーフスイングでボールの位置を見続け、頭のブレを抑える練習をしましょう。',
  },
  '2.3_anti_early_head_lift': {
    vi: 'Chống ngẩng đầu sớm khi chạm bóng',
    ja: 'インパクト前のヘッドアップ防止',
    drillVi: 'Đếm thầm "1-2" sau khi chạm bóng rồi mới ngẩng mặt nhìn quỹ đạo bóng.',
    drillJa: 'インパクト後「1・2」と心の中で数えてから顔を上げる意識を持ちましょう。',
  },
  '3.1_shoulder_turn': {
    vi: 'Biên độ xoay vai ở đỉnh cú đánh',
    ja: 'トップでの肩の回転量',
    drillVi: 'Đặt gậy ngang ngực và tập xoay vai dẫn hướng lưng về phía mục tiêu trong biên độ thoải mái.',
    drillJa: '胸の前でクラブを持ち、無理のない範囲で背中がターゲットを向くまで回転練習しましょう。',
  },
  '3.2_hip_xfactor': {
    vi: 'Xoay hông và độ tách vai–hông (X-Factor)',
    ja: '腰の回転と捻転差（Xファクター）',
    drillVi: 'Giữ hông xoay gọn tại chỗ, tránh trượt hông ngang sang chân sau khi đưa gậy lên.',
    drillJa: '右腰が横に流れないよう、その場でコンパクトに回転させる練習をしましょう。',
  },
  '3.3_maintain_spine_angle': {
    vi: 'Giữ nguyên góc cột sống khi chạm bóng',
    ja: 'インパクト時の前傾角度キープ',
    drillVi: 'Tập chạm mông nhẹ vào tường khi vung không bóng để tránh đứng thẳng người sớm.',
    drillJa: '壁にお尻を軽くつけた素振りで、起き上がり（アーリーエクステンション）を防ぎましょう。',
  },
  '4.1_lead_arm_extension': {
    vi: 'Độ duỗi thẳng cánh tay dẫn',
    ja: 'リード腕の伸び',
    drillVi: 'Tập vung 70% lực và giữ cánh tay dẫn duỗi tự nhiên từ lúc bắt đầu đến đỉnh cú đánh.',
    drillJa: '7割の力感で、テークバックからトップまで左腕を自然に伸ばす意識で振りましょう。',
  },
  '4.2_impact_posture': {
    vi: 'Tư thế chạm bóng (Impact)',
    ja: 'インパクトの姿勢',
    drillVi: 'Dẫn hông mở nhẹ trước vai khi hạ gậy để tay đi qua bóng mượt mà không bị co gập.',
    drillJa: 'ダウンスイングで腰を先に開き、腕がスムーズに振り抜けるスペースを作りましょう。',
  },
  '4.3_tempo': {
    vi: 'Nhịp điệu cú đánh (Tempo)',
    ja: 'スイングテンポ（リズム）',
    drillVi: 'Đếm nhịp đều "1 - 2 - 3" khi đưa gậy lên và "4" khi hạ gậy chạm bóng.',
    drillJa: '「1・2・3」でゆっくり上げ、「4」で振り下ろす3:1のリズムを意識しましょう。',
  },
  '5.1_weight_shift_finish': {
    vi: 'Chuyển trọng tâm và xoay hết thân khi kết thúc',
    ja: 'フィニッシュでの体重移動と体の回転',
    drillVi: 'Kết thúc cú đánh với ngực hướng thẳng mục tiêu và gót chân sau nhấc hoàn toàn.',
    drillJa: 'フィニッシュで胸をターゲットに向け、後ろ足のかかとをしっかり上げましょう。',
  },
  '5.2_finish_balance': {
    vi: 'Giữ thăng bằng sau cú đánh',
    ja: 'フィニッシュ後のバランス保持',
    drillVi: 'Giữ nguyên tư thế kết thúc ít nhất 2 giây sau mỗi cú đánh tại sân tập.',
    drillJa: '打ち終わった後、フィニッシュ姿勢を2秒間キープする習慣をつけましょう。',
  },
}

/**
 * Deterministic bilingual VI/JA advice generator.
 * Guarantees instant fallback (< 5ms) if LLM API is disabled, offline, or times out.
 */
export function generateRuleBasedAdvice(
  scoring: ScoringResult,
  profile: PlayerProfileInput,
): { vi: StructuredAdvice; ja: StructuredAdvice } {
  const allCriteria = scoring.categories
    .flatMap((c) => c.criteria)
    .filter((c) => c.status !== 'unavailable')

  const strengthsList = [...allCriteria]
    .filter((c) => c.status === 'pass')
    .sort((a, b) => b.score / b.effectiveMaxPoints - a.score / a.effectiveMaxPoints)
    .slice(0, 3)

  const fixesList = [...allCriteria]
    .filter((c) => c.status === 'needs_adjustment')
    .sort((a, b) => a.score / a.effectiveMaxPoints - b.score / b.effectiveMaxPoints)
    .slice(0, 3)

  const hasInjury = profile.injuries.length > 0

  const summaryVi =
    scoring.totalScore >= 85
      ? 'Cú swing hài hòa, trục cơ thể và khả năng giữ thăng bằng rất ổn định.'
      : scoring.totalScore >= 70
        ? 'Nền tảng kỹ thuật khá tốt và phù hợp thể trạng; chỉ cần tinh chỉnh vài chi tiết nhỏ.'
        : scoring.totalScore >= 50
          ? 'Đã hình thành khung động tác cơ bản; tập trung sửa 2–3 lỗi ưu tiên bên dưới để ổn định hơn.'
          : 'Tư thế nền tảng và trục chuyển động còn sai lệch; nên tập chậm lại từ các nguyên tắc cơ bản.'

  const summaryJa =
    scoring.totalScore >= 85
      ? '非常にバランスの取れたスイングで、軸とフィニッシュが安定しています。'
      : scoring.totalScore >= 70
        ? '体格に合った良いフォームです。細部を微調整するとさらに安定します。'
        : scoring.totalScore >= 50
          ? '基本の形はできています。下の優先ポイント2〜3点に絞って練習しましょう。'
          : '基本姿勢とスイング軸に課題があります。ゆっくりとした基本動作から見直しましょう。'

  const safetyNoteVi = hasInjury
    ? ' (Ưu tiên biên độ an toàn phù hợp tình trạng chấn thương đã khai báo.)'
    : ''
  const safetyNoteJa = hasInjury
    ? '（申告された怪我に配慮し、無理のない可動域を優先しています。）'
    : ''

  return {
    vi: {
      summary: summaryVi + safetyNoteVi,
      strengths: strengthsList.length
        ? strengthsList.map((c) => `${CRITERION_LABELS[c.id].vi} đạt mức ổn định (${c.measuredValue}${c.targetRange.unit}).`)
        : ['Hoàn thành trọn vẹn chuyển động swing theo đúng trình tự 5 pha.'],
      priorityFixes: fixesList.length
        ? fixesList.map(
            (c) =>
              `Cần cải thiện ${CRITERION_LABELS[c.id].vi.toLowerCase()} (đo được ${c.measuredValue}${c.targetRange.unit}, ngưỡng khuyến nghị ${c.targetRange.min}–${c.targetRange.max}${c.targetRange.unit}).`,
          )
        : ['Duy trì nhịp điệu đều và giữ thăng bằng lâu hơn ở tư thế kết thúc.'],
      drills: fixesList.length
        ? fixesList.slice(0, 2).map((c) => CRITERION_LABELS[c.id].drillVi)
        : [CRITERION_LABELS['4.3_tempo'].drillVi],
    },
    ja: {
      summary: summaryJa + safetyNoteJa,
      strengths: strengthsList.length
        ? strengthsList.map((c) => `${CRITERION_LABELS[c.id].ja}が安定しています（実測 ${c.measuredValue}${c.targetRange.unit}）。`)
        : ['5つのスイングフェーズを一連の流れで完了できています。'],
      priorityFixes: fixesList.length
        ? fixesList.map(
            (c) =>
              `${CRITERION_LABELS[c.id].ja}を調整しましょう（実測 ${c.measuredValue}${c.targetRange.unit} / 目安 ${c.targetRange.min}〜${c.targetRange.max}${c.targetRange.unit}）。`,
          )
        : ['一定のリズムを保ち、フィニッシュの静止時間を延ばしましょう。'],
      drills: fixesList.length
        ? fixesList.slice(0, 2).map((c) => CRITERION_LABELS[c.id].drillJa)
        : [CRITERION_LABELS['4.3_tempo'].drillJa],
    },
  }
}
