"""
Extract [T, 32] MediaPipe skeleton feature sequences + 8-event frame indices
from GolfDB (golfDB.pkl + videos_160/) or a custom JSON annotation file.

Usage (GolfDB):
  python ml/extract_golfdb.py --golfdb-pkl data/golfDB.pkl --video-dir data/videos_160 --out ml/data/swing_dataset.npz

Usage (Custom JSON list of { "video": "...", "events": [f1..f8], "handedness": "right" }):
  python ml/extract_golfdb.py --custom-json ml/data/custom_labels.json --out ml/data/swing_dataset.npz
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
import pandas as pd

from features import extract_phase_feature_matrix


def extract_video_features(
    video_path: Path,
    pose_detector: mp.solutions.pose.Pose,
    handedness: str = "right",
) -> np.ndarray | None:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None

    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    landmarks_seq: list[np.ndarray] = []
    timestamps_ms: list[float] = []
    last_valid = np.full((33, 2), 0.5, dtype=np.float32)

    frame_idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        res = pose_detector.process(rgb)
        if res.pose_landmarks:
            pts = np.array([[lm.x, lm.y] for lm in res.pose_landmarks.landmark], dtype=np.float32)
            last_valid = pts
        else:
            pts = last_valid.copy()

        landmarks_seq.append(pts)
        timestamps_ms.append((frame_idx / fps) * 1000.0)
        frame_idx += 1

    cap.release()
    if len(landmarks_seq) < 12:
        return None

    return extract_phase_feature_matrix(landmarks_seq, timestamps_ms, handedness=handedness)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--golfdb-pkl", type=Path, help="Path to GolfDB metadata pickle (golfDB.pkl)")
    parser.add_argument("--video-dir", type=Path, help="Directory with GolfDB cropped videos (videos_160/)")
    parser.add_argument("--custom-json", type=Path, help="Path to custom JSON label file")
    parser.add_argument("--out", type=Path, default=Path("ml/data/swing_dataset.npz"))
    args = parser.parse_args()

    args.out.parent.mkdir(parents=True, exist_ok=True)
    pose = mp.solutions.pose.Pose(static_image_mode=False, model_complexity=1, min_detection_confidence=0.4)

    sequences: list[np.ndarray] = []
    events_list: list[np.ndarray] = []

    if args.golfdb_pkl and args.video_dir:
        df = pd.read_pickle(args.golfdb_pkl)
        for _, row in df.iterrows():
            vid_id = row["id"]
            vid_path = args.video_dir / f"{vid_id}.mp4"
            if not vid_path.exists():
                continue
            raw_events = np.array(row["events"], dtype=np.int64)
            # GolfDB stores [start, p1, p2, p3, p4, p5, p6, p7, p8, end]; keep middle 8 events
            if len(raw_events) == 10:
                raw_events = raw_events[1:9]
            if len(raw_events) != 8:
                continue

            feats = extract_video_features(vid_path, pose, handedness="right")
            if feats is None or np.max(raw_events) >= len(feats):
                continue

            sequences.append(feats)
            events_list.append(raw_events)

    elif args.custom_json:
        items = json.loads(args.custom_json.read_text(encoding="utf-8"))
        for item in items:
            vid_path = Path(item["video"])
            ev = np.array(item["events"], dtype=np.int64)
            if len(ev) != 8 or not vid_path.exists():
                continue
            feats = extract_video_features(vid_path, pose, handedness=item.get("handedness", "right"))
            if feats is None or np.max(ev) >= len(feats):
                continue
            sequences.append(feats)
            events_list.append(ev)
    else:
        raise SystemExit("Provide either (--golfdb-pkl and --video-dir) or --custom-json.")

    pose.close()
    if not sequences:
        raise SystemExit("No valid sequences extracted.")

    np.savez_compressed(
        args.out,
        sequences=np.array(sequences, dtype=object),
        events=np.stack(events_list),
    )
    print(f"Saved {len(sequences)} labeled swing sequences to {args.out}")


if __name__ == "__main__":
    main()
