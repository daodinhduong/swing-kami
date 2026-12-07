"""
1-to-1 Python port of shared/engine/phase-ml-features.ts (PHASE_ML_FEATURE_DIM = 32).
Keep feature indices identical so ONNX inference in the browser matches Python training.
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

PHASE_ML_FEATURE_DIM = 32

LEFT_SHOULDER = 11
RIGHT_SHOULDER = 12
LEFT_ELBOW = 13
RIGHT_ELBOW = 14
LEFT_WRIST = 15
RIGHT_WRIST = 16
LEFT_HIP = 23
RIGHT_HIP = 24
LEFT_KNEE = 25
RIGHT_KNEE = 26


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _get_joint(lm: Sequence[dict] | np.ndarray, idx: int, fx: float = 0.5, fy: float = 0.5) -> tuple[float, float]:
    if idx < len(lm):
        pt = lm[idx]
        if isinstance(pt, dict):
            x, y = float(pt.get("x", fx)), float(pt.get("y", fy))
        else:
            x, y = float(pt[0]), float(pt[1])
        if math.isfinite(x) and math.isfinite(y):
            return x, y
    return fx, fy


def extract_phase_feature_matrix(
    landmarks_seq: Sequence[Sequence[dict] | np.ndarray],
    timestamps_ms: Sequence[float],
    handedness: str = "right",
) -> np.ndarray:
    """
    Returns float32 array of shape [T, 32] matching shared/engine/phase-ml-features.ts.
    """
    t_len = len(landmarks_seq)
    out = np.zeros((t_len, PHASE_ML_FEATURE_DIM), dtype=np.float32)
    if t_len == 0:
        return out

    is_right = handedness != "left"
    x_sign = 1.0 if is_right else -1.0

    joint_indices = (
        [
            LEFT_SHOULDER,
            RIGHT_SHOULDER,
            LEFT_ELBOW,
            RIGHT_ELBOW,
            LEFT_WRIST,
            RIGHT_WRIST,
            LEFT_HIP,
            RIGHT_HIP,
            LEFT_KNEE,
            RIGHT_KNEE,
        ]
        if is_right
        else [
            RIGHT_SHOULDER,
            LEFT_SHOULDER,
            RIGHT_ELBOW,
            LEFT_ELBOW,
            RIGHT_WRIST,
            LEFT_WRIST,
            RIGHT_HIP,
            LEFT_HIP,
            RIGHT_KNEE,
            LEFT_KNEE,
        ]
    )

    norm_positions: list[list[tuple[float, float]]] = []

    for t in range(t_len):
        lm = landmarks_seq[t]
        ls_x, ls_y = _get_joint(lm, LEFT_SHOULDER, 0.45, 0.35)
        rs_x, rs_y = _get_joint(lm, RIGHT_SHOULDER, 0.55, 0.35)
        lh_x, lh_y = _get_joint(lm, LEFT_HIP, 0.46, 0.58)
        rh_x, rh_y = _get_joint(lm, RIGHT_HIP, 0.54, 0.58)

        mid_shoulder_x = (ls_x + rs_x) / 2.0
        mid_shoulder_y = (ls_y + rs_y) / 2.0
        mid_hip_x = (lh_x + rh_x) / 2.0
        mid_hip_y = (lh_y + rh_y) / 2.0

        raw_torso_h = math.hypot(mid_shoulder_x - mid_hip_x, mid_shoulder_y - mid_hip_y)
        torso_h = raw_torso_h if raw_torso_h >= 0.03 else 0.25

        frame_joints: list[tuple[float, float]] = []
        for j, j_idx in enumerate(joint_indices):
            px, py = _get_joint(lm, j_idx, mid_hip_x, mid_hip_y)
            rx = _clamp(((px - mid_hip_x) / torso_h) * x_sign, -4.0, 4.0)
            ry = _clamp((py - mid_hip_y) / torso_h, -4.0, 4.0)
            frame_joints.append((rx, ry))
            out[t, j * 2] = rx
            out[t, j * 2 + 1] = ry
        norm_positions.append(frame_joints)

        lead_s = frame_joints[0]
        trail_s = frame_joints[1]
        lead_w = frame_joints[4]
        trail_w = frame_joints[5]

        lead_arm_angle_deg = math.degrees(
            math.atan2(abs(lead_w[0] - lead_s[0]), lead_w[1] - lead_s[1])
        )
        trail_arm_angle_deg = math.degrees(
            math.atan2(abs(trail_w[0] - trail_s[0]), trail_w[1] - trail_s[1])
        )

        spine_dx = abs(mid_shoulder_x - mid_hip_x)
        spine_dy = abs(mid_hip_y - mid_shoulder_y)
        spine_tilt_deg = math.degrees(math.atan2(spine_dx, spine_dy)) if spine_dy > 0.001 else 0.0

        mid_wrist_y = (lead_w[1] + trail_w[1]) / 2.0
        mid_shoulder_rel_y = (lead_s[1] + trail_s[1]) / 2.0
        mid_wrist_rel_shoulder_y = _clamp(mid_wrist_y - mid_shoulder_rel_y, -3.0, 3.0)

        out[t, 28] = lead_arm_angle_deg / 180.0
        out[t, 29] = trail_arm_angle_deg / 180.0
        out[t, 30] = spine_tilt_deg / 90.0
        out[t, 31] = mid_wrist_rel_shoulder_y

    vel_joint_order = [4, 5, 2, 0]
    for t in range(1, t_len):
        dt = (float(timestamps_ms[t]) - float(timestamps_ms[t - 1])) / 1000.0
        if dt <= 0:
            continue
        curr = norm_positions[t]
        prev = norm_positions[t - 1]
        for k, j_idx in enumerate(vel_joint_order):
            vx = _clamp((curr[j_idx][0] - prev[j_idx][0]) / dt, -10.0, 10.0)
            vy = _clamp((curr[j_idx][1] - prev[j_idx][1]) / dt, -10.0, 10.0)
            out[t, 20 + k * 2] = vx
            out[t, 20 + k * 2 + 1] = vy

    return out
