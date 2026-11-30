# SafeSpace backend prototype

## Chạy cục bộ trên Windows

Mở PowerShell ở thư mục gốc của repository rồi chạy:

```powershell
py -3.11 -m backend.app.server
```

Backend lắng nghe tại `http://127.0.0.1:8000` và tạo database `backend/safespace.db` khi chạy lần đầu. Dashboard chạy ở `http://localhost:5173`; extension được nạp từ thư mục `extension/`.

Để chạy UI, mở PowerShell thứ hai từ thư mục gốc repository:

```powershell
cd frontend
npm install
npm run dev
```

Mở `http://127.0.0.1:5173`. Cách chạy theo vai trò được ghi trong [frontend README](../frontend/README.md).

## Đăng nhập và quyền theo Page

Đăng nhập dùng chung tại `/user`. Author tự đăng ký; Moderator và Community Admin dùng tài khoản được cấp. Sau khi đăng nhập, SafeSpace mở các quyền mà tài khoản có trên từng Page. Người có nhiều vai trò có thể chọn khu vực làm việc. Tài khoản cũ được giữ lại khi backend chạy migration SQLite.

Backend tự tạo Community Admin mặc định khi khởi tạo database lần đầu. Thông tin đăng nhập ban đầu là **`admin@gmail.com` / `1234567890`**. Nếu database đã có Community Admin đầu tiên, lần chạy đầu sau cập nhật sẽ chuyển tài khoản đó sang email này và đặt mật khẩu ban đầu; các lần chạy sau không ghi đè mật khẩu đã đổi.

Sau khi tạo Admin, có thể tạo bài viết mẫu cho các Page để xem giao diện Author. Script chỉ thêm bài cho Page chưa có bài và có thể chạy lại an toàn:

```powershell
py -3.11 -m backend.app.seed_demo_posts
```

Các bài mẫu được viết rõ là nội dung demo. Database SQLite và tài khoản vẫn chỉ nằm trên máy local; chúng không được commit lên Git.

Community Admin quản lý Page ở `/admin`. Có thể tạo Page YouTube, Website, Facebook, Instagram hoặc TikTok; mở cho Author tự tham gia hoặc khóa để chờ Admin duyệt. Moderator có thể được gán vào nhiều Page, với một Moderator chính cho mỗi Page.

Trong **Quản lý thành viên**, Community Admin tạo Moderator bằng một tên tài khoản từ 3–32 ký tự (chữ, số, `.`, `_`, `-`) và chọn Page. Mật khẩu tạm ban đầu luôn là **`123456`**; Moderator bắt buộc đổi mật khẩu ngay lần đăng nhập đầu tiên. Admin chỉ nhìn thấy mật khẩu tạm vừa tạo/reset; mật khẩu đã đổi không thể xem lại. Có thể tạo Moderator cho Page YouTube demo từ PowerShell:

```powershell
py -3.11 -m backend.app.auth_admin
```

Lệnh hỏi tên tài khoản và dùng cùng mật khẩu tạm `123456`. Sau khi đăng nhập, phiên được giữ trong cookie HttpOnly hết hạn sau 7 ngày; mật khẩu được băm bằng scrypt. Mật khẩu mặc định dành cho prototype chạy trên máy local; không mở backend ra mạng công khai.

Author mở Page ở `/author`; trong **Thảo luận** và **Bình luận của tôi**, bài viết mới nhất hiển thị phía trên danh sách bình luận. Author có thể gửi bình luận nội bộ; bình luận đi qua model trước, comment model gắn cờ nằm trong **Đang chờ** khi chờ LLM/moderator và chuyển sang **Đã xử lý** sau khi được đăng hoặc ẩn. Tài khoản chỉ đọc được bình luận do chính mình gửi. Comment YouTube đã thu thập được gắn vào Page có external ID trùng với video ID; nếu không khớp, comment vào Page YouTube demo. Việc gửi comment từ Author không đăng ra YouTube.

Các API moderation, pipeline và Model Test yêu cầu session Moderator; hàng đợi, chi tiết và quyết định chỉ áp dụng cho Page moderator được phân công. Comment từ YouTube Extension là danh tính người bình luận bên ngoài, không phải tài khoản Author SafeSpace. Backend tiếp tục chỉ bind loopback, nên đăng nhập này dành cho prototype trên máy local, chưa phải triển khai Internet.

