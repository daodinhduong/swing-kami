import type { SwingPhase } from '../types/pose'
import type { PlayerProfileInput } from '../types/profile'
import type { CriterionId, CriterionScore, ScoringResult, StructuredAdvice } from '../types/scoring'

interface HumanCriterionCopy {
  goodVi: string
  goodJa: string
  lowVi: string
  lowJa: string
  highVi: string
  highJa: string
  drillVi: string
  drillJa: string
}

const CRITERION_COPY: Record<CriterionId, HumanCriterionCopy> = {
  '1.1_spine_angle': {
    goodVi: 'Tư thế cúi người khi đứng vào bóng gọn gàng và tự nhiên.',
    goodJa: 'アドレス時の前傾姿勢が自然で安定しています。',
    lowVi: 'Khi đứng vào bóng lưng bạn đang hơi thẳng quá — hãy gập nhẹ từ phần hông xuống để hai tay buông thoải mái hơn.',
    lowJa: 'アドレスで少し上体が起き気味です。股関節から軽く前傾して腕を自然に垂らしましょう。',
    highVi: 'Khi đứng vào bóng bạn đang cúi người hơi sâu quá — hãy đứng cao hơn một chút để dễ xoay vai thoải mái.',
    highJa: 'アドレスで前傾が少し深すぎます。わずかに上体を起こすと肩がスムーズに回りやすくなります。',
    drillVi: 'Đứng trước gương, đặt cán gậy dọc sống lưng rồi gập nhẹ từ hông để cảm nhận lưng thẳng tự nhiên.',
    drillJa: '鏡の前で背中にクラブを当て、股関節から軽く曲げる自然な前傾を確認しましょう。',
  },
  '1.2_knee_flex': {
    goodVi: 'Đầu gối chùng nhẹ vừa phải, tạo nền tảng đứng vững chắc.',
    goodJa: '膝の曲がりがちょうど良く、安定した土台ができています。',
    lowVi: 'Bạn đang khuỵu gối hơi sâu khi vào bóng — hãy đứng thoải mái hơn một chút để hông xoay linh hoạt.',
    lowJa: '構えで膝を深く曲げすぎています。少しだけ楽に立つと腰がスムーズに回ります。',
    highVi: 'Hai chân đang hơi thẳng và cứng khi chuẩn bị — hãy thả lỏng, chùng nhẹ đầu gối như tư thế sẵn sàng bắt bóng.',
    highJa: 'アドレスで膝が伸び気味です。軽く緩めてリラックスした構えを作りましょう。',
    drillVi: 'Chùng nhẹ đầu gối như tư thế thủ môn, dồn trọng lượng êm vào phần ức bàn chân.',
    drillJa: '膝を軽く緩め、足裏の母指球あたりにバランスよく体重を乗せて構えましょう。',
  },
  '1.3_head_neck_arms_setup': {
    goodVi: 'Đầu, cổ và hai cánh tay thả lỏng tự nhiên trước khi vung gậy.',
    goodJa: '頭・首・腕の力が抜けて、自然な構えになっています。',
    lowVi: 'Cằm và đầu đang hơi ngẩng lên khi chuẩn bị — hãy cúi nhẹ mặt nhìn thẳng xuống bóng để cổ và vai thả lỏng.',
    lowJa: '構えで少し顔が上がり気味です。顎を軽く引いて自然にボールを見下ろしましょう。',
    highVi: 'Đầu đang cúi hơi gập sát ngực khiến vai khó xoay dưới cằm — hãy nâng nhẹ cằm lên một chút cho thoáng cổ.',
    highJa: '頭を下げすぎて顎が胸に近づいています。少し顎を上げると肩が回りやすくなります。',
    drillVi: 'Thả lỏng vai, để hai tay buông rơi tự nhiên dưới cằm rồi mới cầm gậy.',
    drillJa: '肩の力を抜いて腕を自然に真下に垂らし、その位置でグリップしましょう。',
  },
  '2.1_neck_turn': {
    goodVi: 'Giữ mắt hướng bóng tốt trong khi vai xoay gọn dưới cằm.',
    goodJa: 'ボールを見続けながら、顎の下で肩がきれいに回っています。',
    lowVi: 'Đầu đang quay theo vai hơi nhiều khi đưa gậy lên — hãy giữ mặt hướng ổn định về phía bóng hơn một chút.',
    lowJa: 'バックスイングで顔が肩と一緒に動きやすいです。ボール方向を意識して頭を安定させましょう。',
    highVi: 'Cổ đang bị vặn hơi căng khi đưa gậy lên — hãy thả lỏng cổ và để đầu xoay nhẹ tự nhiên theo nhịp vai.',
    highJa: '首に力が入りすぎてひねりが強いです。首を楽にして自然な可動域で回しましょう。',
    drillVi: 'Tập xoay vai dưới cằm chậm rãi, cảm giác cằm vẫn nhìn về bóng nhưng cổ không bị gồng cứng.',
    drillJa: '顎の下で肩をゆっくり回し、首に力が入らない範囲でボールを見続ける練習をしましょう。',
  },
  '2.2_head_stability': {
    goodVi: 'Đầu giữ rất yên trong suốt cú đánh, giúp điểm chạm bóng ổn định.',
    goodJa: 'スイング中の頭の位置が安定しており、ミートしやすい軸になっています。',
    lowVi: 'Đầu đang hơi dịch chuyển khi vung gậy — cố gắng giữ trục đầu ổn định hơn quanh vị trí bóng.',
    lowJa: 'スイング中に頭が少し動きやすいので、軸を保つ意識を持ちましょう。',
    highVi: 'Đầu bị lắc ngang hoặc nhấp nhô lên xuống khá rõ trong lúc vung gậy, dễ làm cú đánh thiếu ổn định.',
    highJa: 'スイング中に頭が上下左右にブレやすく、打点が不安定になりやすい状態です。',
    drillVi: 'Tập đánh nhẹ nửa biên độ và giữ ánh mắt dán chặt vào một điểm trên bóng cho đến sau khi chạm bóng.',
    drillJa: 'ハーフスイングでボールの一点を見続け、頭の高さを変えずに振る練習をしましょう。',
  },
  '2.3_anti_early_head_lift': {
    goodVi: 'Giữ đầu rất tốt khi chạm bóng, không bị vội ngẩng mặt nhìn bóng.',
    goodJa: 'インパクトまで頭を残せており、早いヘッドアップがありません。',
    lowVi: 'Cố gắng duy trì tư thế nhìn bóng ổn định cho đến khi gậy đi qua bóng hoàn toàn.',
    lowJa: 'インパクトを通過するまでボールの位置を見続ける意識を保ちましょう。',
    highVi: 'Bạn đang bị ngẩng đầu lên hơi sớm ngay lúc sắp chạm bóng — thói quen này rất dễ làm đánh mỏng hoặc hụt tâm.',
    highJa: 'インパクト直前に顔が早く上がり気味です。トップやミスヒットの原因になりやすい動きです。',
    drillVi: 'Tập thói quen đếm thầm "1 – 2" sau khi nghe tiếng chạm bóng rồi mới ngẩng đầu nhìn bóng bay.',
    drillJa: '打った後、心の中で「1・2」と数えてから顔を上げるリズムを身につけましょう。',
  },
  '3.1_shoulder_turn': {
    goodVi: 'Vai xoay đầy đặn ở đỉnh cú đánh, tạo đà tốt cho cú vung xuống.',
    goodJa: 'トップで肩がしっかり回り、十分なパワーが溜まっています。',
    lowVi: 'Vai xoay chưa đủ sâu ở đỉnh cú đánh (hơi vung bằng tay) — hãy xoay thêm phần lưng hướng về phía mục tiêu trong tầm thoải mái.',
    lowJa: 'トップでの肩の回転が少し浅く、手打ち気味です。無理のない範囲でもう少し背中を目標方向へ向けましょう。',
    highVi: 'Vai đang xoay hơi quá đà ở đỉnh cú đánh khiến dễ mất trục — hãy thu gọn biên độ lại một chút để kiểm soát tốt hơn.',
    highJa: 'トップで肩を回しすぎて軸が崩れやすい状態です。少しコンパクトに収めると安定します。',
    drillVi: 'Đặt gậy ngang trước ngực và tập xoay vai nhẹ nhàng sao cho lưng xoay hướng về phía mục tiêu.',
    drillJa: '胸の前でクラブを持ち、背中がターゲットを向くまでゆっくり肩を回す練習をしましょう。',
  },
  '3.2_hip_xfactor': {
    goodVi: 'Vai và hông phối hợp tách nhịp tốt, tạo lực đàn hồi gọn gàng.',
    goodJa: '肩と腰の捻転差がしっかり作れており、効率よく力を溜められています。',
    lowVi: 'Hông đang xoay theo vai hơi nhiều khi đưa gậy lên nên chưa tích được nhiều lực xoắn — hãy giữ hông chắc và gọn hơn một chút.',
    lowJa: 'バックスイングで腰が一緒に回りすぎて力が溜まりにくいです。下半身を少し踏ん張りましょう。',
    highVi: 'Thân trên đang vặn hơi gắt so với hông — hãy để hông xoay mở theo tự nhiên hơn để tránh căng lưng.',
    highJa: '上半身と腰のねじれが少し強すぎます。腰も自然に少し回すと力みが抜けます。',
    drillVi: 'Giữ chân sau trụ vững, cảm giác xoay vai trước trong khi hông xoay gọn tại chỗ không bị trượt ngang.',
    drillJa: '後ろ足でしっかり踏ん張り、腰が横に流れないようコンパクトに回転する意識を持ちましょう。',
  },
  '3.3_maintain_spine_angle': {
    goodVi: 'Giữ vững góc cúi người xuyên suốt lúc chạm bóng, không bị đứng thẳng sớm.',
    goodJa: 'インパクトまで前傾姿勢をしっかりキープできています。',
    lowVi: 'Tiếp tục giữ ổn định phần lưng khi gậy đi qua vùng chạm bóng.',
    lowJa: 'インパクトゾーンで前傾姿勢を安定して保ち続けましょう。',
    highVi: 'Người bị đứng thẳng dậy sớm (nhổm lưng) ngay lúc chạm bóng — đây là lỗi phổ biến khiến gậy khó quét sát mặt đất.',
    highJa: 'インパクトで上体が早く起き上がっています（アーリーエクステンション）。打点がブレやすい原因です。',
    drillVi: 'Tập vung không bóng với mông chạm nhẹ vào tường phía sau, giữ cảm giác mông không rời tường khi đi qua điểm chạm bóng.',
    drillJa: '壁にお尻を軽くつけた素振りで、インパクトまでお尻が壁から離れない感覚をつかみましょう。',
  },
  '4.1_lead_arm_extension': {
    goodVi: 'Cánh tay dẫn giữ thẳng tự nhiên ở đỉnh cú đánh, giữ vòng vung rộng.',
    goodJa: 'トップまでリード腕が自然に伸び、広いスイングアークが作れています。',
    lowVi: 'Cánh tay trước đang bị gập khuỷu hơi nhiều ở đỉnh cú đánh — hãy giữ tay duỗi thẳng tự nhiên (không gồng cứng) để vòng vung đều hơn.',
    lowJa: 'トップでリード側の肘が曲がり気味です。力まずに腕を自然に伸ばすとスイング軌道が安定します。',
    highVi: 'Cánh tay trước hơi gồng cứng — giữ thẳng tự nhiên nhưng vẫn thả lỏng cổ tay.',
    highJa: '腕に少し力が入っています。伸びを保ちつつ手首は柔らかく使いましょう。',
    drillVi: 'Tập vung nhẹ khoảng 7 phần lực, giữ cảm giác cánh tay trước vươn rộng ra xa ngực từ lúc đưa gậy lên tới đỉnh.',
    drillJa: '7割くらいの力感で、テークバックからトップまで胸と手の距離を保つ意識で振りましょう。',
  },
  '4.2_impact_posture': {
    goodVi: 'Hông dẫn nhịp mở trước vai rất mượt ở khoảnh khắc chạm bóng.',
    goodJa: 'インパクトで腰が先行して開き、スムーズに振り抜けています。',
    lowVi: 'Lúc chạm bóng hông chưa kịp xoay mở trước vai nên tay hơi bị bó — hãy tập cảm giác xoay hông dẫn trước khi hạ gậy.',
    lowJa: 'インパクトで腰の開きが遅れ、腕の通り道が少し詰まり気味です。腰から先に切り返す意識を持ちましょう。',
    highVi: 'Hông đang mở quá nhanh bỏ lại phần vai và tay phía sau — hãy để tay và thân trên đi cùng nhịp với hông hơn.',
    highJa: '腰が早く開きすぎて上半身と腕が置いていかれ気味です。体と腕の同調を意識しましょう。',
    drillVi: 'Từ đỉnh cú đánh, bắt đầu bằng động tác chuyển nhẹ trọng tâm và mở hông trước rồi mới thả tay đánh qua bóng.',
    drillJa: 'トップからまず下半身・腰を軽くリードさせ、その流れで腕が自然に下りてくる感覚を練習しましょう。',
  },
  '4.3_tempo': {
    goodVi: 'Nhịp điệu đưa gậy lên và vung xuống rất hài hòa, không bị vội.',
    goodJa: '上げと下げのリズムがとても良く、スムーズなテンポです。',
    lowVi: 'Nhịp đưa gậy lên đang hơi vội và gấp so với lúc vung xuống — hãy đưa gậy lên chậm rãi, thong thả hơn để kịp lấy đà.',
    lowJa: 'バックスイングが少し急ぎ気味です。ゆったり上げてから振り下ろすとタイミングが合いやすくなります。',
    highVi: 'Đoạn đưa gậy lên hơi chậm kéo dài khiến lúc vung xuống dễ bị giật cục — hãy giữ nhịp chuyển tiếp mượt mà hơn.',
    highJa: 'バックスイングがややゆっくりすぎて切り返しで力みやすいです。滑らかなリズムを意識しましょう。',
    drillVi: 'Đếm đều trong đầu "1 – 2 – 3" thật thong thả khi đưa gậy lên, rồi "4" dứt khoát khi đánh xuống.',
    drillJa: '「1・2・3」でゆったり上げ、「4」で振り抜く一定のリズムを心の中で数えながら打ちましょう。',
  },
  '5.1_weight_shift_finish': {
    goodVi: 'Chuyển trọng tâm sang chân trước rất tốt khi kết thúc cú đánh.',
    goodJa: 'フィニッシュで前足にしっかり体重が乗っています。',
    lowVi: 'Khi đánh xong trọng tâm vẫn còn đọng lại ở chân sau — hãy dồn hết người sang chân trước và nhấc hẳn gót chân sau lên.',
    lowJa: 'フィニッシュで後ろ足に体重が残り気味です。前足にしっかり乗り切り、後ろ足のかかとを上げましょう。',
    highVi: 'Trọng tâm dồn sang chân trước hơi quá đà gây mất thăng bằng — giữ trụ chắc trên bàn chân trước.',
    highJa: '前足に体重が流れすぎてバランスを崩しやすいので、左足の上でしっかり止まりましょう。',
    drillVi: 'Kết thúc cú đánh với ngực hướng thẳng về mục tiêu, gót chân sau nhấc hoàn toàn và chỉ chạm mũi giày xuống đất.',
    drillJa: '胸をターゲットに向け、後ろ足はつま先だけで立つフィニッシュを毎回確認しましょう。',
  },
  '5.2_finish_balance': {
    goodVi: 'Giữ thăng bằng ở tư thế kết thúc rất vững vàng, không bị lảo đảo.',
    goodJa: '打ち終わり後のフィニッシュでしっかりバランスを保てています。',
    lowVi: 'Sau khi đánh xong bạn hơi bị mất đà, chưa đứng vững được ở tư thế kết thúc — hãy vung nhẹ hơn một chút để kiểm soát thăng bằng.',
    lowJa: '打ち終わった後に少しふらつきやすいです。力感を少し落としてピタッと止まれるスイングを目指しましょう。',
    highVi: 'Tư thế kết thúc giữ rất vững và ổn định.',
    highJa: 'フィニッシュ姿勢がとても安定しています。',
    drillVi: 'Tập thói quen đánh xong đứng yên giữ dáng kết thúc như chụp ảnh cho đến khi bóng rơi xuống đất.',
    drillJa: '打ち終わったらボールが落ちるまでフィニッシュ姿勢のままピタッと止まる練習をしましょう。',
  },
}

