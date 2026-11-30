"""Black-box HTTP smoke tests for the local business API."""

from __future__ import annotations

import json
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from backend.app import server
from backend.app.auth import AuthStore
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
    monkeypatch.setattr(server, "AUTH", AuthStore(tmp_path / "api.db"))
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
    moderator_headers = _account_headers("moderator")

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

    status, queue = _request(base_url, "GET", "/api/moderation/queue?order=priority", headers=moderator_headers)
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
            "explanation": "Đã xem lại ngữ cảnh và cho phép hiển thị.",
            "expected_version": case["row_version"],
        },
        moderator_headers,
    )
    assert status == 200
    assert decision["content_status"] == "PUBLISHED"

    status, feed = _request(base_url, "GET", "/api/comments/feed", headers=moderator_headers)
    assert status == 200
    assert [comment["comment_id"] for comment in feed["items"]] == [submitted["comment_id"]]


def test_health_and_invalid_queue_order_over_http(api):
    base_url, _ = api

    status, health = _request(base_url, "GET", "/health")
    assert status == 200
    assert health["status"] == "ok"
    assert health["total_comments"] == 0

    status, payload = _request(base_url, "GET", "/api/moderation/queue?order=invalid", headers=_account_headers("moderator"))
    assert status == 422
    assert payload["code"] == "INVALID_SORT_ORDER"


def _account_headers(role):
    email = f"{role}@flow.test"
    password = "DemoTest-Password123"
    if role == "community_admin":
        server.AUTH.create_initial_community_admin(email=email, display_name="Admin demo", password=password)
    else:
        server.AUTH.create_account(email=email, display_name=f"{role} demo", password=password, role=role)
    _, token = server.AUTH.login(email=email, password=password)
    return {"Content-Type": "application/json", "Cookie": f"safespace_session={token}"}


def test_author_page_feed_recent_and_all_views(api):
    base_url, store = api
    author = _account_headers("author")
    page_id = "page-community-demo"
    for index in range(105):
        status, _, _ = store.submit_comment(
            idempotency_key=f"feed-{index}", body=f"Bình luận {index}",
            author="Tác giả", author_user_id="author-test", page_id=page_id,
        )
        assert status == 202
        if (index + 1) % 90 == 0:
            store.process_pending_batch()
    path = f"/api/author/page-comments?page_id={page_id}"
    status, recent = _request(base_url, "GET", f"{path}&view=recent", headers=author)
    assert status == 200
    assert len(recent["items"]) == 10
    assert recent["has_more"] is True
    status, all_comments = _request(base_url, "GET", f"{path}&view=all", headers=author)
    assert status == 200
    assert len(all_comments["items"]) == 105
    assert recent["items"] == all_comments["items"][:10]
    assert _request(base_url, "GET", f"{path}&view=unknown", headers=author)[0] == 422


class _StubLlm:
    configured = True

    def classify(self, body, policy_text):
        return {
            "labels": {"toxic": True, "insult": True},
            "reason": "Bình luận dùng lời xúc phạm trực tiếp.",
            "evidence": [{"quote": "You are an idiot.", "labels": ["insult"], "explanation": "Xúc phạm cá nhân."}],
        }


