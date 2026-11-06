"""Zero-dependency HTTP server implementing SafeSpace Business API on port 8000."""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
import re
import threading
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .local_env import load_local_env


load_local_env()

from .storage import SafeSpaceStore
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

    def _send_cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        local_origins = {
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:5174",
            "http://localhost:5174",
        }
        if origin in local_origins or origin.startswith("chrome-extension://"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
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
                    "release_id": STORE.analyzer.release_id,
                    "llm_test_configured": OPENROUTER.configured,
                    "llm_test_model": OPENROUTER.model,
                    "policy_id": "safespace-routing-v1-candidate",
                    **stats,
                },
            )
            return

        if path == "/api/moderation/queue":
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
            items = STORE.list_queue_cases(order=order)
            self._send_json(200, {"items": items, "next_cursor": None})
            return

        if path == "/api/comments/feed":
            video_id = query.get("video_id", [None])[0]
            items = STORE.list_comments_feed(video_id=video_id, limit=100)
            self._send_json(200, {"items": items, "total_count": STORE.count_comments()})
            return

        if path == "/api/dashboard/comments":
            self._send_json(200, {"items": STORE.list_dashboard_comments(limit=10)})
            return

        if path == "/api/pipeline/comments":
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
            items, total_count = STORE.list_pipeline_comments(limit=limit, order=order)
            self._send_json(200, {"items": items, "total_count": total_count})
            return

        match_model_test = re.fullmatch(r"/api/model-tests/([a-f0-9]{32})", path)
        if match_model_test:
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

        body = self._read_json_body()
        if body is None:
            self._send_json(422, {"code": "INVALID_JSON", "message": "Request body must be a JSON object."})
            return

        match_llm_retry = re.fullmatch(r"/api/pipeline/comments/([^/]+)/retry-llm", path)
        if match_llm_retry:
            status, response_payload = STORE.retry_failed_llm(unquote(match_llm_retry.group(1)))
            self._send_json(status, response_payload)
            return

        if path == "/api/comments":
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
                author=str(body.get("author", "YouTube User")),
                source=str(body.get("source", "YouTube Video")),
                video_id=str(body.get("video_id", "unknown")),
                time_label=str(body.get("time", "Recently")),
                external_comment_id=body.get("comment_id"),
            )
            self._send_json(status, response_payload)
            return

        if path == "/api/model-tests":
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
                status, res_payload, is_dup = STORE.submit_comment(
                    idempotency_key=idem_key,
                    body=str(item.get("body", "")),
                    author=str(item.get("author", "YouTube User")),
                    source=str(item.get("source") or default_source),
                    video_id=str(item.get("video_id") or default_video_id),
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

        match_decision = re.fullmatch(r"/api/moderation/cases/([^/]+)/decision", path)
        if match_decision:
            case_id = match_decision.group(1)
            status, res_payload = STORE.decide_case(
                case_id=case_id,
                action=str(body.get("action", "")),
                reason=str(body.get("reason", "")),
                expected_version=body.get("expected_version"),
            )
            self._send_json(status, res_payload)
            return

        self._send_json(404, {"code": "NOT_FOUND", "message": f"Unknown route: {path}"})

    def do_DELETE(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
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
            },
        )


def run_server(host: str = "127.0.0.1", port: int = 8000) -> None:
    if host.lower() != "localhost":
        try:
            is_loopback = ipaddress.ip_address(host).is_loopback
        except ValueError:
            is_loopback = False
        if not is_loopback:
            raise ValueError("SafeSpace prototype API must bind to localhost until authentication is enabled.")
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

