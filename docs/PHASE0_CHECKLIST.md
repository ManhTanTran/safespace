# Phase 0 — checklist và Definition of Done

**Nguồn:** SafeSpace Architecture v2.0, trang 5–17. Trạng thái khởi tạo tại ngày 21/10/2026.

| Bước | Deliverable | Trạng thái | Definition of Done |
| --- | --- | --- | --- |
| 0.1 | Monorepo scaffold | READY, ACCESS REVIEW PENDING | Monorepo, `.gitignore`, README và remote Private đã có; ruleset `protect-main` yêu cầu PR, 1 approval và check `contracts`; collaborator list chưa xác minh |
| 0.2 | Model bundle manifest and local inference verification | VERIFIED DRAFT, PENDING REVIEW | Source run, notebook preprocessing, weights/tokenizer hashes, six labels, CPU inference, integrity rejection, and contract response verified; keep inactive until review |
| 0.3 | Routing config/policy | DRAFT, BLOCKED | Chốt clause IDs; lựa chọn validation, đo harmful recall + review workload; không tune test |
| 0.4 | ML/backend API contracts | DRAFT, REVIEW | Backend và ML cùng duyệt request/response/errors/version; contract test đạt |
| 0.5 | State machine + ERD | DRAFT, REVIEW | Frontend và backend thống nhất trạng thái; khóa/ràng buộc DB và transition table được duyệt |
| 0.6 | Policy và quyền truy cập | BLOCKED | Chốt chính sách giả lập, Author/Moderator/Admin, ai có quyền review/publish/hide/appeal |

## Checklist quyết định bắt buộc trước Sprint 1

- [x] Repo GitHub `ManhTanTran/safespace` tồn tại ở chế độ Private; ruleset yêu cầu PR, 1 approval và check `contracts`.
- [ ] Xác minh danh sách collaborator và người có quyền write.
- [x] Checkpoint Kaggle DistilBERT được tải và kiểm tra path, SHA-256, tokenizer, 6 nhãn, preprocessing/max_length; xem `docs/model-bundle-verification-20261022.md`.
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
