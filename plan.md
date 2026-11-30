# Kế hoạch đánh giá model trên Jigsaw Toxic Comment

**Cập nhật:** 18/11/2026
**Mục tiêu:** chọn model sáu nhãn tốt nhất cho SafeSpace bằng benchmark có thể lặp lại; đo riêng lợi ích của LLM trong luồng `model → LLM`.

## 1. Kết quả đang có

| Model | Ngưỡng | Macro-F1 | Micro-F1 | Macro-AP |
|---|---|---:|---:|---:|
| DistilBERT | 0.5 cho mọi nhãn | 66,15% | **79,13%** | 72,04% |
| DistilBERT | Tối ưu trên validation | 67,78% | 78,55% | 72,04% |
| Detoxify Original | Theo baseline | **75,90%** | 86,12% | **81,56%** |

Theo bảng hiện tại, Detoxify Original cao hơn DistilBERT đã tối ưu ngưỡng 8,12 điểm phần trăm Macro-F1, 7,57 điểm Micro-F1 và 9,52 điểm Macro-AP. Tối ưu ngưỡng giúp DistilBERT tăng 1,63 điểm Macro-F1 nhưng giảm 0,58 điểm Micro-F1; Macro-AP không đổi vì đây là metric tính trên thứ tự điểm số, không phụ thuộc một ngưỡng phân loại.

**Tạm kết luận:** giữ Detoxify Original làm baseline tốt nhất hiện có; chưa đổi model phục vụ chỉ dựa trên bảng này.

**Giới hạn so sánh hiện tại:** manifest DistilBERT trong repo ghi `n_test = 15.928`, lấy từ một phần `train.csv` (`jigsaw_internal_heldout_from_train`) và đánh dấu chưa phải benchmark độc lập. Bảng chưa ghi split, số dòng và checkpoint của Detoxify Original. Vì vậy các con số trên là kết quả tham khảo; cần chạy lại hai model trên cùng tập, cùng cách chuẩn hóa và cùng metric trước khi xếp hạng cuối.

Detoxify công bố điểm ROC-AUC trên cuộc thi gốc; điểm này không thể so trực tiếp với Macro-AP 81,56% trong ảnh. Cần chạy lại score của hai model trên cùng dữ liệu rồi tính đúng cùng metric.

## 2. Bộ dữ liệu và cách chia

1. Dùng sáu nhãn độc lập theo thứ tự `toxic`, `severe_toxic`, `obscene`, `threat`, `insult`, `identity_hate`.
2. Với Kaggle, ghép `test.csv` và `test_labels.csv` theo `id`. Chỉ giữ dòng mà cả sáu nhãn đều là `0` hoặc `1`; bỏ dòng có `-1`, không chuyển `-1` thành nhãn sạch `0`. Kaggle mô tả bài thi là phân loại đa nhãn và dùng trung bình ROC-AUC theo từng cột làm metric chính. Tài liệu của một bản sao dữ liệu công khai ghi có 63.978 dòng test đủ nhãn sau khi bỏ các dòng chưa được chấm; cần xác minh số dòng với ZIP đang dùng trước khi benchmark.
3. Dùng `train.csv` để huấn luyện. Chia validation theo nhiều nhãn bằng seed cố định; chỉ validation được dùng để chọn epoch, ngưỡng và cấu hình. Không dùng `test_labels.csv` để tinh chỉnh.
4. Chạy từng model trên đúng cùng danh sách `id` của tập test đã khóa. Lưu phiên bản dữ liệu, seed, checkpoint, tokenizer, preprocessing, giới hạn độ dài và ngày chạy.
5. Giữ dataset, file dự đoán, checkpoint và API key ngoài Git. Chỉ lưu code, cấu hình không chứa bí mật và báo cáo tổng hợp.

## 3. Model đề xuất theo thứ tự

