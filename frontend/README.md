# SafeSpace frontend

React + TypeScript UI cho ba vai trò theo Page: Author, Moderator và Community Admin.

## Chạy cục bộ

Cần Node.js và npm. Khởi động backend trong một PowerShell riêng theo [backend README](../backend/README.md), sau đó chạy từ thư mục `frontend/`:

```powershell
npm install
npm run dev
```

Mở `http://127.0.0.1:5173`. Backend tự khởi tạo Community Admin `admin@gmail.com` với mật khẩu ban đầu `1234567890`. Admin có thể tạo tài khoản Moderator trong **Quản lý thành viên**; mật khẩu tạm `123456` phải được đổi ở lần đăng nhập đầu tiên. Xem thêm [hướng dẫn backend](../backend/README.md).

Tạo production bundle bằng:

```powershell
npm run build
```

## Luồng giao diện

- **Đăng nhập chung:** `/user`.
- **Community Admin:** `/admin` để tạo Page, quản lý thành viên và phân công Moderator.
- **Moderator:** `/user` để xem hàng đợi bình luận và kiểm duyệt Author theo Page được phân công.
- **Author:** `/author` để mở Page đã tham gia, đọc bài viết trong **Thảo luận**, gửi bình luận và theo dõi **Bình luận của tôi**.

Trong Thảo luận và Bình luận của tôi, bài viết mới nhất của Page hiển thị phía trên danh sách bình luận để cung cấp ngữ cảnh. Nút **Viết bình luận** mở biểu mẫu ngay trong Thảo luận. Chuyển Page bằng bộ chọn ở sidebar; có thể tham gia Page đang mở từ khu vực Author.

UI gọi backend tại `http://127.0.0.1:8000` theo mặc định. Có thể ghi đè địa chỉ bằng biến `VITE_BACKEND_URL` khi chạy Vite. Phần kiểm duyệt dùng dữ liệu từ backend local; nếu backend chưa chạy, giao diện báo trạng thái kết nối thay vì lưu dữ liệu server.

Xem [giới hạn và hướng dẫn tích hợp YouTube](../docs/FRONTEND_DASHBOARD_REFERENCE.md).
