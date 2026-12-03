"""SQLite persistence layer for SafeSpace comments, moderation cases, and decisions."""

from __future__ import annotations

from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any
import uuid

from .openrouter_client import LABEL_ORDER as LLM_LABEL_ORDER, OpenRouterClient, OpenRouterError
from .scoring import LABEL_ORDER, MODEL_BATCH_SIZE, AnalysisOutcome, ToxicityAnalyzer


DB_PATH = Path(__file__).resolve().parents[1] / "safespace.db"
MAX_PENDING_ANALYSIS = 100
MAX_LLM_CONCURRENCY = 2
MAX_LLM_ATTEMPTS = 3
MAX_LLM_FORMAT_ATTEMPTS = 2
LLM_RETRYABLE_ERRORS = {
    "LLM_CONNECTION_ERROR",
    "LLM_RATE_LIMIT",
    "LLM_PROVIDER_ERROR",
}
LLM_RETRY_ONCE_ERRORS = {
    "LLM_EMPTY_RESPONSE",
    "LLM_INVALID_JSON",
    "LLM_INVALID_RESPONSE",
    "LLM_PROVIDER_RESPONSE_INVALID",
    "LLM_SCHEMA_MISMATCH",
    "LLM_TRUNCATED_RESPONSE",
}


class PageDeletionInProgressError(RuntimeError):
    """Raised when a Page still has an analysis request in flight."""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _author_initials(name: str) -> str:
    parts = [p for p in (name or "User").strip().split() if p]
    if not parts:
        return "YT"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


