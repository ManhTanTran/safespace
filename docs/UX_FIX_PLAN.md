# Kế hoạch nghiệm thu 5 lỗi kiểm duyệt SafeSpace

Báo cáo UX ngày 03/12/2026 kiểm tra commit `95c34a3`. Nhóm đã đối chiếu lại trên nhánh `feat/website-posts-comment-flow` tại `9d08226`. Cả năm bản sửa trong thư mục làm việc đều đã qua nghiệm thu với frontend và backend thật trên SQLite thử nghiệm.

| Ưu tiên | Vấn đề và cách sửa đã triển khai | Tiêu chí nghiệm thu |
|---|---|---|
| 1 | **Lộ bình luận.** Lọc theo trạng thái `PUBLISHED` ở thảo luận chung, danh sách bình luận của bài viết và bộ đếm. | Author A gửi một bình luận sạch, một bình luận bị giữ và một bình luận quá 256 token. Author B chỉ thấy bình luận đã đăng, kể cả khi chọn xem tất cả. Bộ đếm bằng 1. A theo dõi được cả ba trong **Bình luận của tôi**. |
| 2 | **Tự đăng khi thiếu model.** Chuyển bình luận sang kiểm duyệt thủ công khi backend chạy ở chế độ dự phòng. | Chạy với cấu hình thiếu checkpoint, xác nhận chế độ qua `/health`, gửi một câu trung tính. Câu đó xuất hiện trong hàng chờ Moderator. Author B chỉ thấy sau khi Moderator duyệt đăng. |
| 3 | **Trùng mã ca sau khi xóa Page.** Sinh mã ca độc lập với số bản ghi còn lại. | Trên SQLite thử nghiệm, tạo ca ở Page A rồi Page B, xóa A, gửi tiếp một bình luận bị gắn cờ ở B. Moderator của B thấy cả ca cũ và ca mới với hai mã khác nhau, mở được từng ca và lưu được quyết định. |
| 4 | **Thiếu thao tác duyệt thành viên.** Hiển thị yêu cầu chờ và hai hành động trong phần quản lý từng Page. | Hai Author xin vào một Page khóa. Admin chấp thuận một người và từ chối người còn lại. Sau khi tải lại, cả hai yêu cầu rời danh sách chờ và chỉ người được duyệt có thể gửi bình luận vào Page. |
| 5 | **Thiếu phân công kháng nghị.** Giữ kháng nghị trong hàng đợi của Page, thêm thao tác giao người xem lại và kiểm tra quyền khi lưu quyết định. | Moderator A ẩn bình luận, Author kháng nghị. Khi chưa có người được giao, ca vẫn chờ. Admin chỉ chọn được Moderator hợp lệ của Page, khác tác giả và A. Sau khi giao cho B, chỉ B được ghi kết quả. Author thấy kết quả mới và hệ thống giữ lịch sử quyết định ban đầu. Thử thêm Page chỉ có A để xác nhận giao diện báo thiếu người xem lại. |

## Thứ tự thực hiện

1. **Đã kiểm tra ở local.** 42 bài kiểm thử đạt, frontend build thành công. Đã thử các nút chấp thuận, từ chối và phân công trên trình duyệt với API mô phỏng. Các kiểm thử HTTP dùng SQLite riêng.
2. **Đã nghiệm thu tích hợp.** Dùng FE và BE của cùng nhánh, database thử riêng và các phiên đăng nhập riêng cho Admin, hai Moderator và hai Author. HateBERT chạy thật trên CPU cho mục 1, 3, 4 và 5. Mục 2 dùng backend ở chế độ `heuristic_fallback`. Kiểm thử không gọi OpenRouter.
3. **Đưa bản sửa lên GitHub.** Sau khi nghiệm thu đạt, tạo PR chỉ gồm thay đổi của năm lỗi và test liên quan. Rà diff để giữ riêng các chỉnh sửa local có từ trước, gồm bảng kết quả model. Merge khi CI đạt và PR đáp ứng quy tắc của nhánh đích.

## Kết quả nghiệm thu

| Mục | Kết quả quan sát được |
|---|---|
| 1 | **Đạt.** Ba bình luận lần lượt là `PUBLISHED`, `HELD` và `PENDING`. API danh sách gần đây và toàn bộ chỉ trả bình luận đã đăng cho Author B. Giao diện B hiện đúng một bình luận, còn API của A trả cả ba. |
| 2 | **Đạt.** Câu trung tính vào ca `YT-d1c33e0cb4214a64b514b58be0113b7c` với `FAILED/PENDING`. Author B nhìn thấy câu đó trên giao diện sau khi Moderator duyệt đăng. |
| 3 | **Đạt.** Xóa Page A qua UI. Sau đó mở được cả ca trước và sau khi xóa ở Page B trên giao diện Moderator và lưu quyết định qua API thật. |
| 4 | **Đạt.** Chấp thuận A và từ chối B qua UI trên `page-5e33752bc7bf`. Tải lại không còn yêu cầu chờ. API chấp nhận bình luận của A và trả 403 cho B. |
| 5 | **Đạt.** Kháng nghị `appeal-042762298c19` bị chặn trước khi giao và khi Moderator ban đầu thử xử lý. Admin phân công qua UI, Moderator được giao khôi phục qua UI, API của Author ghi nhận kết quả và hàng đợi vẫn giữ quyết định ẩn ban đầu. Page chỉ có người ra quyết định ban đầu hiển thị thông báo cần thêm Moderator độc lập. |
