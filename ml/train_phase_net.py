"""
Train SwingPhaseNet (1D-Conv + 2-layer BiGRU) on 32-dim MediaPipe skeleton sequences
and export dynamic-length ONNX weights to public/models/swing_phase_v1.onnx.

Quick verification without downloading GolfDB:
  python ml/train_phase_net.py --synthetic-smoke-test

Full training on GolfDB / custom extracted dataset:
  python ml/train_phase_net.py --dataset ml/data/swing_dataset.npz --epochs 40
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, Dataset


class SwingPhaseNet(nn.Module):
    def __init__(self, in_dim: int = 32, hidden_dim: int = 64, num_classes: int = 9) -> None:
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv1d(in_dim, hidden_dim, kernel_size=3, padding=1),
            nn.BatchNorm1d(hidden_dim),
            nn.GELU(),
            nn.Conv1d(hidden_dim, hidden_dim, kernel_size=3, padding=1),
            nn.BatchNorm1d(hidden_dim),
            nn.GELU(),
        )
        self.gru = nn.GRU(
            input_size=hidden_dim,
            hidden_size=hidden_dim,
            num_layers=2,
            batch_first=True,
            bidirectional=True,
            dropout=0.15,
        )
        self.head = nn.Linear(hidden_dim * 2, num_classes)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [B, T, 32]
        h = self.conv(x.transpose(1, 2)).transpose(1, 2)
        h, _ = self.gru(h)
        return self.head(h)  # [B, T, 9]


class SwingSequenceDataset(Dataset):
    def __init__(
        self,
        sequences: list[np.ndarray],
        events: np.ndarray,
        sigma: float = 1.5,
        augment: bool = False,
    ) -> None:
        self.sequences = sequences
        self.events = events
        self.sigma = sigma
        self.augment = augment

    def __len__(self) -> int:
        return len(self.sequences)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        seq = torch.tensor(self.sequences[idx], dtype=torch.float32)
        if self.augment:
            scale = 1.0 + float(torch.empty(1).uniform_(-0.04, 0.04).item())
            jitter = torch.randn_like(seq) * 0.015
            seq = seq * scale + jitter

        t_len = seq.shape[0]
        ev = self.events[idx]

        # Build Gaussian soft-label distribution over 9 classes (0 = background, 1..8 = P1..P8)
        targets = torch.zeros((t_len, 9), dtype=torch.float32)
        t_axis = torch.arange(t_len, dtype=torch.float32)
        for k in range(8):
            dist2 = (t_axis - float(ev[k])) ** 2
            targets[:, k + 1] = torch.exp(-dist2 / (2.0 * self.sigma * self.sigma))

        event_mass = targets[:, 1:].sum(dim=1).clamp(max=1.0)
        targets[:, 0] = 1.0 - event_mass
        targets = targets / targets.sum(dim=1, keepdim=True).clamp(min=1e-6)

        return seq, targets, torch.tensor(ev, dtype=torch.long)


def collate_padded(batch: list[tuple[torch.Tensor, torch.Tensor, torch.Tensor]]):
    max_t = max(item[0].shape[0] for item in batch)
    bsz = len(batch)
    x_pad = torch.zeros((bsz, max_t, 32), dtype=torch.float32)
    y_pad = torch.zeros((bsz, max_t, 9), dtype=torch.float32)
    y_pad[:, :, 0] = 1.0
    mask = torch.zeros((bsz, max_t), dtype=torch.bool)
    events = torch.stack([item[2] for item in batch])

    for i, (seq, tgt, _) in enumerate(batch):
        t_len = seq.shape[0]
        x_pad[i, :t_len] = seq
        y_pad[i, :t_len] = tgt
        mask[i, :t_len] = True

    return x_pad, y_pad, mask, events


def make_synthetic_dataset(num_samples: int = 160) -> tuple[list[np.ndarray], np.ndarray]:
    rng = np.random.default_rng(42)
    sequences: list[np.ndarray] = []
    events = np.zeros((num_samples, 8), dtype=np.int64)

    for i in range(num_samples):
        t_len = int(rng.integers(36, 70))
        ev = np.sort(np.linspace(4, t_len - 5, 8) + rng.uniform(-1.5, 1.5, size=8)).astype(np.int64)
        for k in range(1, 8):
            ev[k] = max(ev[k], ev[k - 1] + 2)
        ev = np.clip(ev, 0, t_len - 1)

        seq = rng.normal(0.0, 0.03, size=(t_len, 32)).astype(np.float32)
        t_norm = np.arange(t_len, dtype=np.float32)
        # Inject smooth synthetic wrist/arm elevation curve peaking at P4 (ev[3]) & P8 (ev[7])
        backswing = np.exp(-((t_norm - ev[3]) ** 2) / (2.0 * 4.0 ** 2))
        finish = np.exp(-((t_norm - ev[7]) ** 2) / (2.0 * 5.0 ** 2))
        seq[:, 8] = 0.2 * backswing - 0.2 * finish
        seq[:, 9] = 0.6 - 0.8 * backswing - 0.7 * finish
        seq[:, 28] = 0.1 + 0.65 * backswing + 0.55 * finish
        seq[:, 31] = 0.8 - 0.9 * backswing - 0.8 * finish

        sequences.append(seq)
        events[i] = ev

    return sequences, events


def evaluate_tolerance_accuracy(
    model: SwingPhaseNet,
    loader: DataLoader,
    device: torch.device,
    tol: int = 2,
) -> float:
    model.eval()
    correct = 0
    total = 0
    with torch.no_grad():
        for x, _, mask, ev in loader:
            logits = model(x.to(device)).cpu()
            for b in range(x.shape[0]):
                valid_t = int(mask[b].sum().item())
                probs = torch.softmax(logits[b, :valid_t], dim=-1)
                for k in range(8):
                    pred_idx = int(torch.argmax(probs[:, k + 1]).item())
                    if abs(pred_idx - int(ev[b, k].item())) <= tol:
                        correct += 1
                    total += 1
    return correct / max(1, total)


def export_onnx(model: SwingPhaseNet, out_path: Path) -> None:
    import inspect
    import onnx

    out_path.parent.mkdir(parents=True, exist_ok=True)
    model_cpu = model.cpu().eval()
    dummy = torch.randn(1, 48, 32, dtype=torch.float32)

    export_kwargs: dict = {
        "input_names": ["features"],
        "output_names": ["logits"],
        "dynamic_axes": {"features": {1: "seq_len"}, "logits": {1: "seq_len"}},
        "opset_version": 17,
    }
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        export_kwargs["dynamo"] = False

    torch.onnx.export(model_cpu, dummy, str(out_path), **export_kwargs)

    # Guarantee a single self-contained .onnx file with all weights inlined
    proto = onnx.load(str(out_path), load_external_data=True)
    ext_data_path = Path(f"{out_path}.data")
    if ext_data_path.exists():
        ext_data_path.unlink()
    onnx.save_model(proto, str(out_path), save_as_external_data=False)

    print(f"Exported self-contained ONNX model to {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, help="Path to .npz dataset from extract_golfdb.py")
    parser.add_argument("--synthetic-smoke-test", action="store_true", help="Train briefly on synthetic data to verify export")
    parser.add_argument("--epochs", type=int, default=35)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--out", type=Path, default=Path("public/models/swing_phase_v1.onnx"))
    args = parser.parse_args()

    if args.synthetic_smoke_test:
        sequences, events = make_synthetic_dataset(160)
        args.epochs = min(args.epochs, 8)
    elif args.dataset and args.dataset.exists():
        if args.dataset.suffix.lower() == ".json":
            items = json.loads(args.dataset.read_text(encoding="utf-8"))
            sequences = [np.asarray(item["features"], dtype=np.float32) for item in items]
            events = np.asarray([item["events"] for item in items], dtype=np.int64)
            print(f"Loaded {len(sequences)} labeled swing sequences from JSON: {args.dataset}")
        else:
            data = np.load(args.dataset, allow_pickle=True)
            sequences = [np.asarray(s, dtype=np.float32) for s in data["sequences"]]
            events = np.asarray(data["events"], dtype=np.int64)
    else:
        raise SystemExit("Pass --dataset ml/data/swing_features_dataset.json (or .npz) or --synthetic-smoke-test")

    if len(sequences) < 2:
        train_ds = SwingSequenceDataset(sequences, events, augment=True)
        val_ds = SwingSequenceDataset(sequences, events, augment=False)
    else:
        split = min(len(sequences) - 1, max(1, int(len(sequences) * 0.85)))
        train_ds = SwingSequenceDataset(sequences[:split], events[:split], augment=True)
        val_ds = SwingSequenceDataset(sequences[split:], events[split:], augment=False)

    train_loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True, collate_fn=collate_padded)
    val_loader = DataLoader(val_ds, batch_size=args.batch_size, shuffle=False, collate_fn=collate_padded)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = SwingPhaseNet().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)

    # Weight event frames higher than background frames
    class_weights = torch.tensor([0.2] + [1.0] * 8, device=device)

    for epoch in range(1, args.epochs + 1):
        model.train()
        total_loss = 0.0
        for x, y, mask, _ in train_loader:
            x, y, mask = x.to(device), y.to(device), mask.to(device)
            logits = model(x)
            log_probs = torch.log_softmax(logits, dim=-1)
            loss_per_frame = -(y * class_weights * log_probs).sum(dim=-1)
            loss = (loss_per_frame * mask.float()).sum() / mask.float().sum().clamp(min=1.0)

            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            total_loss += float(loss.item())

        val_acc = evaluate_tolerance_accuracy(model, val_loader, device, tol=2)
        print(f"Epoch {epoch:02d}/{args.epochs} | loss={total_loss / max(1, len(train_loader)):.4f} | val_PCE@2={val_acc:.3f}")

    export_onnx(model, args.out)


if __name__ == "__main__":
    main()