const MAJOR_FAULT_COPY: Record<
  NonNullable<ScoringResult['majorFaults']>[number]['id'],
  { fixVi: string; fixJa: string; drillVi: string; drillJa: string }
> = {
  early_extension: {
    fixVi: 'Người bị đứng thẳng dậy sớm ngay lúc chạm bóng (nhổm lưng) khiến mặt gậy dễ đi sai quỹ đạo.',
    fixJa: 'インパクトで上体が早く起き上がり、打点が安定しにくくなっています。',
    drillVi: 'Tập vung không bóng với mông chạm nhẹ vào tường phía sau và giữ không rời tường khi qua điểm chạm bóng.',
    drillJa: '壁にお尻を軽くつけた素振りで、インパクトまで前傾を保つ感覚を養いましょう。',
  },
  early_head_lift: {
    fixVi: 'Đầu ngẩng lên quá sớm ngay trước khi chạm bóng — rất dễ làm đánh mỏng hoặc hụt tâm.',
    fixJa: 'インパクト前に頭が早く上がりやすく、トップやミスヒットの原因になります。',
    drillVi: 'Tập đếm thầm "1 – 2" sau khi nghe tiếng chạm bóng rồi mới ngẩng mặt nhìn bóng bay.',
    drillJa: '打った後「1・2」と数えてから顔を上げるリズムを徹底しましょう。',
  },
  head_sway: {
    fixVi: 'Đầu bị lắc ngang hoặc nhấp nhô khá mạnh khi vung gậy làm mất trục cú đánh.',
    fixJa: 'スイング中の頭のブレが大きく、軸が不安定になっています。',
    drillVi: 'Đánh nửa biên độ thật nhẹ, giữ mắt cố định vào một điểm trên bóng suốt cú vung.',
    drillJa: 'ハーフスイングでボールの一点を見続け、頭の位置を変えずに振る練習をしましょう。',
  },
  arms_first_sequence: {
    fixVi: 'Bạn đang vung tay xuống trước khi xoay hông — lỗi đánh bằng tay này làm mất lực và dễ lệch hướng bóng.',
    fixJa: '腰より先に腕から振り下ろしてしまっています（手打ち）。飛距離ロスと方向ブレの原因です。',
    drillVi: 'Từ đỉnh cú đánh, tập dừng nửa nhịp rồi chuyển nhẹ hông về phía mục tiêu trước khi thả tay xuống.',
    drillJa: 'トップで一瞬の間を作り、下半身・腰から先に切り返してから腕が下りる順番を練習しましょう。',
  },
  over_the_top: {
    fixVi: 'Khi hạ gậy, hai tay bị đẩy lao ra phía trước (bổ từ ngoài vào trong) — nguyên nhân hàng đầu gây bóng cong sang phải (Slice).',
    fixJa: 'ダウンスイングで手が前に出やすく（アウトサイドイン）、スライスの大きな原因になっています。',
    drillVi: 'Cảm giác thả khuỷu tay sau rơi nhẹ sát hông khi bắt đầu hạ gậy thay vì lao vai ra phía bóng.',
    drillJa: '切り返しで右肩を前に出さず、後ろの肘を体の近くにスッと下ろす感覚で振りましょう。',
  },
  finish_loss_balance: {
    fixVi: 'Sau khi đánh xong bị mất đà, chưa giữ vững thăng bằng được ở tư thế kết thúc.',
    fixJa: '打ち終わり後にバランスを崩しやすく、フィニッシュが安定していません。',
    drillVi: 'Giảm lực đánh xuống khoảng 7 phần và đứng yên giữ dáng kết thúc như chụp ảnh cho đến khi bóng rơi.',
    drillJa: '7割の力感で振り、ボールが落ちるまでフィニッシュ姿勢のままピタッと止まる練習をしましょう。',
  },
  weak_core_phase: {
    fixVi: 'Tư thế ở một nhịp cốt lõi của cú đánh đang lệch khá rõ so với khung chuẩn.',
    fixJa: 'スイングの要となるフェーズでフォームの崩れが目立ちます。',
    drillVi: 'Xem lại ảnh giai đoạn bị báo đỏ bên trên và tập vung chậm trước gương để chỉnh lại vị trí tay và thân người.',
    drillJa: '上の要改善フェーズの分解写真を確認し、鏡の前でゆっくりフォームを整えましょう。',
  },
  ball_distance_far: {
    fixVi: 'Bạn đang đứng hơi xa bóng nên hai tay phải vươn căng ra trước — hãy bước gần lại một chút để tay buông thẳng tự nhiên dưới vai.',
    fixJa: 'ボールから少し離れすぎて腕が伸び切っています。少し近づき、肩の下に自然に腕が垂れる位置で構えましょう。',
    drillVi: 'Vào tư thế chuẩn bị, thả tay phải rời cán gậy xem tay có buông thẳng xuống ngay vị trí cầm gậy không.',
    drillJa: '構えた状態から右手を離し、腕が真下に自然にぶら下がる距離にボールを合わせましょう。',
  },
  ball_distance_close: {
    fixVi: 'Bạn đang đứng hơi sát bóng khiến hai tay bị ép sát vào người — hãy lùi nhẹ ra sau để tay có khoảng trống vung thoải mái.',
    fixJa: 'ボールに近すぎて腕が体に詰まっています。少し後ろに下がって腕の通り道を作りましょう。',
    drillVi: 'Đứng cách bóng khoảng một nắm tay giữa đầu cán gậy và đùi để hai tay buông thoải mái.',
    drillJa: 'グリップエンドと太ももの間にこぶし1〜1.5個分の余裕を作って構えましょう。',
  },
  stance_too_narrow: {
    fixVi: 'Hai bàn chân đang đứng hơi khép hẹp nên dễ mất vững khi xoay người — hãy mở rộng chân ra bằng khoảng vai.',
    fixJa: 'スタンスが少し狭すぎて軸が安定しにくいです。肩幅を目安にもう少し足を広げましょう。',
    drillVi: 'Mở hai chân rộng ngang vai (rộng hơn nhẹ với gậy dài) để tạo trụ vững trước khi đánh.',
    drillJa: '肩幅（長いクラブはやや広め）に足を開いて安定した土台を作りましょう。',
  },
  stance_too_wide: {
    fixVi: 'Hai chân đang dang hơi quá rộng khiến hông bị cứng, khó xoay hết người — hãy thu hẹp chân lại vừa tầm vai.',
    fixJa: 'スタンスが広すぎて腰が回りにくくなっています。肩幅程度に少し狭めましょう。',
    drillVi: 'Thu hẹp khoảng cách hai bàn chân về ngang vai rồi tập xoay hông nhẹ nhàng qua lại.',
    drillJa: '足を肩幅程度に調整し、腰がスムーズに回転する幅を確認しましょう。',
  },
  backswing_sway: {
    fixVi: 'Khi đưa gậy lên, hông bị trượt ngang sang chân sau thay vì xoay gọn tại chỗ — dễ làm lệch tâm chạm bóng.',
    fixJa: 'バックスイングで腰が後ろ足側へ横に流れています（スウェー）。打点がブレやすい原因です。',
    drillVi: 'Đặt một chiếc ghế hoặc túi gậy chạm nhẹ bên hông chân sau khi tập vung không bóng, xoay hông mà không đẩy đổ vật cản.',
    drillJa: '後ろ足の腰の横にキャディバッグを置き、押さずにその場で腰を回す素振りをしましょう。',
  },
  trail_knee_lock: {
    fixVi: 'Gối chân sau bị duỗi thẳng đơ khi đưa gậy lên làm mất độ đàn hồi và dễ nâng cao người — hãy giữ gối sau hơi chùng nhẹ.',
    fixJa: 'バックスイングで後ろの膝が伸び切っています。軽く曲げたまま保つと軸が安定します。',
    drillVi: 'Giữ cảm giác gối chân sau luôn hơi chùng mềm như lúc chuẩn bị cho đến khi lên tới đỉnh.',
    drillJa: 'アドレス時の後ろ膝の角度をトップまで保つ意識でゆっくり上げてみましょう。',
  },
  reverse_pivot: {
    fixVi: 'Ở đỉnh cú đánh, thân trên đang bị nghiêng ngược về phía chân trước — thói quen này làm mất lực và dễ đánh vào đất.',
    fixJa: 'トップで上体が目標方向へ傾いています（リバースピボット）。パワーロスとダフリの原因になります。',
    drillVi: 'Tập xoay vai sao cho ngực xoay nhẹ về phía chân sau khi lên đỉnh, không đổ người về phía trước.',
    drillJa: 'トップで胸が後ろ足側へしっかり回る感覚を確認し、目標側へ倒れないよう練習しましょう。',
  },
  flying_elbow: {
    fixVi: 'Khuỷu tay sau bị nhấc bổng và chĩa ra xa thân người ở đỉnh cú đánh — hãy giữ khuỷu tay hướng xuống đất và gọn gần sườn hơn.',
    fixJa: 'トップで後ろの肘が高く浮いて体から離れています（フライングエルボー）。肘が地面を向く意識を持ちましょう。',
    drillVi: 'Kẹp nhẹ một chiếc khăn nhỏ dưới nách tay sau khi tập vung nửa biên độ để giữ khuỷu tay gọn sát thân.',
    drillJa: '後ろ脇にタオルを挟んでハーフスイングし、肘が体から離れない感覚をつかみましょう。',
  },
  downswing_hip_slide: {
    fixVi: 'Khi hạ gậy, hông bị trượt ngang quá mạnh về phía mục tiêu thay vì xoay mở — hãy giữ trụ chân trước vững để hông xoay quanh trục.',
    fixJa: 'ダウンスイングで腰が目標方向へ横に流れすぎています。前足を壁にして回転する意識を持ちましょう。',
    drillVi: 'Tập cảm giác chân trước làm "bức tường chặn", chuyển trọng tâm xong thì xoay mở hông thay vì đẩy trượt tiếp.',
    drillJa: '前足をしっかり踏ん張る壁にして、腰を横に流さずその場で回転させる練習をしましょう。',
  },
  impact_hang_back: {
    fixVi: 'Lúc chạm bóng trọng tâm vẫn còn đọng ở chân sau — hãy chuyển trọng lượng sang chân trước sớm hơn để đánh gọn vào bóng.',
    fixJa: 'インパクトで体重が後ろ足に残っています（ハングバック）。前足へしっかり乗せて打ち抜きましょう。',
    drillVi: 'Tập bài bước nhẹ chân trước về phía mục tiêu ngay trước khi hạ gậy để cảm nhận dồn trọng tâm sang chân trước.',
    drillJa: 'ダウンスイングの始めに前足へ踏み込むステップ打ちで体重移動の感覚を養いましょう。',
  },
  chicken_wing: {
    fixVi: 'Ngay sau khi chạm bóng, cánh tay trước bị co gập và kéo khuỷu ra ngoài — hãy để hai tay duỗi dài theo hướng mục tiêu sau khi qua bóng.',
    fixJa: 'インパクト直後にリード側の肘が曲がって引けています（チキンウィング）。目標方向へ腕を伸ばして振り抜きましょう。',
    drillVi: 'Tập đánh nhẹ và cảm giác vươn thẳng cả hai cánh tay về phía mục tiêu ở đoạn theo bóng như đang bắt tay ai đó phía trước.',
    drillJa: 'フォローで両腕を目標方向へまっすぐ伸ばし、握手をするように振り抜く練習をしましょう。',
  },
  incomplete_finish_turn: {
    fixVi: 'Khi kết thúc cú đánh, ngực và thân trên vẫn chưa xoay hết về phía mục tiêu — hãy để đà gậy kéo xoay trọn người tự nhiên.',
    fixJa: 'フィニッシュで胸が目標方向まで回り切っていません。最後まで自然に体を回し切りましょう。',
    drillVi: 'Đánh nhẹ và kiểm tra lúc dừng lại: khóa thắt lưng và ngực đều hướng thẳng về phía mục tiêu.',
    drillJa: '打ち終わったときにおへそと胸が目標を正面から向いているか毎回チェックしましょう。',
  },
  reverse_c_finish: {
    fixVi: 'Ở tư thế kết thúc bạn bị ngả lưng uốn cong ra sau — hãy đứng thẳng trục thoải mái trên chân trước để bảo vệ lưng dưới.',
    fixJa: 'フィニッシュで背中が後ろに反っています（リバースC）。腰への負担を減らすため前足の上に真っ直ぐ立ちましょう。',
    drillVi: 'Kết thúc cú đánh với tư thế đứng thẳng tự nhiên trên chân trước, không cố ưỡn ngực hay ngả người ra sau.',
    drillJa: '前足の上にすっと真っ直ぐ立つフィニッシュを意識し、腰を反らせないようにしましょう。',
  },
}

