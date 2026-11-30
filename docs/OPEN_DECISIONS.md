# CÁC QUYẾT ĐỊNH CHƯA CHỐT — không suy ra từ PDF

| ID | Priority | Quyết định nhóm phải xác nhận | Giá trị DRAFT hiện tại | Owner đề xuất | Status |
| --- | --- | --- | --- | --- | --- |
| DEC-01 | P0 | GitHub owner/repo, collaborator access (visibility đã chốt PRIVATE) | `ManhTanTran/safespace` tồn tại ở chế độ PRIVATE; ruleset `protect-main` yêu cầu PR, 1 approval và check `contracts`; danh sách collaborator chưa xác minh | Leader | PARTIAL |
| DEC-02 | P0 | Model source checkpoint, tokenizer, exact max_length, immutable hash | Kaggle run `20261012T144924Z_e7ad34e4` verified from `results.zip` and matching `distilbert.ipynb`; model SHA-256 recorded in draft manifest; release inactive pending review | ML | PENDING_REVIEW |
| DEC-03 | P0 | Policy clauses và quy tắc dẫn chiếu; ai được APPROVE/HIDE | Quyền đã chốt: Moderator được phân công quyết định; Community Admin chỉ quyết định nếu có thêm quyền Moderator. Nội dung policy và clause IDs vẫn cần nhóm/giảng viên phê duyệt | Backend + Moderator | PARTIAL |
| DEC-04 | P0 | Ngưỡng và policy routing được phép activate | Jigsaw validation threshold là ứng viên, không phải policy đã được chứng minh | ML + Backend | OPEN |
| DEC-05 | P0 | API external versioning (`/api/comments` vs `/api/v1/comments`) và internal auth | Giữ `/api/comments` đúng PDF v2.0 ở draft | Backend + Frontend | OPEN |
| DEC-06 | P0 | State content PENDING khi ML lỗi; quyền moderator xử lý case do failure | PENDING_UNANALYZED không publish; manual-review case | Backend + QA | OPEN |
| DEC-07 | P1 | Tải mục tiêu, latency test device, model CPU/GPU | p95≤3s là mục tiêu, không phải kết quả | ML + DevOps | OPEN |
| DEC-08 | P1 | Hạn mức/quota LLM, dữ liệu được phép truyền và retention | Prototype dùng OpenRouter, mặc định `openai/gpt-oss-20b`; quota và retention vẫn chưa chốt | LLM + QA | OPEN |
| DEC-09 | P1 | Nhóm 3–5 thành viên / vai trò thực tế | Chưa gán tên, không tạo quyền repo | Leader | OPEN |
| DEC-10 | P1 | Ai được dùng dashboard pipeline và Model Test? | UI/API hiện chỉ cho Moderator; RBAC ba vai trò chưa ghi quyền vận hành benchmark và toàn pipeline | Leader + Backend | OPEN |

**Thứ tự đề xuất:** DEC-01 repo private → DEC-02 → DEC-03 → DEC-04 → DEC-05/06. Những quyết định P1 có thể chốt đầu Sprint 2, nhưng phải xác định owner sớm.

Không tự coi YAML/JSON trong gói này là quy định vận hành chính thức. Mọi policy/release phải được review, ghi tên người duyệt, ngày và commit/version.
