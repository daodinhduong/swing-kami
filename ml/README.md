# SwingKami Skeleton-ML Phase Detector (BiGRU + ONNX)

Pipeline huấn luyện mô hình **SwingPhaseNet (~0.8MB)** nhận diện 8 pha cú đánh golf (**P1 – P8**) trực tiếp trên khung xương MediaPipe 32 chiều và chạy 100% ở Client bằng `onnxruntime-web` + giải mã **Viterbi đơn điệu** (bảo đảm `P1 < P2 < ... < P8`).

> Khi chưa đặt file `public/models/swing_phase_v1.onnx`, ứng dụng vẫn tự động chạy bằng bộ dò hình học (`rule_kinematic`) nên không bị gián đoạn.

---

## 1. Cài đặt môi trường Python (Local hoặc Google Colab)

```bash
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r ml/requirements.txt
```

## 2. Chạy kiểm tra nhanh (Smoke Test export ONNX không cần tải dataset)

```bash
python ml/train_phase_net.py --synthetic-smoke-test
```

Lệnh này sẽ kiểm tra toàn bộ pipeline PyTorch → ONNX và xuất thử file `public/models/swing_phase_v1.onnx`.

## 3. Huấn luyện thật với GolfDB hoặc Video quay thực tế

### Cách A: Dùng bộ dữ liệu chuẩn GolfDB (~1.400 video đã gán nhãn 8 pha)
1. Tải `golfDB.pkl` và thư mục `videos_160/` từ repo chính thức của GolfDB.
2. Trích xuất chuỗi đặc trưng `[T, 32]` khớp 100% với frontend TypeScript:
   ```bash
   python ml/extract_golfdb.py \
     --golfdb-pkl data/golfDB.pkl \
     --video-dir data/videos_160 \
     --out ml/data/swing_dataset.npz
   ```

### Cách B: Dùng video quay bằng điện thoại ở sân tập (Fine-tune / Custom Dataset)
Tạo file `ml/data/custom_labels.json` gồm danh sách chỉ số frame 8 pha:
```json
[
  {
    "video": "ml/data/clips/swing_01.mp4",
    "handedness": "right",
    "events": [6, 12, 18, 25, 28, 31, 35, 44]
  }
]
```
Chạy trích xuất:
```bash
python ml/extract_golfdb.py --custom-json ml/data/custom_labels.json --out ml/data/swing_dataset.npz
```

### Huấn luyện & Xuất model ONNX
```bash
python ml/train_phase_net.py --dataset ml/data/swing_dataset.npz --epochs 40
```

Sau khi chạy xong, file **`public/models/swing_phase_v1.onnx`** (~0.8MB) sẽ tự động được kích hoạt ở trình duyệt (kiểm tra trong DevTools Console dòng `[SwingKami Phase] source=ml_onnx`).
