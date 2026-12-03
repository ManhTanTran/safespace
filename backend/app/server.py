"""Zero-dependency HTTP server implementing SafeSpace Business API on port 8000."""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
import re
import secrets
from http.cookies import SimpleCookie
import threading
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .local_env import load_local_env


load_local_env()

from .storage import PageDeletionInProgressError, SafeSpaceStore
from .auth import AUTH, DEFAULT_MODERATOR_TEMP_PASSWORD, PageArchivedError, PageSettingsConflict, SESSION_LIFETIME
from .openrouter_client import OpenRouterClient
from .model_tests import get_model_test, start_model_test


OPENROUTER = OpenRouterClient()
STORE = SafeSpaceStore(openrouter=OPENROUTER)
WORKER_STOP = threading.Event()


def _analysis_worker() -> None:
    """Drain persisted model jobs in bounded groups without blocking HTTP requests."""
    while not WORKER_STOP.is_set():
        try:
            processed = STORE.process_pending_batch(batch_size=100)
        except Exception as exc:
            print(f"Worker phân tích gặp lỗi {type(exc).__name__}; sẽ đưa công việc chưa xong về hàng chờ.")
            try:
                STORE.requeue_processing_comments()
            except Exception:
                pass
            WORKER_STOP.wait(timeout=1.0)
            continue
        if processed == 0:
            STORE.work_available.wait(timeout=1.0)
            STORE.work_available.clear()


def _llm_worker() -> None:
    """Check only flagged comments in a background queue, two requests at a time."""
    while not WORKER_STOP.is_set():
        try:
            processed = STORE.process_pending_llm_batch(batch_size=2)
        except Exception as exc:
            print(f"Worker LLM gặp lỗi {type(exc).__name__}; sẽ đưa lượt chưa xong về hàng chờ.")
            try:
                STORE.requeue_processing_llm()
            except Exception:
                pass
            WORKER_STOP.wait(timeout=1.0)
            continue
        if processed == 0:
            STORE.llm_work_available.wait(timeout=1.0)
            STORE.llm_work_available.clear()


