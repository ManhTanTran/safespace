# Mapping nguồn tài liệu Architecture v2.0 → Phase 0

| Chủ đề | Nguồn bản v2.0 | Deliverable G0 | Khoảng trống |
| --- | --- | --- | --- |
| Kiến trúc tổng thể | trang 4–6: modular monolith, ML service, LLM worker, PostgreSQL | README, cấu trúc monorepo | Chưa implement |
| Workflow comment | trang 6–7: PENDING, ML→routing, lỗi không auto-publish | STATE_MACHINE.md, backend.openapi.yaml | Cách manual override phải chốt |
| Workflow moderation/appeal | trang 8–9 | STATE_MACHINE.md, contracts | Claim/lease UI chưa là API chính thức trong bản v2 |
| ML labels, thresholds, recall/review | trang 9–10 | label_schema.v1.json, candidate policy | Không dùng test để chốt threshold |
| Training/model artifact | trang 10 | model_manifest.draft.json | Weights/checksum/max_length chưa có |
| LLM grounded brief | trang 10–11 | backend API schema (job), kiến trúc thư mục | Chưa có provider / prompt / rubric mẫu |
| Data/audit | trang 11–12 | ERD.mmd, STATE_MACHINE.md | Migration và privacy/retention chưa chốt |
| Stack và fail-safe | trang 12–13 | cấu trúc repo / contracts | Compose và retry runtime làm trong Sprint tiếp |
| Public/internal endpoints, security | trang 14 | backend.openapi.yaml, ml-inference.openapi.yaml | Versioned URL & auth nội bộ cần quyết định |
| Verification/ADR/plan | trang 15–17 | PHASE0_CHECKLIST.md + tests | SLO và ML gates chưa đo |

**Nguồn dữ liệu ML ngoài PDF:** `/mnt/data/validation_metrics.txt` (Jigsaw model val thresholds), `/mnt/data/test_metrics.txt` (internal test), đã xem trong các lượt tương tác. Chúng chỉ hỗ trợ cấu hình ứng viên, không được nâng thành policy đã chốt.
