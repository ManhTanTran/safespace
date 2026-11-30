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
6. Review `docs/STATE_MACHINE.md` và `docs/ERD.mmd`; chốt policy clause IDs. Quyền theo Page và ba vai trò được ghi trong `docs/RBAC_DRAFT.md`.
7. Chạy kiểm tra tự động: `python -m pip install -r requirements-contracts.txt` và `python -m pytest -q`. CI cũng tự chạy bộ kiểm tra Python và build/type-check frontend mỗi khi push hoặc tạo pull request.
8. Dùng repository Private `ManhTanTran/safespace`; chỉ đẩy *mã và tài liệu*, **không đẩy weights/secrets/dữ liệu huấn luyện**.

## Clone và chạy SafeSpace (Windows)

Repository hiện được giữ ở chế độ Private; người dùng cần được cấp quyền GitHub trước khi clone. Luồng UI theo Page có Author, Moderator và Community Admin. Backend local tự khởi tạo Community Admin `admin@gmail.com` với mật khẩu ban đầu `1234567890`; Moderator do Admin tạo có mật khẩu tạm `123456` và phải đổi ở lần đăng nhập đầu tiên. Chi tiết ở [hướng dẫn backend](backend/README.md).

```powershell
git clone https://github.com/ManhTanTran/safespace.git
cd safespace
py -3.11 -m backend.app.auth_admin community-admin
py -3.11 -m backend.app.seed_demo_posts
```

Lệnh đầu tiên tạo Community Admin và hỏi email, tên, mật khẩu. Lệnh thứ hai thêm bài viết mẫu cho Page chưa có bài; chạy lại sẽ không tạo trùng. Database, tài khoản và phiên đăng nhập được giữ cục bộ, không nằm trong Git.

Mở **PowerShell thứ nhất** để chạy backend:

```powershell
cd safespace
py -3.11 -m backend.app.server
```

Mở **PowerShell thứ hai** để chạy UI:

```powershell
cd safespace\frontend
npm install
npm run dev
```

Mở `http://127.0.0.1:5173`. Đăng nhập từ `/user`; Admin tạo Page và phân công Moderator ở `/admin`. Author có thể đăng ký, mở Page đã tham gia, xem bài viết trong **Thảo luận** và **Bình luận của tôi**, rồi gửi comment. Page mở có thể tham gia từ khu vực Author. Xem thêm [hướng dẫn UI](frontend/README.md) và [hướng dẫn backend](backend/README.md).

## Repo đề xuất

```
frontend/                  # React/TypeScript UI cho Author, Moderator và Community Admin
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
- Backend hiện là prototype HTTP server + SQLite, chưa có migration framework có phiên bản hoặc Docker Compose. Dashboard có `/user` và `/builder`; comment từ dashboard và YouTube được chấm điểm trước, comment bị gắn cờ mới chuyển sang LLM để lấy ý kiến thứ hai. Moderator vẫn đưa ra quyết định cuối. Model Test trong `/builder` chạy benchmark riêng, không thay đổi quyết định moderation thật.
- Đăng nhập dùng chung; quyền Author, Moderator và Community Admin được cấp theo Page. Community Admin quản lý Page và phân công Moderator ở `/admin`; Moderator xử lý comment và Author trong Page được giao; Author làm việc trong Page tại `/author`. Bài viết mới nhất hiện phía trên Thảo luận và Bình luận của tôi. Xem [hướng dẫn backend](backend/README.md) để bootstrap tài khoản và dữ liệu demo.
- Schema Page và membership được thêm theo kiểu nâng cấp tại chỗ; tài khoản và comment SQLite cũ được giữ lại. Cột `auth_users.role` cũ còn tồn tại để tương thích trong quá trình migration, nhưng endpoint bảo vệ tài nguyên kiểm tra quyền từ Page membership.
- Bình luận được lưu trước; worker lấy tối đa 100 bình luận chờ và phân tích theo nhóm model tối đa 16 mục. Đây là luồng thử nghiệm cục bộ, chưa có cam kết về thông lượng production.
- Release SHA và preprocessing đã xác minh; model vẫn chưa được phép activate. Chưa quyết định policy câu chữ/clauses chính thức, traffic rate, LLM budget hoặc API public version prefix.
- Các ngưỡng từ validation Jigsaw **không chứng minh** đạt Recall ≥85% và review ≤30% ở toàn hệ thống.

**Chốt Phase 0:** chỉ chuyển Sprint 1 khi checklist và các quyết định P0 được đánh dấu APPROVED.

## Công bố repository GitHub (PRIVATE, Windows)

Xem [docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md](docs/GITHUB_PRIVATE_PUBLISH_WINDOWS.md) và chạy `scripts/publish_private_github.ps1` sau khi đã tạo một repository GitHub PRIVATE rỗng.
