# SafeSpace — YouTube Comment Collector Extension

Tiện ích mở rộng trình duyệt (Chrome / Edge Manifest V3) thu thập bình luận từ video YouTube đang mở theo yêu cầu người dùng và gửi về SafeSpace Backend (`http://127.0.0.1:8000`) để phân loại 6 nhãn độc hại và đưa vào hàng đợi Moderator Dashboard (`http://127.0.0.1:5173`).

## Cách cài đặt vào Chrome / Edge

1. Mở trình duyệt Chrome (`chrome://extensions`) hoặc Microsoft Edge (`edge://extensions`).
2. Bật **Developer mode (Chế độ dành cho nhà phát triển)**.
3. Nhấn **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục `c:\safespace\extension`.
4. Mở một video YouTube bất kỳ (`https://www.youtube.com/watch?v=...`), cuộn chuột xuống phần bình luận để YouTube tải các bình luận.
5. Bấm vào biểu tượng **SafeSpace Comment Collector** trên thanh công cụ trình duyệt và nhấn **"Quét bình luận trên trang"**.

