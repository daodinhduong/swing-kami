"""
Extract [T, 32] MediaPipe skeleton feature sequences + 8-event frame indices
from GolfDB (golfDB.mat or golfDB.pkl + videos_160/) or a custom JSON annotation file.

Usage (GolfDB .mat):
  python ml/extract_golfdb.py --golfdb-mat /content/golfdb/data/golfDB.mat --video-dir /content/videos_160 --out ml/data/golfdb_dataset.npz

Usage (GolfDB .pkl):
  python ml/extract_golfdb.py --golfdb-pkl data/golfDB.pkl --video-dir data/videos_160 --out ml/data/swing_dataset.npz

Usage (Custom JSON list of { "video": "...", "events": [f1..f8], "handedness": "right" }):
  python ml/extract_golfdb.py --custom-json ml/data/custom_labels.json --out ml/data/swing_dataset.npz
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.request
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np

from features import extract_phase_feature_matrix

POSE_TASK_URL = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_lite/float16/latest/pose_landmarker_lite.task"
)


class PoseExtractor:
    """Unified pose landmark extractor supporting both mp.solutions.pose and mediapipe.tasks."""

    def __init__(self) -> None:
        if hasattr(mp, "solutions") and hasattr(mp.solutions, "pose"):
            self._mode = "solutions"
            self._pose = mp.solutions.pose.Pose(
                static_image_mode=False,
                model_complexity=1,
                min_detection_confidence=0.4,
            )
            self._landmarker = None
        else:
            from mediapipe.tasks import python as mp_tasks
            from mediapipe.tasks.python import vision as mp_vision

            model_path = Path("ml/data/pose_landmarker_lite.task")
            model_path.parent.mkdir(parents=True, exist_ok=True)
            if not model_path.exists():
                print(f"Downloading MediaPipe pose landmarker model to {model_path}...", flush=True)
                urllib.request.urlretrieve(POSE_TASK_URL, str(model_path))

            base_options = mp_tasks.BaseOptions(model_asset_path=str(model_path))
            options = mp_vision.PoseLandmarkerOptions(
                base_options=base_options,
                running_mode=mp_vision.RunningMode.VIDEO,
                num_poses=1,
                min_pose_detection_confidence=0.4,
                min_pose_presence_confidence=0.4,
            )
            self._mode = "tasks"
            self._pose = None
            self._ts_ms = 0
            self._landmarker = mp_vision.PoseLandmarker.create_from_options(options)

    def detect(self, rgb: np.ndarray) -> np.ndarray | None:
        if self._mode == "solutions":
            assert self._pose is not None
            res = self._pose.process(rgb)
            if res.pose_landmarks:
                return np.array([[lm.x, lm.y] for lm in res.pose_landmarks.landmark], dtype=np.float32)
            return None

        assert self._landmarker is not None
        self._ts_ms += 33
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
        res = self._landmarker.detect_for_video(mp_image, self._ts_ms)
        if res.pose_landmarks:
            return np.array([[lm.x, lm.y] for lm in res.pose_landmarks[0]], dtype=np.float32)
        return None

    def close(self) -> None:
        if self._pose is not None:
            self._pose.close()
        if self._landmarker is not None:
            self._landmarker.close()


def extract_video_features(
    video_path: Path,
    pose_detector: PoseExtractor,
    handedness: str = "right",
    target_frames: int = 56,
) -> tuple[np.ndarray, int] | None:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None

    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    raw_frames: list[np.ndarray] = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        raw_frames.append(frame)
    cap.release()

    if len(raw_frames) < 12:
        return None

    step = max(1, len(raw_frames) // target_frames) if target_frames > 0 else 1
    sampled_frames = raw_frames[::step]
    if len(sampled_frames) < 12:
        sampled_frames = raw_frames
        step = 1

    landmarks_seq: list[np.ndarray] = []
    timestamps_ms: list[float] = []
    last_valid = np.full((33, 2), 0.5, dtype=np.float32)

    for idx, frame in enumerate(sampled_frames):
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        pts = pose_detector.detect(rgb)
        if pts is not None:
            last_valid = pts
        else:
            pts = last_valid.copy()

        landmarks_seq.append(pts)
        timestamps_ms.append((idx * step / fps) * 1000.0)

    feats = extract_phase_feature_matrix(landmarks_seq, timestamps_ms, handedness=handedness)
    return feats, step


def _remap_events(events: np.ndarray, step: int, seq_len: int) -> np.ndarray | None:
    if seq_len < 8:
        return None
    remapped = np.round(events / float(step)).astype(np.int64)
    remapped = np.clip(remapped, 0, seq_len - 1)
    for k in range(1, 8):
        remapped[k] = max(remapped[k], remapped[k - 1] + 1)
    if remapped[-1] >= seq_len:
        remapped[-1] = seq_len - 1
        for k in range(6, -1, -1):
            remapped[k] = min(remapped[k], remapped[k + 1] - 1)
    if remapped[0] < 0 or not np.all(np.diff(remapped) > 0):
        return None
    return remapped


def _normalize_golfdb_events(raw_events: np.ndarray) -> np.ndarray | None:
    ev = np.asarray(raw_events, dtype=np.int64).reshape(-1)
    # GolfDB stores [start, p1, p2, p3, p4, p5, p6, p7, p8, end];
    # videos_160/{id}.mp4 is trimmed starting at raw_events[0].
    if len(ev) == 10:
        ev = ev[1:9] - ev[0]
    if len(ev) != 8:
        return None
    if not np.all(ev >= 0) or not np.all(np.diff(ev) > 0):
        return None
    return ev


def _load_golfdb_entries(golfdb_mat: Path | None, golfdb_pkl: Path | None) -> list[tuple[int, np.ndarray]]:
    entries: list[tuple[int, np.ndarray]] = []
    if golfdb_mat is not None:
        from scipy.io import loadmat

        mat = loadmat(str(golfdb_mat))
        rows = mat["golfDB"][0]
        for entry in rows:
            vid_id = int(np.asarray(entry["id"]).item())
            raw_ev = np.asarray(entry["events"]).squeeze().astype(np.int64)
            entries.append((vid_id, raw_ev))
    elif golfdb_pkl is not None:
        import pandas as pd

        df = pd.read_pickle(golfdb_pkl)
        for _, row in df.iterrows():
            vid_id = int(row["id"])
            raw_ev = np.asarray(row["events"], dtype=np.int64)
            entries.append((vid_id, raw_ev))
    return entries


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--golfdb-mat", type=Path, help="Path to GolfDB metadata .mat (golfDB.mat)")
    parser.add_argument("--golfdb-pkl", type=Path, help="Path to GolfDB metadata pickle (golfDB.pkl)")
    parser.add_argument("--video-dir", type=Path, help="Directory with GolfDB cropped videos (videos_160/)")
    parser.add_argument("--custom-json", type=Path, help="Path to custom JSON label file")
    parser.add_argument("--target-frames", type=int, default=56, help="Subsample slow-mo videos to ~N frames (0 = keep all)")
    parser.add_argument("--max-videos", type=int, default=0, help="Optional cap on processed videos (0 = all)")
    parser.add_argument("--out", type=Path, default=Path("ml/data/swing_dataset.npz"))
    args = parser.parse_args()

    args.out.parent.mkdir(parents=True, exist_ok=True)
    pose = PoseExtractor()

    sequences: list[np.ndarray] = []
    events_list: list[np.ndarray] = []
    processed = 0
    started = time.monotonic()

    try:
        if (args.golfdb_mat or args.golfdb_pkl) and args.video_dir:
            entries = _load_golfdb_entries(args.golfdb_mat, args.golfdb_pkl)
            total_entries = len(entries)
            print(
                f"Loaded {total_entries} GolfDB entries. Extracting ~{args.target_frames} frames/video from {args.video_dir}...",
                flush=True,
            )
            for vid_id, raw_events in entries:
                if args.max_videos > 0 and len(sequences) >= args.max_videos:
                    break
                vid_path = args.video_dir / f"{vid_id}.mp4"
                if not vid_path.exists():
                    continue
                events = _normalize_golfdb_events(raw_events)
                if events is None:
                    continue

                processed += 1
                extracted = extract_video_features(
                    vid_path,
                    pose,
                    handedness="right",
                    target_frames=args.target_frames,
                )
                if extracted is None:
                    continue
                feats, step = extracted
                remapped = _remap_events(events, step, len(feats))
                if remapped is None:
                    continue

                sequences.append(feats)
                events_list.append(remapped)
                if processed % 25 == 0:
                    elapsed = time.monotonic() - started
                    print(
                        f"  Processed {processed}/{total_entries} videos | kept {len(sequences)} | elapsed {elapsed:.0f}s",
                        flush=True,
                    )

        elif args.custom_json:
            items = json.loads(args.custom_json.read_text(encoding="utf-8"))
            total_items = len(items)
            for item in items:
                if args.max_videos > 0 and len(sequences) >= args.max_videos:
                    break
                vid_path = Path(item["video"])
                ev = np.array(item["events"], dtype=np.int64)
                if len(ev) != 8 or not vid_path.exists():
                    continue
                processed += 1
                extracted = extract_video_features(
                    vid_path,
                    pose,
                    handedness=item.get("handedness", "right"),
                    target_frames=args.target_frames,
                )
                if extracted is None:
                    continue
                feats, step = extracted
                remapped = _remap_events(ev, step, len(feats))
                if remapped is None:
                    continue
                sequences.append(feats)
                events_list.append(remapped)
                if processed % 25 == 0:
                    elapsed = time.monotonic() - started
                    print(
                        f"  Processed {processed}/{total_items} videos | kept {len(sequences)} | elapsed {elapsed:.0f}s",
                        flush=True,
                    )
        else:
            raise SystemExit("Provide either (--golfdb-mat/--golfdb-pkl and --video-dir) or --custom-json.")
    finally:
        pose.close()

    if not sequences:
        raise SystemExit("No valid sequences extracted.")

    np.savez_compressed(
        args.out,
        sequences=np.array(sequences, dtype=object),
        events=np.stack(events_list),
    )
    elapsed = time.monotonic() - started
    print(
        f"Saved {len(sequences)} labeled swing sequences (from {processed} scanned videos in {elapsed:.1f}s) to {args.out}",
        flush=True,
    )


if __name__ == "__main__":
    main()
