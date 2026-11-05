"""Black-box HTTP smoke tests for the local business API."""

from __future__ import annotations

import json
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from backend.app import server
from backend.app.storage import SafeSpaceStore


def _request(base_url: str, method: str, path: str, body=None, headers=None):
    encoded = None if body is None else json.dumps(body).encode("utf-8")
    request = Request(
        f"{base_url}{path}", data=encoded, method=method, headers=headers or {}
    )
    try:
        response = urlopen(request, timeout=3)
    except HTTPError as exc:
        response = exc
    with response:
        raw = response.read().decode("utf-8")
        return response.status, json.loads(raw) if raw else {}


@pytest.fixture
def api(tmp_path, monkeypatch):
    store = SafeSpaceStore(tmp_path / "api.db")
    monkeypatch.setattr(server, "STORE", store)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.SafeSpaceRequestHandler)
    thread = Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    host, port = httpd.server_address[:2]
    try:
        yield f"http://{host}:{port}", store
    finally:
        httpd.shutdown()
        thread.join(timeout=3)
        httpd.server_close()


def test_comment_submission_analysis_queue_and_human_decision_over_http(api):
    base_url, store = api

    status, payload = _request(base_url, "POST", "/api/comments", {"body": "Missing key"})
    assert status == 422
    assert payload["code"] == "MISSING_IDEMPOTENCY_KEY"

    status, submitted = _request(
        base_url,
        "POST",
        "/api/comments",
        {"body": "You are an idiot. Shut up.", "author": "Test User"},
        {"Content-Type": "application/json", "Idempotency-Key": "http-comment-1"},
    )
    assert status == 202
    assert submitted["analysis_status"] == "PENDING"
    assert store.process_pending_batch() == 1

    status, queue = _request(base_url, "GET", "/api/moderation/queue?order=priority")
    assert status == 200
    assert len(queue["items"]) == 1
    case = queue["items"][0]

    status, decision = _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{case['case_id']}/decision",
        {
            "action": "APPROVE",
            "reason": "Allowed after review",
            "expected_version": case["row_version"],
        },
        {"Content-Type": "application/json"},
    )
    assert status == 200
    assert decision["content_status"] == "PUBLISHED"

    status, feed = _request(base_url, "GET", "/api/comments/feed")
    assert status == 200
    assert [comment["comment_id"] for comment in feed["items"]] == [submitted["comment_id"]]


def test_health_and_invalid_queue_order_over_http(api):
    base_url, _ = api

    status, health = _request(base_url, "GET", "/health")
    assert status == 200
    assert health["status"] == "ok"
    assert health["total_comments"] == 0

    status, payload = _request(base_url, "GET", "/api/moderation/queue?order=invalid")
    assert status == 422
    assert payload["code"] == "INVALID_SORT_ORDER"
