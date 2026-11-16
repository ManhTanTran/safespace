# Tổng hợp kết quả benchmark Jigsaw

**Cập nhật:** 16/11/2026
**Mục đích:** lưu lại kết quả đã chạy để so sánh model về sau.
**Phạm vi:** model phân loại bình luận Jigsaw; kết quả model-only, chưa tính LLM/hybrid.

## 1. Kết quả chính: seed 42 trên cùng tập test

Bốn ZIP results.zip, results (1).zip, results (2).zip, results (3).zip đều báo seed 42, cùng 63.978 comment test. ID của test khớp hoàn toàn giữa bốn file. Metadata các lượt fine-tune ghi 143.613 dòng train và 15.958 dòng validation. Sáu nhãn: toxic, severe_toxic, obscene, threat, insult, identity_hate.

> **Cách đọc:** AP là Average Precision. Các cột F1 chính dùng ngưỡng 0,5 cho cả sáu nhãn. “Macro-F1 theo ngưỡng validation” dùng ngưỡng riêng từng nhãn đã chọn trên validation; không trộn cột này với F1 ngưỡng 0,5.

| Model | Mean ROC-AUC | Macro AP | Micro AP | Macro-F1 @ 0,5 | Micro-F1 @ 0,5 | Macro-F1 theo ngưỡng validation | Exact match @ 0,5 |
|---|---:|---:|---:|---:|---:|---:|---:|
| DeBERTa-v3-base | 98,45% | 64,18% | 74,95% | 58,67% | 66,31% | 58,89% | 86,03% |
| RoBERTa-base | 98,55% | 67,99% | 76,70% | 62,05% | 67,81% | 61,38% | 87,04% |
| Detoxify Original | 98,63% | 67,09% | 76,37% | 61,01% | 67,14% | 61,38% | 87,28% |
| HateBERT | **98,67%** | **69,63%** | 76,62% | **62,65%** | **68,18%** | **62,27%** | 86,91% |

### Nhận xét ngắn

- HateBERT dẫn đầu ở mean ROC-AUC, Macro AP, Macro-F1 và Micro-F1 trong lượt test seed 42.
- RoBERTa có Micro AP cao nhất, nhỉnh hơn HateBERT khoảng 0,08 điểm phần trăm.
- Detoxify có Exact match cao nhất và ROC-AUC gần HateBERT.
- Chênh lệch giữa các model không lớn ở một số metric. Đây là một lượt seed, chưa chứng minh model nào ổn định hơn qua nhiều lần chạy.
- Nếu cần một model để đánh giá tiếp, HateBERT hiện là ứng viên tốt nhất theo nhiều metric tổng hợp ở bảng này; giữ Detoxify làm baseline để đối chiếu.

## 2. F1 theo từng nhãn ở ngưỡng 0,5

| Nhãn | DeBERTa | RoBERTa | Detoxify | HateBERT |
|---|---:|---:|---:|---:|
| toxic | 65,58% | 67,43% | 67,75% | 66,99% |
| severe_toxic | 42,29% | 42,57% | 44,91% | 43,85% |
| obscene | 69,09% | 70,45% | 68,22% | 71,46% |
| threat | 46,28% | 59,29% | 53,07% | 58,30% |
| insult | 69,76% | 70,61% | 69,20% | 71,69% |
| identity_hate | 59,00% | 61,96% | 62,93% | 63,60% |

Nhãn hiếm vẫn khó hơn: severe_toxic có F1 thấp nhất ở cả bốn model. threat cho thấy khác biệt giữa model rõ hơn; RoBERTa đứng đầu nhãn này trong lượt test hiện tại.

## 3. Ngưỡng từng nhãn chọn trên validation

Thứ tự ngưỡng trong mỗi ô khớp với thứ tự nhãn ở đầu tài liệu. Đây là ngưỡng dùng để tính các metric “theo ngưỡng validation”; điểm ở bảng chính vẫn giữ ngưỡng 0,5.

| Model | toxic | severe_toxic | obscene | threat | insult | identity_hate |
|---|---:|---:|---:|---:|---:|---:|
| DeBERTa-v3-base | 0,5681 | 0,3714 | 0,5165 | 0,2642 | 0,5315 | 0,4112 |
| RoBERTa-base | 0,5122 | 0,4655 | 0,6824 | 0,2469 | 0,4785 | 0,5455 |
| Detoxify Original | 0,4845 | 0,4098 | 0,6686 | 0,6689 | 0,5232 | 0,5035 |
| HateBERT | 0,5464 | 0,3583 | 0,5961 | 0,4146 | 0,4089 | 0,3371 |