def test_locked_page_from_join_request_to_author_receiving_moderator_decision(api):
    base_url, store = api
    store.openrouter = _StubLlm()
    admin = _account_headers("community_admin")
    moderator = _account_headers("moderator")
    author = _account_headers("author")
    _, identity = _request(base_url, "GET", "/api/auth/me", headers=moderator)
    moderator_id = identity["user"]["user_id"]

    status, created = _request(base_url, "POST", "/api/admin/pages", {
        "name": "Page kiểm tra", "platform": "web", "access_mode": "locked",
    }, admin)
    assert status == 201
    page_id = created["page"]["page_id"]
    status, _ = _request(base_url, "POST", f"/api/admin/pages/{page_id}/members", {
        "user_id": moderator_id, "role": "moderator", "is_primary": True,
    }, admin)
    assert status == 200

    body = {"body": "You are an idiot. Shut up.", "page_id": page_id}
    submission_headers = {**author, "Idempotency-Key": "flagged-comment"}
    status, _ = _request(base_url, "POST", "/api/author/comments", body, submission_headers)
    assert status == 403
    status, _ = _request(base_url, "POST", "/api/pages", {"page_id": page_id}, author)
    assert status == 200
    _, managed = _request(base_url, "GET", "/api/admin/pages", headers=admin)
    page = next(page for page in managed["items"] if page["page_id"] == page_id)
    request_id = page["requests"][0]["request_id"]
    status, _ = _request(base_url, "POST", f"/api/admin/pages/{page_id}/requests/{request_id}", {"decision": "approve"}, admin)
    assert status == 200
    status, submitted = _request(base_url, "POST", "/api/author/comments", body, submission_headers)
    assert status == 202
    _, immediate_feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}", headers=author)
    assert [item["comment_id"] for item in immediate_feed["items"]] == [submitted["comment_id"]]
    status, clean = _request(base_url, "POST", "/api/author/comments", {
        "body": "Thank you for sharing this helpful explanation.", "page_id": page_id,
    }, {**author, "Idempotency-Key": "clean-comment"})
    assert status == 202
    assert store.process_pending_batch() == 2
    assert store.process_pending_llm_batch() == 1
    _, pending_feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}", headers=author)
    assert submitted["comment_id"] in [item["comment_id"] for item in pending_feed["items"]]

    _, summary = _request(base_url, "GET", "/api/moderation/pages/summary", headers=moderator)
    row = next(row for row in summary["items"] if row["page_id"] == page_id)
    assert row["pending_comments"] == 1
    assert row["primary_moderator"]["user_id"] == moderator_id
    assert _request(base_url, "GET", "/api/moderation/queue?page_id=page-community-demo", headers=moderator)[0] == 403
    queue_path = f"/api/moderation/queue?page_id={page_id}"
    assert _request(base_url, "GET", queue_path, headers=admin)[0] == 403
    _, queue = _request(base_url, "GET", queue_path, headers=moderator)
    case, = queue["items"]
    assert case["comment_id"] == submitted["comment_id"]
    assert case["llm_status"] == "COMPLETED"
    assert case["llm_labels"]["insult"] is True
    explanation = "Bình luận có lời xúc phạm cá nhân."
    status, _ = _request(base_url, "POST", f"/api/moderation/cases/{case['case_id']}/decision", {
        "action": "HIDE", "reason": "PERSONAL_ATTACK", "explanation": explanation,
        "expected_version": case["row_version"],
    }, moderator)
    assert status == 200
    _, summary = _request(base_url, "GET", "/api/moderation/pages/summary", headers=moderator)
    assert next(row for row in summary["items"] if row["page_id"] == page_id)["pending_comments"] == 0
    _, owned = _request(base_url, "GET", "/api/author/comments", headers=author)
    hidden = next(item for item in owned["items"] if item["comment_id"] == submitted["comment_id"])
    assert hidden["bucket"] == "processed"
    assert hidden["llm_status"] == "COMPLETED"
    assert hidden["decision_explanation"] == explanation
    _, published = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}", headers=author)
    assert [item["comment_id"] for item in published["items"]] == [clean["comment_id"]]
    ban_path = f"/api/moderation/cases/{case['case_id']}/ban-author"
    assert _request(base_url, "POST", ban_path, {"reason": "Vi phạm nhiều lần"}, admin)[0] == 403
    status, ban = _request(base_url, "POST", ban_path, {"reason": "Vi phạm nhiều lần"}, moderator)
    assert status == 200
    assert ban["hidden_count"] == 2
    _, owned_after_ban = _request(base_url, "GET", "/api/author/comments", headers=author)
    clean_after_ban = next(item for item in owned_after_ban["items"] if item["comment_id"] == clean["comment_id"])
    assert clean_after_ban["content_status"] == "HIDDEN"
    assert clean_after_ban["status_key"] == "HIDDEN"
    assert _request(base_url, "POST", "/api/pages", {"page_id": page_id}, author)[0] == 403
    assert _request(base_url, "POST", "/api/author/comments", body, {**author, "Idempotency-Key": "after-ban"})[0] == 403
    _, listed = _request(base_url, "GET", "/api/pages", headers=author)
    assert next(item for item in listed["items"] if item["page_id"] == page_id)["author_status"] == "banned"
