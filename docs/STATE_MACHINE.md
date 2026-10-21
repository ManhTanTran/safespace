# Draft state machines — nguồn Architecture v2.0, trang 7–9

Phải phân biệt **analysis status** (có inference hay chưa) và **content status** (ai xem được nội dung). Không đồng nhất nhãn ML với vi phạm policy. Các trạng thái tương ứng bảng trang 9; một số transition dưới đây là **đề xuất triển khai**, cần backend/moderator phê duyệt.

## A. Analysis

- `PENDING` → `COMPLETED`: model hợp lệ và prediction/routing đã commit.
- `PENDING` → `FAILED`: ML timeout, schema mismatch, bundle not ready; giữ content `PENDING`, tạo fallback/manual-review case.
- `FAILED` → `PENDING`: retry tạo một attempt mới; không overwrite kết quả moderator.

## B. Content visibility

- `PENDING` → `PUBLISHED`: inference hợp lệ + policy low-risk; hoặc **human moderator override được chấp thuận** (DEC-06).
- `PENDING` → `HELD`: inference hợp lệ + policy flag; chưa phải kết luận vi phạm.
- `HELD` → `PUBLISHED`: moderator APPROVE.
- `HELD` → `HIDDEN`: moderator HIDE.
- `PUBLISHED` → `HELD`: user report hoặc explicit re-review (chỉ sau quyết định của workflow).
- `HIDDEN` → `PUBLISHED`: appeal ACCEPT và quyết định mới có audit (không xóa decision trước).
- Không bao giờ `PENDING` → `PUBLISHED` khi ML chỉ timeout và không có moderator decision.

## C. Review case

- `OPEN` → `IN_REVIEW` → `RESOLVED`.
- `IN_REVIEW` → `NEEDS_FURTHER_REVIEW` → `OPEN`.
- Khi worker/lease hoặc moderator disconnect, case có thể được nhận lại sau timeout; idempotency và version guard bắt buộc.

## D. LLM brief job

- `QUEUED` → `PROCESSING` → `COMPLETED` hoặc `FAILED`.
- Brief không thể thay đổi content status hoặc gửi moderation decision. LLM timeout không chặn quyết định moderator.

## E. Appeal

- `SUBMITTED` → `UNDER_REVIEW` → `ACCEPTED` hoặc `REJECTED`.
- Appeal gắn decision_id đã có; ACCEPT cần moderation decision mới, không overwrite/xóa decision cũ.

## Invariants cần enforce

1. ML và LLM **không có quyền** ghi moderation decision.
2. Mọi quyết định có `actor_id`, `reason`, `expected_version`, policy version và audit trong cùng transaction.
3. Backend áp dụng compare-and-set trên version; output trễ từ AI không ghi đè quyết định người.
4. Hành động lặp cùng idempotency key + body không tạo side effect lần hai; key trùng và body khác → conflict.
5. Queue từ trạng thái database; không lấy từ log/bộ nhớ worker.

**OPEN:** quyền phê duyệt comment có analysis FAILED (DEC-06) và chính sách PUBLISHED→HELD khi user report.
