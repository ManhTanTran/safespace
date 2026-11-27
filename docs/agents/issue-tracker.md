# Issue tracker: GitHub

Issues và đặc tả của SafeSpace được theo dõi trong GitHub Issues của `ManhTanTran/safespace`.

## Cách sử dụng

- Trong Codex, ưu tiên GitHub connector đã kết nối. Nếu môi trường không có connector, dùng GitHub CLI (`gh`) đã được cài đặt và đăng nhập.
- Trước lần ghi đầu tiên trong một phiên, xác nhận đích là `ManhTanTran/safespace`; chỉ tạo hoặc cập nhật issue trong repo này.
- Dùng issue để lưu yêu cầu, đặc tả và ticket triển khai. PR không được dùng làm bề mặt tiếp nhận yêu cầu triage.
- Gắn nhãn theo quy ước trong [`triage-labels.md`](./triage-labels.md).
- Khi một skill yêu cầu xuất bản nội dung lên issue tracker, tạo GitHub Issue; khi cần đọc ticket, đọc issue tương ứng và các bình luận liên quan.

## Quy ước phân rã công việc

- Với một kế hoạch nhiều phần, dùng một issue tổng và liên kết các issue công việc con khi GitHub hỗ trợ. Nếu không, ghi `Part of #<số-issue>` trong nội dung issue con.
- Ghi rõ issue chặn bằng quan hệ phụ thuộc của GitHub nếu công cụ hỗ trợ; nếu không, ghi `Blocked by: #<số-issue>` trong issue.
- Không tự tạo issue, bình luận, nhãn hay thay đổi trạng thái bên ngoài repo này.
