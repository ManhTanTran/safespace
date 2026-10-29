# SafeSpace backend prototype

## Chạy cục bộ trên Windows

Mở PowerShell ở thư mục gốc của repository rồi chạy:

```powershell
py -3.11 -m backend.app.server
```

Backend lắng nghe tại `http://127.0.0.1:8000` và tạo database `backend/safespace.db` khi chạy lần đầu. Dashboard chạy ở `http://localhost:5173`; extension được nạp từ thư mục `extension/`.

## Luồng phân tích

1. Backend lưu bình luận vào SQLite với trạng thái `PENDING` rồi trả phản hồi ngay cho extension.
2. Hàng chờ giữ tối đa 100 bình luận chưa bắt đầu phân tích. Khi đầy, API trả `429` cho mục mới để extension thử gửi lại sau; các bình luận đã được nhận vẫn nằm an toàn trong SQLite.
3. Worker lấy tối đa 100 mục mỗi lượt, nhưng chỉ chuyển tối đa 16 mục cùng lúc sang `PROCESSING`, đúng giới hạn hợp đồng ML. Khi nhóm đó hoàn tất, worker nhận nhóm tiếp theo và các chỗ trống được mở cho bình luận mới.
4. Bình luận được gắn cờ hoặc phân tích lỗi sẽ vào hàng chờ moderator.
5. Nếu backend dừng giữa lúc xử lý, các mục `PROCESSING` được đưa lại về `PENDING` khi khởi động lần sau.

Dashboard đọc số lượng đang chờ và đang xử lý từ `/health`, đồng thời cập nhật hàng chờ mỗi 3 giây. Extension chỉ đánh dấu bình luận đã gửi sau khi backend xác nhận nhận bình luận; mục bị từ chối do hàng chờ đầy sẽ được thử lại tự động khi quét còn bật.

Danh sách moderator hỗ trợ `GET /api/moderation/queue?order=priority|oldest|newest`. `priority` giữ cách sắp xếp hiện tại; `oldest` và `newest` sắp theo thời điểm backend nhận bình luận. Lựa chọn này chỉ đổi thứ tự hiển thị; worker vẫn xử lý FIFO, bình luận được nhận trước sẽ được phân tích trước.

## Phạm vi an toàn

Đây là prototype cục bộ: chưa có xác thực tài khoản moderator và chưa dành cho mạng nội bộ hoặc Internet. Server từ chối bind vào địa chỉ không phải loopback. Nếu chưa có model bundle được duyệt, backend dùng heuristic dự phòng; kết quả đó không phải kiểm duyệt production.
