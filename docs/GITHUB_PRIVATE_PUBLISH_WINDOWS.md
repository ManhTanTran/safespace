# Giai đoạn 0.1 — Đưa SafeSpace lên GitHub PRIVATE (Windows)

## 1. Tạo repository RỖNG trên GitHub

1. Mở https://github.com/new và đăng nhập bằng tài khoản nhóm sở hữu repo. Tài khoản đang kết nối trong ChatGPT là `ManhTanTran`.
2. Owner: chọn tài khoản hoặc GitHub Organization mà nhóm sở hữu. Repository name: `safespace` (gợi ý).
3. Visibility: **Private**.
4. KHÔNG chọn Add a README, .gitignore hay license vì gói Phase 0 đã có đủ. Nhấn **Create repository**.
5. Copy URL HTTPS do GitHub hiển thị, ví dụ `https://github.com/ManhTanTran/safespace.git`. Nếu owner khác, thay owner cho đúng.

## 2. Chuẩn bị máy Windows

- Cài **Git for Windows** từ https://git-scm.com/downloads/win nếu chưa có; kiểm tra bằng `git --version` trong PowerShell.
- Giải nén `SafeSpace_Phase0_GitHub_Ready_20261022.zip` bằng Extract All vào thư mục làm việc. Tránh chọn thư mục có sẵn `.git` của dự án khác.
- Mở **PowerShell** ngay trong thư mục có `README.md`, `.gitignore`, `scripts` (Shift + right click → Open in Terminal).

## 3. Kiểm tra nội dung an toàn trước khi push

```powershell
Get-ChildItem -Force
# Kiểm tra .env (không được add) và thư mục model_bundle: chỉ manifest draft, không weights.
python -m pip install -r requirements-contracts.txt
python -m pytest -q
```

Gói này có `.env.example` với các giá trị **placeholder** và không chứa secret. Không sửa ví dụ thành API key thật trước khi commit. Không đưa weights, CSV, bình luận thật, token hay database dumps vào repo.

## 4. Đẩy lên GitHub bằng script (khuyến nghị)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\publish_private_github.ps1 -RepoUrl "https://github.com/ManhTanTran/safespace.git"
```

Thay URL bằng **URL chính xác** của repo mà bạn tạo. Script chỉ hỗ trợ HTTPS GitHub.com và sẽ từ chối nếu thư mục trỏ tới một remote khác. Nếu Git hỏi login, đăng nhập qua browser/Git Credential Manager; không nhập token vào nội dung file.

### Lệnh tay tương đương

```powershell
git init -b main
git add .
git status --short
git commit -m "chore: bootstrap SafeSpace Phase 0 architecture and contracts"
git remote add origin https://github.com/ManhTanTran/safespace.git
git push -u origin main
```

Nếu `git commit` yêu cầu danh tính, đặt **trên máy cục bộ**, ví dụ `git config --global user.name "Tên GitHub của bạn"`; `git config --global user.email "email GitHub của bạn"`. Không yêu cầu cung cấp email qua chat.

## 5. Kiểm tra và cộng tác nhóm

- Mở repo GitHub và kiểm tra có `contracts/`, `config/`, `docs/`, `scripts/`, `tests/`, `.github/workflows/contracts.yml`.
- Vào **Settings → Collaborators and teams** (hoặc **Collaborators**) → Add people; mời thành viên bằng GitHub username. Thường cấp **Write**, giữ **Admin** cho người chịu trách nhiệm.
- Vào **Actions** xem workflow **Phase-0 contracts** có pass không.
- Vào **Settings → Rules → Rulesets** (hoặc Branch protection rules) áp dụng cho `main`: pull request trước khi merge, ít nhất một review, yêu cầu check `contracts` nếu tài khoản hỗ trợ. Một số tài khoản private có hạn chế tính năng; nếu không khả dụng, thống nhất team rule qua PR.
- Mỗi thành viên làm việc trên branch riêng: `git switch -c feat/backend-foundation`; commit và push lên branch rồi mở PR vào `main`.
- Bật **Settings → Security → Secret scanning / Dependabot** nếu được tài khoản hỗ trợ; không coi Private đồng nghĩa được phép commit secrets.

## 6. Verify bằng URL

Người dùng có thể gửi lại URL của repo private để ChatGPT kiểm tra nội dung qua GitHub connector (nếu repo được cấp quyền). Không cần gửi password, PAT hoặc SSH private key.

**Phạm vi hiện tại:** Repo có dashboard React, backend prototype dùng HTTP + SQLite, model chạy cục bộ và lượt xem xét LLM qua OpenRouter. Đây chưa phải cấu hình production: chưa có xác thực moderator, PostgreSQL, migration schema có phiên bản hay các service ML/LLM tách riêng. Trọng số model và dữ liệu riêng vẫn nằm ngoài Git.