| Ưu tiên | Model cần đánh giá | Cách thử và lý do |
|---|---|---|
| P0 | **DeBERTa-v3-base** | Fine-tune thành classifier sáu nhãn trên cùng `train.csv`. Đây là ứng viên encoder đầu tiên để so với DistilBERT và Detoxify; dùng checkpoint và mã nguồn Microsoft công khai. Chưa có kết quả Jigsaw tương đương trong repo nên không mặc định model sẽ thắng. |
| P0 | **RoBERTa-base fine-tuned trên cùng split** | Tạo baseline encoder dễ tái lập và kiểm tra lợi ích của fine-tuning trên đúng split của nhóm so với checkpoint Detoxify có sẵn. Không dùng checkpoint cộng đồng có nguồn huấn luyện không rõ trong bảng xếp hạng chính. |
| P1 | **ModernBERT-base** | Thử sau hai baseline đầu để xem encoder mới có giữ chất lượng và cải thiện tốc độ/chi phí inference không. Paper ModernBERT tập trung vào encoder nhanh, tiết kiệm bộ nhớ và ngữ cảnh dài; repo Detoxify đã thêm cấu hình huấn luyện ModernBERT vào tháng 10/2026. Đây là lý do đáng thử, chưa phải bằng chứng nó tốt hơn trên Jigsaw. |
| P1 | **HateBERT fine-tuned trên Jigsaw** | Kiểm tra lợi ích của tiền huấn luyện trên bình luận Reddit có tính lạm dụng/ngôn ngữ thù ghét. Paper gốc đánh giá các task abusive-language nhưng không công bố kết quả trực tiếp cho bộ sáu nhãn Kaggle này; phải fine-tune và đo lại đủ sáu nhãn. |
| P2 | **TF-IDF + NB-SVM hoặc Logistic Regression** | Baseline nhẹ, nhanh và dễ tái lập. Dùng để biết transformer có cải thiện đủ lớn so với mô hình từ vựng đơn giản hay không; không xem đây là ứng viên thay Detoxify nếu chất lượng thấp. |
| Theo dõi | **CoGate-LSTM** | Paper mới báo cáo Macro-F1 cao trên Jigsaw và tập trung vào nhãn hiếm. Chỉ đưa vào sau khi kiểm tra được cách chia train/test, định nghĩa metric, mã nguồn và khả năng tái lập; không so trực tiếp con số paper với bảng hiện tại. |

### Thứ tự chạy gọn

1. Detoxify Original và DistilBERT trên cùng tập test đã khóa để tạo mốc so sánh sạch.
2. DeBERTa-v3-base và RoBERTa-base fine-tuned.
3. ModernBERT-base; sau đó mới thử HateBERT nếu còn thời gian/GPU.
4. Chỉ ensemble xác suất từ hai model tốt nhất nếu lỗi của chúng bổ sung cho nhau trên validation.
5. Chạy NB-SVM song song như baseline chi phí thấp.

## 4. Metric cần báo cáo

**Metric chính:** mean column-wise ROC-AUC, đúng với metric cuộc thi Kaggle. Cần lưu score/probability riêng cho từng nhãn; chỉ lưu nhãn 0/1 sẽ không tính được metric này.

**Metric phụ:**

- Macro-AP (trung bình Average Precision của sáu nhãn) và AP từng nhãn, hữu ích vì các nhãn độc hại hiếm. Nếu báo cáo PR-AUC thì ghi rõ công thức tính riêng; không coi AP và diện tích PR theo nội suy là cùng một metric.
- Macro-F1 và Micro-F1 ở ngưỡng 0,5.
- Macro-F1 và Micro-F1 ở ngưỡng riêng từng nhãn được chọn trên validation.
- Precision, Recall, F1, support, false positives và false negatives của từng nhãn.
- Exact match; tỷ lệ comment bị đưa sang review và Recall tại ngưỡng vận hành.
- Thời gian inference p50/p95, throughput, bộ nhớ và kích thước checkpoint trên cùng phần cứng.

Không dùng Accuracy hoặc Micro-F1 đơn lẻ để chọn model: phần lớn comment không toxic nên metric tổng thể có thể che việc bỏ sót `threat`, `severe_toxic` hoặc `identity_hate`.

## 5. Đánh giá riêng LLM và hybrid

- Giữ **GPT-OSS-20B** là LLM đang dùng; không gộp kết quả của LLM vào điểm model-only.
- So sánh ba chế độ trên cùng các dòng có nhãn: model-only, LLM-only trên tập pilot, và model + LLM theo cách routing hiện tại.
- Dùng validation để khóa prompt, ngưỡng model và biên cần LLM (`LLM_UNCERTAINTY_MARGIN`). Chạy pilot khoảng 1.000–2.000 comment validation trước, đo số lượt gọi và ước tính chi phí; sau đó mới quyết định kích thước lượt test cuối.
- Báo cáo Macro/Micro-F1 và AP/AUC của hybrid, tỷ lệ mẫu/nhãn được gửi LLM, tỷ lệ lỗi LLM, độ trễ, số lượt gọi và chi phí. Cache kết quả LLM theo `comment id + model + prompt version` để không gọi lại khi chỉ tính lại metric.
- Giữ nguyên ground truth và tập mẫu giữa model-only với hybrid. LLM chỉ góp ý; metric offline không thay quyết định của moderator.

## 6. Việc cần làm trong repo