class SafeSpaceStore:
    def __init__(self, db_path: Path = DB_PATH, openrouter: OpenRouterClient | None = None) -> None:
        self.db_path = db_path
        self.openrouter = openrouter
        self._lock = threading.Lock()
        self.work_available = threading.Event()
        self.llm_work_available = threading.Event()
        self.analyzer = ToxicityAnalyzer()
        self._init_db()
        self._recover_interrupted_analyses()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    @staticmethod
    def _active_page_filter(conn: sqlite3.Connection, comment_alias: str = "comments") -> str:
        pages_table = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'"
        ).fetchone()
        if pages_table is None:
            return ""
        return (
            f" AND EXISTS (SELECT 1 FROM pages active_page "
            f"WHERE active_page.page_id = {comment_alias}.page_id AND active_page.archived_at IS NULL)"
        )

    def _init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS comments (
                    comment_id TEXT PRIMARY KEY,
                    idempotency_key TEXT UNIQUE NOT NULL,
                    payload_hash TEXT NOT NULL,
                    page_id TEXT NOT NULL DEFAULT 'page-youtube-demo',
                    post_id TEXT,
                    video_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    author TEXT NOT NULL,
                    author_user_id TEXT,
                    initials TEXT NOT NULL,
                    published_time TEXT NOT NULL,
                    body TEXT NOT NULL,
                    content_status TEXT NOT NULL,
                    analysis_status TEXT NOT NULL,
                    content_version INTEGER NOT NULL DEFAULT 1,
                    routing_reason TEXT,
                    release_id TEXT NOT NULL,
                    score_source TEXT NOT NULL,
                    scores_json TEXT NOT NULL,
                    flagged_labels_json TEXT NOT NULL,
                    llm_status TEXT NOT NULL DEFAULT 'NOT_REQUESTED',
                    llm_labels_json TEXT,
                    llm_reason TEXT,
                    llm_evidence_json TEXT,
                    llm_policy_references_json TEXT,
                    llm_moderator_checks_json TEXT,
                    llm_uncertainty TEXT,
                    llm_cost_usd REAL,
                    llm_error_code TEXT,
                    llm_attempts INTEGER NOT NULL DEFAULT 0,
                    llm_generation_id TEXT,
                    llm_provider TEXT,
                    llm_model TEXT,
                    llm_finish_reason TEXT,
                    llm_prompt_tokens INTEGER,
                    llm_completion_tokens INTEGER,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS page_posts (
                    post_id TEXT PRIMARY KEY, page_id TEXT NOT NULL, author_id TEXT NOT NULL,
                    author_name TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS moderation_cases (
                    case_id TEXT PRIMARY KEY,
                    comment_id TEXT UNIQUE NOT NULL,
                    priority TEXT NOT NULL,
                    review_status TEXT NOT NULL,
                    ui_status TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    context TEXT NOT NULL,
                    decision TEXT,
                    decision_explanation TEXT NOT NULL DEFAULT '',
                    row_version INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (comment_id) REFERENCES comments(comment_id)
                );

                CREATE TABLE IF NOT EXISTS moderation_decisions (
                    decision_id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    explanation TEXT NOT NULL DEFAULT '',
                    actor_id TEXT NOT NULL,
                    appeal_id TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS moderation_appeals (
                    appeal_id TEXT PRIMARY KEY,
                    decision_id TEXT UNIQUE NOT NULL,
                    case_id TEXT NOT NULL,
                    comment_id TEXT NOT NULL,
                    author_user_id TEXT NOT NULL,
                    original_actor_id TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('PENDING_ASSIGNMENT', 'ASSIGNED', 'RESOLVED')),
                    assigned_to TEXT,
                    outcome TEXT,
                    explanation TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (decision_id) REFERENCES moderation_decisions(decision_id),
                    FOREIGN KEY (case_id) REFERENCES moderation_cases(case_id),
                    FOREIGN KEY (comment_id) REFERENCES comments(comment_id)
                );
                """
            )
            existing_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(comments)").fetchall()
            }
            migrations = {
                "page_id": "TEXT NOT NULL DEFAULT 'page-youtube-demo'",
                "post_id": "TEXT",
                "author_user_id": "TEXT",
                "llm_status": "TEXT NOT NULL DEFAULT 'NOT_REQUESTED'",
                "llm_labels_json": "TEXT",
                "llm_reason": "TEXT",
                "llm_evidence_json": "TEXT",
                "llm_policy_references_json": "TEXT",
                "llm_moderator_checks_json": "TEXT",
                "llm_uncertainty": "TEXT",
                "llm_cost_usd": "REAL",
                "llm_error_code": "TEXT",
                "llm_attempts": "INTEGER NOT NULL DEFAULT 0",
                "llm_generation_id": "TEXT",
                "llm_provider": "TEXT",
                "llm_model": "TEXT",
                "llm_finish_reason": "TEXT",
                "llm_prompt_tokens": "INTEGER",
                "llm_completion_tokens": "INTEGER",
            }
            for name, declaration in migrations.items():
                if name not in existing_columns:
                    conn.execute(f"ALTER TABLE comments ADD COLUMN {name} {declaration}")
            conn.execute(
                "UPDATE comments SET page_id = 'page-community-demo' WHERE source = 'SafeSpace Dashboard' AND page_id = 'page-youtube-demo'"
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_comments_author_user_id ON comments(author_user_id)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_comments_page_created ON comments(page_id, created_at)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_comments_post_created ON comments(post_id, created_at)")
            post_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(page_posts)").fetchall()
            }
            if "title" not in post_columns:
                conn.execute("ALTER TABLE page_posts ADD COLUMN title TEXT NOT NULL DEFAULT ''")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_page_posts_page_created ON page_posts(page_id, created_at)")
            case_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(moderation_cases)").fetchall()
            }
            if "decision_explanation" not in case_columns:
                conn.execute("ALTER TABLE moderation_cases ADD COLUMN decision_explanation TEXT NOT NULL DEFAULT ''")
            decision_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(moderation_decisions)").fetchall()
            }
            if "explanation" not in decision_columns:
                conn.execute("ALTER TABLE moderation_decisions ADD COLUMN explanation TEXT NOT NULL DEFAULT ''")
            if "appeal_id" not in decision_columns:
                conn.execute("ALTER TABLE moderation_decisions ADD COLUMN appeal_id TEXT")
            try:
                conn.execute(
                    "CREATE UNIQUE INDEX IF NOT EXISTS idx_moderation_appeals_comment_id ON moderation_appeals(comment_id)"
                )
            except sqlite3.IntegrityError:
                pass

    def _recover_interrupted_analyses(self) -> None:
        """Return jobs claimed by a previous, interrupted server process to the queue."""
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE comments SET analysis_status = 'PENDING' WHERE analysis_status = 'PROCESSING'"
            )
            conn.execute(
                """
                UPDATE comments
                SET llm_status = CASE WHEN llm_attempts >= ? THEN 'FAILED' ELSE 'PENDING' END,
                    llm_error_code = CASE WHEN llm_attempts >= ? THEN 'LLM_INTERRUPTED' ELSE llm_error_code END
                WHERE llm_status = 'PROCESSING' AND content_status = 'HELD'
                """,
                (MAX_LLM_ATTEMPTS, MAX_LLM_ATTEMPTS),
            )
            pending = conn.execute(
                "SELECT 1 FROM comments WHERE analysis_status = 'PENDING' LIMIT 1"
            ).fetchone()
            llm_pending = conn.execute(
                "SELECT 1 FROM comments WHERE llm_status = 'PENDING' LIMIT 1"
            ).fetchone()
            if self.openrouter is not None and self.openrouter.configured:
                conn.execute(
                    """
                    UPDATE comments
                    SET llm_status = 'PENDING', llm_attempts = 0, llm_error_code = NULL
                    WHERE llm_status = 'FAILED' AND llm_error_code = 'LLM_NOT_CONFIGURED'
                        AND content_status = 'HELD'
                    """
                )
                llm_pending = conn.execute(
                    "SELECT 1 FROM comments WHERE llm_status = 'PENDING' LIMIT 1"
                ).fetchone()
        if pending:
            self.work_available.set()
        if llm_pending:
            self.llm_work_available.set()

    def requeue_processing_comments(self) -> None:
        """Return unfinished jobs to the durable queue after a worker error."""
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                UPDATE comments
                SET analysis_status = 'PENDING', routing_reason = 'Requeued after worker error'
                WHERE analysis_status = 'PROCESSING'
                """
            )
            pending = conn.execute(
                "SELECT 1 FROM comments WHERE analysis_status = 'PENDING' LIMIT 1"
            ).fetchone()
        if pending:
            self.work_available.set()

    def submit_comment(
        self,
        *,
        idempotency_key: str,
        body: str,
        author: str = "YouTube User",
        author_user_id: str | None = None,
        source: str = "YouTube Video",
        video_id: str = "unknown",
        page_id: str = "page-youtube-demo",
        post_id: str | None = None,
        time_label: str = "Recently",
        external_comment_id: str | None = None,
    ) -> tuple[int, dict[str, Any], bool]:
        """Persist a comment for background analysis.

        Returns (http_status, payload_dict, is_duplicate). Analysis is deliberately
        kept out of the request thread so collection can continue while the model works.
        """
        clean_body = (body or "").strip()
        clean_post_id = (post_id or "").strip() or None
        payload_hash = hashlib.sha256(clean_body.encode("utf-8")).hexdigest()

        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            pages_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'"
            ).fetchone()
            if pages_table:
                page = conn.execute(
                    "SELECT archived_at FROM pages WHERE page_id = ?", (page_id,)
                ).fetchone()
                if page is None:
                    return 404, {"code": "PAGE_NOT_FOUND", "message": "Không tìm thấy Page."}, False
                if page["archived_at"] is not None:
                    return 409, {
                        "code": "PAGE_ARCHIVED",
                        "message": "Page đã lưu trữ, hiện không nhận bình luận mới.",
                    }, False
            existing = conn.execute(
                "SELECT * FROM comments WHERE idempotency_key = ?",
                (idempotency_key,),
            ).fetchone()

            if existing is not None:
                if author_user_id and existing["author_user_id"] != author_user_id:
                    return (
                        409,
                        {
                            "code": "IDEMPOTENCY_CONFLICT",
                            "message": "Idempotency-Key đã được dùng cho một bình luận khác.",
                        },
                        False,
                    )
                if existing["payload_hash"] != payload_hash or (existing["post_id"] or None) != clean_post_id:
                    return (
                        409,
                        {
                            "code": "IDEMPOTENCY_CONFLICT",
                            "message": "Idempotency-Key reused with a different comment body.",
                        },
                        False,
                    )
                status_code = 200 if existing["analysis_status"] in ("COMPLETED", "FAILED") else 202
                return (
                    status_code,
                    {
                        "comment_id": existing["comment_id"],
                        "post_id": existing["post_id"],
                        "content_status": existing["content_status"],
                        "analysis_status": existing["analysis_status"],
                        "content_version": existing["content_version"],
                        "routing_reason": existing["routing_reason"],
                        "scores": json.loads(existing["scores_json"]),
                        "flagged_labels": json.loads(existing["flagged_labels_json"]),
                        "llm_status": existing["llm_status"],
                        "llm_labels": json.loads(existing["llm_labels_json"]) if existing["llm_labels_json"] else None,
                        "llm_reason": existing["llm_reason"],
                        "llm_evidence": json.loads(existing["llm_evidence_json"]) if existing["llm_evidence_json"] else None,
                        "llm_policy_references": json.loads(existing["llm_policy_references_json"]) if existing["llm_policy_references_json"] else None,
                        "llm_moderator_checks": json.loads(existing["llm_moderator_checks_json"]) if existing["llm_moderator_checks_json"] else None,
                        "llm_cost_usd": existing["llm_cost_usd"],
                        "llm_error_code": existing["llm_error_code"],
                        "llm_attempts": existing["llm_attempts"],
                        "duplicate": True,
                    },
                    True,
                )

            active_page_filter = self._active_page_filter(conn)
            pending_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM comments WHERE analysis_status = 'PENDING'{active_page_filter}"
            ).fetchone()
            if int(pending_row["cnt"] if pending_row else 0) >= MAX_PENDING_ANALYSIS:
                return (
                    429,
                    {
                        "code": "ANALYSIS_QUEUE_FULL",
                        "message": "Analysis queue is full; retry this comment after capacity becomes available.",
                        "retry_after_seconds": 2,
                    },
                    False,
                )

            comment_id = external_comment_id or f"cmt-{uuid.uuid4().hex[:10]}"
            # Ensure comment_id uniqueness
            collision = conn.execute(
                "SELECT 1 FROM comments WHERE comment_id = ?", (comment_id,)
            ).fetchone()
            if collision:
                comment_id = f"{comment_id}-{uuid.uuid4().hex[:6]}"

            initials = _author_initials(author)
            now = _utc_now()

            conn.execute(
                """
                INSERT INTO comments (
                    comment_id, idempotency_key, payload_hash, page_id, post_id, video_id, source,
                    author, author_user_id, initials, published_time, body, content_status,
                    analysis_status, content_version, routing_reason, release_id,
                    score_source, scores_json, flagged_labels_json,
                    llm_status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    comment_id,
                    idempotency_key,
                    payload_hash,
                    page_id or "page-youtube-demo",
                    clean_post_id,
                    video_id or "unknown",
                    source or "YouTube Video",
                    author or "YouTube User",
                    author_user_id,
                    initials,
                    time_label or "Recently",
                    clean_body,
                    "PENDING",
                    "PENDING",
                    "Waiting for model analysis",
                    self.analyzer.release_id,
                    "queued",
                    json.dumps({label: 0.0 for label in LABEL_ORDER}),
                    json.dumps([]),
                    "NOT_REQUESTED",
                    now,
                ),
            )

        self.work_available.set()
        return (
            202,
            {
                "comment_id": comment_id,
                "post_id": clean_post_id,
                "content_status": "PENDING",
                "analysis_status": "PENDING",
                "content_version": 1,
                "routing_reason": "Waiting for model analysis",
                "scores": {label: 0.0 for label in LABEL_ORDER},
                "llm_status": "NOT_REQUESTED",
                "llm_labels": None,
                "duplicate": False,
                "queued": True,
            },
            False,
        )

    def process_pending_batch(self, batch_size: int = 100) -> int:
        """Drain up to 100 queued comments, refilling the model batch as work completes."""
        limit = max(1, min(int(batch_size), 100))
        processed = 0
        while processed < limit:
            model_limit = min(MODEL_BATCH_SIZE, limit - processed)
            claimed_rows = []
            with self._lock, self._connect() as conn:
                active_page_filter = self._active_page_filter(conn)
                rows = conn.execute(
                    f"""
                    SELECT comment_id, body, source, video_id
                    FROM comments
                    WHERE analysis_status = 'PENDING'{active_page_filter}
                    ORDER BY created_at, comment_id
                    LIMIT ?
                    """,
                    (model_limit,),
                ).fetchall()
                for row in rows:
                    claimed = conn.execute(
                        "UPDATE comments SET analysis_status = 'PROCESSING' WHERE comment_id = ? AND analysis_status = 'PENDING'",
                        (row["comment_id"],),
                    )
                    if claimed.rowcount:
                        claimed_rows.append(row)
            if not rows:
                break
            if not claimed_rows:
                continue
            try:
                outcomes = self.analyzer.analyze_batch([row["body"] for row in claimed_rows])
            except Exception as exc:
                outcomes = [
                    AnalysisOutcome(
                        analysis_status="FAILED",
                        content_status="PENDING",
                        scores={label: 0.0 for label in LABEL_ORDER},
                        flagged_labels=[],
                        priority="High",
                        reason=f"Analysis failed ({type(exc).__name__}) — manual review required",
                        release_id=self.analyzer.release_id,
                        score_source=self.analyzer.mode,
                    )
                    for _ in claimed_rows
                ]
            for row, outcome in zip(claimed_rows, outcomes, strict=True):
                self._save_analysis_result(
                    comment_id=row["comment_id"],
                    source=row["source"],
                    video_id=row["video_id"],
                    outcome=outcome,
                )
            processed += len(claimed_rows)

        with self._lock, self._connect() as conn:
            active_page_filter = self._active_page_filter(conn)
            more_pending = conn.execute(
                f"SELECT 1 FROM comments WHERE analysis_status = 'PENDING'{active_page_filter} LIMIT 1"
            ).fetchone()
        if more_pending:
            self.work_available.set()
        return processed

    def set_page_archived(self, page_id: str, archived: bool) -> bool:
        """Pause or restore one Page while retaining its comments and memberships."""
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT page_id FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if row is None:
                return False
            archived_at = _utc_now() if archived else None
            conn.execute("UPDATE pages SET archived_at = ? WHERE page_id = ?", (archived_at, page_id))
        if not archived:
            self.work_available.set()
            self.llm_work_available.set()
        return True

    def delete_page(self, page_id: str) -> dict[str, int] | None:
        """Permanently remove a Page and its SafeSpace-owned records atomically."""
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            page = conn.execute(
                "SELECT page_id, platform, external_id FROM pages WHERE page_id = ?", (page_id,)
            ).fetchone()
            if page is None:
                return None

            busy = conn.execute(
                """
                SELECT COUNT(*) FROM comments
                WHERE page_id = ? AND (analysis_status = 'PROCESSING' OR llm_status = 'PROCESSING')
                """,
                (page_id,),
            ).fetchone()[0]
            if int(busy):
                raise PageDeletionInProgressError(
                    "Page đang có bình luận được model hoặc LLM xử lý. Hãy đợi xử lý xong rồi xóa lại."
                )

            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS deleted_pages (
                    page_id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    external_id TEXT NOT NULL DEFAULT '',
                    deleted_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "INSERT OR REPLACE INTO deleted_pages (page_id, platform, external_id, deleted_at) VALUES (?, ?, ?, ?)",
                (page_id, page["platform"], page["external_id"], _utc_now()),
            )

            counts = {
                "comments": int(conn.execute("SELECT COUNT(*) FROM comments WHERE page_id = ?", (page_id,)).fetchone()[0]),
                "posts": int(conn.execute("SELECT COUNT(*) FROM page_posts WHERE page_id = ?", (page_id,)).fetchone()[0]),
                "cases": int(conn.execute("SELECT COUNT(*) FROM moderation_cases WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?)", (page_id,)).fetchone()[0]),
                "decisions": int(conn.execute("SELECT COUNT(*) FROM moderation_decisions WHERE case_id IN (SELECT case_id FROM moderation_cases WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?))", (page_id,)).fetchone()[0]),
                "appeals": int(conn.execute("SELECT COUNT(*) FROM moderation_appeals WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?)", (page_id,)).fetchone()[0]),
            }

            conn.execute(
                "DELETE FROM moderation_appeals WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?)",
                (page_id,),
            )
            conn.execute(
                "DELETE FROM moderation_decisions WHERE case_id IN (SELECT case_id FROM moderation_cases WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?))",
                (page_id,),
            )
            conn.execute(
                "DELETE FROM moderation_cases WHERE comment_id IN (SELECT comment_id FROM comments WHERE page_id = ?)",
                (page_id,),
            )
            conn.execute("DELETE FROM comments WHERE page_id = ?", (page_id,))
            conn.execute("DELETE FROM page_posts WHERE page_id = ?", (page_id,))
            conn.execute("DELETE FROM page_access_requests WHERE page_id = ?", (page_id,))
            conn.execute("DELETE FROM page_bans WHERE page_id = ?", (page_id,))
            conn.execute("DELETE FROM page_memberships WHERE page_id = ?", (page_id,))
            conn.execute("DELETE FROM pages WHERE page_id = ?", (page_id,))
        return counts

    def process_pending_llm_batch(self, batch_size: int = MAX_LLM_CONCURRENCY) -> int:
        """Check only model-held comments, with at most two provider requests in flight."""
        limit = max(1, min(int(batch_size), MAX_LLM_CONCURRENCY))
        if self.openrouter is None or not self.openrouter.configured:
            with self._lock, self._connect() as conn:
                active_page_filter = self._active_page_filter(conn)
                rows = conn.execute(
                    f"SELECT comment_id FROM comments WHERE llm_status = 'PENDING'{active_page_filter} ORDER BY created_at, comment_id LIMIT ?",
                    (limit,),
                ).fetchall()
                for row in rows:
                    conn.execute(
                        "UPDATE comments SET llm_status = 'FAILED', llm_error_code = 'LLM_NOT_CONFIGURED' WHERE comment_id = ? AND llm_status = 'PENDING'",
                        (row["comment_id"],),
                    )
            return len(rows)

        claimed_rows = []
        with self._lock, self._connect() as conn:
            active_page_filter = self._active_page_filter(conn, "c")
            rows = conn.execute(
                f"""
                SELECT c.comment_id, c.body, c.llm_attempts, COALESCE(p.policy_text, '') AS policy_text
                FROM comments c LEFT JOIN pages p ON p.page_id = c.page_id
                WHERE c.llm_status = 'PENDING' AND c.analysis_status = 'COMPLETED'
                    AND c.content_status = 'HELD'{active_page_filter}
                ORDER BY c.created_at, c.comment_id LIMIT ?
                """,
                (limit,),
            ).fetchall()
            for row in rows:
                claimed = conn.execute(
                    """
                    UPDATE comments
                    SET llm_status = 'PROCESSING', llm_attempts = llm_attempts + 1,
                        llm_error_code = NULL
                    WHERE comment_id = ? AND llm_status = 'PENDING'
                    """,
                    (row["comment_id"],),
                )
                if claimed.rowcount:
                    claimed_rows.append(row)
        if not claimed_rows:
            return 0

        with ThreadPoolExecutor(max_workers=min(limit, len(claimed_rows))) as executor:
            futures: list[tuple[sqlite3.Row, Future[tuple[dict[str, Any] | None, OpenRouterError | None]]]] = [
                (
                    row,
                    executor.submit(
                        self._classify_llm_with_retries,
                        row["comment_id"],
                        row["body"],
                        row["policy_text"],
                        int(row["llm_attempts"]) + 1,
                    ),
                )
                for row in claimed_rows
            ]
            for row, future in futures:
                result, error = future.result()
                self._save_llm_result(comment_id=row["comment_id"], result=result, error=error)

        with self._lock, self._connect() as conn:
            active_page_filter = self._active_page_filter(conn)
            more_pending = conn.execute(
                f"SELECT 1 FROM comments WHERE llm_status = 'PENDING'{active_page_filter} LIMIT 1"
            ).fetchone()
        if more_pending:
            self.llm_work_available.set()
        return len(claimed_rows)

    def _classify_llm_with_retries(
        self, comment_id: str, body: str, policy_text: str, attempts: int
    ) -> tuple[dict[str, Any] | None, OpenRouterError | None]:
        assert self.openrouter is not None
        current_attempt = attempts
        while True:
            try:
                return self.openrouter.classify(body, policy_text), None
            except OpenRouterError as exc:
                if exc.code in LLM_RETRY_ONCE_ERRORS:
                    retry_limit = MAX_LLM_FORMAT_ATTEMPTS
                elif exc.code in LLM_RETRYABLE_ERRORS:
                    retry_limit = MAX_LLM_ATTEMPTS
                else:
                    return None, exc
                if current_attempt >= retry_limit:
                    return None, exc
                threading.Event().wait(min(2 ** (current_attempt - 1), 4))
                with self._lock, self._connect() as conn:
                    updated = conn.execute(
                        "UPDATE comments SET llm_attempts = llm_attempts + 1 WHERE comment_id = ? AND llm_status = 'PROCESSING'",
                        (comment_id,),
                    )
                if not updated.rowcount:
                    return None, OpenRouterError("LLM_INTERRUPTED", "Lượt kiểm tra LLM đã bị gián đoạn.")
                current_attempt += 1
            except Exception:
                return None, OpenRouterError("LLM_INTERNAL_ERROR", "Lượt kiểm tra LLM gặp lỗi nội bộ.")

    def _save_llm_result(
        self,
        *,
        comment_id: str,
        result: dict[str, Any] | None,
        error: OpenRouterError | None,
    ) -> None:
        with self._lock, self._connect() as conn:
            if result is not None:
                raw_labels = result.get("labels", {})
                labels = {label: bool(raw_labels.get(label, False)) for label in LLM_LABEL_ORDER}
                conn.execute(
                    """
                    UPDATE comments
                    SET llm_status = 'COMPLETED', llm_labels_json = ?, llm_reason = ?,
                        llm_evidence_json = ?, llm_policy_references_json = ?,
                        llm_moderator_checks_json = ?, llm_uncertainty = NULL,
                        llm_cost_usd = ?, llm_error_code = NULL,
                        llm_generation_id = ?, llm_provider = ?, llm_model = ?,
                        llm_finish_reason = ?, llm_prompt_tokens = ?, llm_completion_tokens = ?
                    WHERE comment_id = ? AND llm_status = 'PROCESSING'
                    """,
                    (
                        json.dumps(labels),
                        str(result.get("reason", ""))[:800],
                        json.dumps(result.get("evidence", []), ensure_ascii=False),
                        json.dumps(result.get("policy_references", []), ensure_ascii=False),
                        json.dumps(result.get("moderator_checks", []), ensure_ascii=False),
                        result.get("cost_usd"),
                        result.get("generation_id"),
                        result.get("provider"),
                        result.get("model"),
                        result.get("finish_reason"),
                        result.get("prompt_tokens"),
                        result.get("completion_tokens"),
                        comment_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE comments
                    SET llm_status = 'FAILED', llm_error_code = ?,
                        llm_generation_id = ?, llm_provider = ?, llm_model = ?,
                        llm_finish_reason = ?, llm_prompt_tokens = ?, llm_completion_tokens = ?
                    WHERE comment_id = ? AND llm_status = 'PROCESSING'
                    """,
                    (
                        error.code if error else "LLM_INTERNAL_ERROR",
                        error.generation_id if error else None,
                        error.provider if error else None,
                        error.model if error else None,
                        error.finish_reason if error else None,
                        error.prompt_tokens if error else None,
                        error.completion_tokens if error else None,
                        comment_id,
                    ),
                )

    def requeue_processing_llm(self) -> None:
        """Recover interrupted LLM calls without allowing endless retry loops."""
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                UPDATE comments
                SET llm_status = CASE WHEN llm_attempts >= ? THEN 'FAILED' ELSE 'PENDING' END,
                    llm_error_code = CASE WHEN llm_attempts >= ? THEN 'LLM_INTERRUPTED' ELSE llm_error_code END
                WHERE llm_status = 'PROCESSING'
                """,
                (MAX_LLM_ATTEMPTS, MAX_LLM_ATTEMPTS),
            )
            pending = conn.execute("SELECT 1 FROM comments WHERE llm_status = 'PENDING' LIMIT 1").fetchone()
        if pending:
            self.llm_work_available.set()

    def retry_failed_llm(self, comment_id: str) -> tuple[int, dict[str, Any]]:
        """Retry a failed LLM job or upgrade a completed legacy explanation."""
        if self.openrouter is None or not self.openrouter.configured:
            return 503, {
                "code": "LLM_NOT_CONFIGURED",
                "message": "Chưa cấu hình OpenRouter. Hãy cấu hình rồi khởi động lại backend trước khi chạy lại.",
            }

        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT c.llm_status, c.llm_evidence_json, c.llm_moderator_checks_json,
                       c.analysis_status, c.content_status,
                       c.flagged_labels_json, mc.decision
                FROM comments c
                LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                WHERE c.comment_id = ?
                """,
                (comment_id,),
            ).fetchone()
            if row is None:
                return 404, {"code": "COMMENT_NOT_FOUND", "message": "Không tìm thấy bình luận này."}
            is_legacy_result = (
                row["llm_status"] == "COMPLETED"
                and (row["llm_evidence_json"] is None or row["llm_moderator_checks_json"] is None)
            )
            if row["llm_status"] != "FAILED" and not is_legacy_result:
                return 409, {
                    "code": "LLM_RETRY_NOT_ALLOWED",
                    "message": "Chỉ có thể chạy lại lượt LLM bị lỗi hoặc chưa có giải thích theo định dạng mới.",
                }
            if row["analysis_status"] != "COMPLETED" or row["content_status"] != "HELD" or row["decision"]:
                return 409, {
                    "code": "LLM_RETRY_NOT_ALLOWED",
                    "message": "Comment đã được quyết định hoặc không còn chờ kiểm duyệt nên không thể chạy lại LLM.",
                }
            try:
                flagged_labels = json.loads(row["flagged_labels_json"])
            except (TypeError, json.JSONDecodeError):
                flagged_labels = []
            if not flagged_labels:
                return 409, {
                    "code": "LLM_RETRY_NOT_ALLOWED",
                    "message": "Model không gắn nhãn cho comment này nên không có lượt LLM để chạy lại.",
                }

            updated = conn.execute(
                """
                UPDATE comments
                SET llm_status = 'PENDING', llm_attempts = 0,
                    llm_labels_json = NULL, llm_reason = NULL, llm_evidence_json = NULL,
                    llm_policy_references_json = NULL,
                    llm_moderator_checks_json = NULL, llm_uncertainty = NULL, llm_cost_usd = NULL,
                    llm_error_code = NULL, llm_generation_id = NULL, llm_provider = NULL,
                    llm_model = NULL, llm_finish_reason = NULL,
                    llm_prompt_tokens = NULL, llm_completion_tokens = NULL
                WHERE comment_id = ? AND (
                    llm_status = 'FAILED'
                    OR (llm_status = 'COMPLETED' AND (llm_evidence_json IS NULL OR llm_moderator_checks_json IS NULL OR llm_policy_references_json IS NULL))
                )
                """,
                (comment_id,),
            )
            if not updated.rowcount:
                return 409, {
                    "code": "LLM_RETRY_NOT_ALLOWED",
                    "message": "Trạng thái comment vừa thay đổi. Hãy làm mới danh sách rồi thử lại.",
                }

        self.llm_work_available.set()
        return 202, {
            "comment_id": comment_id,
            "llm_status": "PENDING",
            "message": "Đã đưa comment vào hàng chờ để chạy lại LLM.",
        }

    def _save_analysis_result(
        self,
        *,
        comment_id: str,
        source: str,
        video_id: str,
        outcome: AnalysisOutcome,
    ) -> None:
        now = _utc_now()
        should_queue_llm = (
            outcome.analysis_status == "COMPLETED"
            and outcome.content_status == "HELD"
            and bool(outcome.flagged_labels)
        )
        llm_status = "NOT_REQUESTED"
        llm_error_code = None
        if should_queue_llm:
            if self.openrouter is not None and self.openrouter.configured:
                llm_status = "PENDING"
            else:
                llm_status = "FAILED"
                llm_error_code = "LLM_NOT_CONFIGURED"

        with self._lock, self._connect() as conn:
            updated = conn.execute(
                """
                UPDATE comments
                SET content_status = ?, analysis_status = ?, routing_reason = ?,
                    release_id = ?, score_source = ?, scores_json = ?, flagged_labels_json = ?,
                    llm_status = ?, llm_error_code = ?
                WHERE comment_id = ? AND analysis_status = 'PROCESSING'
                """,
                (
                    outcome.content_status,
                    outcome.analysis_status,
                    outcome.reason,
                    outcome.release_id,
                    outcome.score_source,
                    json.dumps(outcome.scores),
                    json.dumps(outcome.flagged_labels),
                    llm_status,
                    llm_error_code,
                    comment_id,
                ),
            )
            if updated.rowcount == 0:
                return
            if should_queue_llm and llm_status == "PENDING":
                self.llm_work_available.set()
            if outcome.content_status not in ("HELD", "PENDING"):
                return

            existing_case = conn.execute(
                "SELECT 1 FROM moderation_cases WHERE comment_id = ?", (comment_id,)
            ).fetchone()
            if existing_case:
                return
            case_id = f"YT-{uuid.uuid4().hex}"
            context_msg = (
                f"Nguồn: {source} (ID video: {video_id}). "
                f"Model: {outcome.release_id} ({outcome.score_source}). "
                "LLM chỉ đưa ý kiến tham khảo; moderator quyết định cuối cùng."
            )
            conn.execute(
                """
                INSERT INTO moderation_cases (
                    case_id, comment_id, priority, review_status, ui_status,
                    reason, context, decision, row_version, updated_at
                ) VALUES (?, ?, ?, 'OPEN', 'needs-review', ?, ?, NULL, 1, ?)
                """,
                (
                    case_id,
                    comment_id,
                    outcome.priority,
                    outcome.reason,
                    context_msg,
                    now,
                ),
            )

    def get_pipeline_stats(self) -> dict[str, int]:
        with self._lock, self._connect() as conn:
            active_page_filter = self._active_page_filter(conn)
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_comments,
                    SUM(CASE WHEN analysis_status = 'PROCESSING' THEN 1 ELSE 0 END) AS processing_analysis,
                    SUM(CASE WHEN analysis_status IN ('COMPLETED', 'FAILED') THEN 1 ELSE 0 END) AS analyzed_comments,
                    SUM(CASE WHEN content_status = 'PUBLISHED' THEN 1 ELSE 0 END) AS published_comments,
                    SUM(CASE WHEN content_status = 'HELD' THEN 1 ELSE 0 END) AS held_comments,
                    SUM(CASE WHEN content_status = 'PENDING' THEN 1 ELSE 0 END) AS pending_moderation,
                    SUM(CASE WHEN llm_status = 'PROCESSING' THEN 1 ELSE 0 END) AS processing_llm
                FROM comments
                """
            ).fetchone()
            pending_analysis_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM comments WHERE analysis_status = 'PENDING'{active_page_filter}"
            ).fetchone()
            pending_llm_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM comments WHERE llm_status = 'PENDING'{active_page_filter}"
            ).fetchone()
            case_row = conn.execute(
                "SELECT COUNT(*) AS total_cases FROM moderation_cases"
            ).fetchone()
        stats = {
            key: int(row[key] or 0)
            for key in (
                "total_comments",
                "processing_analysis",
                "analyzed_comments",
                "published_comments",
                "held_comments",
                "pending_moderation",
                "processing_llm",
            )
        }
        stats["pending_analysis"] = int(pending_analysis_row["cnt"] if pending_analysis_row else 0)
        stats["pending_llm"] = int(pending_llm_row["cnt"] if pending_llm_row else 0)
        stats["total_cases"] = int(case_row["total_cases"] or 0)
        return stats

    def count_comments(self, page_id: str | None = None) -> int:
        with self._lock, self._connect() as conn:
            if page_id:
                row = conn.execute("SELECT COUNT(*) AS cnt FROM comments WHERE page_id = ?", (page_id,)).fetchone()
            else:
                row = conn.execute("SELECT COUNT(*) AS cnt FROM comments").fetchone()
        return int(row["cnt"] or 0)

    def list_pipeline_comments(
        self, limit: int = 200, order: str = "newest", page_ids: list[str] | None = None
    ) -> tuple[list[dict[str, Any]], int]:
        order_by = {
            "newest": "c.created_at DESC, c.comment_id DESC",
            "oldest": "c.created_at ASC, c.comment_id ASC",
        }.get(order)
        if order_by is None:
            raise ValueError(f"Thứ tự sắp xếp không hợp lệ: {order}")

        safe_limit = max(1, min(int(limit), 500))
        page_clause = ""
        params: tuple[Any, ...] = ()
        if page_ids is not None:
            if not page_ids:
                return [], 0
            page_clause = f"WHERE c.page_id IN ({','.join('?' for _ in page_ids)})"
            params = tuple(page_ids)
        with self._lock, self._connect() as conn:
            total_row = conn.execute(f"SELECT COUNT(*) AS cnt FROM comments c {page_clause}", params).fetchone()
            rows = conn.execute(
                f"""
                SELECT
                    c.comment_id, c.page_id, c.post_id, c.video_id, c.source, c.author, c.initials,
                    c.published_time, c.body, c.created_at,
                    c.content_status, c.analysis_status, c.routing_reason,
                    c.release_id, c.score_source, c.scores_json, c.flagged_labels_json,
                    c.llm_status, c.llm_labels_json, c.llm_reason, c.llm_evidence_json,
                    c.llm_policy_references_json,
                    c.llm_moderator_checks_json,
                    c.llm_cost_usd,
                    c.llm_error_code, c.llm_attempts, c.llm_generation_id, c.llm_provider,
                    c.llm_model, c.llm_finish_reason, c.llm_prompt_tokens, c.llm_completion_tokens,
                    mc.case_id, mc.priority, mc.review_status, mc.ui_status,
                    mc.decision, mc.reason AS moderator_reason, mc.updated_at AS case_updated_at,
                    pp.title AS post_title
                FROM comments c
                LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                LEFT JOIN page_posts pp ON pp.post_id = c.post_id
                {page_clause}
                ORDER BY {order_by}
                LIMIT ?
                """,
                (*params, safe_limit),
            ).fetchall()

        items = [
            {
                "comment_id": row["comment_id"],
                "page_id": row["page_id"],
                "post_id": row["post_id"],
                "post_title": row["post_title"],
                "video_id": row["video_id"],
                "source": row["source"],
                "author": row["author"],
                "initials": row["initials"],
                "published_time": row["published_time"],
                "body": row["body"],
                "created_at": row["created_at"],
                "content_status": row["content_status"],
                "analysis_status": row["analysis_status"],
                "routing_reason": row["routing_reason"],
                "release_id": row["release_id"],
                "score_source": row["score_source"],
                "scores": json.loads(row["scores_json"]),
                "flagged_labels": json.loads(row["flagged_labels_json"]),
                "llm_status": row["llm_status"],
                "llm_labels": json.loads(row["llm_labels_json"]) if row["llm_labels_json"] else None,
                "llm_reason": row["llm_reason"],
                "llm_evidence": json.loads(row["llm_evidence_json"]) if row["llm_evidence_json"] else None,
                "llm_policy_references": json.loads(row["llm_policy_references_json"]) if row["llm_policy_references_json"] else None,
                "llm_moderator_checks": json.loads(row["llm_moderator_checks_json"]) if row["llm_moderator_checks_json"] else None,
                "llm_cost_usd": row["llm_cost_usd"],
                "llm_error_code": row["llm_error_code"],
                "llm_attempts": row["llm_attempts"],
                "llm_generation_id": row["llm_generation_id"],
                "llm_provider": row["llm_provider"],
                "llm_model": row["llm_model"],
                "llm_finish_reason": row["llm_finish_reason"],
                "llm_prompt_tokens": row["llm_prompt_tokens"],
                "llm_completion_tokens": row["llm_completion_tokens"],
                "case_id": row["case_id"],
                "priority": row["priority"],
                "review_status": row["review_status"],
                "review_ui_status": row["ui_status"],
                "decision": row["decision"],
                "moderator_reason": row["moderator_reason"],
                "case_updated_at": row["case_updated_at"],
            }
            for row in rows
        ]
        return items, int(total_row["cnt"] or 0)

    def list_author_comments(self, user_id: str) -> list[dict[str, Any]]:
        """Return only comments linked to this author account, with current pipeline status."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    c.comment_id, c.page_id, c.post_id, c.video_id, c.source, c.author, c.body, c.created_at,
                    c.content_status, c.analysis_status, c.routing_reason,
                    c.score_source, c.release_id, c.flagged_labels_json,
                    c.llm_status, c.llm_labels_json, c.llm_reason,
                    c.llm_evidence_json, c.llm_error_code,
                    c.llm_policy_references_json,
                    mc.review_status, mc.decision, mc.decision_explanation, mc.reason AS moderator_reason,
                    mc.updated_at AS reviewed_at,
                    pp.title AS post_title, pp.body AS post_body,
                    (SELECT a.appeal_id FROM moderation_appeals a WHERE a.comment_id = c.comment_id ORDER BY a.created_at DESC LIMIT 1) AS appeal_id,
                    (SELECT a.status FROM moderation_appeals a WHERE a.comment_id = c.comment_id ORDER BY a.created_at DESC LIMIT 1) AS appeal_status,
                    (SELECT a.outcome FROM moderation_appeals a WHERE a.comment_id = c.comment_id ORDER BY a.created_at DESC LIMIT 1) AS appeal_outcome,
                    (SELECT a.explanation FROM moderation_appeals a WHERE a.comment_id = c.comment_id ORDER BY a.created_at DESC LIMIT 1) AS appeal_explanation
                FROM comments c
                LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                LEFT JOIN page_posts pp ON pp.post_id = c.post_id
                WHERE c.author_user_id = ?
                ORDER BY c.created_at DESC
                """,
                (user_id,),
            ).fetchall()

        items: list[dict[str, Any]] = []
        for row in rows:
            is_decided = row["review_status"] == "RESOLVED" or row["content_status"] in {"PUBLISHED", "HIDDEN"}
            if is_decided:
                if row["decision"] in {"Hidden", "HIDE"} or row["content_status"] == "HIDDEN":
                    status_key, status_label = "HIDDEN", "Đã ẩn"
                else:
                    status_key, status_label = "PUBLISHED", "Đã đăng"
                bucket = "processed"
            elif row["analysis_status"] == "PENDING":
                status_key, status_label, bucket = "WAITING_MODEL", "Đang chờ model", "pending"
            elif row["analysis_status"] == "PROCESSING":
                status_key, status_label, bucket = "MODEL_PROCESSING", "Model đang kiểm tra", "pending"
            elif row["analysis_status"] == "FAILED":
                status_key, status_label, bucket = "MODEL_FAILED", "Cần moderator xem xét", "pending"
            elif row["content_status"] == "HELD":
                if row["llm_status"] in {"PENDING", "PROCESSING"}:
                    status_key = "LLM_PROCESSING" if row["llm_status"] == "PROCESSING" else "WAITING_LLM"
                    status_label = "LLM đang kiểm tra" if row["llm_status"] == "PROCESSING" else "Đang chờ LLM"
                else:
                    status_key, status_label = "WAITING_MODERATOR", "Đang chờ moderator"
                bucket = "pending"
            else:
                status_key, status_label, bucket = "WAITING_MODEL", "Đang chờ xử lý", "pending"

            items.append(
                {
                    "comment_id": row["comment_id"],
                    "page_id": row["page_id"],
                    "post_id": row["post_id"],
                    "post_title": row["post_title"],
                    "post_body": row["post_body"],
                    "video_id": row["video_id"],
                    "source": row["source"],
                    "author": row["author"],
                    "body": row["body"],
                    "created_at": row["created_at"],
                    "content_status": row["content_status"],
                    "analysis_status": row["analysis_status"],
                    "routing_reason": row["routing_reason"],
                    "score_source": row["score_source"],
                    "release_id": row["release_id"],
                    "model_labels": json.loads(row["flagged_labels_json"]),
                    "llm_status": row["llm_status"],
                    "llm_labels": json.loads(row["llm_labels_json"]) if row["llm_labels_json"] else None,
                    "llm_reason": row["llm_reason"],
                    "llm_evidence": json.loads(row["llm_evidence_json"]) if row["llm_evidence_json"] else None,
                    "llm_policy_references": json.loads(row["llm_policy_references_json"]) if row["llm_policy_references_json"] else None,
                    "llm_error_code": row["llm_error_code"],
                    "moderator_decision": row["decision"],
                    "moderator_reason": row["moderator_reason"],
                    "decision_explanation": row["decision_explanation"],
                    "reviewed_at": row["reviewed_at"],
                    "appeal_id": row["appeal_id"],
                    "appeal_status": row["appeal_status"],
                    "appeal_outcome": row["appeal_outcome"],
                    "appeal_explanation": row["appeal_explanation"],
                    "status_key": status_key,
                    "status_label": status_label,
                    "bucket": bucket,
                }
            )
        return items

    def list_page_posts(self, page_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    p.post_id, p.page_id, p.author_id, p.author_name, p.title, p.body, p.created_at,
                    (
                        SELECT COUNT(*)
                        FROM comments c
                        WHERE c.post_id = p.post_id
                          AND c.content_status = 'PUBLISHED'
                    ) AS comment_count
                FROM page_posts p
                WHERE p.page_id = ?
                ORDER BY p.created_at DESC, p.post_id DESC
                LIMIT 100
                """,
                (page_id,),
            ).fetchall()
        return [
            {
                "post_id": row["post_id"],
                "page_id": row["page_id"],
                "author_id": row["author_id"],
                "author_name": row["author_name"],
                "title": row["title"] or "",
                "body": row["body"],
                "created_at": row["created_at"],
                "comment_count": int(row["comment_count"] or 0),
            }
            for row in rows
        ]

    def get_page_post(self, page_id: str, post_id: str) -> dict[str, Any] | None:
        clean_post_id = (post_id or "").strip()
        if not clean_post_id:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT post_id, page_id, author_id, author_name, title, body, created_at
                FROM page_posts
                WHERE page_id = ? AND post_id = ?
                """,
                (page_id, clean_post_id),
            ).fetchone()
        if row is None:
            return None
        return {
            "post_id": row["post_id"],
            "page_id": row["page_id"],
            "author_id": row["author_id"],
            "author_name": row["author_name"],
            "title": row["title"] or "",
            "body": row["body"],
            "created_at": row["created_at"],
        }

    def create_page_post(
        self, page_id: str, author_id: str, author_name: str, body: str, title: str = ""
    ) -> dict[str, Any]:
        post = {
            "post_id": f"post-{uuid.uuid4().hex}",
            "page_id": page_id,
            "author_id": author_id,
            "author_name": author_name,
            "title": (title or "").strip(),
            "body": body.strip(),
            "created_at": _utc_now(),
            "comment_count": 0,
        }
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            page = conn.execute("SELECT archived_at FROM pages WHERE page_id = ?", (page_id,)).fetchone()
            if page is None:
                raise ValueError("Không tìm thấy Page.")
            if page["archived_at"] is not None:
                raise ValueError("Page đã lưu trữ, hiện không nhận bài viết mới.")
            conn.execute(
                "INSERT INTO page_posts (post_id, page_id, author_id, author_name, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (post["post_id"], page_id, author_id, author_name, post["title"], post["body"], post["created_at"]),
            )
        return post

    def list_author_page_comments(
        self, page_id: str, limit: int | None = 100, post_id: str | None = None
    ) -> list[dict[str, Any]]:
        """Return visible comments for an Author's accessible Page (or specific Post) feed."""
        safe_limit = max(1, min(int(limit), 1000)) if limit is not None else -1
        clean_post_id = (post_id or "").strip() or None
        with self._lock, self._connect() as conn:
            if clean_post_id is not None:
                rows = conn.execute(
                    """
                    SELECT comment_id, post_id, author, initials, body, source, created_at, published_time
                    FROM comments
                    WHERE page_id = ? AND post_id = ?
                      AND content_status = 'PUBLISHED'
                    ORDER BY created_at DESC, comment_id DESC
                    LIMIT ?
                    """,
                    (page_id, clean_post_id, safe_limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT comment_id, post_id, author, initials, body, source, created_at, published_time
                    FROM comments
                    WHERE page_id = ? AND content_status = 'PUBLISHED'
                    ORDER BY created_at DESC, comment_id DESC
                    LIMIT ?
                    """,
                    (page_id, safe_limit),
                ).fetchall()
        return [
            {
                "comment_id": row["comment_id"],
                "post_id": row["post_id"],
                "author": row["author"],
                "initials": row["initials"],
                "body": row["body"],
                "source": row["source"],
                "created_at": row["created_at"],
                "published_time": row["published_time"],
            }
            for row in rows
        ]

    def create_appeal(self, *, comment_id: str, author_user_id: str, reason: str) -> tuple[int, dict[str, Any]]:
        clean_reason = (reason or "").strip()
        if not clean_reason:
            return 422, {"code": "MISSING_APPEAL_REASON", "message": "Hãy giải thích ngắn gọn lý do kháng nghị."}
        if len(clean_reason) > 2000:
            return 422, {"code": "APPEAL_REASON_TOO_LONG", "message": "Lý do kháng nghị tối đa 2.000 ký tự."}
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            comment = conn.execute(
                """
                SELECT c.page_id, c.author_user_id, c.content_status, mc.case_id, mc.review_status, mc.decision
                FROM comments c LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                WHERE c.comment_id = ?
                """, (comment_id,)
            ).fetchone()
            if comment is None:
                return 404, {"code": "COMMENT_NOT_FOUND", "message": "Không tìm thấy bình luận này."}
            pages_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'"
            ).fetchone()
            if pages_table is not None:
                page = conn.execute(
                    "SELECT archived_at FROM pages WHERE page_id = ?",
                    (comment["page_id"],),
                ).fetchone()
                if page is not None and page["archived_at"] is not None:
                    return 409, {"code": "PAGE_ARCHIVED", "message": "Page đã lưu trữ, hiện không nhận kháng nghị mới."}
            bans_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'page_bans'"
            ).fetchone()
            if bans_table is not None:
                banned = conn.execute(
                    "SELECT 1 FROM page_bans WHERE page_id = ? AND user_id = ? LIMIT 1",
                    (comment["page_id"], author_user_id),
                ).fetchone()
                if banned is not None:
                    return 403, {"code": "PAGE_BANNED", "message": "Bạn đã bị chặn khỏi Page này nên không thể gửi kháng nghị."}
            if comment["author_user_id"] != author_user_id:
                return 403, {"code": "NOT_COMMENT_AUTHOR", "message": "Chỉ tác giả của bình luận mới được gửi kháng nghị."}
            if not comment["case_id"] or comment["review_status"] != "RESOLVED":
                return 409, {"code": "NO_FINAL_DECISION", "message": "Bình luận chưa có quyết định cuối cùng để kháng nghị."}
            if comment["content_status"] != "HIDDEN" and comment["decision"] not in {"Hidden", "HIDE"}:
                return 409, {"code": "COMMENT_NOT_HIDDEN", "message": "Chỉ có thể kháng nghị bình luận đã bị ẩn."}
            existing_appeal = conn.execute(
                "SELECT 1 FROM moderation_appeals WHERE comment_id = ? LIMIT 1",
                (comment_id,),
            ).fetchone()
            if existing_appeal is not None:
                return 409, {"code": "APPEAL_ALREADY_SUBMITTED", "message": "Mỗi bình luận chỉ được kháng nghị một lần."}
            decision = conn.execute(
                "SELECT decision_id, actor_id, action FROM moderation_decisions WHERE case_id = ? ORDER BY created_at DESC LIMIT 1",
                (comment["case_id"],),
            ).fetchone()
            if decision is None:
                return 409, {"code": "DECISION_NOT_FOUND", "message": "Không tìm thấy lịch sử quyết định để kháng nghị."}
            appeal_id = f"appeal-{uuid.uuid4().hex[:12]}"
            try:
                conn.execute(
                    """
                    INSERT INTO moderation_appeals (
                        appeal_id, decision_id, case_id, comment_id, author_user_id, original_actor_id,
                        reason, status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_ASSIGNMENT', ?, ?)
                    """,
                    (appeal_id, decision["decision_id"], comment["case_id"], comment_id, author_user_id,
                     decision["actor_id"], clean_reason, now, now),
                )
            except sqlite3.IntegrityError:
                return 409, {"code": "APPEAL_ALREADY_SUBMITTED", "message": "Mỗi bình luận chỉ được kháng nghị một lần."}
        return 201, {
            "appeal_id": appeal_id,
            "status": "PENDING_ASSIGNMENT",
            "message": "Đã gửi kháng nghị. Admin sẽ phân công một Moderator khác xem lại.",
        }

    def list_page_appeals(self, page_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT a.appeal_id, a.case_id, a.comment_id, a.author_user_id, a.original_actor_id,
                       a.reason AS appeal_reason, a.status, a.assigned_to, a.outcome, a.explanation,
                       a.created_at, c.page_id, c.video_id, c.author AS comment_author, c.body,
                       mc.decision AS original_decision, original.explanation AS original_explanation,
                       reviewer.display_name AS assigned_name
                FROM moderation_appeals a JOIN comments c ON c.comment_id = a.comment_id
                JOIN moderation_cases mc ON mc.case_id = a.case_id
                JOIN moderation_decisions original ON original.decision_id = a.decision_id
                LEFT JOIN auth_users reviewer ON reviewer.user_id = a.assigned_to
                WHERE c.page_id = ? AND a.status != 'RESOLVED'
                ORDER BY a.created_at
                """, (page_id,)
            ).fetchall()
        return [dict(row) for row in rows]

    def assign_appeal(self, *, page_id: str, appeal_id: str, moderator_id: str) -> tuple[int, dict[str, Any]]:
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                """
                SELECT a.* FROM moderation_appeals a JOIN comments c ON c.comment_id = a.comment_id
                WHERE a.appeal_id = ? AND c.page_id = ? AND a.status = 'PENDING_ASSIGNMENT'
                """, (appeal_id, page_id)
            ).fetchone()
            if row is None:
                return 404, {"code": "APPEAL_NOT_FOUND", "message": "Kháng nghị không còn chờ phân công."}
            if not conn.execute(
                """SELECT 1 FROM page_memberships m JOIN pages p ON p.page_id = m.page_id
                   WHERE m.page_id = ? AND m.user_id = ? AND m.role = 'moderator' AND m.status = 'active'
                   AND p.archived_at IS NULL""", (page_id, moderator_id),
            ).fetchone():
                return 422, {"code": "MODERATOR_NOT_ASSIGNED", "message": "Chỉ phân công cho Moderator đang hoạt động trên Page này."}
            if moderator_id in {str(row["author_user_id"]), str(row["original_actor_id"])}:
                return 422, {"code": "APPEAL_REVIEWER_NOT_INDEPENDENT", "message": "Người xem lại phải khác tác giả comment và moderator đã quyết định ban đầu."}
            conn.execute(
                "UPDATE moderation_appeals SET status = 'ASSIGNED', assigned_to = ?, updated_at = ? WHERE appeal_id = ? AND status = 'PENDING_ASSIGNMENT'",
                (moderator_id, _utc_now(), appeal_id),
            )
        return 200, {"appeal_id": appeal_id, "status": "ASSIGNED", "assigned_to": moderator_id}

    def list_assigned_appeals(self, *, page_id: str, moderator_id: str) -> list[dict[str, Any]]:
        """List all unresolved appeals on one Page visible to its Moderators."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT a.appeal_id, a.case_id, a.comment_id, a.reason AS appeal_reason, a.created_at,
                       a.status, a.author_user_id, c.video_id, c.author AS comment_author, c.body,
                       original.action AS original_decision,
                       original.explanation AS original_explanation
                FROM moderation_appeals a JOIN comments c ON c.comment_id = a.comment_id
                JOIN moderation_cases mc ON mc.case_id = a.case_id
                JOIN moderation_decisions original ON original.decision_id = a.decision_id
                WHERE c.page_id = ? AND a.status IN ('PENDING_ASSIGNMENT', 'ASSIGNED')
                  AND a.author_user_id != ?
                ORDER BY a.created_at DESC
                """, (page_id, moderator_id)
            ).fetchall()
        return [dict(row) for row in rows]

    def resolve_appeal(self, *, appeal_id: str, actor_id: str, action: str, explanation: str) -> tuple[int, dict[str, Any]]:
        action_map = {"APPROVE": ("Approved", "PUBLISHED"), "HIDE": ("Hidden", "HIDDEN")}
        if action not in action_map:
            return 422, {"code": "INVALID_APPEAL_ACTION", "message": "Chọn Khôi phục (APPROVE) hoặc Giữ ẩn (HIDE) khi xử lý kháng nghị."}
        clean_explanation = (explanation or "").strip()
        if not clean_explanation:
            return 422, {"code": "MISSING_EXPLANATION", "message": "Hãy ghi lý do cho quyết định xử lý kháng nghị."}
        if len(clean_explanation) > 2000:
            return 422, {"code": "EXPLANATION_TOO_LONG", "message": "Giải thích tối đa 2.000 ký tự."}
        now = _utc_now()
        decision, visibility = action_map[action]
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            appeal = conn.execute(
                """
                SELECT a.*, c.page_id
                FROM moderation_appeals a
                JOIN comments c ON c.comment_id = a.comment_id
                WHERE a.appeal_id = ?
                """,
                (appeal_id,),
            ).fetchone()
            if appeal is None:
                return 404, {"code": "APPEAL_NOT_FOUND", "message": "Không tìm thấy kháng nghị này."}
            pages_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'"
            ).fetchone()
            if pages_table is not None:
                page = conn.execute(
                    "SELECT archived_at FROM pages WHERE page_id = ?",
                    (appeal["page_id"],),
                ).fetchone()
                if page is not None and page["archived_at"] is not None:
                    return 409, {"code": "PAGE_ARCHIVED", "message": "Page đã lưu trữ, cần khôi phục trước khi xử lý kháng nghị."}
            if appeal["status"] == "RESOLVED":
                return 409, {"code": "APPEAL_ALREADY_RESOLVED", "message": "Kháng nghị này đã được một Moderator khác xử lý."}
            if actor_id == str(appeal["author_user_id"]):
                return 403, {"code": "SELF_REVIEW_FORBIDDEN", "message": "Bạn không thể tự xử lý kháng nghị cho bình luận của chính mình."}
            if appeal["status"] != "ASSIGNED" or appeal["assigned_to"] != actor_id or appeal["original_actor_id"] == actor_id:
                return 403, {"code": "APPEAL_REVIEWER_REQUIRED", "message": "Chỉ Moderator độc lập được Admin phân công mới có thể xử lý kháng nghị."}
            case = conn.execute("SELECT row_version FROM moderation_cases WHERE case_id = ?", (appeal["case_id"],)).fetchone()
            if case is None:
                return 404, {"code": "CASE_NOT_FOUND", "message": "Không tìm thấy case gốc."}
            new_version = int(case["row_version"]) + 1
            updated = conn.execute(
                """
                UPDATE moderation_appeals
                SET status = 'RESOLVED', assigned_to = ?, outcome = ?, explanation = ?, updated_at = ?
                WHERE appeal_id = ? AND status != 'RESOLVED'
                """,
                (actor_id, decision, clean_explanation, now, appeal_id),
            )
            if not updated.rowcount:
                return 409, {"code": "APPEAL_ALREADY_RESOLVED", "message": "Kháng nghị này đã được một Moderator khác xử lý."}
            conn.execute(
                "UPDATE moderation_cases SET decision = ?, review_status = 'RESOLVED', ui_status = 'decided', reason = 'Appeal review', decision_explanation = ?, row_version = ?, updated_at = ? WHERE case_id = ?",
                (decision, clean_explanation, new_version, now, appeal["case_id"]),
            )
            conn.execute(
                "UPDATE comments SET content_status = ?, content_version = content_version + 1 WHERE comment_id = ?",
                (visibility, appeal["comment_id"]),
            )
            conn.execute(
                "INSERT INTO moderation_decisions (decision_id, case_id, action, reason, explanation, actor_id, appeal_id, created_at) VALUES (?, ?, ?, 'Appeal review', ?, ?, ?, ?)",
                (f"dec-{uuid.uuid4().hex[:10]}", appeal["case_id"], decision, clean_explanation, actor_id, appeal_id, now),
            )
        return 200, {"appeal_id": appeal_id, "outcome": decision, "content_status": visibility, "row_version": new_version}

    def clear_all_comment_data(self) -> tuple[bool, dict[str, int]]:
        """Clear local test records only when model and LLM workers are idle."""
        with self._lock, self._connect() as conn:
            processing_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM comments WHERE analysis_status = 'PROCESSING' OR llm_status = 'PROCESSING'"
            ).fetchone()
            processing_count = int(processing_row["cnt"] or 0)
            if processing_count:
                return False, {"processing": processing_count}

            counts = {
                "comments": int(conn.execute("SELECT COUNT(*) FROM comments").fetchone()[0]),
                "cases": int(conn.execute("SELECT COUNT(*) FROM moderation_cases").fetchone()[0]),
                "decisions": int(conn.execute("SELECT COUNT(*) FROM moderation_decisions").fetchone()[0]),
                "appeals": int(conn.execute("SELECT COUNT(*) FROM moderation_appeals").fetchone()[0]),
            }
            conn.execute("DELETE FROM moderation_appeals")
            conn.execute("DELETE FROM moderation_decisions")
            conn.execute("DELETE FROM moderation_cases")
            conn.execute("DELETE FROM comments")
        return True, counts

    def count_open_cases_by_page(self, page_ids: list[str]) -> dict[str, int]:
        """Count moderation cases or unresolved appeals still awaiting a human decision."""
        if not page_ids:
            return {}
        placeholders = ",".join("?" for _ in page_ids)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT c.page_id, COUNT(*) AS open_cases
                FROM moderation_cases mc
                JOIN comments c ON c.comment_id = mc.comment_id
                WHERE (
                    mc.ui_status = 'needs-review'
                    OR EXISTS (
                        SELECT 1 FROM moderation_appeals ma
                        WHERE ma.comment_id = c.comment_id AND ma.status != 'RESOLVED'
                    )
                )
                  AND c.page_id IN ({placeholders})
                GROUP BY c.page_id
                """,
                tuple(page_ids),
            ).fetchall()
        return {str(row["page_id"]): int(row["open_cases"]) for row in rows}

    def list_queue_cases(self, order: str = "priority", page_ids: list[str] | None = None) -> list[dict[str, Any]]:
        order_by = {
            "priority": """
                CASE
                    WHEN mc.ui_status = 'needs-review' OR (ma.appeal_id IS NOT NULL AND ma.status != 'RESOLVED') THEN 0
                    ELSE 1
                END,
                CASE WHEN ma.appeal_id IS NOT NULL AND ma.status != 'RESOLVED' THEN 0 ELSE 1 END,
                CASE WHEN mc.priority = 'High' THEN 0 ELSE 1 END,
                c.created_at DESC
            """,
            "oldest": """
                c.created_at ASC,
                CASE WHEN mc.priority = 'High' THEN 0 ELSE 1 END
            """,
            "newest": """
                c.created_at DESC,
                CASE WHEN mc.priority = 'High' THEN 0 ELSE 1 END
            """,
        }.get(order)
        if order_by is None:
            raise ValueError(f"Thứ tự sắp xếp không hợp lệ: {order}")

        page_clause = ""
        params: tuple[Any, ...] = ()
        if page_ids is not None:
            if not page_ids:
                return []
            page_clause = f"WHERE c.page_id IN ({','.join('?' for _ in page_ids)})"
            params = tuple(page_ids)
        with self._lock, self._connect() as conn:
            has_auth_users = (
                conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'auth_users'").fetchone()
                is not None
            )
            reviewer_select = (
                "appeal_reviewer.display_name AS appeal_reviewer_name"
                if has_auth_users
                else "NULL AS appeal_reviewer_name"
            )
            reviewer_join = (
                "LEFT JOIN auth_users appeal_reviewer ON appeal_reviewer.user_id = ma.assigned_to"
                if has_auth_users
                else ""
            )
            rows = conn.execute(
                f"""
                SELECT
                    mc.case_id,
                    mc.comment_id,
                    mc.priority,
                    mc.review_status,
                    mc.ui_status,
                    mc.reason,
                    mc.context,
                    mc.decision,
                    mc.decision_explanation,
                    mc.row_version,
                    mc.updated_at,
                    c.page_id,
                    c.post_id,
                    pp.title AS post_title,
                    pp.body AS post_body,
                    c.author_user_id,
                    c.video_id,
                    c.source,
                    c.author,
                    c.initials,
                    c.published_time,
                    c.body,
                    c.content_status,
                    c.analysis_status,
                    c.scores_json,
                    c.flagged_labels_json,
                    c.score_source,
                    c.llm_status,
                    c.llm_labels_json,
                    c.llm_reason,
                    c.llm_evidence_json,
                    c.llm_policy_references_json,
                    c.llm_moderator_checks_json,
                    c.llm_cost_usd,
                    c.llm_error_code,
                    c.created_at,
                    ma.appeal_id,
                    ma.assigned_to AS appeal_assigned_to,
                    ma.status AS appeal_status,
                    ma.reason AS appeal_reason,
                    ma.outcome AS appeal_outcome,
                    ma.explanation AS appeal_explanation,
                    ma.created_at AS appeal_created_at,
                    ma.updated_at AS appeal_updated_at,
                    orig_dec.action AS appeal_original_decision,
                    orig_dec.explanation AS appeal_original_explanation,
                    {reviewer_select}
                FROM moderation_cases mc
                JOIN comments c ON c.comment_id = mc.comment_id
                LEFT JOIN page_posts pp ON pp.post_id = c.post_id
                LEFT JOIN moderation_appeals ma ON ma.appeal_id = (
                    SELECT a2.appeal_id
                    FROM moderation_appeals a2
                    WHERE a2.comment_id = c.comment_id
                    ORDER BY CASE WHEN a2.status IN ('PENDING_ASSIGNMENT', 'ASSIGNED') THEN 0 ELSE 1 END, a2.created_at DESC
                    LIMIT 1
                )
                LEFT JOIN moderation_decisions orig_dec ON orig_dec.decision_id = ma.decision_id
                {reviewer_join}
                {page_clause}
                ORDER BY {order_by}
                """, params
            ).fetchall()

        items: list[dict[str, Any]] = []
        for r in rows:
            raw_scores: dict[str, float] = json.loads(r["scores_json"])
            ui_signals = {
                "Toxicity": raw_scores.get("toxic", 0.0),
                "Severe toxic": raw_scores.get("severe_toxic", 0.0),
                "Obscene": raw_scores.get("obscene", 0.0),
                "Threat": raw_scores.get("threat", 0.0),
                "Insult": raw_scores.get("insult", 0.0),
                "Identity hate": raw_scores.get("identity_hate", 0.0),
            }
            items.append(
                {
                    "id": r["case_id"],
                    "case_id": r["case_id"],
                    "comment_id": r["comment_id"],
                    "page_id": r["page_id"],
                    "post_id": r["post_id"],
                    "post_title": r["post_title"],
                    "post_body": r["post_body"],
                    "author_user_id": r["author_user_id"],
                    "video_id": r["video_id"],
                    "author": r["author"],
                    "initials": r["initials"],
                    "source": r["source"],
                    "time": r["published_time"],
                    "body": r["body"],
                    "priority": r["priority"],
                    "status": r["ui_status"],
                    "analysis_status": r["analysis_status"],
                    "content_status": r["content_status"],
                    "review_status": r["review_status"],
                    "reason": r["reason"],
                    "decision_explanation": r["decision_explanation"],
                    "signals": ui_signals,
                    "raw_scores": raw_scores,
                    "flagged_labels": json.loads(r["flagged_labels_json"]),
                    "score_source": r["score_source"],
                    "llm_status": r["llm_status"],
                    "llm_labels": json.loads(r["llm_labels_json"]) if r["llm_labels_json"] else None,
                    "llm_reason": r["llm_reason"],
                    "llm_evidence": json.loads(r["llm_evidence_json"]) if r["llm_evidence_json"] else None,
                    "llm_policy_references": json.loads(r["llm_policy_references_json"]) if r["llm_policy_references_json"] else None,
                    "llm_moderator_checks": json.loads(r["llm_moderator_checks_json"]) if r["llm_moderator_checks_json"] else None,
                    "llm_cost_usd": r["llm_cost_usd"],
                    "llm_error_code": r["llm_error_code"],
                    "context": r["context"],
                    "decision": r["decision"],
                    "row_version": r["row_version"],
                    "created_at": r["created_at"],
                    "appeal_id": r["appeal_id"],
                    "appeal_status": r["appeal_status"],
                    "appeal_reason": r["appeal_reason"],
                    "appeal_outcome": r["appeal_outcome"],
                    "appeal_explanation": r["appeal_explanation"],
                    "appeal_created_at": r["appeal_created_at"],
                    "appeal_updated_at": r["appeal_updated_at"],
                    "appeal_original_decision": r["appeal_original_decision"],
                    "appeal_original_explanation": r["appeal_original_explanation"],
                    "appeal_assigned_to": r["appeal_assigned_to"],
                    "appeal_reviewer_name": r["appeal_reviewer_name"],
                }
            )
        return items

    def list_comments_feed(
        self, video_id: str | None = None, limit: int = 50, page_id: str | None = None
    ) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if video_id and page_id:
                rows = conn.execute(
                    """
                    SELECT * FROM comments
                    WHERE video_id = ? AND page_id = ? AND content_status = 'PUBLISHED'
                        AND source != 'SafeSpace Dashboard'
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (video_id, page_id, limit),
                ).fetchall()
            elif video_id:
                rows = conn.execute(
                    """
                    SELECT * FROM comments
                    WHERE video_id = ? AND content_status = 'PUBLISHED' AND source != 'SafeSpace Dashboard'
                    ORDER BY created_at DESC LIMIT ?
                    """, (video_id, limit)
                ).fetchall()
            elif page_id:
                rows = conn.execute(
                    """
                    SELECT * FROM comments WHERE page_id = ? AND content_status = 'PUBLISHED'
                      AND source != 'SafeSpace Dashboard' ORDER BY created_at DESC LIMIT ?
                    """, (page_id, limit)
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM comments
                    WHERE content_status = 'PUBLISHED' AND source != 'SafeSpace Dashboard'
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()

        return [
            {
                "comment_id": r["comment_id"],
                "video_id": r["video_id"],
                "source": r["source"],
                "author": r["author"],
                "initials": r["initials"],
                "time": r["published_time"],
                "body": r["body"],
                "content_status": r["content_status"],
                "analysis_status": r["analysis_status"],
                "routing_reason": r["routing_reason"],
                "scores": json.loads(r["scores_json"]),
                "flagged_labels": json.loads(r["flagged_labels_json"]),
                "llm_status": r["llm_status"],
                "llm_labels": json.loads(r["llm_labels_json"]) if r["llm_labels_json"] else None,
                "llm_reason": r["llm_reason"],
                "llm_evidence": json.loads(r["llm_evidence_json"]) if r["llm_evidence_json"] else None,
                "llm_moderator_checks": json.loads(r["llm_moderator_checks_json"]) if r["llm_moderator_checks_json"] else None,
                "llm_cost_usd": r["llm_cost_usd"],
                "llm_error_code": r["llm_error_code"],
            }
            for r in rows
        ]

    def list_dashboard_comments(self, limit: int = 10, page_ids: list[str] | None = None) -> list[dict[str, Any]]:
        if page_ids is not None and not page_ids:
            return []
        page_clause = f"AND page_id IN ({','.join('?' for _ in page_ids)})" if page_ids is not None else ""
        params = (*page_ids, max(1, min(int(limit), 50))) if page_ids is not None else (max(1, min(int(limit), 50)),)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT * FROM comments
                WHERE source = 'SafeSpace Dashboard'
                {page_clause}
                ORDER BY created_at DESC LIMIT ?
                """,
                params,
            ).fetchall()
        return [
            {
                "comment_id": r["comment_id"],
                "video_id": r["video_id"],
                "source": r["source"],
                "author": r["author"],
                "initials": r["initials"],
                "time": r["published_time"],
                "body": r["body"],
                "content_status": r["content_status"],
                "analysis_status": r["analysis_status"],
                "routing_reason": r["routing_reason"],
                "flagged_labels": json.loads(r["flagged_labels_json"]),
                "llm_status": r["llm_status"],
                "llm_labels": json.loads(r["llm_labels_json"]) if r["llm_labels_json"] else None,
                "llm_reason": r["llm_reason"],
                "llm_evidence": json.loads(r["llm_evidence_json"]) if r["llm_evidence_json"] else None,
                "llm_moderator_checks": json.loads(r["llm_moderator_checks_json"]) if r["llm_moderator_checks_json"] else None,
                "llm_cost_usd": r["llm_cost_usd"],
                "llm_error_code": r["llm_error_code"],
            }
            for r in rows
        ]

    def page_id_for_case(self, case_id: str) -> str | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT c.page_id FROM moderation_cases mc JOIN comments c ON c.comment_id = mc.comment_id WHERE mc.case_id = ?",
                (case_id,),
            ).fetchone()
        return str(row["page_id"]) if row else None

    def author_user_id_for_case(self, case_id: str) -> str | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT c.author_user_id FROM moderation_cases mc JOIN comments c ON c.comment_id = mc.comment_id WHERE mc.case_id = ?",
                (case_id,),
            ).fetchone()
        return str(row["author_user_id"]) if row and row["author_user_id"] else None

    def hidden_count_for_author(self, page_id: str, user_id: str) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(DISTINCT c.comment_id) AS total
                FROM comments c LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                WHERE c.page_id = ? AND c.author_user_id = ?
                  AND (c.content_status = 'HIDDEN' OR mc.decision IN ('Hidden', 'HIDE'))
                """,
                (page_id, user_id),
            ).fetchone()
        return int(row["total"])

    def comment_count_for_author(self, page_id: str, user_id: str) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS total FROM comments WHERE page_id = ? AND author_user_id = ?",
                (page_id, user_id),
            ).fetchone()
        return int(row["total"])

    def list_page_authors(self, page_id: str) -> list[dict[str, Any]]:
        """List SafeSpace Authors who have commented on one Page, with Page-scoped moderation counts."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    c.author_user_id AS user_id,
                    COALESCE(u.display_name, MAX(c.author), 'Author') AS display_name,
                    COUNT(DISTINCT c.comment_id) AS comment_count,
                    COUNT(DISTINCT CASE
                        WHEN c.content_status = 'HIDDEN' OR mc.decision IN ('Hidden', 'HIDE')
                        THEN c.comment_id
                    END) AS hidden_comment_count,
                    MAX(c.created_at) AS last_comment_at,
                    b.reason AS ban_reason,
                    b.created_at AS banned_at
                FROM comments c
                LEFT JOIN auth_users u ON u.user_id = c.author_user_id
                LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                LEFT JOIN page_bans b ON b.page_id = c.page_id AND b.user_id = c.author_user_id
                WHERE c.page_id = ? AND c.author_user_id IS NOT NULL
                GROUP BY c.author_user_id
                ORDER BY hidden_comment_count DESC, comment_count DESC, last_comment_at DESC
                """,
                (page_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def list_hidden_comments_for_author(self, page_id: str, user_id: str, limit: int = 8) -> list[dict[str, Any]]:
        """Return recent hidden comments and recorded moderation reasons for one Author on one Page."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT c.comment_id, c.body, c.created_at, c.published_time,
                    mc.reason AS moderation_reason,
                    mc.decision_explanation AS decision_explanation
                FROM comments c
                LEFT JOIN moderation_cases mc ON mc.comment_id = c.comment_id
                WHERE c.page_id = ? AND c.author_user_id = ?
                  AND (c.content_status = 'HIDDEN' OR mc.decision IN ('Hidden', 'HIDE'))
                ORDER BY c.created_at DESC
                LIMIT ?
                """,
                (page_id, user_id, max(1, min(int(limit), 25))),
            ).fetchall()
        return [dict(row) for row in rows]

    def page_id_for_appeal(self, appeal_id: str) -> str | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT c.page_id FROM moderation_appeals a JOIN comments c ON c.comment_id = a.comment_id WHERE a.appeal_id = ?",
                (appeal_id,),
            ).fetchone()
        return str(row["page_id"]) if row else None

    def list_final_youtube_decisions(self, page_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT mc.case_id, c.comment_id, c.video_id, c.author AS external_author, c.body,
                       mc.decision, mc.reason, mc.decision_explanation, mc.updated_at AS decided_at,
                       (SELECT d.created_at FROM moderation_decisions d WHERE d.case_id = mc.case_id
                        ORDER BY d.created_at DESC LIMIT 1) AS audit_created_at
                FROM moderation_cases mc JOIN comments c ON c.comment_id = mc.comment_id
                WHERE c.page_id = ? AND c.source != 'SafeSpace Dashboard'
                  AND mc.review_status = 'RESOLVED' AND mc.decision = 'Hidden'
                ORDER BY mc.updated_at DESC, c.comment_id
                """, (page_id,)
            ).fetchall()
        return [dict(row) for row in rows]

    def page_id_for_comment(self, comment_id: str) -> str | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT page_id FROM comments WHERE comment_id = ?", (comment_id,)).fetchone()
        return str(row["page_id"]) if row else None

    def decide_case(
        self,
        *,
        case_id: str,
        action: str,
        reason: str,
        explanation: str,
        actor_id: str = "moderator-demo",
        expected_version: int | None = None,
    ) -> tuple[int, dict[str, Any]]:
        action_map = {
            "APPROVE": ("Approved", "RESOLVED", "PUBLISHED"),
            "Approved": ("Approved", "RESOLVED", "PUBLISHED"),
            "HIDE": ("Hidden", "RESOLVED", "HIDDEN"),
            "Hidden": ("Hidden", "RESOLVED", "HIDDEN"),
            "FURTHER_REVIEW": ("Needs further review", "NEEDS_FURTHER_REVIEW", "HELD"),
            "Needs further review": ("Needs further review", "NEEDS_FURTHER_REVIEW", "HELD"),
        }
        if action not in action_map:
            return 422, {"code": "INVALID_ACTION", "message": f"Unsupported action: {action}"}
        clean_explanation = (explanation or "").strip()
        if not clean_explanation:
            return 422, {"code": "MISSING_EXPLANATION", "message": "Giải thích quyết định là bắt buộc."}
        if len(clean_explanation) > 2000:
            return 422, {"code": "EXPLANATION_TOO_LONG", "message": "Giải thích quyết định tối đa 2.000 ký tự."}
        clean_reason = (reason or "").strip() or clean_explanation

        ui_decision, review_status, next_visibility = action_map[action]
        next_ui_status = "needs-review" if review_status == "NEEDS_FURTHER_REVIEW" else "decided"
        now = _utc_now()

        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            case_row = conn.execute(
                "SELECT * FROM moderation_cases WHERE case_id = ?", (case_id,)
            ).fetchone()
            if case_row is None:
                return 404, {"code": "NOT_FOUND", "message": f"Case {case_id} not found."}

            if expected_version is not None and int(case_row["row_version"]) != int(expected_version):
                return 409, {
                    "code": "VERSION_CONFLICT",
                    "message": "Case was modified by another moderator action.",
                }

            if conn.execute("SELECT 1 FROM moderation_appeals WHERE case_id = ? LIMIT 1", (case_id,)).fetchone():
                return 409, {"code": "CASE_APPEALED", "message": "Ca này đã có kháng nghị. Hãy xem kết quả trong phần Kháng nghị."}

            new_version = int(case_row["row_version"]) + 1
            conn.execute(
                """
                UPDATE moderation_cases
                SET review_status = ?, ui_status = ?, decision = ?, reason = ?, decision_explanation = ?,
                    row_version = ?, updated_at = ?
                WHERE case_id = ?
                """,
                (review_status, next_ui_status, ui_decision, clean_reason, clean_explanation, new_version, now, case_id),
            )
            conn.execute(
                """
                UPDATE comments
                SET content_status = ?, content_version = content_version + 1,
                    llm_status = CASE WHEN llm_status = 'PENDING' THEN 'CANCELLED' ELSE llm_status END,
                    llm_error_code = CASE WHEN llm_status = 'PENDING' THEN 'MODERATOR_DECIDED' ELSE llm_error_code END
                WHERE comment_id = ?
                """,
                (next_visibility, case_row["comment_id"]),
            )
            conn.execute(
                """
                INSERT INTO moderation_decisions (decision_id, case_id, action, reason, explanation, actor_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (f"dec-{uuid.uuid4().hex[:10]}", case_id, ui_decision, clean_reason, clean_explanation, actor_id, now),
            )

        return 200, {
            "case_id": case_id,
            "decision": ui_decision,
            "review_status": review_status,
            "content_status": next_visibility,
            "reason": clean_reason,
            "explanation": clean_explanation,
            "row_version": new_version,
        }

