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


AUTH_DB_PATH = Path(__file__).resolve().parents[1] / "safespace.db"
SESSION_LIFETIME = timedelta(days=7)
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_time(value: datetime) -> str:
    return value.isoformat()


def _public_user(row: sqlite3.Row) -> dict[str, str]:
    return {
        "user_id": str(row["user_id"]),
        "display_name": str(row["display_name"]),
        "email": str(row["email"]),
        "role": str(row["role"]),
    }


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
                CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);
                """
            )

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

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
    def _clean_account(email: str, display_name: str, password: str) -> tuple[str, str]:
        clean_email = (email or "").strip().lower()
        clean_name = " ".join((display_name or "").split())
        if not EMAIL_PATTERN.fullmatch(clean_email) or len(clean_email) > 254:
            raise ValueError("Nhập địa chỉ email hợp lệ.")
        if not 1 <= len(clean_name) <= 80:
            raise ValueError("Tên hiển thị cần có từ 1 đến 80 ký tự.")
        if len(password or "") < 10 or len(password) > 256:
            raise ValueError("Mật khẩu cần có từ 10 đến 256 ký tự.")
        return clean_email, clean_name

    def create_account(self, *, email: str, display_name: str, password: str, role: str) -> dict[str, str]:
        if role not in {"author", "moderator"}:
            raise ValueError("Vai trò tài khoản không hợp lệ.")
        clean_email, clean_name = self._clean_account(email, display_name, password)
        user_id = f"usr-{uuid.uuid4().hex}"
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO auth_users (user_id, email, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (user_id, clean_email, clean_name, self._hash_password(password), role, _format_time(_utc_now())),
            )
            row = conn.execute("SELECT * FROM auth_users WHERE user_id = ?", (user_id,)).fetchone()
        return _public_user(row)

    def register_author(self, *, email: str, display_name: str, password: str) -> dict[str, str]:
        return self.create_account(email=email, display_name=display_name, password=password, role="author")

    def login(self, *, email: str, password: str, role: str) -> tuple[dict[str, str], str] | None:
        clean_email = (email or "").strip().lower()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM auth_users WHERE email = ?", (clean_email,)).fetchone()
        if row is None or row["role"] != role or not self._verify_password(password or "", row["password_hash"]):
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
        return _public_user(row), token

    def user_for_token(self, token: str | None) -> dict[str, str] | None:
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
        return _public_user(row) if row else None

    def logout(self, token: str | None) -> None:
        if not token:
            return
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with self._connect() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (token_hash,))


AUTH = AuthStore()
