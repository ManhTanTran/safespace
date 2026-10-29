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

## Xóa dữ liệu thử nghiệm cục bộ

Trong **Review queue**, chọn **Xóa dữ liệu cũ** để xóa bình luận, điểm model, moderation cases và quyết định đã lưu trong SQLite cục bộ. Giao diện yêu cầu xác nhận; thao tác không thể hoàn tác. Hãy dừng quét extension trước để extension không gửi lại bình luận cũ. Nếu model đang xử lý bình luận, backend từ chối xóa và yêu cầu chờ xử lý xong. Các case mẫu `SS-...` chỉ bị ẩn trong giao diện và có thể bật lại; file model không bị xóa.

## Phạm vi an toàn

Đây là prototype cục bộ: chưa có xác thực tài khoản moderator và chưa dành cho mạng nội bộ hoặc Internet. Server từ chối bind vào địa chỉ không phải loopback. Nếu chưa có model bundle được duyệt, backend dùng heuristic dự phòng; kết quả đó không phải kiểm duyệt production.

## Dùng Detoxify Original để thử cục bộ

Bundle Detoxify Original được giữ ngoài Git. Giải nén file ZIP vào một thư mục ngoài repository, rồi mở PowerShell ở thư mục gốc của repository và chạy lần đầu:

```powershell
$venv = Join-Path $env:LOCALAPPDATA 'SafeSpace\safespace-ml-venv'
py -3.11 -m venv $venv
& "$venv\Scripts\python.exe" -m pip install -r requirements-ml-service.txt
```

Mỗi lần chạy backend với model, đặt `DETOXIFY_MODEL_DIR` trỏ tới thư mục `detoxify_original_bundle` đã giải nén. Thay đường dẫn ví dụ dưới đây bằng vị trí thực tế trên máy:

```powershell
$venv = Join-Path $env:LOCALAPPDATA 'SafeSpace\safespace-ml-venv'
$env:DETOXIFY_MODEL_DIR = 'D:\path\to\detoxify_original_bundle'
& "$venv\Scripts\python.exe" -m backend.app.server
```

Khi model được nạp, `/health` báo `analyzer_mode: detoxify_original_candidate`; nếu không đặt biến này, backend dùng heuristic dự phòng. Backend kiểm tra checksum checkpoint, nạp trọng số an toàn, và vẫn giới hạn batch 16 / tối đa 256 token.

Model này chỉ là candidate để thử local, chưa phải release production được SafeSpace phê duyệt. Nó dùng nhãn và ngưỡng routing hiện tại; bình luận đã được phân tích trước đó không tự chạy lại khi đổi model.
