# SafeSpace — YouTube Comment Collector Extension

Tiện ích mở rộng trình duyệt (Chrome / Edge Manifest V3) thu thập bình luận từ video YouTube đang mở theo yêu cầu người dùng và gửi về SafeSpace Backend (`http://127.0.0.1:8000`). Backend lưu bình luận ngay, sau đó worker phân tích nền và đưa các mục cần xem xét vào Moderator Dashboard (`http://127.0.0.1:5173`).

## Cách cài đặt vào Chrome / Edge

1. Mở trình duyệt Chrome (`chrome://extensions`) hoặc Microsoft Edge (`edge://extensions`).
2. Bật **Developer mode (Chế độ dành cho nhà phát triển)**.
3. Từ repository đã clone, nhấn **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục `extension/`.
4. Mở một video YouTube bất kỳ (`https://www.youtube.com/watch?v=...`), cuộn chuột xuống phần bình luận để YouTube tải các bình luận.
5. Bấm vào biểu tượng **SafeSpace Comment Collector** trên thanh công cụ trình duyệt và nhấn **"Quét bình luận trên trang"**.

Trước khi quét, chạy backend từ thư mục gốc bằng `py -3.11 -m backend.app.server`. Backend giữ tối đa 100 bình luận chờ và gọi model theo nhóm tối đa 16 mục. Nếu hàng chờ đầy hoặc backend tạm thời không nhận được yêu cầu, extension sẽ thử gửi lại các bình luận chưa được xác nhận khi chế độ quét còn bật.

Nếu cổng `8000` đang được ứng dụng khác sử dụng, chạy SafeSpace Backend trên cổng `8001` bằng cách đặt biến `$env:SAFESPACE_PORT = '8001'` trước khi khởi động. Trong popup của extension, đổi **SafeSpace Backend URL** thành `http://127.0.0.1:8001` rồi bấm **Lưu**. Sau khi thay đổi quyền cổng trong `manifest.json`, nhấn **Reload** ở trang quản lý extension.