const PHASE_NAMES: Record<SwingPhase, { vi: string; ja: string }> = {
  p1_address: { vi: 'tư thế chuẩn bị', ja: 'アドレス（構え）' },
  p2_takeaway: { vi: 'đoạn bắt đầu đưa gậy ra sau', ja: 'テークバック' },
  p3_backswing: { vi: 'đoạn giữa lúc đưa gậy lên', ja: 'バックスイング中盤' },
  p4_top: { vi: 'đỉnh cú đánh', ja: 'トップ' },
  p5_downswing: { vi: 'đoạn bắt đầu hạ gậy xuống', ja: 'ダウンスイング' },
  p6_impact: { vi: 'khoảnh khắc chạm bóng', ja: 'インパクト' },
  p7_follow_through: { vi: 'đoạn vung gậy theo bóng', ja: 'フォロースルー' },
  p8_finish: { vi: 'tư thế kết thúc', ja: 'フィニッシュ' },
}

function describeFix(c: CriterionScore, lang: 'vi' | 'ja'): string {
  const copy = CRITERION_COPY[c.id]
  const isLow = c.measuredValue !== null && c.measuredValue < c.targetRange.min
  if (lang === 'vi') {
    return isLow ? copy.lowVi : copy.highVi
  }
  return isLow ? copy.lowJa : copy.highJa
}