Author có thể kháng nghị một lần cho mỗi quyết định cuối cùng của comment mình. Kháng nghị ở trạng thái chờ cho đến khi Community Admin phân công một Moderator khác với người ra quyết định ban đầu và khác tác giả comment; lượt xem lại tạo một quyết định mới, vẫn giữ quyết định cũ trong lịch sử. Moderator của Page YouTube có thể xuất CSV chỉ gồm comment đã quyết định ẩn để thao tác ẩn/ban thủ công; SafeSpace không tự thay đổi dữ liệu trên YouTube.

## Nhập comment ban đầu cho Page YouTube

Trong `/admin`, mở cấu hình Page YouTube và chọn **Chọn CSV** ở phần **Nhập bình luận ban đầu**. CSV cần có tiêu đề `comment_id` và `body`; có thể thêm `author`, `video_id`, `time`. Nếu bỏ `video_id`, backend dùng video ID đã gắn với Page. Mỗi Page chỉ nhận đúng video ID đã cấu hình.

Ví dụ:

```csv
comment_id,body,author,video_id,time
UgxExample1,"Thanks for sharing this video",Alex,M7lc1UVf-VE,"2026-11-23T10:00:00Z"
```

Giao diện nhận tối đa 5.000 dòng mỗi file, gửi theo nhóm 20 comment và tự đợi khi hàng chờ model 100 mục đang đầy. Nhập lại cùng `comment_id` không tạo thêm bản ghi. Comment mới dùng chung pipeline model → LLM nếu bị gắn cờ → moderator. Moderator có thể xuất quyết định `Hidden` thành CSV để ẩn/ban thủ công trên YouTube; SafeSpace không tự thực hiện hành động trên YouTube.

Quy tắc cộng đồng nhập trong cấu hình Page được truyền vào các lượt LLM mới. LLM chỉ được trích quy tắc có thật cùng cụm từ nguyên văn trong comment; backend kiểm tra hai đoạn trích trước khi lưu. Đây là đối chiếu trực tiếp với quy tắc của Page, chưa phải RAG.

## Luồng phân tích

1. Backend lưu bình luận vào SQLite với trạng thái `PENDING` rồi trả phản hồi ngay cho extension.
2. Hàng chờ giữ tối đa 100 bình luận chưa bắt đầu phân tích. Khi đầy, API trả `429` cho mục mới để extension thử gửi lại sau; các bình luận đã được nhận vẫn nằm an toàn trong SQLite.
3. Worker lấy tối đa 100 mục mỗi lượt, nhưng chỉ chuyển tối đa 16 mục cùng lúc sang `PROCESSING`, đúng giới hạn hợp đồng ML. Khi nhóm đó hoàn tất, worker nhận nhóm tiếp theo và các chỗ trống được mở cho bình luận mới.
4. Bình luận được gắn cờ hoặc phân tích lỗi sẽ vào hàng chờ moderator.
5. Nếu backend dừng giữa lúc xử lý, các mục `PROCESSING` được đưa lại về `PENDING` khi khởi động lần sau.

Dashboard đọc số lượng đang chờ và đang xử lý từ `/health`, đồng thời cập nhật hàng chờ mỗi 3 giây. Extension chỉ đánh dấu bình luận đã gửi sau khi backend xác nhận nhận bình luận; mục bị từ chối do hàng chờ đầy sẽ được thử lại tự động khi quét còn bật.

Danh sách moderator hỗ trợ `GET /api/moderation/queue?order=priority|oldest|newest`. `priority` giữ cách sắp xếp hiện tại; `oldest` và `newest` sắp theo thời điểm backend nhận bình luận. Lựa chọn này chỉ đổi thứ tự hiển thị; worker vẫn xử lý FIFO, bình luận được nhận trước sẽ được phân tích trước.

## Xóa dữ liệu thử nghiệm cục bộ

Trong **Review queue**, chọn **Xóa dữ liệu cũ** để xóa bình luận, điểm model, moderation cases, quyết định và kháng nghị đã lưu trong SQLite cục bộ. Giao diện yêu cầu xác nhận; thao tác không thể hoàn tác. Hãy dừng quét extension trước để extension không gửi lại bình luận cũ. Nếu model đang xử lý bình luận, backend từ chối xóa và yêu cầu chờ xử lý xong. Các case mẫu `SS-...` chỉ bị ẩn trong giao diện và có thể bật lại; file model không bị xóa.

## Phạm vi an toàn

Đây là prototype cục bộ: có đăng nhập Author/Moderator và phân quyền API cơ bản, nhưng chưa dành cho mạng nội bộ hoặc Internet. Server từ chối bind vào địa chỉ không phải loopback. Nếu chưa có model bundle được duyệt, backend dùng heuristic dự phòng; kết quả đó không phải kiểm duyệt production.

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