class SafeSpaceRequestHandler(BaseHTTPRequestHandler):
    server_version = "SafeSpaceBackend/0.1"
    local_origins = {
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    }

    def _session_token(self) -> str | None:
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except Exception:
            return None
        morsel = cookie.get("safespace_session")
        return morsel.value if morsel else None

    def _current_user(self, *, allow_password_setup: bool = False) -> dict[str, Any] | None:
        user = AUTH.user_for_token(self._session_token())
        if user and user.get("must_change_password") and not allow_password_setup:
            return None
        return user

    def _require_role(self, role: str, page_id: str | None = None) -> dict[str, Any] | None:
        user = self._current_user()
        if user is None:
            self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập để tiếp tục."})
            return None
        if not AUTH.has_role(str(user["user_id"]), role, page_id):
            self._send_json(403, {"code": "ROLE_FORBIDDEN", "message": "Tài khoản này không có quyền truy cập."})
            return None
        return user

    def _require_trusted_origin(self) -> bool:
        origin = self.headers.get("Origin", "")
        if not origin or origin in self.local_origins or origin.startswith("chrome-extension://"):
            return True
        self._send_json(403, {"code": "UNTRUSTED_ORIGIN", "message": "Nguồn gửi yêu cầu không được phép."})
        return False

    def _set_session_cookie(self, token: str) -> None:
        secure = "; Secure" if os.environ.get("SAFESPACE_COOKIE_SECURE", "0") == "1" else ""
        self._pending_cookie = (
            f"safespace_session={token}; HttpOnly; SameSite=Lax; Path=/; "
            f"Max-Age={int(SESSION_LIFETIME.total_seconds())}{secure}"
        )

    def _clear_session_cookie(self) -> None:
        secure = "; Secure" if os.environ.get("SAFESPACE_COOKIE_SECURE", "0") == "1" else ""
        self._pending_cookie = f"safespace_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure}"

    def _send_cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin in self.local_origins or origin.startswith("chrome-extension://"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Credentials", "true")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Idempotency-Key, Authorization",
        )
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")

    def _send_json(self, status_code: int, payload: dict[str, Any]) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        pending_cookie = getattr(self, "_pending_cookie", None)
        if pending_cookie:
            self.send_header("Set-Cookie", pending_cookie)
            del self._pending_cookie
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any] | None:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return None
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)

        if path == "/health":
            stats = STORE.get_pipeline_stats()
            self._send_json(
                200,
                {
                    "status": "ok",
                    "service": "safespace-backend",
                    "analyzer_mode": STORE.analyzer.mode,
                    "analyzer_display_name": STORE.analyzer.display_name,
                    "release_id": STORE.analyzer.release_id,
                    "analyzer_device": STORE.analyzer.device,
                    "llm_test_configured": OPENROUTER.configured,
                    "llm_test_model": OPENROUTER.model,
                    "policy_id": "safespace-routing-v1-candidate",
                    **stats,
                },
            )
            return

        if path == "/api/auth/me":
            user = self._current_user(allow_password_setup=True)
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Chưa đăng nhập."})
                return
            self._send_json(200, {"user": user})
            return

        if path == "/api/pages":
            user = self._current_user()
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập để xem Page."})
                return
            self._send_json(200, {"items": AUTH.list_pages(str(user["user_id"]))})
            return

        if path == "/api/admin/pages":
            user = self._require_role("community_admin")
            if user is None:
                return
            pages = AUTH.list_admin_pages(str(user["user_id"]))
            self._send_json(200, {"items": [{
                **page,
                "members": AUTH.list_page_members(page["page_id"]),
                "requests": AUTH.list_page_requests(page["page_id"]),
                "appeals": STORE.list_page_appeals(page["page_id"]),
            } for page in pages]})
            return

        if path == "/api/admin/users":
            admin = self._require_role("community_admin")
            if admin is None:
                return
            managed_page_ids = [page["page_id"] for page in AUTH.list_admin_pages(str(admin["user_id"]))]
            self._send_json(200, {"items": AUTH.list_users(managed_page_ids)})
            return

        match_page_members = re.fullmatch(r"/api/admin/pages/([^/]+)/members", path)
        if match_page_members:
            page_id = unquote(match_page_members.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            self._send_json(200, {"items": AUTH.list_page_members(page_id)})
            return

        match_page_posts = re.fullmatch(r"/api/pages/([^/]+)/posts", path)
        if match_page_posts:
            page_id = unquote(match_page_posts.group(1))
            user = self._current_user()
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập."})
                return
            if not AUTH.has_page_membership(str(user["user_id"]), page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa tham gia Page này."})
                return
            page = AUTH.get_page(page_id)
            if page is None:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            posts_enabled = page["platform"] == "web"
            self._send_json(
                200,
                {
                    "items": STORE.list_page_posts(page_id) if posts_enabled else [],
                    "posts_enabled": posts_enabled,
                },
            )
            return

        if path == "/api/author/comments":
            user = self._current_user()
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập để tiếp tục."})
                return
            self._send_json(200, {"items": STORE.list_author_comments(user["user_id"])})
            return

        if path == "/api/author/page-comments":
            page_id = str(query.get("page_id", [""])[0] or "")
            author = self._require_role("author", page_id or None)
            if author is None:
                return
            if not page_id:
                self._send_json(422, {"code": "MISSING_PAGE_ID", "message": "Chọn Page để xem bình luận đã đăng."})
                return
            view = str(query.get("view", [""])[0])
            if view not in {"", "recent", "all"}:
                self._send_json(422, {"code": "INVALID_VIEW", "message": "Chế độ xem không hợp lệ."})
                return
            post_id = str(query.get("post_id", [""])[0] or "").strip() or None
            if post_id is not None and STORE.get_page_post(page_id, post_id) is None:
                self._send_json(404, {"code": "POST_NOT_FOUND", "message": "Không tìm thấy bài viết này trong Page."})
                return
            limit = 11 if view == "recent" else None if view == "all" else 100
            items = STORE.list_author_page_comments(page_id, limit=limit, post_id=post_id)
            self._send_json(200, {"items": items[:10] if view == "recent" else items, "has_more": view == "recent" and len(items) > 10})
            return

        if path == "/api/moderation/pages/summary":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            page_ids = AUTH.page_ids_for_role(str(moderator["user_id"]), "moderator")
            open_counts = STORE.count_open_cases_by_page(page_ids)
            items = []
            for page_id in page_ids:
                page = AUTH.get_page(page_id)
                if page is None:
                    continue
                moderators = [
                    {
                        "user_id": str(member["user_id"]),
                        "display_name": str(member["display_name"]),
                    }
                    for member in AUTH.list_page_members(page_id)
                    if member["role"] == "moderator" and member["status"] == "active"
                ]
                items.append({
                    "page_id": page_id,
                    "page_name": str(page["name"]),
                    "platform": str(page["platform"]),
                    "pending_comments": open_counts.get(page_id, 0),
                    "moderators": moderators,
                })
            self._send_json(200, {"items": items})
            return

        if path == "/api/moderation/authors":
            page_id = str(query.get("page_id", [""])[0] or "")
            if not page_id:
                self._send_json(422, {"code": "MISSING_PAGE_ID", "message": "Chọn Page để xem danh sách Author."})
                return
            if self._require_role("moderator", page_id) is None:
                return
            self._send_json(200, {"items": STORE.list_page_authors(page_id)})
            return

        match_author_history = re.fullmatch(r"/api/moderation/authors/([^/]+)/hidden-comments", path)
        if match_author_history:
            page_id = str(query.get("page_id", [""])[0] or "")
            if not page_id:
                self._send_json(422, {"code": "MISSING_PAGE_ID", "message": "Chọn Page để xem lịch sử ẩn bình luận."})
                return
            if self._require_role("moderator", page_id) is None:
                return
            author_id = unquote(match_author_history.group(1))
            if STORE.comment_count_for_author(page_id, author_id) == 0:
                self._send_json(404, {"code": "AUTHOR_NOT_FOUND", "message": "Author không có bình luận trên Page này."})
                return
            self._send_json(200, {"items": STORE.list_hidden_comments_for_author(page_id, author_id)})
            return

        if path == "/api/moderation/queue":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            allowed_page_ids = AUTH.page_ids_for_role(str(moderator["user_id"]), "moderator")
            selected_page_id = query.get("page_id", [None])[0]
            if selected_page_id:
                if selected_page_id not in allowed_page_ids:
                    self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công kiểm duyệt Page này."})
                    return
                allowed_page_ids = [selected_page_id]
            order = query.get("order", ["priority"])[0]
            if order not in {"priority", "oldest", "newest"}:
                self._send_json(
                    422,
                    {
                        "code": "INVALID_SORT_ORDER",
                        "message": "order chỉ nhận priority, oldest hoặc newest.",
                    },
                )
                return
            items = STORE.list_queue_cases(order=order, page_ids=allowed_page_ids)
            author_comment_counts: dict[tuple[str, str], int] = {}
            for item in items:
                author_id = item.get("author_user_id")
                if author_id:
                    key = (str(item["page_id"]), str(author_id))
                    if key not in author_comment_counts:
                        author_comment_counts[key] = STORE.comment_count_for_author(*key)
                    item["author_comment_count"] = author_comment_counts[key]
                    item["author_hidden_count"] = STORE.hidden_count_for_author(*key)
                else:
                    item["author_comment_count"] = None
                    item["author_hidden_count"] = None
            self._send_json(200, {"items": items, "next_cursor": None})
            return

        if path == "/api/moderation/export/youtube":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            page_id = query.get("page_id", [None])[0]
            if not page_id or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Chọn Page YouTube bạn được phân công để xuất."})
                return
            page = AUTH.get_page(page_id)
            if not page or page["platform"] != "youtube":
                self._send_json(422, {"code": "NOT_YOUTUBE_PAGE", "message": "Chỉ xuất quyết định của Page YouTube."})
                return
            self._send_json(200, {"items": STORE.list_final_youtube_decisions(page_id), "page_id": page_id})
            return

        if path == "/api/moderation/appeals":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            page_id = query.get("page_id", [None])[0]
            if not page_id or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Chọn Page bạn được phân công để xem kháng nghị."})
                return
            self._send_json(200, {"items": STORE.list_assigned_appeals(page_id=page_id, moderator_id=str(moderator["user_id"]))})
            return

        if path == "/api/comments/feed":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            video_id = query.get("video_id", [None])[0]
            page_id = query.get("page_id", [None])[0] or next(iter(AUTH.page_ids_for_role(str(moderator["user_id"]), "moderator")), None)
            if not page_id or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công xem Page này."})
                return
            items = STORE.list_comments_feed(video_id=video_id, page_id=page_id, limit=100)
            self._send_json(200, {"items": items, "total_count": STORE.count_comments(page_id=page_id)})
            return

        if path == "/api/dashboard/comments":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            page_id = query.get("page_id", [None])[0]
            if page_id and not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công xem Page này."})
                return
            page_ids = [page_id] if page_id else AUTH.page_ids_for_role(str(moderator["user_id"]), "moderator")
            self._send_json(200, {"items": STORE.list_dashboard_comments(limit=10, page_ids=page_ids)})
            return

        if path == "/api/pipeline/comments":
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            order = query.get("order", ["newest"])[0]
            if order not in {"oldest", "newest"}:
                self._send_json(
                    422,
                    {"code": "INVALID_SORT_ORDER", "message": "order chỉ nhận oldest hoặc newest."},
                )
                return
            try:
                limit = int(query.get("limit", ["200"])[0])
            except ValueError:
                self._send_json(422, {"code": "INVALID_LIMIT", "message": "limit phải là số nguyên."})
                return
            allowed_page_ids = AUTH.page_ids_for_role(str(moderator["user_id"]), "moderator")
            selected_page_id = query.get("page_id", [None])[0]
            if selected_page_id:
                if selected_page_id not in allowed_page_ids:
                    self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công xem Page này."})
                    return
                allowed_page_ids = [selected_page_id]
            items, total_count = STORE.list_pipeline_comments(limit=limit, order=order, page_ids=allowed_page_ids)
            self._send_json(200, {"items": items, "total_count": total_count})
            return

        match_model_test = re.fullmatch(r"/api/model-tests/([a-f0-9]{32})", path)
        if match_model_test:
            if self._require_role("moderator") is None:
                return
            job = get_model_test(match_model_test.group(1))
            if job is None:
                self._send_json(404, {"code": "MODEL_TEST_NOT_FOUND", "message": "Không tìm thấy lượt Model Test này."})
                return
            self._send_json(200, job)
            return

        self._send_json(404, {"code": "NOT_FOUND", "message": f"Unknown route: {path}"})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        if path == "/api/auth/logout":
            if not self._require_trusted_origin():
                return
            AUTH.logout(self._session_token())
            self._clear_session_cookie()
            self._send_json(200, {"ok": True})
            return

        body = self._read_json_body()
        if body is None:
            self._send_json(422, {"code": "INVALID_JSON", "message": "Request body must be a JSON object."})
            return

        if path == "/api/auth/register":
            if not self._require_trusted_origin():
                return
            try:
                user = AUTH.register_author(
                    email=str(body.get("email", "")),
                    display_name=str(body.get("display_name", "")),
                    password=str(body.get("password", "")),
                )
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_ACCOUNT", "message": str(exc)})
                return
            except Exception as exc:
                if "UNIQUE constraint failed" in str(exc):
                    self._send_json(409, {"code": "EMAIL_EXISTS", "message": "Email này đã được đăng ký."})
                    return
                raise
            login = AUTH.login(email=user["email"], password=str(body.get("password", "")), role="author")
            if login is None:
                self._send_json(500, {"code": "SESSION_CREATE_FAILED", "message": "Tạo phiên đăng nhập thất bại."})
                return
            _, token = login
            self._set_session_cookie(token)
            self._send_json(201, {"user": user})
            return

        if path == "/api/auth/login":
            if not self._require_trusted_origin():
                return
            result = AUTH.login(
                email=str(body.get("identifier") or body.get("email", "")),
                password=str(body.get("password", "")),
            )
            if result is None:
                self._send_json(401, {"code": "INVALID_CREDENTIALS", "message": "Email, tên tài khoản hoặc mật khẩu chưa đúng."})
                return
            user, token = result
            self._set_session_cookie(token)
            self._send_json(200, {"user": user})
            return

        if path == "/api/auth/change-password":
            if not self._require_trusted_origin():
                return
            user = self._current_user(allow_password_setup=True)
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập lại."})
                return
            try:
                changed = AUTH.change_password(
                    user_id=str(user["user_id"]),
                    current_password=str(body.get("current_password", "")),
                    new_password=str(body.get("new_password", "")),
                )
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_PASSWORD", "message": str(exc)})
                return
            if not changed:
                self._send_json(401, {"code": "INVALID_PASSWORD", "message": "Mật khẩu hiện tại chưa đúng."})
                return
            self._send_json(200, {"user": AUTH.user_by_id(str(user["user_id"]))})
            return

        match_page_posts = re.fullmatch(r"/api/pages/([^/]+)/posts", path)
        if match_page_posts:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_page_posts.group(1))
            user = self._current_user()
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập."})
                return
            page = AUTH.get_page(page_id)
            if page is None:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            if page["platform"] != "web":
                self._send_json(
                    422,
                    {
                        "code": "POSTS_ONLY_FOR_WEBSITE",
                        "message": "Chỉ hỗ trợ đăng bài viết trên các Page nền tảng Website.",
                    },
                )
                return
            if not any(AUTH.has_role(str(user["user_id"]), role, page_id) for role in ("community_admin", "moderator")):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn không có quyền đăng bài trên Page này."})
                return
            title = str(body.get("title", "")).strip()
            if len(title) > 200:
                self._send_json(422, {"code": "INVALID_POST", "message": "Tiêu đề bài viết không quá 200 ký tự."})
                return
            content = str(body.get("body", "")).strip()
            if not content or len(content) > 5000:
                self._send_json(422, {"code": "INVALID_POST", "message": "Bài viết cần có nội dung và không quá 5.000 ký tự."})
                return
            try:
                post = STORE.create_page_post(
                        page_id,
                        str(user["user_id"]),
                        str(user["display_name"]),
                        content,
                        title=title,
                    )
            except ValueError as exc:
                status = 404 if "Không tìm thấy Page" in str(exc) else 409
                self._send_json(status, {"code": "PAGE_NOT_WRITABLE", "message": str(exc)})
                return
            self._send_json(201, {"post": post})
            return

        if path == "/api/pages":
            if not self._require_trusted_origin():
                return
            user = self._current_user()
            if user is None:
                self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Vui lòng đăng nhập."})
                return
            try:
                state = AUTH.request_or_join_page(user_id=str(user["user_id"]), page_id=str(body.get("page_id", "")))
            except PermissionError as exc:
                self._send_json(403, {"code": "PAGE_BANNED", "message": str(exc)})
                return
            except PageArchivedError as exc:
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": str(exc)})
                return
            except ValueError as exc:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": str(exc)})
                return
            self._send_json(200, {"status": state, "items": AUTH.list_pages(str(user["user_id"]))})
            return

        if path == "/api/admin/pages":
            if not self._require_trusted_origin():
                return
            admin = self._require_role("community_admin")
            if admin is None:
                return
            try:
                page = AUTH.create_page(
                    name=str(body.get("name", "")),
                    platform=str(body.get("platform", "web")),
                    external_id=str(body.get("external_id", "")),
                    access_mode=str(body.get("access_mode", "open")),
                    policy_text=str(body.get("policy_text", "")),
                    created_by=str(admin["user_id"]),
                )
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_PAGE", "message": str(exc)})
                return
            self._send_json(201, {"page": page})
            return

        match_archive_page = re.fullmatch(r"/api/admin/pages/([^/]+)/archive", path)
        if match_archive_page:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_archive_page.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            archived = body.get("archived")
            if not isinstance(archived, bool):
                self._send_json(422, {"code": "INVALID_PAGE_STATUS", "message": "Cần chọn lưu trữ hoặc khôi phục Page."})
                return
            if not STORE.set_page_archived(page_id, archived):
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            self._send_json(200, {"page": AUTH.get_page(page_id)})
            return

        match_update_page = re.fullmatch(r"/api/admin/pages/([^/]+)/settings", path)
        if match_update_page:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_update_page.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            try:
                if "changes" in body:
                    changes, expected = body["changes"], body.get("expected")
                    if not isinstance(changes, dict) or not isinstance(expected, dict):
                        raise ValueError("Cần có thiết lập đã sửa và giá trị gốc.")
                else:
                    changes = {field: str(body.get(field, "")) for field in ("name", "external_id", "access_mode")}
                    expected = None
                updated = AUTH.update_page_settings(page_id=page_id, changes=changes, expected=expected)
            except PageSettingsConflict as exc:
                self._send_json(409, {"code": "PAGE_SETTINGS_CONFLICT", "message": str(exc)})
                return
            except PageArchivedError as exc:
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": str(exc)})
                return
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_PAGE_SETTINGS", "message": str(exc)})
                return
            if not updated:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            self._send_json(200, {"page": AUTH.get_page(page_id)})
            return

        match_youtube_import = re.fullmatch(r"/api/admin/pages/([^/]+)/youtube-import", path)
        if match_youtube_import:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_youtube_import.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            page = AUTH.get_page(page_id)
            if not page or page["platform"] != "youtube":
                self._send_json(422, {"code": "NOT_YOUTUBE_PAGE", "message": "Chỉ nhập CSV cho Page YouTube."})
                return
            if page.get("archived_at"):
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": "Page đã lưu trữ, hiện không nhận dữ liệu mới."})
                return
            items = body.get("items")
            if not isinstance(items, list) or not 1 <= len(items) <= 100:
                self._send_json(422, {"code": "INVALID_IMPORT_BATCH", "message": "Mỗi lượt nhập cần có từ 1 đến 100 bình luận."})
                return
            queued = duplicates = errors = 0
            results = []
            for item in items:
                if not isinstance(item, dict):
                    results.append({"http_status": 422, "message": "Dòng dữ liệu không hợp lệ."})
                    errors += 1
                    continue
                comment_id = str(item.get("comment_id", "")).strip()
                comment_body = str(item.get("body", "")).strip()
                video_id = str(item.get("video_id") or page["external_id"]).strip()
                author_name = str(item.get("author") or "YouTube User").strip()
                time_label = str(item.get("time") or "Recently").strip()
                if not comment_id or len(comment_id) > 300 or not comment_body or len(comment_body) > 5000:
                    results.append({"comment_id": comment_id or None, "http_status": 422, "message": "Cần comment_id và nội dung từ 1 đến 5.000 ký tự."})
                    errors += 1
                    continue
                if video_id != str(page["external_id"]):
                    results.append({"comment_id": comment_id, "http_status": 422, "message": "video_id không khớp nguồn YouTube của Page."})
                    errors += 1
                    continue
                status, payload, duplicate = STORE.submit_comment(
                    idempotency_key=f"yt:{comment_id}",
                    body=comment_body,
                    author=author_name[:160],
                    source=f"YouTube Import · {page['name']}",
                    video_id=video_id,
                    page_id=page_id,
                    time_label=time_label[:120],
                    external_comment_id=comment_id,
                )
                results.append({**payload, "http_status": status})
                if status >= 400:
                    errors += 1
                elif duplicate:
                    duplicates += 1
                else:
                    queued += 1
            self._send_json(207 if errors else 200, {
                "page_id": page_id, "queued": queued, "duplicates": duplicates,
                "error_count": errors, "items": results,
            })
            return

        match_update_policy = re.fullmatch(r"/api/admin/pages/([^/]+)/policy", path)
        if match_update_policy:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_update_policy.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            try:
                updated = AUTH.update_page_policy(page_id=page_id, policy_text=str(body.get("policy_text", "")))
            except PageArchivedError as exc:
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": str(exc)})
                return
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_POLICY", "message": str(exc)})
                return
            if not updated:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            self._send_json(200, {"page_id": page_id, "policy_text": str(body.get("policy_text", "")).strip()})
            return

        match_assign_member = re.fullmatch(r"/api/admin/pages/([^/]+)/members", path)
        if match_assign_member:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_assign_member.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            role = str(body.get("role", ""))
            try:
                AUTH.assign_membership(
                    user_id=str(body.get("user_id", "")),
                    page_id=page_id,
                    role=role,
                )
            except PageArchivedError as exc:
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": str(exc)})
                return
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_MEMBERSHIP", "message": str(exc)})
                return
            self._send_json(200, {"items": AUTH.list_page_members(page_id)})
            return

        match_reset_password = re.fullmatch(r"/api/admin/pages/([^/]+)/members/([^/]+)/reset-password", path)
        if match_reset_password:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_reset_password.group(1))
            admin = self._require_role("community_admin", page_id)
            if admin is None:
                return
            target_user_id = unquote(match_reset_password.group(2))
            if not AUTH.has_role(target_user_id, "moderator", page_id):
                self._send_json(404, {"code": "MODERATOR_NOT_FOUND", "message": "Tài khoản Moderator không thuộc Page này."})
                return
            temporary_password = secrets.token_urlsafe(12)
            AUTH.reset_password(user_id=target_user_id, temporary_password=temporary_password)
            self._send_json(200, {"temporary_password": temporary_password})
            return

        match_assign_appeal = re.fullmatch(r"/api/admin/pages/([^/]+)/appeals/([^/]+)/assign", path)
        if match_assign_appeal:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_assign_appeal.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            moderator_id = str(body.get("moderator_id", ""))
            if not AUTH.has_role(moderator_id, "moderator", page_id):
                self._send_json(422, {"code": "MODERATOR_NOT_ASSIGNED", "message": "Chỉ phân công cho Moderator thuộc Page này."})
                return
            status, response_payload = STORE.assign_appeal(
                page_id=page_id, appeal_id=unquote(match_assign_appeal.group(2)), moderator_id=moderator_id
            )
            self._send_json(status, response_payload)
            return

        match_resolve_request = re.fullmatch(r"/api/admin/pages/([^/]+)/requests/([^/]+)", path)
        if match_resolve_request:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_resolve_request.group(1))
            admin = self._require_role("community_admin", page_id)
            if admin is None:
                return
            decision = body.get("decision")
            if decision not in ("approve", "reject"):
                self._send_json(422, {"code": "INVALID_DECISION", "message": "Hãy chọn chấp thuận hoặc từ chối."})
                return
            approved = decision == "approve"
            if not AUTH.decide_page_request(
                admin_id=str(admin["user_id"]), page_id=page_id, request_id=unquote(match_resolve_request.group(2)), approve=approved
            ):
                self._send_json(404, {"code": "REQUEST_NOT_FOUND", "message": "Yêu cầu đã được xử lý hoặc không thuộc Page này."})
                return
            self._send_json(200, {"items": AUTH.list_page_requests(page_id)})
            return

        if path == "/api/admin/moderators":
            if not self._require_trusted_origin():
                return
            admin = self._require_role("community_admin")
            if admin is None:
                return
            page_id = str(body.get("page_id", ""))
            if self._require_role("community_admin", page_id) is None:
                return
            username = str(body.get("username", "")).strip()
            temporary_password = DEFAULT_MODERATOR_TEMP_PASSWORD
            try:
                user = AUTH.create_moderator_for_page(
                    username=username,
                    display_name=str(body.get("display_name") or username),
                    password=temporary_password,
                    page_id=page_id,
                )
            except PageArchivedError as exc:
                self._send_json(409, {"code": "PAGE_ARCHIVED", "message": str(exc)})
                return
            except ValueError as exc:
                self._send_json(422, {"code": "INVALID_MODERATOR", "message": str(exc)})
                return
            except Exception as exc:
                if "UNIQUE constraint failed" in str(exc):
                    self._send_json(409, {"code": "USERNAME_EXISTS", "message": "Tên tài khoản này đã được sử dụng."})
                    return
                raise
            self._send_json(201, {"user": user, "temporary_password": temporary_password})
            return

        match_llm_retry = re.fullmatch(r"/api/pipeline/comments/([^/]+)/retry-llm", path)
        if match_llm_retry:
            if not self._require_trusted_origin():
                return
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            comment_id = unquote(match_llm_retry.group(1))
            page_id = STORE.page_id_for_comment(comment_id)
            if page_id is None or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công với Page chứa comment này."})
                return
            status, response_payload = STORE.retry_failed_llm(comment_id)
            self._send_json(status, response_payload)
            return

        if path == "/api/author/comments":
            if not self._require_trusted_origin():
                return
            user = self._require_role("author")
            if user is None:
                return
            idem_value = self.headers.get("Idempotency-Key") or body.get("idempotency_key") or ""
            idem_key = str(idem_value).strip()
            if not idem_key:
                self._send_json(422, {"code": "MISSING_IDEMPOTENCY_KEY", "message": "Idempotency-Key is required."})
                return
            page_id = str(body.get("page_id", ""))
            allowed_page_ids = AUTH.page_ids_for_role(str(user["user_id"]), "author")
            if not page_id:
                page_id = allowed_page_ids[0] if allowed_page_ids else ""
            if page_id not in allowed_page_ids:
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn cần tham gia Page trước khi gửi bình luận."})
                return
            page = AUTH.get_page(page_id)
            post_id: str | None = None
            if page and page["platform"] == "web":
                post_id = str(body.get("post_id", "")).strip() or None
                if not post_id:
                    self._send_json(
                        422,
                        {
                            "code": "POST_REQUIRED",
                            "message": "Hãy chọn một bài viết trong Page trước khi gửi bình luận.",
                        },
                    )
                    return
                if STORE.get_page_post(page_id, post_id) is None:
                    self._send_json(
                        404,
                        {
                            "code": "POST_NOT_FOUND",
                            "message": "Không tìm thấy bài viết này trong Page.",
                        },
                    )
                    return
            status, response_payload, _ = STORE.submit_comment(
                idempotency_key=idem_key,
                body=str(body.get("body", "")),
                author=user["display_name"],
                author_user_id=user["user_id"],
                source="SafeSpace Dashboard",
                video_id=page_id,
                page_id=page_id,
                post_id=post_id,
                time_label=str(body.get("time", "Vừa xong")),
            )
            self._send_json(status, response_payload)
            return

        if path == "/api/author/appeals":
            if not self._require_trusted_origin():
                return
            author = self._require_role("author")
            if author is None:
                return
            status, response_payload = STORE.create_appeal(
                comment_id=str(body.get("comment_id", "")),
                author_user_id=str(author["user_id"]),
                reason=str(body.get("reason", "")),
            )
            self._send_json(status, response_payload)
            return

        match_appeal_decision = re.fullmatch(r"/api/moderation/appeals/([^/]+)/decision", path)
        if match_appeal_decision:
            if not self._require_trusted_origin():
                return
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            appeal_id = unquote(match_appeal_decision.group(1))
            page_id = STORE.page_id_for_appeal(appeal_id)
            if page_id is None or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công trên Page của kháng nghị này."})
                return
            status, response_payload = STORE.resolve_appeal(
                appeal_id=appeal_id,
                actor_id=str(moderator["user_id"]),
                action=str(body.get("action", "")),
                explanation=str(body.get("explanation", "")),
            )
            self._send_json(status, response_payload)
            return

        if path == "/api/comments":
            source = str(body.get("source", "YouTube Video"))
            user: dict[str, Any] | None = None
            author_user_id: str | None = None
            author_name = str(body.get("author", "YouTube User"))
            post_id: str | None = None
            if source == "SafeSpace Dashboard":
                if not self._require_trusted_origin():
                    return
                user = self._current_user()
                if user is None:
                    self._send_json(401, {"code": "AUTH_REQUIRED", "message": "Đăng nhập để gửi bình luận."})
                    return
                author_name = str(user["display_name"])
                page_id = str(body.get("page_id", ""))
                allowed_page_ids = AUTH.page_ids_for_role(str(user["user_id"]), "author")
                if not page_id:
                    page_id = allowed_page_ids[0] if allowed_page_ids else ""
                if page_id not in allowed_page_ids:
                    self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn cần tham gia Page trước khi gửi bình luận."})
                    return
                page = AUTH.get_page(page_id)
                if page and page["platform"] == "web":
                    post_id = str(body.get("post_id", "")).strip() or None
                    if not post_id:
                        self._send_json(
                            422,
                            {
                                "code": "POST_REQUIRED",
                                "message": "Hãy chọn một bài viết trong Page trước khi gửi bình luận.",
                            },
                        )
                        return
                    if STORE.get_page_post(page_id, post_id) is None:
                        self._send_json(
                            404,
                            {
                                "code": "POST_NOT_FOUND",
                                "message": "Không tìm thấy bài viết này trong Page.",
                            },
                        )
                        return
                author_user_id = str(user["user_id"])
            else:
                page_id = AUTH.page_id_for_external_id(str(body.get("video_id", "")))
                if page_id is None:
                    self._send_json(409, {"code": "PAGE_UNAVAILABLE", "message": "Không tìm thấy Page YouTube đang hoạt động cho video này."})
                    return
            idem_value = (
                self.headers.get("Idempotency-Key")
                or body.get("idempotency_key")
                or ""
            )
            idem_key = str(idem_value).strip()
            if not idem_key:
                self._send_json(422, {"code": "MISSING_IDEMPOTENCY_KEY", "message": "Idempotency-Key is required."})
                return

            status, response_payload, _ = STORE.submit_comment(
                idempotency_key=idem_key,
                body=str(body.get("body", "")),
                author=author_name,
                author_user_id=author_user_id,
                source=source,
                video_id=str(body.get("video_id", "unknown")),
                page_id=page_id,
                post_id=post_id,
                time_label=str(body.get("time", "Recently")),
                external_comment_id=body.get("comment_id"),
            )
            self._send_json(status, response_payload)
            return

        if path == "/api/model-tests":
            if not self._require_trusted_origin():
                return
            if self._require_role("moderator") is None:
                return
            status, response_payload = start_model_test(
                body.get("samples"),
                analyzer=STORE.analyzer,
                openrouter=OPENROUTER,
            )
            self._send_json(status, response_payload)
            return

        if path == "/api/comments/batch":
            raw_comments = body.get("comments", [])
            if (
                not isinstance(raw_comments, list)
                or not 1 <= len(raw_comments) <= 16
                or any(not isinstance(item, dict) for item in raw_comments)
            ):
                self._send_json(
                    422,
                    {
                        "code": "INVALID_BATCH",
                        "message": "comments must be a list of 1..16 items.",
                    },
                )
                return

            default_video_id = str(body.get("video_id", "unknown"))
            default_source = str(body.get("source", "YouTube Video"))

            queued = 0
            duplicates = 0
            errors = 0
            results = []

            for item in raw_comments:
                comment_id = str(item.get("comment_id", "")).strip()
                idem_key = str(item.get("idempotency_key") or (f"yt:{comment_id}" if comment_id else "")).strip()
                if not idem_key:
                    results.append({"code": "MISSING_IDEMPOTENCY_KEY", "message": "Each comment needs an idempotency key or comment_id.", "http_status": 422})
                    errors += 1
                    continue
                item_video_id = str(item.get("video_id") or default_video_id)
                item_page_id = AUTH.page_id_for_external_id(item_video_id)
                if item_page_id is None:
                    results.append({"comment_id": comment_id or None, "code": "PAGE_UNAVAILABLE", "message": "Không tìm thấy Page YouTube đang hoạt động cho video này.", "http_status": 409})
                    errors += 1
                    continue
                status, res_payload, is_dup = STORE.submit_comment(
                    idempotency_key=idem_key,
                    body=str(item.get("body", "")),
                    author=str(item.get("author", "YouTube User")),
                    source=str(item.get("source") or default_source),
                    video_id=item_video_id,
                    page_id=item_page_id,
                    time_label=str(item.get("time", "Recently")),
                    external_comment_id=comment_id or None,
                )
                results.append({**res_payload, "http_status": status})
                if status >= 400:
                    errors += 1
                elif is_dup:
                    duplicates += 1
                else:
                    queued += 1

            self._send_json(
                207 if errors else 200,
                {
                    "processed": queued + duplicates,
                    "accepted": queued + duplicates,
                    "queued": queued,
                    "duplicates": duplicates,
                    "error_count": errors,
                    "items": results,
                },
            )
            return

        match_page_author_ban = re.fullmatch(r"/api/moderation/pages/([^/]+)/authors/([^/]+)/ban", path)
        if match_page_author_ban:
            if not self._require_trusted_origin():
                return
            page_id = unquote(match_page_author_ban.group(1))
            moderator = self._require_role("moderator", page_id)
            if moderator is None:
                return
            author_id = unquote(match_page_author_ban.group(2))
            reason = str(body.get("reason", "")).strip()
            if not reason or len(reason) > 2000:
                self._send_json(422, {"code": "INVALID_REASON", "message": "Vui lòng nhập lý do chặn, tối đa 2.000 ký tự."})
                return
            if author_id == str(moderator["user_id"]) or STORE.comment_count_for_author(page_id, author_id) == 0 or not AUTH.ban_page_author(moderator_id=str(moderator["user_id"]), user_id=author_id, page_id=page_id, reason=reason):
                self._send_json(403, {"code": "BAN_FORBIDDEN", "message": "Không thể chặn tài khoản này trên Page."})
                return
            self._send_json(200, {
                "message": "Đã chặn Author và ẩn các bình luận hiện có khỏi Page.",
                "hidden_count": STORE.hidden_count_for_author(page_id, author_id),
            })
            return

        match_ban = re.fullmatch(r"/api/moderation/cases/([^/]+)/ban-author", path)
        if match_ban:
            if not self._require_trusted_origin():
                return
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            case_id = unquote(match_ban.group(1))
            page_id = STORE.page_id_for_case(case_id)
            author_id = STORE.author_user_id_for_case(case_id)
            reason = str(body.get("reason", "")).strip()
            if not reason or len(reason) > 2000:
                self._send_json(422, {"code": "INVALID_REASON", "message": "Vui lòng nhập lý do chặn, tối đa 2.000 ký tự."})
                return
            if not page_id or not author_id or author_id == str(moderator["user_id"]) or not AUTH.ban_page_author(moderator_id=str(moderator["user_id"]), user_id=author_id, page_id=page_id, reason=reason):
                self._send_json(403, {"code": "BAN_FORBIDDEN", "message": "Không thể chặn tài khoản này trên Page."})
                return
            self._send_json(200, {
                "message": "Đã chặn Author và ẩn các bình luận hiện có khỏi Page.",
                "hidden_count": STORE.hidden_count_for_author(page_id, author_id),
            })
            return

        match_decision = re.fullmatch(r"/api/moderation/cases/([^/]+)/decision", path)
        if match_decision:
            if not self._require_trusted_origin():
                return
            moderator = self._require_role("moderator")
            if moderator is None:
                return
            case_id = match_decision.group(1)
            page_id = STORE.page_id_for_case(case_id)
            if page_id is None or not AUTH.has_role(str(moderator["user_id"]), "moderator", page_id):
                self._send_json(403, {"code": "PAGE_FORBIDDEN", "message": "Bạn chưa được phân công kiểm duyệt Page chứa case này."})
                return
            if STORE.author_user_id_for_case(case_id) == str(moderator["user_id"]):
                self._send_json(403, {"code": "SELF_REVIEW_FORBIDDEN", "message": "Bạn không thể tự quyết định bình luận của chính mình."})
                return
            status, res_payload = STORE.decide_case(
                case_id=case_id,
                action=str(body.get("action", "")),
                reason=str(body.get("reason", "")),
                explanation=str(body.get("explanation", "")),
                actor_id=moderator["user_id"],
                expected_version=body.get("expected_version"),
            )
            self._send_json(status, res_payload)
            return

        self._send_json(404, {"code": "NOT_FOUND", "message": f"Unknown route: {path}"})

    def do_DELETE(self) -> None:  # noqa: N802
        if not self._require_trusted_origin():
            return
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        admin = self._require_role("community_admin")
        if admin is None:
            return
        match_delete_page = re.fullmatch(r"/api/admin/pages/([^/]+)", path)
        if match_delete_page:
            page_id = unquote(match_delete_page.group(1))
            if self._require_role("community_admin", page_id) is None:
                return
            page = AUTH.get_page(page_id)
            if page is None:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."})
                return
            body = self._read_json_body()
            expected_confirmation = f"DELETE_PAGE:{page_id}"
            if body is None or body.get("confirm") != expected_confirmation or body.get("confirm_page_name") != page["name"]:
                self._send_json(422, {
                    "code": "CONFIRMATION_REQUIRED",
                    "message": "Cần xác nhận đúng tên Page trước khi xóa vĩnh viễn.",
                })
                return
            other_managed_pages = [
                managed for managed in AUTH.list_admin_pages(str(admin["user_id"]))
                if managed["page_id"] != page_id
            ]
            if not other_managed_pages:
                self._send_json(409, {
                    "code": "LAST_MANAGED_PAGE",
                    "message": "Không thể xóa Page cuối cùng bạn quản lý. Hãy tạo Page khác hoặc lưu trữ Page này.",
                })
                return
            try:
                counts = STORE.delete_page(page_id)
            except PageDeletionInProgressError as exc:
                self._send_json(409, {"code": "ANALYSIS_IN_PROGRESS", "message": str(exc)})
                return
            if counts is None:
                self._send_json(404, {"code": "PAGE_NOT_FOUND", "message": "Page đã bị xóa hoặc không tồn tại."})
                return
            self._send_json(200, {"deleted_page_id": page_id, "page_name": page["name"], "deleted": counts})
            return
        match_remove_member = re.fullmatch(r"/api/admin/pages/([^/]+)/members/([^/]+)/([^/]+)", path)
        if match_remove_member:
            page_id = unquote(match_remove_member.group(1))
            user_id = unquote(match_remove_member.group(2))
            role = unquote(match_remove_member.group(3))
            if self._require_role("community_admin", page_id) is None:
                return
            removed, message = AUTH.remove_page_membership(
                admin_id=str(admin["user_id"]), user_id=user_id, page_id=page_id, role=role
            )
            if not removed:
                status = 409 if message and "kháng nghị" in message else 404 if message and "không còn" in message else 403
                self._send_json(status, {"code": "MEMBERSHIP_NOT_REMOVED", "message": message or "Không thể gỡ thành viên."})
                return
            self._send_json(200, {"page_id": page_id, "items": AUTH.list_page_members(page_id)})
            return
        if not AUTH.manages_all_pages(str(admin["user_id"])):
            self._send_json(403, {"code": "GLOBAL_ADMIN_REQUIRED", "message": "Xóa dữ liệu toàn hệ thống chỉ dành cho Community Admin quản lý tất cả Page."})
            return
        if path != "/api/comments":
            self._send_json(404, {"code": "NOT_FOUND", "message": f"Unknown route: {path}"})
            return

        body = self._read_json_body()
        if body is None or body.get("confirm") != "CLEAR_LOCAL_TEST_DATA":
            self._send_json(
                422,
                {
                    "code": "CONFIRMATION_REQUIRED",
                    "message": "Cần xác nhận trước khi xóa dữ liệu thử nghiệm cục bộ.",
                },
            )
            return

        cleared, counts = STORE.clear_all_comment_data()
        if not cleared:
            self._send_json(
                409,
                {
                    "code": "ANALYSIS_IN_PROGRESS",
                    "message": f"Có {counts['processing']} bình luận đang được model hoặc LLM xử lý. Hãy đợi xong rồi thử lại.",
                    "processing": counts["processing"],
                },
            )
            return

        self._send_json(
            200,
            {
                "deleted_comments": counts["comments"],
                "deleted_cases": counts["cases"],
                "deleted_decisions": counts["decisions"],
                "deleted_appeals": counts["appeals"],
            },
        )


def run_server(host: str = "127.0.0.1", port: int = 8000) -> None:
    if host.lower() != "localhost":
        try:
            is_loopback = ipaddress.ip_address(host).is_loopback
        except ValueError:
            is_loopback = False
        if not is_loopback:
            raise ValueError("SafeSpace backend remains restricted to a loopback address.")
    server = ThreadingHTTPServer((host, port), SafeSpaceRequestHandler)
    WORKER_STOP.clear()
    worker = threading.Thread(target=_analysis_worker, name="safespace-analysis-worker", daemon=True)
    llm_worker = threading.Thread(target=_llm_worker, name="safespace-llm-worker", daemon=True)
    worker.start()
    llm_worker.start()
    print(f"SafeSpace Backend listening on http://{host}:{port} (analyzer={STORE.analyzer.mode})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        WORKER_STOP.set()
        STORE.work_available.set()
        STORE.llm_work_available.set()
        worker.join(timeout=3)
        llm_worker.join(timeout=3)


if __name__ == "__main__":
    host_env = os.environ.get("SAFESPACE_HOST", "127.0.0.1")
    port_env = int(os.environ.get("SAFESPACE_PORT", "8000"))
    run_server(host=host_env, port=port_env)