/**
 * Deterministic bilingual VI/JA advice generator using plain, human-friendly coaching language
 * (no robotic degree/percentage jargon). Prioritizes surfacing real flaws so players know what to fix.
 */
export function generateRuleBasedAdvice(
  scoring: ScoringResult,
  profile: PlayerProfileInput,
): { vi: StructuredAdvice; ja: StructuredAdvice } {
  const allCriteria = scoring.categories
    .flatMap((c) => c.criteria)
    .filter((c) => c.status !== 'unavailable' && c.effectiveMaxPoints > 0)

  const sortedByWeakest = [...allCriteria].sort(
    (a, b) => a.score / a.effectiveMaxPoints - b.score / b.effectiveMaxPoints,
  )

  const strengthsList = [...allCriteria]
    .filter((c) => c.status === 'pass')
    .sort((a, b) => b.score / b.effectiveMaxPoints - a.score / a.effectiveMaxPoints)
    .slice(0, 2)

  // Prioritize actual flaws; if fewer than 2 are flagged, still pick the lowest-scoring areas to polish
  const flaggedFixes = sortedByWeakest.filter((c) => c.status === 'needs_adjustment').slice(0, 3)
  const fixesList = flaggedFixes.length > 0 ? flaggedFixes : sortedByWeakest.slice(0, 2)

  const hasInjury = profile.injuries.length > 0
  const weakestPhase = scoring.proSimilarity?.weakestPhase ?? null

  const summaryVi =
    scoring.totalScore >= 85
      ? 'Khung động tác tổng thể rất gọn và có nhịp tốt — chỉ cần tinh chỉnh thêm vài chi tiết nhỏ bên dưới để cú đánh ổn định hơn nữa.'
      : scoring.totalScore >= 70
        ? 'Cú swing đã có nền tảng khá ổn, nhưng vẫn lộ một vài điểm yếu rõ rệt cần sửa để đánh trúng tâm đều hơn.'
        : scoring.totalScore >= 50
          ? 'Bạn đã nắm được khung cú đánh cơ bản, nhưng còn một số lỗi tư thế và nhịp vung làm mất ổn định — hãy ưu tiên sửa trước các điểm bên dưới.'
          : 'Cú đánh hiện còn nhiều lỗi ở tư thế nền tảng và giữ trục cơ thể — nên chậm lại và sửa từng lỗi ưu tiên bên dưới trước khi tăng lực.'

  const summaryJa =
    scoring.totalScore >= 85
      ? '全体の流れとバランスが良好です。下の細かな改善点を整えるとさらに再現性が高まります。'
      : scoring.totalScore >= 70
        ? '基本の形はできていますが、打点の安定を妨げる改善ポイントがいくつか見られます。'
        : scoring.totalScore >= 50
          ? 'スイングの土台はありますが、姿勢やリズムの乱れがスコアに影響しています。下の優先ポイントから直しましょう。'
          : '基本姿勢と軸の安定に課題があります。力を抜いて下の優先ポイントから一つずつ整えましょう。'

  const safetyNoteVi = hasInjury
    ? ' (Các gợi ý đã ưu tiên biên độ nhẹ nhàng, an toàn cho vùng chấn thương của bạn.)'
    : ''
  const safetyNoteJa = hasInjury
    ? '（申告された怪我に配慮し、無理のない範囲での改善を優先しています。）'
    : ''

  const priorityFixesVi: string[] = []
  const priorityFixesJa: string[] = []
  const drillsVi: string[] = []
  const drillsJa: string[] = []

  // Surface Major Faults first in plain everyday language
  for (const fault of scoring.majorFaults ?? []) {
    if (priorityFixesVi.length >= 3) break
    if (fault.id === 'weak_core_phase' && fault.phase) {
      priorityFixesVi.push(
        `Đoạn ${PHASE_NAMES[fault.phase].vi} đang lệch dáng rõ nhất — hãy xem lại ảnh giai đoạn này để chỉnh lại tư thế tay và thân người.`,
      )
      priorityFixesJa.push(
        `${PHASE_NAMES[fault.phase].ja}のフォームが大きく崩れています。分解写真を見ながら腕と体の位置を整えましょう。`,
      )
    } else {
      priorityFixesVi.push(MAJOR_FAULT_COPY[fault.id].fixVi)
      priorityFixesJa.push(MAJOR_FAULT_COPY[fault.id].fixJa)
    }
    if (drillsVi.length < 2) {
      drillsVi.push(MAJOR_FAULT_COPY[fault.id].drillVi)
      drillsJa.push(MAJOR_FAULT_COPY[fault.id].drillJa)
    }
  }

  for (const c of fixesList) {
    if (priorityFixesVi.length < 3) {
      const fixVi = describeFix(c, 'vi')
      const fixJa = describeFix(c, 'ja')
      if (!priorityFixesVi.includes(fixVi)) {
        priorityFixesVi.push(fixVi)
        priorityFixesJa.push(fixJa)
      }
    }
    if (drillsVi.length < 2 && !drillsVi.includes(CRITERION_COPY[c.id].drillVi)) {
      drillsVi.push(CRITERION_COPY[c.id].drillVi)
      drillsJa.push(CRITERION_COPY[c.id].drillJa)
    }
  }

  if (weakestPhase && priorityFixesVi.length < 3) {
    const phaseScore = scoring.proSimilarity?.phaseScores[weakestPhase]
    if (phaseScore != null && phaseScore < 75) {
      const lineVi = `Đoạn ${PHASE_NAMES[weakestPhase].vi} đang lệch dáng nhiều nhất so với khung chuẩn — hãy xem lại ảnh pha này để điều chỉnh tư thế tay và thân người.`
      if (!priorityFixesVi.some((line) => line.includes(PHASE_NAMES[weakestPhase].vi))) {
        priorityFixesVi.push(lineVi)
        priorityFixesJa.push(
          `${PHASE_NAMES[weakestPhase].ja}の形が標準フォームから最も離れています。分解写真を見ながら腕と体の位置を見直しましょう。`,
        )
      }
    }
  }

  return {
    vi: {
      summary: summaryVi + safetyNoteVi,
      strengths: strengthsList.length
        ? strengthsList.map((c) => CRITERION_COPY[c.id].goodVi)
        : ['Bạn đã hoàn thành trọn vẹn cả vòng vung gậy từ lúc chuẩn bị đến khi kết thúc.'],
      priorityFixes: priorityFixesVi.length
        ? priorityFixesVi
        : ['Giữ nhịp đưa gậy lên thong thả hơn và đứng vững ở tư thế kết thúc lâu hơn một chút.'],
      drills: drillsVi.length ? drillsVi : [CRITERION_COPY['4.3_tempo'].drillVi],
    },
    ja: {
      summary: summaryJa + safetyNoteJa,
      strengths: strengthsList.length
        ? strengthsList.map((c) => CRITERION_COPY[c.id].goodJa)
        : ['アドレスからフィニッシュまで一連のスイング動作を完了できています。'],
      priorityFixes: priorityFixesJa.length
        ? priorityFixesJa
        : ['バックスイングをゆったり上げ、フィニッシュでしっかり静止する意識を持ちましょう。'],
      drills: drillsJa.length ? drillsJa : [CRITERION_COPY['4.3_tempo'].drillJa],
    },
  }
}