## Dùng HateBERT fine-tuned trên Jigsaw

Checkpoint HateBERT sáu nhãn được cung cấp riêng, không commit vào Git. Các asset cần thiết đã được giải nén vào `backend/models/hatebert-jigsaw/` trên máy này; `.gitignore` loại toàn bộ thư mục đó khỏi Git. Cài dependencies trong môi trường ML:

```powershell
$venv = Join-Path $env:LOCALAPPDATA 'SafeSpace\safespace-ml-venv'
& "$venv\Scripts\python.exe" -m pip install -r requirements-ml-service.txt
```

File `.env` ở thư mục gốc đã chọn `HATEBERT_MODEL_DIR=backend/models/hatebert-jigsaw`. Nếu PowerShell hiện tại vẫn giữ cấu hình Detoxify cũ, xóa biến đó trước khi khởi động để backend chỉ nạp một model:

```powershell
Remove-Item Env:DETOXIFY_MODEL_DIR -ErrorAction SilentlyContinue
$venv = Join-Path $env:LOCALAPPDATA 'SafeSpace\safespace-ml-venv'
& "$venv\Scripts\python.exe" -m backend.app.server
```

`/health` sẽ báo `analyzer_mode: hatebert_finetuned`, mã phiên bản `hatebert-jigsaw-seed42-2ep` và thiết bị CPU/CUDA. HateBERT chạy theo lô tối đa 16 comment, giới hạn 256 token và kiểm tra checksum trọng số trước khi nạp. Hệ thống giữ nguyên các ngưỡng routing đang cấu hình; thay model không tự chạy lại comment cũ. Dùng **Xóa dữ liệu cũ** rồi gửi lại comment nếu cần thử lại pipeline từ đầu.

## So sánh model với LLM trên dataset

Backend đọc cấu hình OpenRouter từ file `.env` ở thư mục gốc. File `.env` đã được Git bỏ qua; thay `PASTE_YOUR_OPENROUTER_API_KEY_HERE` bằng API key của bạn rồi khởi động lại backend. Model mặc định là `openai/gpt-oss-20b`; có thể đổi `OPENROUTER_MODEL` trong `.env`.

Trong giao diện **`/builder`**, mở phần kiểm tra model, tải CSV đã ghép có cột comment (`comment_text`, `text` hoặc `body`) và sáu cột nhãn `toxic`, `severe_toxic`, `obscene`, `threat`, `insult`, `identity_hate`. Các dòng thiếu bất kỳ nhãn nào hoặc có nhãn khác `0/1` sẽ được bỏ qua. File `test.csv` của Kaggle không có nhãn; cần ghép với `test_labels.csv` theo `id` trước khi tải. Giao diện chạy toàn bộ các dòng đủ nhãn (tối đa 100.000); backend chấm theo lô 200, giữ tối đa 100 comment chờ LLM và chỉ gửi 2 yêu cầu cùng lúc.

Kết quả so sánh hai cách: model hiện tại và model + LLM. Bản kết hợp chỉ gọi LLM nếu một hoặc nhiều điểm nhãn của model nằm trong khoảng ngưỡng ± `LLM_UNCERTAINTY_MARGIN` (mặc định 0.15); các comment model đã chắc không tạo API call. Khi bạn bấm chạy, model local chấm toàn bộ dataset còn OpenRouter chỉ nhận các comment chưa chắc. Chi phí hiển thị là chi phí thực tế của các lượt gọi LLM đó. Nội dung dataset và kết quả chỉ giữ tạm trong bộ nhớ backend. Bài test không thay đổi quyết định moderation thật.

Trong luồng moderation thật, comment từ YouTube Extension và comment đăng từ dashboard đều được lưu rồi chấm bằng model trước. Comment model đánh giá sạch được publish mà không gọi LLM. Comment model gắn cờ sẽ bị giữ lại (HELD), đưa vào hàng chờ LLM chạy nền tối đa 2 lượt cùng lúc; lỗi LLM giữ nguyên trạng thái cần moderator xem xét. LLM chỉ đưa ra ý kiến thứ hai, không tự publish hoặc ẩn comment. Phản hồi LLM gồm sáu nhãn tiếng Anh, phần nhận định tiếng Việt, tối đa ba trích dẫn nguyên văn kèm giải thích và tối đa ba điểm cụ thể để moderator kiểm tra. Nếu Page có chính sách đã lưu, LLM được đối chiếu trực tiếp với nội dung đó; backend xác minh cả trích dẫn chính sách lẫn đoạn bình luận trước khi lưu. Chưa có RAG hoặc dẫn chiếu mã điều khoản.
