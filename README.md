# SafeSpace

SafeSpace là prototype kiểm duyệt bình luận theo Page, với ba vai trò **Community Admin**, **Moderator** và **Author**. Quyền được cấp theo từng Page; một tài khoản có thể giữ nhiều vai trò trên các Page khác nhau.

## Chức năng theo vai trò

| Vai trò | Chức năng |
| --- | --- |
| **Community Admin** | Tạo và quản lý Page Website/YouTube; cấu hình Page mở hoặc khóa, quy tắc cộng đồng; tạo tài khoản Moderator, phân công một hoặc nhiều Moderator; quản lý thành viên và duyệt/từ chối yêu cầu tham gia Page khóa; đăng bài viết trên Page Website; lưu trữ, khôi phục hoặc xóa Page; phân công Moderator khác xem kháng nghị. |
| **Moderator** | Xem hàng đợi của các Page được giao; xem nhãn và điểm từ model cùng ý kiến tham khảo của LLM; ghi quyết định cuối cùng **Approve**, **Hide** hoặc **Escalate** kèm giải thích; xem Author và lịch sử bình luận bị ẩn, cấm Author khỏi Page khi cần; xử lý kháng nghị được phân công; xuất CSV các quyết định ẩn trên Page YouTube để thao tác thủ công. |
| **Author** | Đăng ký tài khoản; khám phá Page, tự tham gia Page mở hoặc gửi yêu cầu vào Page khóa; đọc bài viết và thảo luận của Page; gửi bình luận và theo dõi trạng thái trong **Bình luận của tôi**; gửi một kháng nghị cho bình luận của mình đã bị ẩn. |

Community Admin chỉ có quyền kiểm duyệt bình luận nếu được cấp thêm tư cách Moderator trên Page. Quyết định moderation thuộc về con người; model và LLM chỉ hỗ trợ đánh giá.

## Page và luồng bình luận

SafeSpace hiện hỗ trợ hai loại Page:

- **Website:** Community Admin hoặc Moderator đăng bài viết; Author đọc bài và bình luận theo từng bài viết.
- **YouTube:** Page SafeSpace gắn với một video YouTube. Extension thu thập bình luận vào SafeSpace để xử lý; Moderator có thể xuất các quyết định ẩn để thực hiện thao tác trên YouTube thủ công. SafeSpace không tự ẩn hoặc xóa bình luận trên YouTube.

Bình luận từ Author và YouTube đi qua model trước. Bình luận được model đánh giá sạch có thể hiển thị; bình luận bị gắn cờ được giữ lại để LLM đưa ý kiến thứ hai và Moderator quyết định. LLM không tự đăng, ẩn hoặc đưa ra quyết định moderation cuối cùng. Khi chưa nạp được model, bình luận chờ Moderator kiểm tra.

## Chạy cục bộ trên Windows

Cần Python 3.11, Node.js và npm. Clone repository rồi mở hai cửa sổ PowerShell.

**Backend** — chạy từ thư mục gốc:

```powershell
py -3.11 -m backend.app.server
```

Backend local dùng SQLite và tự khởi tạo tài khoản Community Admin mặc định khi cần. Thông tin đăng nhập, cách tạo Moderator và dữ liệu demo được ghi trong [hướng dẫn backend](backend/README.md).

**Frontend** — chạy ở PowerShell thứ hai:

```powershell
cd frontend
npm install
npm run dev
```

Mở `http://127.0.0.1:5173`, đăng nhập tại `/user`. Hướng dẫn giao diện ở [frontend README](frontend/README.md).

## Giới hạn hiện tại

SafeSpace vẫn là prototype cục bộ; backend mặc định chỉ lắng nghe trên máy local. Quyết định với YouTube được lưu trong SafeSpace và cần Moderator thực hiện thủ công trên nền tảng. Weights model và secrets không được lưu trong Git; cấu hình model local được mô tả trong [hướng dẫn backend](backend/README.md).
