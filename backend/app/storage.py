"""SQLite persistence layer for SafeSpace comments, moderation cases, and decisions."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any
import uuid

from .scoring import LABEL_ORDER, MODEL_BATCH_SIZE, AnalysisOutcome, ToxicityAnalyzer


DB_PATH = Path(__file__).resolve().parents[1] / "safespace.db"
MAX_PENDING_ANALYSIS = 100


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
    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path
        self._lock = threading.Lock()
        self.work_available = threading.Event()
        self.analyzer = ToxicityAnalyzer()
        self._init_db()
        self._recover_interrupted_analyses()

    @contextmanager
    def _connect(self):
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS comments (
                    comment_id TEXT PRIMARY KEY,
                    idempotency_key TEXT UNIQUE NOT NULL,
                    payload_hash TEXT NOT NULL,
                    video_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    author TEXT NOT NULL,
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
                    created_at TEXT NOT NULL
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
                    row_version INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (comment_id) REFERENCES comments(comment_id)
                );

                CREATE TABLE IF NOT EXISTS moderation_decisions (
                    decision_id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    actor_id TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def _recover_interrupted_analyses(self) -> None:
        """Return jobs claimed by a previous, interrupted server process to the queue."""
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE comments SET analysis_status = 'PENDING' WHERE analysis_status = 'PROCESSING'"
            )
            pending = conn.execute(
                "SELECT 1 FROM comments WHERE analysis_status = 'PENDING' LIMIT 1"
            ).fetchone()
        if pending:
            self.work_available.set()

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
        source: str = "YouTube Video",
        video_id: str = "unknown",
        time_label: str = "Recently",
        external_comment_id: str | None = None,
    ) -> tuple[int, dict[str, Any], bool]:
        """Persist a comment for background analysis.

        Returns (http_status, payload_dict, is_duplicate). Analysis is deliberately
        kept out of the request thread so collection can continue while the model works.
        """
        clean_body = (body or "").strip()
        payload_hash = hashlib.sha256(clean_body.encode("utf-8")).hexdigest()

        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM comments WHERE idempotency_key = ?",
                (idempotency_key,),
            ).fetchone()

            if existing is not None:
                if existing["payload_hash"] != payload_hash:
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
                        "content_status": existing["content_status"],
                        "analysis_status": existing["analysis_status"],
                        "content_version": existing["content_version"],
                        "routing_reason": existing["routing_reason"],
                        "scores": json.loads(existing["scores_json"]),
                        "duplicate": True,
                    },
                    True,
                )

            pending_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM comments WHERE analysis_status = 'PENDING'"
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
                    comment_id, idempotency_key, payload_hash, video_id, source,
                    author, initials, published_time, body, content_status,
                    analysis_status, content_version, routing_reason, release_id,
                    score_source, scores_json, flagged_labels_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
                """,
                (
                    comment_id,
                    idempotency_key,
                    payload_hash,
                    video_id or "unknown",
                    source or "YouTube Video",
                    author or "YouTube User",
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
                    now,
                ),
            )

        self.work_available.set()
        return (
            202,
            {
                "comment_id": comment_id,
                "content_status": "PENDING",
                "analysis_status": "PENDING",
                "content_version": 1,
                "routing_reason": "Waiting for model analysis",
                "scores": {label: 0.0 for label in LABEL_ORDER},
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
                rows = conn.execute(
                    """
                    SELECT comment_id, body, source, video_id
                    FROM comments
                    WHERE analysis_status = 'PENDING'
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
            more_pending = conn.execute(
                "SELECT 1 FROM comments WHERE analysis_status = 'PENDING' LIMIT 1"
            ).fetchone()
        if more_pending:
            self.work_available.set()
        return processed

    def _save_analysis_result(
        self,
        *,
        comment_id: str,
        source: str,
        video_id: str,
        outcome: AnalysisOutcome,
    ) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            updated = conn.execute(
                """
                UPDATE comments
                SET content_status = ?, analysis_status = ?, routing_reason = ?,
                    release_id = ?, score_source = ?, scores_json = ?, flagged_labels_json = ?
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
                    comment_id,
                ),
            )
            if updated.rowcount == 0 or outcome.content_status not in ("HELD", "PENDING"):
                return

            count_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM moderation_cases"
            ).fetchone()
            seq_num = 3000 + int(count_row["cnt"] if count_row else 0) + 1
            case_id = f"YT-{seq_num}"
            context_msg = (
                f"Collected from YouTube video '{source}' (ID: {video_id}). "
                f"Analyzed by {outcome.release_id} ({outcome.score_source})."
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
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_comments,
                    SUM(CASE WHEN analysis_status = 'PENDING' THEN 1 ELSE 0 END) AS pending_analysis,
                    SUM(CASE WHEN analysis_status = 'PROCESSING' THEN 1 ELSE 0 END) AS processing_analysis,
                    SUM(CASE WHEN analysis_status IN ('COMPLETED', 'FAILED') THEN 1 ELSE 0 END) AS analyzed_comments,
                    SUM(CASE WHEN content_status = 'PUBLISHED' THEN 1 ELSE 0 END) AS published_comments,
                    SUM(CASE WHEN content_status = 'HELD' THEN 1 ELSE 0 END) AS held_comments,
                    SUM(CASE WHEN content_status = 'PENDING' THEN 1 ELSE 0 END) AS pending_moderation
                FROM comments
                """
            ).fetchone()
            case_row = conn.execute(
                "SELECT COUNT(*) AS total_cases FROM moderation_cases"
            ).fetchone()
        return {
            key: int(row[key] or 0)
            for key in (
                "total_comments",
                "pending_analysis",
                "processing_analysis",
                "analyzed_comments",
                "published_comments",
                "held_comments",
                "pending_moderation",
            )
        } | {"total_cases": int(case_row["total_cases"] or 0)}

    def count_comments(self) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM comments").fetchone()
        return int(row["cnt"] or 0)

    def clear_all_comment_data(self) -> tuple[bool, dict[str, int]]:
        """Clear local test records after refusing while model inference is in flight."""
        with self._lock, self._connect() as conn:
            processing_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM comments WHERE analysis_status = 'PROCESSING'"
            ).fetchone()
            processing_count = int(processing_row["cnt"] or 0)
            if processing_count:
                return False, {"processing": processing_count}

            counts = {
                "comments": int(conn.execute("SELECT COUNT(*) FROM comments").fetchone()[0]),
                "cases": int(conn.execute("SELECT COUNT(*) FROM moderation_cases").fetchone()[0]),
                "decisions": int(conn.execute("SELECT COUNT(*) FROM moderation_decisions").fetchone()[0]),
            }
            conn.execute("DELETE FROM moderation_decisions")
            conn.execute("DELETE FROM moderation_cases")
            conn.execute("DELETE FROM comments")
        return True, counts

    def list_queue_cases(self, order: str = "priority") -> list[dict[str, Any]]:
        order_by = {
            "priority": """
                CASE WHEN mc.ui_status = 'needs-review' THEN 0 ELSE 1 END,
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

        with self._lock, self._connect() as conn:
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
                    mc.row_version,
                    mc.updated_at,
                    c.video_id,
                    c.source,
                    c.author,
                    c.initials,
                    c.published_time,
                    c.body,
                    c.content_status,
                    c.analysis_status,
                    c.scores_json,
                    c.score_source,
                    c.created_at
                FROM moderation_cases mc
                JOIN comments c ON c.comment_id = mc.comment_id
                ORDER BY {order_by}
                """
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
                    "video_id": r["video_id"],
                    "author": r["author"],
                    "initials": r["initials"],
                    "source": r["source"],
                    "time": r["published_time"],
                    "body": r["body"],
                    "priority": r["priority"],
                    "status": r["ui_status"],
                    "review_status": r["review_status"],
                    "reason": r["reason"],
                    "signals": ui_signals,
                    "raw_scores": raw_scores,
                    "score_source": r["score_source"],
                    "context": r["context"],
                    "decision": r["decision"],
                    "row_version": r["row_version"],
                    "created_at": r["created_at"],
                }
            )
        return items

    def list_comments_feed(self, video_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if video_id:
                rows = conn.execute(
                    """
                    SELECT * FROM comments
                    WHERE video_id = ? AND content_status = 'PUBLISHED'
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (video_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM comments
                    WHERE content_status = 'PUBLISHED'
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
            }
            for r in rows
        ]

    def decide_case(
        self,
        *,
        case_id: str,
        action: str,
        reason: str,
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
        if not reason or not reason.strip():
            return 422, {"code": "MISSING_REASON", "message": "Decision reason is required."}

        ui_decision, review_status, next_visibility = action_map[action]
        next_ui_status = "needs-review" if review_status == "NEEDS_FURTHER_REVIEW" else "decided"
        now = _utc_now()

        with self._lock, self._connect() as conn:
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

            new_version = int(case_row["row_version"]) + 1
            conn.execute(
                """
                UPDATE moderation_cases
                SET review_status = ?, ui_status = ?, decision = ?, reason = ?,
                    row_version = ?, updated_at = ?
                WHERE case_id = ?
                """,
                (review_status, next_ui_status, ui_decision, reason.strip(), new_version, now, case_id),
            )
            conn.execute(
                """
                UPDATE comments
                SET content_status = ?, content_version = content_version + 1
                WHERE comment_id = ?
                """,
                (next_visibility, case_row["comment_id"]),
            )
            conn.execute(
                """
                INSERT INTO moderation_decisions (decision_id, case_id, action, reason, actor_id, created_at)
                VALUES (?, ?, ?, ?, 'moderator-demo', ?)
                """,
                (f"dec-{uuid.uuid4().hex[:10]}", case_id, ui_decision, reason.strip(), now),
            )

        return 200, {
            "case_id": case_id,
            "decision": ui_decision,
            "review_status": review_status,
            "content_status": next_visibility,
            "reason": reason.strip(),
            "row_version": new_version,
        }

