# Mapping nguồn tài liệu Architecture v2.0 → Phase 0

| Chủ đề | Nguồn bản v2.0 | Deliverable G0 | Khoảng trống |
| --- | --- | --- | --- |
| Kiến trúc tổng thể | trang 4–6: modular monolith, ML service, LLM worker, PostgreSQL | Monorepo prototype: HTTP backend + SQLite + worker threads; React dashboard; local model adapter; OpenRouter client | Chưa tách ML/LLM thành service riêng, chưa dùng PostgreSQL, auth hoặc Compose |
| Workflow comment | trang 6–7: PENDING, ML→routing, lỗi không auto-publish | STATE_MACHINE.md, backend.openapi.yaml | Cách manual override phải chốt |
| Workflow moderation/appeal | trang 8–9 | STATE_MACHINE.md, contracts | Claim/lease UI chưa là API chính thức trong bản v2 |
| ML labels, thresholds, recall/review | trang 9–10 | label_schema.v1.json, candidate policy | Không dùng test để chốt threshold |
| Training/model artifact | trang 10 | model_manifest.draft.json | Weights/checksum/max_length chưa có |
| LLM grounded brief | trang 10–11 | OpenRouter adapter và prompt có cấu trúc: nhãn, trích dẫn nguyên văn, giải thích bằng chứng, điểm chưa chắc chắn; worker nền giới hạn tối đa 2 lượt đồng thời | Chưa truy xuất policy/RAG hoặc dẫn chiếu policy; worker vẫn chạy cùng tiến trình backend; quota và retention chưa chốt |
| Data/audit | trang 11–12 | ERD.mmd, STATE_MACHINE.md, SQLite prototype với bổ sung cột tương thích DB cũ | Chưa có migration framework có phiên bản; privacy/retention và audit production chưa chốt |
| Stack và fail-safe | trang 12–13 | cấu trúc repo / contracts | Compose và retry runtime làm trong Sprint tiếp |
| Public/internal endpoints, security | trang 14 | backend.openapi.yaml, ml-inference.openapi.yaml | Versioned URL & auth nội bộ cần quyết định |
| Verification/ADR/plan | trang 15–17 | PHASE0_CHECKLIST.md + tests | SLO và ML gates chưa đo |

**Nguồn dữ liệu ML ngoài PDF:** `/mnt/data/validation_metrics.txt` (Jigsaw model val thresholds), `/mnt/data/test_metrics.txt` (internal test), đã xem trong các lượt tương tác. Chúng chỉ hỗ trợ cấu hình ứng viên, không được nâng thành policy đã chốt.
