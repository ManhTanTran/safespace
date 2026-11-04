# SafeSpace — Phase 0 Foundation (DRAFT)

**Nguồn thiết kế:** `SafeSpace_Architecture.pdf`, v2.0 (21/10/2026), trang 3–17. **Đề bài:** `Group-projects.pdf`, Topic 2. 

Đây là **nền tảng draft của Giai đoạn 0**. Nhánh này có dashboard, backend SQLite và extension YouTube để thử luồng moderation cục bộ. Đây chưa phải cấu hình production: quyền truy cập, threshold, model deployment và policy vẫn cần được nhóm rà soát/chấp thuận.

## Mục tiêu Phase 0

- Đặt cấu trúc monorepo: React/TypeScript frontend, FastAPI backend, ML FastAPI riêng, Python LLM worker, PostgreSQL, offline ML pipeline.
- Khóa hợp đồng **ML six-label** và API nghiệp vụ v0.1 (DRAFT).
- Định nghĩa một routing policy **ứng viên validation, NOT APPROVED**.
- Định nghĩa model manifest DRAFT, state transitions và sơ đồ ERD để nhóm backend/ML/frontend cùng review.
- Phase 0.2 bổ sung script đóng gói, kiểm tra integrity, CPU smoke inference và adapter contract. Bundle đầy đủ chỉ được tạo cục bộ; weights và tokenizer không được đưa vào Git.
- Chốt các mục P0 tại `docs/OPEN_DECISIONS.md` trước Sprint 1.

## Bắt đầu từng bước

1. Xem `docs/PHASE0_CHECKLIST.md` và `docs/OPEN_DECISIONS.md`.
2. Review `contracts/ml-inference.openapi.yaml` và `contracts/backend.openapi.yaml` (đặc biệt label order và lỗi).
3. Review `config/routing_policy_v1.candidate.yaml` và **không kích hoạt** cho sản phẩm khi chưa chạy policy evaluation.
4. Xem [hướng dẫn model bundle](ml-service/model_bundle/README.md) và [verification report](docs/model-bundle-verification-20261022.md). Release hiện vẫn inactive cho đến khi được review.
5. Xem [hướng dẫn chạy luồng dashboard, backend và extension](backend/README.md) cùng [repo tham khảo / hướng dẫn nhúng](docs/FRONTEND_DASHBOARD_REFERENCE.md).
6. Review `docs/STATE_MACHINE.md` và `docs/ERD.mmd`; chốt policy clause IDs và bộ role.
7. Chạy kiểm tra hợp đồng: `python -m pip install -r requirements-contracts.txt` và `python -m pytest -q`.
8. Dùng repository Private `ManhTanTran/safespace`; làm việc qua feature branch và Pull Request, chỉ đẩy *mã và tài liệu*, **không đẩy weights/secrets/dữ liệu huấn luyện**.

## Chạy dashboard cục bộ

Dashboard chính chạy trên Windows với backend ở cổng `8000` và frontend ở cổng `5173`. Mở hai cửa sổ PowerShell tại thư mục gốc repository:

```powershell
# Cửa sổ 1: khởi động backend
py -3.11 -m backend.app.server
```

```powershell
# Cửa sổ 2: cài dependency frontend lần đầu và chạy dev server
cd frontend
npm ci
npm run dev
```

Mở `http://127.0.0.1:5173/`. Nếu backend chưa chạy, dashboard vẫn hiển thị các case mẫu; dữ liệu YouTube trực tiếp cần backend. Cách nạp extension và luồng xử lý bình luận được mô tả trong [backend/README.md](backend/README.md) và [frontend/README.md](frontend/README.md).

Trước khi commit, stage những file đã review, chạy `python scripts/update_phase0_file_manifest.py`, stage lại `PHASE0_FILE_MANIFEST.json`, rồi chạy `python scripts/verify_phase0_file_manifest.py`. Manifest được tính từ staged Git blob bytes nên không phụ thuộc CRLF/LF trong working tree; CI kiểm tra lại blobs của commit.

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
frontend/                  # React/TypeScript moderator UI prototype; local-only interactions
backend/                   # HTTP API + SQLite prototype và hàng chờ phân tích nền
ml-service/                # Bundle verifier/inference library; weights remain local
llm-worker/                # Async moderation brief
ml-pipeline/               # Offline training & evaluation scripts
contracts/                 # Draft OpenAPI giữa các thành phần
config/                    # Routing policy phiên bản hóa
infra/                     # Compose/infra sẽ làm ở phase sau
docs/                      # State machine, ERD, kế hoạch và quyết định
scripts/                   # Contract validations
tests/contracts/           # Tests thuần cấu trúc, chưa phải integration/E2E
```

## Chưa có trong Git

- **Không chứa `model.safetensors` hoặc tokenizer**. Tạo bundle cục bộ từ checkpoint đã cung cấp theo hướng dẫn ML bundle để chạy smoke inference.
- Backend hiện là prototype HTTP server + SQLite, chưa có database migrations, xác thực moderator, hoặc Docker Compose. OpenRouter chỉ dùng cho benchmark dataset riêng; LLM chưa tham gia luồng quét và moderation bình luận thật. Model Benchmark có giao diện riêng trên nhánh [`feat/model-test-workbench`](https://github.com/ManhTanTran/safespace/tree/feat/model-test-workbench), không nằm trong dashboard chính.
- Bình luận được lưu trước; worker lấy tối đa 100 bình luận chờ và phân tích theo nhóm model tối đa 16 mục. Đây là luồng thử nghiệm cục bộ, chưa có cam kết về thông lượng production.
- Release SHA và preprocessing đã xác minh; model vẫn chưa được phép activate. Chưa quyết định policy câu chữ/clauses chính thức, traffic rate, LLM budget hoặc API public version prefix.
- Các ngưỡng từ validation Jigsaw **không chứng minh** đạt Recall ≥85% và review ≤30% ở toàn hệ thống.

**Chốt Phase 0:** chỉ chuyển Sprint 1 khi checklist và các quyết định P0 được đánh dấu APPROVED.

## Công bố repository GitHub (PRIVATE, Windows)

Xem [docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md](docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md) và chạy `scripts/publish_private_github.ps1` sau khi đã tạo một repository GitHub PRIVATE rỗng.