1. Tạo evaluator offline có thể chọn checkpoint và đọc CSV đã ghép nhãn; ghi lại manifest cho từng lần chạy.
2. Trong `backend/app/model_tests.py`, hiện accumulator trả Macro-F1, label accuracy, exact match và metric từng nhãn; chưa tính ROC-AUC, AP hoặc Micro-F1. Bổ sung khả năng giữ score liên tục và tính các metric trên, thay vì chỉ nhận prediction 0/1.
3. Tách model-only evaluation khỏi gọi OpenRouter để có thể chạy đủ 63.978 dòng trước, không phát sinh phí LLM ngoài ý muốn.
4. Thêm output CSV/JSON chứa `id`, nhãn thật, score và prediction của từng nhãn; lưu báo cáo tổng hợp riêng, không đưa dữ liệu test vào commit.
5. Chạy Detoxify Original và DistilBERT lại trên cùng test; sau đó mới chạy ứng viên P0/P1. Nếu mô hình không thể xử lý một dòng, ghi lỗi và giữ cùng mẫu số so sánh thay vì lặng lẽ bỏ dòng.

## 7. Điều kiện chốt model

- Có thể tái lập cùng kết quả từ cùng data revision, checkpoint, cấu hình và seed.
- So sánh trên cùng test và cùng preprocessing; threshold được chọn trước trên validation.
- Báo cáo đủ ROC-AUC, AP, F1 theo từng nhãn, latency và tỷ lệ đưa vào review.
- Ưu tiên model có chất lượng nhãn hiếm tốt mà vẫn đáp ứng tốc độ/chi phí. Chỉ thay Detoxify khi kết quả cùng protocol cho thấy cải thiện đáng tin cậy theo metric và yêu cầu vận hành.

## 8. Xác nhận kết quả bằng K-fold

- Chạy 5-fold đa nhãn trên `train.csv` cho HateBERT, RoBERTa-base và DeBERTa-v3-base. Dùng cùng các fold, cùng preprocessing và cùng ngưỡng 0,5; báo cáo OOF gộp cùng trung bình ± độ lệch chuẩn giữa các fold.
- Không đưa Detoxify Original vào K-fold trên `train.csv`: checkpoint công khai đã được huấn luyện trên Jigsaw, nên chấm trên các fold từ chính tập đó sẽ rò rỉ dữ liệu. Giữ Detoxify như baseline trên tập test khóa riêng.
- Notebook Kaggle pilot tốc độ từng model trên GPU phiên hiện tại, lưu dự đoán/metric sau từng fold và dừng an toàn trước ngân sách 10,5 giờ. Kaggle ghi giới hạn phiên CPU/GPU là 12 giờ; tổng thời gian thực tế phụ thuộc GPU được cấp và cần lấy từ pilot.
- Khối lượng lý thuyết của ba model là khoảng 13,3 lần một lượt fine-tune hai epoch hiện tại cho một model (3 model × 5 fold × 80% dữ liệu mỗi fold). Chưa có log runtime gốc đủ tin cậy để đổi tỷ lệ này thành số giờ tuyệt đối.
- So sánh điểm K-fold với điểm test trước đây theo hai nhóm riêng; chỉ mở tập test khóa riêng một lần sau khi chọn model.

## 9. Kịch bản train/test đã chốt cho lần chạy tiếp theo

Mục tiêu là lấy kết quả của **cùng bốn model trên cùng phần test có nhãn**, sau đó dùng một mẫu cố định từ test để so thêm hai LLM:

| Model | Việc chạy | Artifact mong muốn |
|---|---|---|
| DeBERTa-v3-base | Fine-tune trên toàn bộ dòng train đủ sáu nhãn; seed 42, 2 epoch, max length 256, learning rate `2e-5`, batch 8, gradient accumulation 2 | Checkpoint + tokenizer + metadata; metrics và dự đoán test |
| RoBERTa-base | Cùng dữ liệu và cấu hình | Checkpoint + tokenizer + metadata; metrics và dự đoán test |
| HateBERT | Cùng dữ liệu và cấu hình | Checkpoint + tokenizer + metadata; metrics và dự đoán test |
| Detoxify Original | Chạy checkpoint public làm baseline, không fine-tune lại | Metrics và dự đoán test; giữ nguồn checkpoint public |

Kết quả chạy `results (5).zip` đã xác nhận dữ liệu có thể vào dạng `.csv.zip`: ghép `test.csv` với `test_labels.csv` theo `id`, giữ 63.978 dòng đủ sáu nhãn `0/1`, bỏ dòng `-1`. Dùng threshold cố định 0,5, không tối ưu threshold trên test. Báo cáo Macro ROC-AUC (metric chính), Macro-F1, Micro-F1, Macro AP, exact match và metric theo nhãn. Bảng đầy đủ ở `kết quả.md`, mục 8.

