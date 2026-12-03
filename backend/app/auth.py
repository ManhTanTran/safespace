"""Local account and session storage for SafeSpace's author/moderator workspaces."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import base64
import hashlib
import hmac
import re
import secrets
import sqlite3
from pathlib import Path
from typing import Any
import uuid
from urllib.parse import parse_qs, urlparse


AUTH_DB_PATH = Path(__file__).resolve().parents[1] / "safespace.db"
SESSION_LIFETIME = timedelta(days=7)
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_time(value: datetime) -> str:
    return value.isoformat()


PAGE_ROLES = {"author", "moderator", "community_admin"}
DEFAULT_YOUTUBE_PAGE = "page-youtube-demo"
DEFAULT_WEB_PAGE = "page-community-demo"
DEFAULT_ADMIN_EMAIL = "admin@gmail.com"
DEFAULT_ADMIN_PASSWORD = "1234567890"
DEFAULT_ADMIN_NAME = "Admin"
DEFAULT_MODERATOR_TEMP_PASSWORD = "123456"
USERNAME_PATTERN = re.compile(r"^[a-zA-Z0-9._-]{3,32}$")


class PageArchivedError(ValueError):
    """Raised when an archived Page receives a new membership or write action."""


def _youtube_video_id(value: str) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    if "youtube.com" not in raw and "youtu.be" not in raw:
        return raw
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    if parsed.hostname and parsed.hostname.endswith("youtu.be"):
        return parsed.path.strip("/").split("/")[0]
    query_id = parse_qs(parsed.query).get("v", [""])[0]
    if query_id:
        return query_id
    path_parts = [part for part in parsed.path.split("/") if part]
    if len(path_parts) >= 2 and path_parts[0] in {"shorts", "embed", "live"}:
        return path_parts[1]
    return raw


class AuthStore:
    """Store salted password hashes and hashed, expiring session tokens in SQLite."""

    def __init__(self, db_path: Path = AUTH_DB_PATH) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS auth_users (
                    user_id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    username TEXT,
                    display_name TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL CHECK (role IN ('author', 'moderator')),
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS auth_sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES auth_users(user_id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS pages (
                    page_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    platform TEXT NOT NULL CHECK (platform IN ('youtube', 'web', 'facebook', 'instagram', 'tiktok')),
                    external_id TEXT NOT NULL DEFAULT '',
                    policy_text TEXT NOT NULL DEFAULT '',
                    access_mode TEXT NOT NULL DEFAULT 'open' CHECK (access_mode IN ('open', 'locked')),
                    archived_at TEXT,
                    created_by TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (created_by) REFERENCES auth_users(user_id) ON DELETE SET NULL
                );
                CREATE TABLE IF NOT EXISTS deleted_pages (
                    page_id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    external_id TEXT NOT NULL DEFAULT '',
                    deleted_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS page_memberships (
                    user_id TEXT NOT NULL,
                    page_id TEXT NOT NULL,
                    role TEXT NOT NULL CHECK (role IN ('author', 'moderator', 'community_admin')),
                    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected')),
                    is_primary_moderator INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, page_id, role),
                    FOREIGN KEY (user_id) REFERENCES auth_users(user_id) ON DELETE CASCADE,
                    FOREIGN KEY (page_id) REFERENCES pages(page_id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS page_bans (
                    page_id TEXT NOT NULL, user_id TEXT NOT NULL, moderator_id TEXT NOT NULL,
                    reason TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (page_id, user_id)
                );
                CREATE TABLE IF NOT EXISTS page_access_requests (
                    request_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    page_id TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
                    created_at TEXT NOT NULL,
                    decided_by TEXT,
                    decided_at TEXT,
                    UNIQUE (user_id, page_id),
                    FOREIGN KEY (user_id) REFERENCES auth_users(user_id) ON DELETE CASCADE,
                    FOREIGN KEY (page_id) REFERENCES pages(page_id) ON DELETE CASCADE,
                    FOREIGN KEY (decided_by) REFERENCES auth_users(user_id) ON DELETE SET NULL
                );
                CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);
                CREATE INDEX IF NOT EXISTS idx_page_memberships_page_role ON page_memberships(page_id, role, status);
                CREATE INDEX IF NOT EXISTS idx_page_access_requests_page_status ON page_access_requests(page_id, status);
                """
            )
            user_columns = {row["name"] for row in conn.execute("PRAGMA table_info(auth_users)").fetchall()}
            if "username" not in user_columns:
                conn.execute("ALTER TABLE auth_users ADD COLUMN username TEXT")
            if "must_change_password" not in user_columns:
                conn.execute("ALTER TABLE auth_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0")
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_users_username ON auth_users(username COLLATE NOCASE) WHERE username IS NOT NULL"
            )
            page_columns = {row["name"] for row in conn.execute("PRAGMA table_info(pages)").fetchall()}
            if "policy_text" not in page_columns:
                conn.execute("ALTER TABLE pages ADD COLUMN policy_text TEXT NOT NULL DEFAULT ''")
            if "archived_at" not in page_columns:
                conn.execute("ALTER TABLE pages ADD COLUMN archived_at TEXT")
            self._seed_default_pages(conn)
            self._migrate_legacy_memberships(conn)
            self._seed_default_admin(conn)

    def _seed_default_admin(self, conn: sqlite3.Connection) -> None:
        """Create the known local admin once, upgrading the existing first admin if present."""
        admin = conn.execute(
            "SELECT user_id FROM auth_users WHERE email = ? COLLATE NOCASE",
            (DEFAULT_ADMIN_EMAIL,),
        ).fetchone()
        if admin is None:
            admin = conn.execute(
                """
                SELECT u.user_id FROM auth_users u
                JOIN page_memberships m ON m.user_id = u.user_id
                WHERE m.role = 'community_admin' AND m.status = 'active'
                ORDER BY u.created_at, u.user_id LIMIT 1
                """
            ).fetchone()
            if admin:
                user_id = str(admin["user_id"])
                conn.execute(
                    """
                    UPDATE auth_users
                    SET email = ?, display_name = ?, password_hash = ?, must_change_password = 0
                    WHERE user_id = ?
                    """,
                    (DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_NAME, self._hash_password(DEFAULT_ADMIN_PASSWORD), user_id),
                )
                conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user_id,))
            else:
                user_id = f"usr-{uuid.uuid4().hex}"
                conn.execute(
                    """
                    INSERT INTO auth_users
                        (user_id, email, username, display_name, password_hash, role, created_at, must_change_password)
                    VALUES (?, ?, NULL, ?, ?, 'author', ?, 0)
                    """,
                    (
                        user_id,
                        DEFAULT_ADMIN_EMAIL,
                        DEFAULT_ADMIN_NAME,
                        self._hash_password(DEFAULT_ADMIN_PASSWORD),
                        _format_time(_utc_now()),
                    ),
                )
        else:
            user_id = str(admin["user_id"])

        now = _format_time(_utc_now())
        for page_id in (DEFAULT_YOUTUBE_PAGE, DEFAULT_WEB_PAGE):
            if not conn.execute("SELECT 1 FROM pages WHERE page_id = ?", (page_id,)).fetchone():
                continue
            conn.execute(
                """
                INSERT OR IGNORE INTO page_memberships
                    (user_id, page_id, role, status, created_at)
                VALUES (?, ?, 'community_admin', 'active', ?)
                """,
                (user_id, page_id, now),
            )

    @staticmethod
    def _seed_default_pages(conn: sqlite3.Connection) -> None:
        now = _format_time(_utc_now())
        defaults = (
            (DEFAULT_YOUTUBE_PAGE, "YouTube · Demo", "youtube", "M7lc1UVf-VE"),
            (DEFAULT_WEB_PAGE, "SafeSpace · Cộng đồng", "web", ""),
        )
        for page_id, name, platform, external_id in defaults:
            deleted = conn.execute("SELECT 1 FROM deleted_pages WHERE page_id = ?", (page_id,)).fetchone()
            if deleted:
                continue
            conn.execute(
                "INSERT OR IGNORE INTO pages (page_id, name, platform, external_id, access_mode, created_at) VALUES (?, ?, ?, ?, 'open', ?)",
                (page_id, name, platform, external_id, now),
            )

    @staticmethod
    def _migrate_legacy_memberships(conn: sqlite3.Connection) -> None:
        """Keep existing accounts usable by turning their former global role into Page access."""
        now = _format_time(_utc_now())
        users = conn.execute("SELECT user_id, role FROM auth_users").fetchall()
        for user in users:
            exists = conn.execute(
                "SELECT 1 FROM page_memberships WHERE user_id = ? LIMIT 1", (user["user_id"],)
            ).fetchone()
            if exists:
                continue
            role = str(user["role"])
            defaults = [DEFAULT_YOUTUBE_PAGE] if role == "moderator" else [DEFAULT_YOUTUBE_PAGE, DEFAULT_WEB_PAGE]
            pages = [
                page_id for page_id in defaults
                if conn.execute("SELECT 1 FROM pages WHERE page_id = ? AND archived_at IS NULL", (page_id,)).fetchone()
            ]
            for page_id in pages:
                conn.execute(
                    "INSERT OR IGNORE INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, ?, 'active', ?)",
                    (user["user_id"], page_id, role, now),
                )

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    @staticmethod
    def _user_payload(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
        memberships = [
            dict(item)
            for item in conn.execute(
                """
                SELECT m.page_id, p.name AS page_name, p.platform, p.external_id, p.archived_at, m.role,
                       CASE WHEN m.role = 'author' AND EXISTS (
                           SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                       ) THEN 'rejected' ELSE m.status END AS status,
                       m.is_primary_moderator
                FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                WHERE m.user_id = ? AND (p.archived_at IS NULL OR m.role = 'community_admin')
                ORDER BY p.name, m.role
                """,
                (row["user_id"],),
            ).fetchall()
        ]
        active_roles = list(dict.fromkeys(m["role"] for m in memberships if m["status"] == "active"))
        role_order = {"community_admin": 0, "moderator": 1, "author": 2}
        role = min(active_roles, key=lambda item: role_order.get(item, 99)) if active_roles else str(row["role"])
        return {
            "user_id": str(row["user_id"]),
            "display_name": str(row["display_name"]),
            "email": str(row["username"] or row["email"]),
            "username": str(row["username"]) if row["username"] else None,
            "role": role,
            "roles": active_roles,
            "memberships": memberships,
            "must_change_password": bool(row["must_change_password"]),
        }

    def has_role(self, user_id: str, role: str, page_id: str | None = None) -> bool:
        if role not in PAGE_ROLES:
            return False
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT 1 FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                WHERE m.user_id = ? AND m.role = ? AND m.status = 'active'
                  AND (? IS NULL OR m.page_id = ?)
                  AND (m.role = 'community_admin' OR p.archived_at IS NULL)
                  AND (m.role != 'author' OR NOT EXISTS (
                      SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                  ))
                LIMIT 1
                """,
                (user_id, role, page_id, page_id),
            ).fetchone()
        return row is not None

    def page_ids_for_role(self, user_id: str, role: str) -> list[str]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT m.page_id FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                WHERE m.user_id = ? AND m.role = ? AND m.status = 'active'
                  AND (m.role = 'community_admin' OR p.archived_at IS NULL)
                  AND (m.role != 'author' OR NOT EXISTS (
                      SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                  ))
                ORDER BY m.is_primary_moderator DESC, m.created_at
                """,
                (user_id, role),
            ).fetchall()
        return [str(row["page_id"]) for row in rows]

    def page_id_for_external_id(self, external_id: str) -> str | None:
        normalized_id = _youtube_video_id(external_id)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT page_id, archived_at FROM pages WHERE platform = 'youtube' AND external_id = ? ORDER BY created_at LIMIT 1",
                (normalized_id,),
            ).fetchone()
            if row:
                return str(row["page_id"]) if row["archived_at"] is None else None
            if conn.execute(
                "SELECT 1 FROM deleted_pages WHERE platform = 'youtube' AND external_id = ? LIMIT 1",
                (normalized_id,),
            ).fetchone():
                return None
            fallback = conn.execute(
                "SELECT page_id FROM pages WHERE page_id = ? AND archived_at IS NULL",
                (DEFAULT_YOUTUBE_PAGE,),
            ).fetchone()
        return str(fallback["page_id"]) if fallback else None

    def user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            return self._user_payload(conn, row) if row else None

    def list_pages(self, user_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT p.page_id, p.name, p.platform, p.external_id, p.access_mode, p.created_at,
                       GROUP_CONCAT(CASE WHEN m.status = 'active'
                           AND (m.role != 'author' OR NOT EXISTS (
                               SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                           )) THEN m.role END, ',') AS roles,
                       MAX(CASE WHEN m.status = 'active'
                           AND (m.role != 'author' OR NOT EXISTS (
                               SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                           )) THEN 1 ELSE 0 END) AS is_member,
                       CASE WHEN EXISTS (SELECT 1 FROM page_bans b WHERE b.page_id = p.page_id AND b.user_id = ?) THEN 'banned'
                            ELSE MAX(CASE WHEN m.role = 'author' THEN m.status END) END AS author_status
                FROM pages p LEFT JOIN page_memberships m ON m.page_id = p.page_id AND m.user_id = ?
                WHERE p.archived_at IS NULL
                GROUP BY p.page_id ORDER BY p.created_at, p.name
                """,
                (user_id, user_id),
            ).fetchall()
        return [
            {
                "page_id": str(row["page_id"]), "name": str(row["name"]), "platform": str(row["platform"]),
                "external_id": str(row["external_id"]), "access_mode": str(row["access_mode"]),
                "roles": [role for role in str(row["roles"] or "").split(",") if role],
                "is_member": bool(row["is_member"]), "author_status": row["author_status"],
            }
            for row in rows
        ]

    def list_admin_pages(self, user_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT p.* FROM pages p JOIN page_memberships m ON m.page_id = p.page_id
                WHERE m.user_id = ? AND m.role = 'community_admin' AND m.status = 'active'
                ORDER BY p.created_at, p.name
                """, (user_id,)
            ).fetchall()
        return [dict(row) for row in rows]

    def get_page(self, page_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM pages WHERE page_id = ?", (page_id,)).fetchone()
        return dict(row) if row else None

    def manages_all_pages(self, user_id: str) -> bool:
        with self._connect() as conn:
            total = int(conn.execute("SELECT COUNT(*) FROM pages").fetchone()[0])
            managed = int(conn.execute(
                "SELECT COUNT(DISTINCT page_id) FROM page_memberships WHERE user_id = ? AND role = 'community_admin' AND status = 'active'",
                (user_id,),
            ).fetchone()[0])
        return total > 0 and managed == total

    def request_or_join_page(self, *, user_id: str, page_id: str) -> str:
        now = _format_time(_utc_now())
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM page_bans WHERE page_id = ? AND user_id = ?", (page_id, user_id)).fetchone():
                raise PermissionError("Bạn đã bị chặn khỏi Page này.")
            page = conn.execute("SELECT access_mode, archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                raise ValueError("Không tìm thấy Page.")
            if page["archived_at"] is not None:
                raise PageArchivedError("Page đã lưu trữ, hiện không nhận thành viên hoặc yêu cầu tham gia mới.")
            if page["access_mode"] == "open":
                conn.execute(
                    "INSERT INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, 'author', 'active', ?) ON CONFLICT(user_id, page_id, role) DO UPDATE SET status = 'active'",
                    (user_id, page_id, now),
                )
                return "joined"
            conn.execute(
                "INSERT INTO page_access_requests (request_id, user_id, page_id, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT(user_id, page_id) DO UPDATE SET status = 'pending', created_at = excluded.created_at",
                (f"req-{uuid.uuid4().hex[:12]}", user_id, page_id, now),
            )
            conn.execute(
                "INSERT INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, 'author', 'pending', ?) ON CONFLICT(user_id, page_id, role) DO UPDATE SET status = 'pending'",
                (user_id, page_id, now),
            )
            return "pending"

    def list_page_requests(self, page_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT r.request_id, r.user_id, u.display_name, u.email, r.status, r.created_at
                FROM page_access_requests r JOIN auth_users u ON u.user_id = r.user_id
                WHERE r.page_id = ? AND r.status = 'pending' ORDER BY r.created_at
                """, (page_id,)
            ).fetchall()
        return [dict(row) for row in rows]

    def ban_page_author(self, *, moderator_id: str, user_id: str, page_id: str, reason: str) -> bool:
        """Block the author on one Page and hide their existing comments there."""
        now = _format_time(_utc_now())
        clean_reason = reason.strip()
        with self._connect() as conn:
            if not conn.execute("SELECT 1 FROM page_memberships WHERE user_id = ? AND page_id = ? AND role = 'moderator' AND status = 'active'", (moderator_id, page_id)).fetchone():
                return False
            if not conn.execute("SELECT 1 FROM auth_users WHERE user_id = ?", (user_id,)).fetchone():
                return False
            if not conn.execute("SELECT 1 FROM pages WHERE page_id = ?", (page_id,)).fetchone():
                return False
            conn.execute("INSERT INTO page_bans (page_id, user_id, moderator_id, reason, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(page_id, user_id) DO UPDATE SET moderator_id = excluded.moderator_id, reason = excluded.reason, created_at = excluded.created_at", (page_id, user_id, moderator_id, clean_reason, now))
            conn.execute("UPDATE page_memberships SET status = 'rejected' WHERE page_id = ? AND user_id = ? AND role = 'author'", (page_id, user_id))
            conn.execute("UPDATE page_access_requests SET status = 'rejected' WHERE page_id = ? AND user_id = ? AND status = 'pending'", (page_id, user_id))

            cases = conn.execute(
                """
                SELECT mc.case_id, mc.decision, mc.review_status, mc.ui_status
                FROM comments c JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                WHERE c.page_id = ? AND c.author_user_id = ?
                """,
                (page_id, user_id),
            ).fetchall()
            conn.execute(
                """
                UPDATE comments
                SET content_status = 'HIDDEN',
                    content_version = content_version + CASE WHEN content_status != 'HIDDEN' THEN 1 ELSE 0 END,
                    analysis_status = CASE WHEN analysis_status IN ('PENDING', 'PROCESSING') THEN 'CANCELLED' ELSE analysis_status END,
                    llm_status = CASE WHEN llm_status IN ('PENDING', 'PROCESSING') THEN 'CANCELLED' ELSE llm_status END,
                    llm_error_code = CASE WHEN llm_status IN ('PENDING', 'PROCESSING') THEN 'MODERATOR_DECIDED' ELSE llm_error_code END
                WHERE page_id = ? AND author_user_id = ?
                """,
                (page_id, user_id),
            )
            if conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'moderation_appeals'"
            ).fetchone():
                conn.execute(
                    """
                    UPDATE moderation_appeals
                    SET status = 'RESOLVED',
                        assigned_to = ?,
                        outcome = 'Hidden',
                        explanation = ?,
                        updated_at = ?
                    WHERE status != 'RESOLVED'
                      AND comment_id IN (
                          SELECT comment_id FROM comments WHERE page_id = ? AND author_user_id = ?
                      )
                    """,
                    (moderator_id, clean_reason, now, page_id, user_id),
                )
            for case in cases:
                already_hidden = (
                    case["decision"] in {"Hidden", "HIDE"}
                    and case["review_status"] == "RESOLVED"
                    and case["ui_status"] == "decided"
                )
                if already_hidden:
                    continue
                conn.execute(
                    """
                    UPDATE moderation_cases
                    SET review_status = 'RESOLVED', ui_status = 'decided', decision = 'Hidden',
                        reason = ?, decision_explanation = ?, row_version = row_version + 1, updated_at = ?
                    WHERE case_id = ?
                    """,
                    (clean_reason, clean_reason, now, case["case_id"]),
                )
                conn.execute(
                    """
                    INSERT INTO moderation_decisions
                        (decision_id, case_id, action, reason, explanation, actor_id, created_at)
                    VALUES (?, ?, 'Hidden', ?, ?, ?, ?)
                    """,
                    (f"dec-{uuid.uuid4().hex[:10]}", case["case_id"], clean_reason, clean_reason, moderator_id, now),
                )
        return True

    def decide_page_request(self, *, admin_id: str, request_id: str, approve: bool) -> bool:
        now = _format_time(_utc_now())
        with self._connect() as conn:
            request = conn.execute(
                "SELECT r.* FROM page_access_requests r JOIN pages p ON p.page_id = r.page_id WHERE r.request_id = ? AND r.status = 'pending' AND p.archived_at IS NULL", (request_id,)
            ).fetchone()
            if request is None:
                return False
            if not conn.execute(
                "SELECT 1 FROM page_memberships WHERE user_id = ? AND page_id = ? AND role = 'community_admin' AND status = 'active'",
                (admin_id, request["page_id"]),
            ).fetchone():
                return False
            state = "approved" if approve else "rejected"
            conn.execute(
                "UPDATE page_access_requests SET status = ?, decided_by = ?, decided_at = ? WHERE request_id = ?",
                (state, admin_id, now, request_id),
            )
            conn.execute(
                "UPDATE page_memberships SET status = ? WHERE user_id = ? AND page_id = ? AND role = 'author'",
                ("active" if approve else "rejected", request["user_id"], request["page_id"]),
            )
            return True

    def create_page(
        self, *, name: str, platform: str, external_id: str, access_mode: str, created_by: str,
        policy_text: str = "", primary_moderator_id: str | None = None,
    ) -> dict[str, Any]:
        clean_name = " ".join((name or "").split())
        if not 2 <= len(clean_name) <= 100:
            raise ValueError("Tên Page cần có từ 2 đến 100 ký tự.")
        if platform not in {"youtube", "web"}:
            raise ValueError("Page mới chỉ hỗ trợ nền tảng Website và YouTube.")
        if access_mode not in {"open", "locked"}:
            raise ValueError("Quyền truy cập Page không hợp lệ.")
        if platform == "youtube" and not (external_id or "").strip():
            raise ValueError("Page YouTube cần có URL hoặc video ID để gắn bình luận được thu thập.")
        clean_policy = (policy_text or "").strip()
        if len(clean_policy) > 10000:
            raise ValueError("Chính sách Page tối đa 10.000 ký tự.")
        normalized_external_id = _youtube_video_id(external_id) if platform == "youtube" else (external_id or "").strip()
        if platform == "youtube" and not normalized_external_id:
            raise ValueError("Page YouTube cần có URL hoặc video ID để gắn bình luận được thu thập.")
        page_id = f"page-{uuid.uuid4().hex[:12]}"
        now = _format_time(_utc_now())
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if platform == "youtube":
                duplicate = conn.execute(
                    "SELECT 1 FROM pages WHERE platform = 'youtube' AND external_id = ?",
                    (normalized_external_id[:300],),
                ).fetchone()
                if duplicate:
                    raise ValueError("Nguồn YouTube này đã được gắn với một Page khác.")
            if primary_moderator_id:
                moderator = conn.execute(
                    """SELECT 1 FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                       JOIN page_memberships admin_m ON admin_m.page_id = p.page_id
                       WHERE m.user_id = ? AND m.role = 'moderator' AND m.status = 'active'
                         AND admin_m.user_id = ? AND admin_m.role = 'community_admin' AND admin_m.status = 'active'
                         AND p.archived_at IS NULL LIMIT 1""",
                    (primary_moderator_id, created_by),
                ).fetchone()
                if moderator is None:
                    raise ValueError("Chỉ chọn được tài khoản Moderator đang được phân công vào Page hoạt động.")
            conn.execute(
                "INSERT INTO pages (page_id, name, platform, external_id, policy_text, access_mode, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (page_id, clean_name, platform, normalized_external_id[:300], clean_policy, access_mode, created_by, now),
            )
            conn.execute(
                "INSERT INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, 'community_admin', 'active', ?)",
                (created_by, page_id, now),
            )
            if primary_moderator_id:
                conn.execute(
                    "INSERT INTO page_memberships (user_id, page_id, role, status, is_primary_moderator, created_at) VALUES (?, ?, 'moderator', 'active', 1, ?)",
                    (primary_moderator_id, page_id, now),
                )
            row = conn.execute("SELECT * FROM pages WHERE page_id = ?", (page_id,)).fetchone()
        return dict(row)

    def update_page_policy(self, *, page_id: str, policy_text: str) -> bool:
        clean_policy = (policy_text or "").strip()
        if len(clean_policy) > 10000:
            raise ValueError("Chính sách Page tối đa 10.000 ký tự.")
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            page = conn.execute("SELECT archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                return False
            if page["archived_at"] is not None:
                raise PageArchivedError("Page đã lưu trữ, cần khôi phục trước khi chỉnh sửa thiết lập.")
            conn.execute("UPDATE pages SET policy_text = ? WHERE page_id = ?", (clean_policy, page_id))
        return True

    def update_page_settings(self, *, page_id: str, name: str, external_id: str, access_mode: str) -> bool:
        clean_name = " ".join((name or "").split())
        clean_external_id = (external_id or "").strip()
        if not 2 <= len(clean_name) <= 100:
            raise ValueError("Tên Page cần có từ 2 đến 100 ký tự.")
        if access_mode not in {"open", "locked"}:
            raise ValueError("Quyền truy cập Page không hợp lệ.")
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            page = conn.execute("SELECT platform, archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                return False
            if page["archived_at"] is not None:
                raise PageArchivedError("Page đã lưu trữ, cần khôi phục trước khi chỉnh sửa thiết lập.")
            if page["platform"] == "youtube":
                clean_external_id = _youtube_video_id(clean_external_id)
                if not clean_external_id:
                    raise ValueError("Page YouTube cần có URL hoặc video ID.")
                duplicate = conn.execute(
                    "SELECT 1 FROM pages WHERE platform = 'youtube' AND external_id = ? AND page_id != ?",
                    (clean_external_id, page_id),
                ).fetchone()
                if duplicate:
                    raise ValueError("Nguồn YouTube này đã được gắn với một Page khác.")
            conn.execute(
                "UPDATE pages SET name = ?, external_id = ?, access_mode = ? WHERE page_id = ?",
                (clean_name, clean_external_id[:300], access_mode, page_id),
            )
        return True

    def assign_membership(self, *, user_id: str, page_id: str, role: str, is_primary: bool = False) -> None:
        if role not in {"author", "moderator"}:
            raise ValueError("Chỉ có thể phân công Author hoặc Moderator qua màn hình Page.")
        now = _format_time(_utc_now())
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if not conn.execute("SELECT 1 FROM auth_users WHERE user_id = ?", (user_id,)).fetchone():
                raise ValueError("Không tìm thấy tài khoản.")
            page = conn.execute("SELECT archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                raise ValueError("Không tìm thấy Page.")
            if page["archived_at"] is not None:
                raise PageArchivedError("Không thể phân công thành viên vào Page đã lưu trữ.")
            if role == "author" and conn.execute(
                "SELECT 1 FROM page_bans WHERE page_id = ? AND user_id = ?",
                (page_id, user_id),
            ).fetchone():
                raise ValueError("Author này đã bị chặn khỏi Page.")
            if role == "moderator" and is_primary:
                conn.execute("UPDATE page_memberships SET is_primary_moderator = 0 WHERE page_id = ?", (page_id,))
            conn.execute(
                """
                INSERT INTO page_memberships (user_id, page_id, role, status, is_primary_moderator, created_at)
                VALUES (?, ?, ?, 'active', ?, ?)
                ON CONFLICT(user_id, page_id, role) DO UPDATE SET status = 'active', is_primary_moderator = excluded.is_primary_moderator
                """,
                (user_id, page_id, role, int(is_primary and role == "moderator"), now),
            )

    def list_users(self, managed_page_ids: list[str]) -> list[dict[str, Any]]:
        """List accounts and memberships visible through this Admin's managed Pages."""
        if not managed_page_ids:
            return []
        placeholders = ",".join("?" for _ in managed_page_ids)
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                 SELECT DISTINCT u.user_id, u.display_name, u.email, u.username, u.role,
                       u.must_change_password, u.created_at
                FROM auth_users u JOIN page_memberships m ON m.user_id = u.user_id
                WHERE m.page_id IN ({placeholders})
                ORDER BY u.display_name COLLATE NOCASE
                """, tuple(managed_page_ids)
            ).fetchall()
            result = []
            for row in rows:
                memberships = conn.execute(
                    f"""
                    SELECT m.page_id, p.name AS page_name, p.platform, p.archived_at, m.role, m.status,
                           m.is_primary_moderator
                    FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                    WHERE m.user_id = ? AND m.page_id IN ({placeholders})
                    ORDER BY p.name, m.role
                    """, (row["user_id"], *managed_page_ids)
                ).fetchall()
                active = any(item["status"] == "active" and item["archived_at"] is None for item in memberships)
                pending = any(item["status"] == "pending" and item["archived_at"] is None for item in memberships)
                result.append({
                    "user_id": str(row["user_id"]),
                    "display_name": str(row["display_name"]),
                    "email": str(row["username"] or row["email"]),
                    "username": str(row["username"]) if row["username"] else None,
                    "role": str(row["role"]),
                    "created_at": str(row["created_at"]),
                    "must_change_password": bool(row["must_change_password"]),
                    "account_status": "active" if active else "pending" if pending else "no_access",
                    "memberships": [dict(item) for item in memberships],
                })
        return result

    def remove_page_membership(self, *, admin_id: str, user_id: str, page_id: str, role: str) -> tuple[bool, str | None]:
        if role not in {"author", "moderator"}:
            return False, "Chỉ có thể gỡ quyền Author hoặc Moderator khỏi Page."
        with self._connect() as conn:
            if not conn.execute(
                "SELECT 1 FROM page_memberships WHERE user_id = ? AND page_id = ? AND role = 'community_admin' AND status = 'active'",
                (admin_id, page_id),
            ).fetchone():
                return False, "Bạn không quản lý Page này."
            membership = conn.execute(
                "SELECT 1 FROM page_memberships WHERE user_id = ? AND page_id = ? AND role = ?",
                (user_id, page_id, role),
            ).fetchone()
            if membership is None:
                return False, "Thành viên không còn được gán vào Page này."
            if role == "moderator":
                assigned = conn.execute(
                    """SELECT 1 FROM moderation_appeals a JOIN comments c ON c.comment_id = a.comment_id
                       WHERE c.page_id = ? AND a.assigned_to = ? AND a.status = 'ASSIGNED' LIMIT 1""",
                    (page_id, user_id),
                ).fetchone()
                if assigned:
                    return False, "Hãy giao kháng nghị đang chờ cho Moderator khác trước khi gỡ thành viên này."
            if role == "author":
                now = _format_time(_utc_now())
                conn.execute(
                    "UPDATE page_access_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE user_id = ? AND page_id = ? AND status = 'pending'",
                    (admin_id, now, user_id, page_id),
                )
            conn.execute(
                "DELETE FROM page_memberships WHERE user_id = ? AND page_id = ? AND role = ?",
                (user_id, page_id, role),
            )
        return True, None

    def list_page_members(self, page_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT u.user_id, u.display_name, u.email,
                       u.username, COALESCE(NULLIF(u.username, ''), u.email) AS account_name,
                       m.role, m.status, m.is_primary_moderator
                FROM page_memberships m JOIN auth_users u ON u.user_id = m.user_id
                WHERE m.page_id = ? ORDER BY m.role, m.is_primary_moderator DESC, u.display_name
                """, (page_id,)
            ).fetchall()
        return [
            {**dict(row), "email": str(row["account_name"]), "username": row["username"]}
            for row in rows
        ]

    def has_page_membership(self, user_id: str, page_id: str) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT 1 FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                WHERE m.user_id = ? AND m.page_id = ? AND m.status = 'active'
                  AND (p.archived_at IS NULL OR m.role = 'community_admin')
                  AND (m.role != 'author' OR NOT EXISTS (
                      SELECT 1 FROM page_bans b WHERE b.page_id = m.page_id AND b.user_id = m.user_id
                  ))
                LIMIT 1
                """,
                (user_id, page_id),
            ).fetchone()
        return row is not None

    @staticmethod
    def _hash_password(password: str, salt: bytes | None = None) -> str:
        actual_salt = salt or secrets.token_bytes(16)
        digest = hashlib.scrypt(password.encode("utf-8"), salt=actual_salt, n=2**14, r=8, p=1, dklen=64)
        return "scrypt$16384$8$1${}${}".format(
            base64.urlsafe_b64encode(actual_salt).decode("ascii"),
            base64.urlsafe_b64encode(digest).decode("ascii"),
        )

    @classmethod
    def _verify_password(cls, password: str, encoded: str) -> bool:
        try:
            algorithm, n_value, r_value, p_value, salt_text, digest_text = encoded.split("$", 5)
            if algorithm != "scrypt":
                return False
            salt = base64.urlsafe_b64decode(salt_text.encode("ascii"))
            expected = base64.urlsafe_b64decode(digest_text.encode("ascii"))
            actual = hashlib.scrypt(
                password.encode("utf-8"), salt=salt, n=int(n_value), r=int(r_value), p=int(p_value), dklen=len(expected)
            )
            return hmac.compare_digest(actual, expected)
        except (ValueError, TypeError, UnicodeError):
            return False

    @staticmethod
    def _clean_username(username: str | None) -> str | None:
        if username is None:
            return None
        clean_username = username.strip().lower()
        if not USERNAME_PATTERN.fullmatch(clean_username):
            raise ValueError("Tên tài khoản cần có 3–32 ký tự gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.")
        return clean_username

    @staticmethod
    def _clean_account(
        email: str, display_name: str, password: str, *, minimum_password_length: int = 10
    ) -> tuple[str, str]:
        clean_email = (email or "").strip().lower()
        clean_name = " ".join((display_name or "").split())
        if not EMAIL_PATTERN.fullmatch(clean_email) or len(clean_email) > 254:
            raise ValueError("Nhập địa chỉ email hợp lệ.")
        if not 1 <= len(clean_name) <= 80:
            raise ValueError("Tên hiển thị cần có từ 1 đến 80 ký tự.")
        if len(password or "") < minimum_password_length or len(password) > 256:
            raise ValueError(f"Mật khẩu cần có từ {minimum_password_length} đến 256 ký tự.")
        return clean_email, clean_name

    def create_account(
        self, *, email: str, display_name: str, password: str, role: str,
        username: str | None = None, must_change_password: bool = False, auto_assign: bool = True,
    ) -> dict[str, Any]:
        if role not in {"author", "moderator"}:
            raise ValueError("Vai trò tài khoản không hợp lệ.")
        clean_username = self._clean_username(username)
        minimum_password_length = 6 if role == "moderator" and must_change_password else 10
        clean_email, clean_name = self._clean_account(
            email, display_name, password, minimum_password_length=minimum_password_length
        )
        user_id = f"usr-{uuid.uuid4().hex}"
        with self._connect() as conn:
            if clean_username and conn.execute(
                "SELECT 1 FROM auth_users WHERE username = ? COLLATE NOCASE", (clean_username,)
            ).fetchone():
                raise ValueError("Tên tài khoản này đã được sử dụng.")
            conn.execute(
                "INSERT INTO auth_users (user_id, email, username, display_name, password_hash, role, created_at, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (user_id, clean_email, clean_username, clean_name, self._hash_password(password), role, _format_time(_utc_now()), int(must_change_password)),
            )
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            now = _format_time(_utc_now())
            if auto_assign:
                default_pages = [DEFAULT_YOUTUBE_PAGE] if role == "moderator" else [DEFAULT_WEB_PAGE]
                for page_id in default_pages:
                    if not conn.execute(
                        "SELECT 1 FROM pages WHERE page_id = ? AND archived_at IS NULL",
                        (page_id,),
                    ).fetchone():
                        continue
                    conn.execute(
                        "INSERT OR IGNORE INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, ?, 'active', ?)",
                        (user_id, page_id, role, now),
                    )
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            payload = self._user_payload(conn, row)
        return payload

    def create_moderator_for_page(
        self, *, username: str, display_name: str, password: str, page_id: str, is_primary: bool = False
    ) -> dict[str, Any]:
        clean_username = self._clean_username(username)
        if not clean_username:
            raise ValueError("Tên tài khoản cần có 3–32 ký tự gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.")
        clean_email, clean_name = self._clean_account(
            f"{clean_username}@moderator.safespace.local",
            display_name or clean_username,
            password,
            minimum_password_length=6,
        )
        user_id = f"usr-{uuid.uuid4().hex}"
        now = _format_time(_utc_now())
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            page = conn.execute("SELECT archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                raise ValueError("Không tìm thấy Page.")
            if page["archived_at"] is not None:
                raise PageArchivedError("Không thể phân công thành viên vào Page đã lưu trữ.")
            if conn.execute(
                "SELECT 1 FROM auth_users WHERE username = ? COLLATE NOCASE", (clean_username,)
            ).fetchone():
                raise ValueError("Tên tài khoản này đã được sử dụng.")
            conn.execute(
                "INSERT INTO auth_users (user_id, email, username, display_name, password_hash, role, created_at, must_change_password) VALUES (?, ?, ?, ?, ?, 'moderator', ?, 1)",
                (user_id, clean_email, clean_username, clean_name, self._hash_password(password), now),
            )
            if is_primary:
                conn.execute("UPDATE page_memberships SET is_primary_moderator = 0 WHERE page_id = ?", (page_id,))
            conn.execute(
                """
                INSERT INTO page_memberships (user_id, page_id, role, status, is_primary_moderator, created_at)
                VALUES (?, ?, 'moderator', 'active', ?, ?)
                """,
                (user_id, page_id, int(bool(is_primary)), now),
            )
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            payload = self._user_payload(conn, row)
        return payload

    def create_initial_community_admin(self, *, email: str, display_name: str, password: str) -> dict[str, Any]:
        user = self.create_account(
            email=email, display_name=display_name, password=password, role="author", auto_assign=False
        )
        with self._connect() as conn:
            now = _format_time(_utc_now())
            for page_id in (DEFAULT_YOUTUBE_PAGE, DEFAULT_WEB_PAGE):
                if not conn.execute("SELECT 1 FROM pages WHERE page_id = ?", (page_id,)).fetchone():
                    continue
                conn.execute(
                    "INSERT OR IGNORE INTO page_memberships (user_id, page_id, role, status, created_at) VALUES (?, ?, 'community_admin', 'active', ?)",
                    (user["user_id"], page_id, now),
                )
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user["user_id"],)).fetchone()
            return self._user_payload(conn, row)

    def register_author(self, *, email: str, display_name: str, password: str) -> dict[str, str]:
        return self.create_account(email=email, display_name=display_name, password=password, role="author")

    def login(self, *, email: str, password: str, role: str | None = None) -> tuple[dict[str, Any], str] | None:
        clean_identifier = (email or "").strip().lower()
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM auth_users
                WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
                ORDER BY CASE WHEN email = ? COLLATE NOCASE THEN 0 ELSE 1 END
                LIMIT 1
                """,
                (clean_identifier, clean_identifier, clean_identifier),
            ).fetchone()
        if row is None or (role and row["role"] != role and not self.has_role(str(row["user_id"]), role)) or not self._verify_password(password or "", row["password_hash"]):
            return None
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
        now = _utc_now()
        with self._connect() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (_format_time(now),))
            conn.execute(
                "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                (token_hash, row["user_id"], _format_time(now), _format_time(now + SESSION_LIFETIME)),
            )
            payload = self._user_payload(conn, row)
        return payload, token

    def user_for_token(self, token: str | None) -> dict[str, Any] | None:
        if not token:
            return None
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        now = _format_time(_utc_now())
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT u.* FROM auth_sessions s
                JOIN auth_users u ON u.user_id = s.user_id
                WHERE s.token_hash = ? AND s.expires_at > ?
                """,
                (token_hash, now),
            ).fetchone()
            payload = self._user_payload(conn, row) if row else None
        return payload

    def change_password(self, *, user_id: str, current_password: str, new_password: str) -> bool:
        if len(new_password or "") < 10 or len(new_password) > 256:
            raise ValueError("Mật khẩu mới cần có từ 10 đến 256 ký tự.")
        with self._connect() as conn:
            row = conn.execute("SELECT password_hash FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            if row is None or not self._verify_password(current_password or "", row["password_hash"]):
                return False
            conn.execute(
                "UPDATE auth_users SET password_hash = ?, must_change_password = 0 WHERE user_id = ?",
                (self._hash_password(new_password), user_id),
            )
        return True

    def reset_password(self, *, user_id: str, temporary_password: str) -> bool:
        if len(temporary_password or "") < 10 or len(temporary_password) > 256:
            raise ValueError("Mật khẩu tạm không hợp lệ.")
        with self._connect() as conn:
            row = conn.execute("SELECT 1 FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
            if row is None:
                return False
            conn.execute(
                "UPDATE auth_users SET password_hash = ?, must_change_password = 1 WHERE user_id = ?",
                (self._hash_password(temporary_password), user_id),
            )
            conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user_id,))
        return True

    def logout(self, token: str | None) -> None:
        if not token:
            return
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with self._connect() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (token_hash,))


AUTH = AuthStore()
