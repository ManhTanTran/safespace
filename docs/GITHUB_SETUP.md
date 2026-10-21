# GitHub — SafeSpace PRIVATE

Repository đã được tạo và xác minh:

- URL: https://github.com/ManhTanTran/safespace
- Visibility: Private
- Default branch: `main`

`GITHUB_PRIVATE_PUBLISH_WINDOWS.md` ghi lại các bước bootstrap ban đầu. Repository hiện đã có scaffold Phase 0 trên GitHub.

## Clone và kiểm tra

```powershell
git clone https://github.com/ManhTanTran/safespace.git
cd safespace
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-contracts.txt
.\.venv\Scripts\python.exe -m pytest -q
```

## Làm việc qua Pull Request

```powershell
git switch -c feat/backend-foundation
# sửa mã/tài liệu, sau đó:
git add <file>
git commit -m "feat: describe the change"
git push -u origin feat/backend-foundation
```

Mở Pull Request từ feature branch vào `main`, mô tả thay đổi và kết quả kiểm tra; yêu cầu ít nhất một thành viên review trước khi merge. GitHub Actions chạy workflow **Phase-0 contracts** cho push và Pull Request.

Quy ước commit đề xuất: `feat:`, `fix:`, `docs:`, `test:`, `chore:`. Không đưa `.env`, API keys, weights, datasets, comments thật hoặc database dumps vào Git. `.env.example` chỉ chứa placeholder; tạo `.env` cục bộ nếu cần.

Chỉ mời thành viên sau khi xác định GitHub username và mức quyền phù hợp. Giữ `Admin` cho người quản lý repository; thường cấp `Write` cho người phát triển.
