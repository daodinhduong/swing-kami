"""
Build a compact GolfDB Pro Reference Profile JSON (shared/constants/golfdb-pro-reference.json)
from extracted GolfDB skeleton sequences (ml/data/golfdb_dataset.npz).

Usage:
  python ml/build_pro_reference.py --dataset ml/data/golfdb_dataset.npz --out shared/constants/golfdb-pro-reference.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

PHASE_NAMES = [
    "p1_address",
    "p2_takeaway",
    "p3_backswing",
    "p4_top",
    "p5_downswing",
    "p6_impact",
    "p7_follow_through",
    "p8_finish",
]

# 24 framerate-independent static pose features:
# [0..19] normalized 10 upper/lower joints (relX, relY) + [28..31] arm/spine/wrist angles
STATIC_FEATURE_INDICES = list(range(20)) + [28, 29, 30, 31]


def _compute_bucket_stats(seqs: list[np.ndarray], evs: list[np.ndarray]) -> dict:
    if not seqs:
        return {"sampleCount": 0, "phases": {}}

    phases_out: dict[str, dict[str, list[float]]] = {}
    for p_idx, phase_name in enumerate(PHASE_NAMES):
        rows = []
        for seq, ev in zip(seqs, evs):
            frame_idx = int(ev[p_idx])
            if 0 <= frame_idx < len(seq):
                rows.append(seq[frame_idx, STATIC_FEATURE_INDICES])
        mat = np.asarray(rows, dtype=np.float32)
        if len(mat) == 0:
            continue

        med = np.median(mat, axis=0)
        std = np.maximum(np.std(mat, axis=0), 0.08)
        phases_out[phase_name] = {
            "mean": [round(float(v), 4) for v in med],
            "std": [round(float(v), 4) for v in std],
        }

    return {
        "sampleCount": len(seqs),
        "phases": phases_out,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, default=Path("ml/data/golfdb_dataset.npz"))
    parser.add_argument("--out", type=Path, default=Path("shared/constants/golfdb-pro-reference.json"))
    args = parser.parse_args()

    if not args.dataset.exists():
        raise SystemExit(f"Dataset not found: {args.dataset}")

    data = np.load(args.dataset, allow_pickle=True)
    sequences = [np.asarray(s, dtype=np.float32) for s in data["sequences"]]
    events = [np.asarray(e, dtype=np.int64) for e in data["events"]]

    buckets: dict[str, tuple[list[np.ndarray], list[np.ndarray]]] = {
        "face_on": ([], []),
        "dtl": ([], []),
        "all": ([], []),
    }

    for seq, ev in zip(sequences, events):
        if len(seq) < 8 or len(ev) != 8:
            continue
        p1_idx = int(ev[0])
        if p1_idx < 0 or p1_idx >= len(seq):
            continue

        # Shoulder horizontal spread at P1 (lead_shoulder_x = col 0, trail_shoulder_x = col 2)
        shoulder_span = abs(float(seq[p1_idx, 0]) - float(seq[p1_idx, 2]))
        view_key = "face_on" if shoulder_span >= 0.30 else "dtl"

        buckets[view_key][0].append(seq)
        buckets[view_key][1].append(ev)
        buckets["all"][0].append(seq)
        buckets["all"][1].append(ev)

    payload = {
        "version": "1.0",
        "source": "golfdb_1400",
        "featureIndices": STATIC_FEATURE_INDICES,
        "totalSamples": len(buckets["all"][0]),
        "views": {
            key: _compute_bucket_stats(seqs, evs)
            for key, (seqs, evs) in buckets.items()
        },
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(
        f"Saved GolfDB pro reference ({payload['totalSamples']} samples: "
        f"face_on={payload['views']['face_on']['sampleCount']}, "
        f"dtl={payload['views']['dtl']['sampleCount']}) -> {args.out}",
        flush=True,
    )


if __name__ == "__main__":
    main()