## 4. K-fold seed 42: kết quả tạm thời

ZIP results (4).zip là lượt cross-validation trên train.csv, không phải cùng tập test ở bảng chính. File hiện có **4/5 fold HateBERT**, tương ứng 127.657/159.571 comment OOF. Chưa có fold thứ năm, RoBERTa K-fold hay DeBERTa K-fold; vì vậy không dùng bảng này để xếp hạng cuối cùng.

| Metric | Trung bình 4 fold ± độ lệch chuẩn | OOF gộp |
|---|---:|---:|
| Mean ROC-AUC | 0,99128 ± 0,00147 | 0,99122 |
| Macro AP | 0,73520 ± 0,01335 | 0,73126 |
| Micro AP | 0,88777 ± 0,00397 | 0,88767 |
| Macro-F1 @ 0,5 | 0,68212 ± 0,00975 | 0,68220 |
| Micro-F1 @ 0,5 | 0,80102 ± 0,00251 | 0,80103 |

Điểm OOF cao hơn điểm test riêng của HateBERT không có nghĩa là model tự nhiên tốt lên: hai kết quả đến từ các tập đánh giá khác nhau. Dùng kết quả K-fold như ước lượng trên các fold train và so riêng với held-out test.

### Thời gian K-fold

- Pilot dự đoán cả ba model (HateBERT, RoBERTa, DeBERTa) cần khoảng **43,88 giờ**; đây là dự đoán trên GPU của phiên Kaggle, không phải thời gian đã chạy xong.
- Bốn fold HateBERT trong ZIP mất khoảng 7.540 giây mỗi fold, tức trung bình xấp xỉ **2,09 giờ/fold**. Fold thứ năm chưa có trong ZIP.
- Do chi phí cao, nhóm hiện giữ bảng seed 42 ở mục 1 làm bảng benchmark chính; K-fold chỉ lưu như lần kiểm tra độ ổn định chưa hoàn tất.

## 5. Kết quả cũ và model chưa có điểm so sánh chung

### DistilBERT và Detoxify từ bảng cũ

Các số dưới đây do người dùng cung cấp từ bảng trước. Chưa xác minh được chúng dùng cùng cách chia dữ liệu, metric và tập test với bốn ZIP ở mục 1, nên **không xếp chung vào bảng chính**.

| Model / cách đặt ngưỡng | Macro-F1 | Micro-F1 | Macro AP |
|---|---:|---:|---:|
| DistilBERT, ngưỡng 0,5 | 66,15% | 79,13% | 72,04% |
| DistilBERT, tối ưu trên validation | 67,78% | 78,55% | 72,04% |
| Detoxify Original, số liệu bảng cũ | 75,90% | 86,12% | 81,56% |

Detoxify trong bảng cũ có điểm khác đáng kể so với lượt chạy trong results (2).zip (Macro-F1 61,01%, Micro-F1 67,14%, Macro AP 67,09%). Cần giữ hai nguồn riêng cho đến khi xác định được protocol/dataset của bảng cũ.

### Notebook đã có nhưng chưa nhận được kết quả chạy

| Model | Trạng thái |
|---|---|
| ModernBERT-base | Có notebook; chưa có ZIP kết quả trong các file đã kiểm tra. |
| Mô hình đơn tái lập từ đội hạng 3 (BiLSTM → BiGRU) | Có notebook; chưa có ZIP kết quả trong các file đã kiểm tra. |
| GPT-OSS-20B / model + LLM | Không nằm trong benchmark model-only này; chưa có bộ metric tương đương được tổng hợp tại đây. |

## 6. Nguồn và cách tái lập

| Model | Nguồn kết quả |
|---|---|
| DeBERTa-v3-base | results.zip — microsoft/deberta-v3-base |
| RoBERTa-base | results (1).zip — FacebookAI/roberta-base |
| Detoxify Original | results (2).zip |
| HateBERT | results (3).zip — GroNLP/hateBERT |
| HateBERT K-fold một phần | results (4).zip |
| DistilBERT và số Detoxify cũ | Bảng kết quả người dùng gửi trước đó; protocol chưa xác minh |

Các ZIP kết quả và dataset không được đưa vào Git. Bảng chính dùng giá trị từ summary.json và per_label_metrics.csv; tỷ lệ phần trăm được làm tròn hai chữ số. Muốn tái lập lượt benchmark một lần, dùng seed 42, đúng checkpoint, cùng dataset/split, max length 256 và cùng cấu hình notebook.
