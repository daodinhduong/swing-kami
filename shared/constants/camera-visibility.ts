import type { CameraView } from '../types/profile'
import type { CriterionId } from '../types/scoring'

/**
 * Defines which criteria are geometrically reliable from Face-On vs Down-The-Line (DTL).
 * Criteria marked `false` are flagged as occluded ("Không đủ dữ liệu từ góc quay này")
 * and their weight is automatically redistributed so total max score remains 100.
 */
export const CAMERA_OBSERVABILITY: Record<CameraView, Record<CriterionId, boolean>> = {
  face_on: {
    '1.1_spine_angle': false, // Forward spine tilt is flattened in Face-On
    '1.2_knee_flex': false, // Knee flex angle is foreshortened in Face-On
    '1.3_head_neck_arms_setup': true,
    '2.1_neck_turn': true,
    '2.2_head_stability': true,
    '2.3_anti_early_head_lift': true,
    '3.1_shoulder_turn': true,
    '3.2_hip_xfactor': true,
    '3.3_maintain_spine_angle': false, // Early extension is best measured from DTL
    '4.1_lead_arm_extension': true,
    '4.2_impact_posture': true,
    '4.3_tempo': true,
    '5.1_weight_shift_finish': true,
    '5.2_finish_balance': true,
  },
  dtl: {
    '1.1_spine_angle': true,
    '1.2_knee_flex': true,
    '1.3_head_neck_arms_setup': true,
    '2.1_neck_turn': false, // Neck axial rotation is occluded/foreshortened in DTL
    '2.2_head_stability': true,
    '2.3_anti_early_head_lift': true,
    '3.1_shoulder_turn': true,
    '3.2_hip_xfactor': false, // Pelvis vs shoulder axial separation is unreliable from DTL
    '3.3_maintain_spine_angle': true,
    '4.1_lead_arm_extension': false, // Lead arm is partially hidden by torso in DTL
    '4.2_impact_posture': false, // Hip opening angle before shoulders is obscured in DTL
    '4.3_tempo': true,
    '5.1_weight_shift_finish': false, // Lateral lead-foot weight % is clearest in Face-On
    '5.2_finish_balance': true,
  },
}