Để đánh giá hai LLM sau, lượt chạy đã tạo `llm_test_sample_1000.csv`: cùng 1.000 ID test đủ nhãn, chọn cố định với seed 42, có nội dung comment và nhãn thật. Ghép dự đoán LLM và bốn model ML bằng `id`; không dùng mẫu này để fine-tune hoặc chọn ngưỡng.

**Lưu ý về “4 checkpoint”:** ba model transformer tạo checkpoint mới để tải về. Detoxify Original đã có checkpoint public, nên lần chạy này xuất kết quả baseline của nó thay vì fine-tune và đóng gói lại trọng số đó. Checkpoint weights, dataset và API key không commit vào Git; Git lưu định hướng và bảng kết quả tổng hợp.

## Tài liệu tham khảo

- [Kaggle — Toxic Comment Classification Challenge](https://www.kaggle.com/competitions/jigsaw-toxic-comment-classification-challenge): mô tả bài toán và metric ROC-AUC trung bình theo sáu cột.
- [Jigsaw data mirror card](https://huggingface.co/datasets/Heliosoph/Jigsaw-Toxic-Comments): mô tả ghép `test.csv`/`test_labels.csv`, các dòng `-1` và số dòng test có nhãn; dùng để đối chiếu định dạng, còn file đầu vào vẫn cần xác minh với ZIP của nhóm.
- [Detoxify — mã nguồn và checkpoint](https://github.com/unitaryai/detoxify): mô tả các model cho ba cuộc thi Jigsaw, kết quả ROC-AUC của repo và cấu hình ModernBERT mới.
- [DeBERTaV3 paper](https://arxiv.org/abs/2111.09543) · [Microsoft DeBERTa code](https://github.com/microsoft/DeBERTa).
- [ModernBERT paper](https://arxiv.org/abs/2412.13663) · [ModernBERT code](https://github.com/AnswerDotAI/ModernBERT).
- [HateBERT paper](https://arxiv.org/abs/2010.12472) · [HateBERT code](https://github.com/tommasoc80/HateBERT).
- [Watch Your Language: Investigating Content Moderation with Large Language Models](https://arxiv.org/abs/2309.14517): đánh giá LLM cho moderation/toxicity trên task và dữ liệu riêng; không phải so sánh trực tiếp trên Jigsaw sáu nhãn.
- [Rethinking Toxicity Evaluation in Large Language Models: A Multi-Label Perspective](https://arxiv.org/abs/2510.15007): nhấn mạnh rủi ro đánh giá đa nhãn bằng bộ nhãn thiếu; task của paper khác Jigsaw nên chỉ dùng làm hướng dẫn phương pháp.
- [CoGate-LSTM](https://arxiv.org/abs/2510.17018) · [Challenges for Toxic Comment Classification: An In-Depth Error Analysis](https://arxiv.org/abs/1809.07572).

## Trạng thái

- [x] Tạo notebook tái lập model đơn được thành viên đội hạng 3 công khai; cần thêm FastText/GloVe Input và chạy Kaggle để xác nhận kết quả.
- [x] Ghi nhận kết quả người dùng cung cấp và mốc DistilBERT trong manifest.
- [x] Tra metric chính của Kaggle và các hướng model/paper/GitHub.
- [x] Tạo notebook Kaggle chạy từng model một; cần chạy trên Kaggle để xác nhận runtime và dữ liệu.
- [x] Tạo notebook độc lập cho DeBERTa, RoBERTa, ModernBERT, HateBERT và Detoxify Original; cần chạy trên Kaggle để xác nhận runtime.
- [x] Tạo notebook K-fold 5 lượt cho HateBERT, RoBERTa và DeBERTa, có pilot thời gian và lưu kết quả theo fold; cần chạy trên Kaggle để nhận ước lượng thực tế.
- [x] Xác minh dataset ZIP, số dòng sau join/loại `-1`: 63.978 dòng test đủ nhãn trong results (5).zip.
- [ ] Bổ sung evaluator score-based: ROC-AUC, AP và Micro-F1.
- [x] Chạy Detoxify Original và các transformer trên cùng tập test trong results (5).zip; DistilBERT chưa nằm trong lượt chạy này.
- [x] Đánh giá DeBERTa-v3-base, RoBERTa-base và HateBERT trên test; ModernBERT chưa chạy.
- [ ] Chạy GPT-OSS-20B và LLM thứ hai trên mẫu test 1.000 ID đã khóa; so sánh theo cùng ID.
- [ ] Đo model + LLM hybrid và ước tính chi phí.
