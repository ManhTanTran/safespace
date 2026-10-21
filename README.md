# SafeSpace — Phase 0 Foundation (DRAFT)

**Nguồn thiết kế:** `SafeSpace_Architecture.pdf`, v2.0 (21/10/2026), trang 3–17. **Đề bài:** `Group-projects.pdf`, Topic 2. 

Đây là **gói khởi tạo Giai đoạn 0**, không phải code đã triển khai. Tất cả cấu hình liên quan quyền, threshold, model deployment và policy phải được nhóm rà soát/chấp thuận trước khi làm production demo.

## Mục tiêu Phase 0

- Đặt cấu trúc monorepo: React/TypeScript frontend, FastAPI backend, ML FastAPI riêng, Python LLM worker, PostgreSQL, offline ML pipeline.
- Khóa hợp đồng **ML six-label** và API nghiệp vụ v0.1 (DRAFT).
- Định nghĩa một routing policy **ứng viên validation, NOT APPROVED**.
- Định nghĩa model manifest DRAFT, state transitions và sơ đồ ERD để nhóm backend/ML/frontend cùng review.
- Chốt các mục P0 tại `docs/OPEN_DECISIONS.md` trước Sprint 1.

## Bắt đầu từng bước

1. Xem `docs/PHASE0_CHECKLIST.md` và `docs/OPEN_DECISIONS.md`.
2. Review `contracts/ml-inference.openapi.yaml` và `contracts/backend.openapi.yaml` (đặc biệt label order và lỗi).
3. Review `config/routing_policy_v1.candidate.yaml` và **không kích hoạt** cho sản phẩm khi chưa chạy policy evaluation.
4. Thay `null` còn thiếu trong `ml-service/model_bundle/model_manifest.draft.json` sau khi tải checkpoint gốc từ Kaggle và tính SHA-256.
5. Review `docs/STATE_MACHINE.md` và `docs/ERD.mmd`; chốt policy clause IDs và bộ role.
6. Chạy kiểm tra hợp đồng: `python -m pip install -r requirements-contracts.txt` và `python -m pytest -q`.
7. Dùng repository Private `ManhTanTran/safespace`; làm việc qua feature branch và Pull Request, chỉ đẩy *mã và tài liệu*, **không đẩy weights/secrets/dữ liệu nhạy cảm**.

## Clone và chạy kiểm tra cục bộ (Windows)

```powershell
git clone https://github.com/ManhTanTran/safespace.git
cd safespace
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-contracts.txt
.\.venv\Scripts\python.exe -m pytest -q
```

## Repo đề xuất

```
frontend/                  # React/TypeScript, chưa tạo app
backend/                   # Modular monolith FastAPI, chưa có implementation
ml-service/                # Serving 6 nhãn, chưa có weights
llm-worker/                # Async moderation brief
ml-pipeline/               # Offline training & evaluation scripts
contracts/                 # Draft OpenAPI giữa các thành phần
config/                    # Routing policy phiên bản hóa
infra/                     # Compose/infra sẽ làm ở phase sau
docs/                      # State machine, ERD, kế hoạch và quyết định
scripts/                   # Contract validations
tests/contracts/           # Tests thuần cấu trúc, chưa phải integration/E2E
```

## Chưa có trong gói

- **Chưa chứa `model.safetensors`, tokenizer**, nên chưa thể chạy inference thực tế.
- Chưa có database migrations, FastAPI application, React UI, LLM provider hoặc Docker Compose hoạt động.
- Chưa quyết định policy câu chữ/clauses chính thức, model release SHA, traffic rate, LLM budget hoặc API public version prefix.
- Các ngưỡng từ validation Jigsaw **không chứng minh** đạt Recall ≥85% và review ≤30% ở toàn hệ thống.

**Chốt Phase 0:** chỉ chuyển Sprint 1 khi checklist và các quyết định P0 được đánh dấu APPROVED.

## Công bố repository GitHub (PRIVATE, Windows)

Xem [docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md](docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md) và chạy `scripts/publish_private_github.ps1` sau khi đã tạo một repository GitHub PRIVATE rỗng.
