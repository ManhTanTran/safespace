# Phase 0 — checklist và Definition of Done

**Nguồn:** SafeSpace Architecture v2.0, trang 5–17. Trạng thái khởi tạo tại ngày 21/10/2026.

| Bước | Deliverable | Trạng thái | Definition of Done |
| --- | --- | --- | --- |
| 0.1 | Monorepo scaffold | DRAFT LOCALLY | Thư mục nhất quán, `.gitignore`, README; repository GitHub remote và access chưa chốt |
| 0.2 | Model bundle manifest | DRAFT, BLOCKED | Lấy đúng weights/tokenizer từ run Kaggle; hash/label order/tokenization/max_length được xác minh; không ghi null |
| 0.3 | Routing config/policy | DRAFT, BLOCKED | Chốt clause IDs; lựa chọn validation, đo harmful recall + review workload; không tune test |
| 0.4 | ML/backend API contracts | DRAFT, REVIEW | Backend và ML cùng duyệt request/response/errors/version; contract test đạt |
| 0.5 | State machine + ERD | DRAFT, REVIEW | Frontend và backend thống nhất trạng thái; khóa/ràng buộc DB và transition table được duyệt |
| 0.6 | Policy và quyền truy cập | BLOCKED | Chốt chính sách giả lập, Author/Moderator/Admin, ai có quyền review/publish/hide/appeal |

## Checklist quyết định bắt buộc trước Sprint 1

- [ ] Repo GitHub / organization, tên, visibility và người có quyền write đã thống nhất.
- [ ] Checkpoint Kaggle DistilBERT được tải, kiểm tra path, SHA-256, tokenizer, 6 nhãn, max_length.
- [ ] Routing policy validation candidate được kiểm tra, chưa tự động chấp nhận điều kiện ≥85% recall + ≤30% review.
- [ ] Policy text + clause IDs được moderator/backend duyệt.
- [ ] State machine và contracts OpenAPI được các nhóm API, ML, UI chấp thuận.
- [ ] Phân rõ MVP bắt buộc và phần bổ sung; demo normal/failure/incident theo Group-projects.pdf.

## Tiêu chí chuyển sang Sprint 1

- Không có quyết định **P0 OPEN** trong `docs/OPEN_DECISIONS.md`.
- Chạy thành công tests Phase 0; các file manifest/policy đã được REVIEWED.
- Có owner cho Backend/DB, ML serving, UI, worker/QA.

## Tham chiếu

- Architecture v2.0 trang 7 (publish/hold/pending), 9 (6 nhãn/metrics), 10 (pipeline), 11–12 (brief/data/deployment), 14 (endpoints), 17 (giai đoạn triển khai).
