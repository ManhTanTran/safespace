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

    # Website Page requires selecting an existing post before Author can comment.
    status, missing_post = _request(base_url, "POST", "/api/author/comments", body, submission_headers)
    assert status == 422
    assert missing_post["code"] == "POST_REQUIRED"

    status, created_post = _request(
        base_url,
        "POST",
        f"/api/pages/{page_id}/posts",
        {"title": "Bài viết kiểm tra", "body": "Nội dung bài viết để thảo luận."},
        admin,
    )
    assert status == 201
    post_id = created_post["post"]["post_id"]
    body_with_post = {**body, "post_id": post_id}

    status, submitted = _request(base_url, "POST", "/api/author/comments", body_with_post, submission_headers)
    assert status == 202
    assert submitted["post_id"] == post_id
    _, immediate_feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}&post_id={post_id}", headers=author)
    assert [item["comment_id"] for item in immediate_feed["items"]] == [submitted["comment_id"]]
    status, clean = _request(base_url, "POST", "/api/author/comments", {
        "body": "Thank you for sharing this helpful explanation.", "page_id": page_id, "post_id": post_id,
    }, {**author, "Idempotency-Key": "clean-comment"})
    assert status == 202
    assert store.process_pending_batch() == 2
    assert store.process_pending_llm_batch() == 1
    _, pending_feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}&post_id={post_id}", headers=author)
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
    assert case["post_id"] == post_id
    assert case["post_title"] == "Bài viết kiểm tra"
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
    assert hidden["post_id"] == post_id
    assert hidden["post_title"] == "Bài viết kiểm tra"
    assert hidden["llm_status"] == "COMPLETED"
    assert hidden["decision_explanation"] == explanation
    _, published = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}&post_id={post_id}", headers=author)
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
    assert _request(base_url, "POST", "/api/author/comments", body_with_post, {**author, "Idempotency-Key": "after-ban"})[0] == 403
    _, listed = _request(base_url, "GET", "/api/pages", headers=author)
    assert next(item for item in listed["items"] if item["page_id"] == page_id)["author_status"] == "banned"


def test_website_posts_permissions_and_post_scoped_author_comments(api):
    base_url, store = api
    admin = _account_headers("community_admin")
    moderator = _account_headers("moderator")
    author = _account_headers("author")
    _, mod_identity = _request(base_url, "GET", "/api/auth/me", headers=moderator)
    moderator_id = mod_identity["user"]["user_id"]

    # Create two Website pages: one assigned to moderator, one unassigned.
    status, web1 = _request(base_url, "POST", "/api/admin/pages", {"name": "Website 1", "platform": "web", "access_mode": "open"}, admin)
    assert status == 201
    web1_id = web1["page"]["page_id"]
    status, web2 = _request(base_url, "POST", "/api/admin/pages", {"name": "Website 2", "platform": "web", "access_mode": "open"}, admin)
    assert status == 201
    web2_id = web2["page"]["page_id"]
    status, _ = _request(base_url, "POST", f"/api/admin/pages/{web1_id}/members", {"user_id": moderator_id, "role": "moderator", "is_primary": True}, admin)
    assert status == 200

    # Non-website Page (YouTube) rejects post creation.
    status, non_web = _request(base_url, "POST", "/api/pages/page-youtube-demo/posts", {"title": "YT", "body": "Not allowed"}, admin)
    assert status == 422
    assert non_web["code"] == "POSTS_ONLY_FOR_WEBSITE"

    # Admin and assigned Moderator can publish posts on web1; Author and unassigned Moderator cannot.
    status, post_a_resp = _request(base_url, "POST", f"/api/pages/{web1_id}/posts", {"title": "Bài viết A", "body": "Nội dung bài viết A"}, admin)
    assert status == 201
    post_a = post_a_resp["post"]
    status, post_b_resp = _request(base_url, "POST", f"/api/pages/{web1_id}/posts", {"title": "Bài viết B", "body": "Nội dung bài viết B"}, moderator)
    assert status == 201
    post_b = post_b_resp["post"]
    status, post_web2_resp = _request(base_url, "POST", f"/api/pages/{web2_id}/posts", {"title": "Bài viết web2", "body": "Nội dung web2"}, admin)
    assert status == 201
    post_web2 = post_web2_resp["post"]

    assert _request(base_url, "POST", f"/api/pages/{web2_id}/posts", {"title": "No perm", "body": "Blocked"}, moderator)[0] == 403
    assert _request(base_url, "POST", f"/api/pages/{web1_id}/posts", {"title": "Author post", "body": "Blocked"}, author)[0] == 403

    # Author joins web1 and page-youtube-demo.
    assert _request(base_url, "POST", "/api/pages", {"page_id": web1_id}, author)[0] == 200
    assert _request(base_url, "POST", "/api/pages", {"page_id": "page-youtube-demo"}, author)[0] == 200

    # Author cannot comment on web1 without post_id or with a post from web2.
    status, no_post = _request(
        base_url, "POST", "/api/author/comments",
        {"body": "Thiếu bài viết", "page_id": web1_id},
        {**author, "Idempotency-Key": "web1-no-post"},
    )
    assert status == 422
    assert no_post["code"] == "POST_REQUIRED"
    status, dash_no_post = _request(
        base_url, "POST", "/api/comments",
        {"body": "Thiếu bài viết qua dashboard", "page_id": web1_id, "source": "SafeSpace Dashboard"},
        {**author, "Idempotency-Key": "web1-dash-no-post"},
    )
    assert status == 422
    assert dash_no_post["code"] == "POST_REQUIRED"
    status, wrong_post = _request(
        base_url, "POST", "/api/author/comments",
        {"body": "Sai bài viết", "page_id": web1_id, "post_id": post_web2["post_id"]},
        {**author, "Idempotency-Key": "web1-wrong-post"},
    )
    assert status == 404
    assert wrong_post["code"] == "POST_NOT_FOUND"

    # Author comments separately on Post A and Post B; feeds stay scoped per post.
    status, cmt_a = _request(
        base_url, "POST", "/api/author/comments",
        {"body": "Bình luận cho bài viết A", "page_id": web1_id, "post_id": post_a["post_id"]},
        {**author, "Idempotency-Key": "web1-cmt-a"},
    )
    assert status == 202
    status, cmt_b = _request(
        base_url, "POST", "/api/author/comments",
        {"body": "Bình luận cho bài viết B", "page_id": web1_id, "post_id": post_b["post_id"]},
        {**author, "Idempotency-Key": "web1-cmt-b"},
    )
    assert status == 202

    # Non-website Page (YouTube) still allows Author commenting without post_id.
    status, yt_cmt = _request(
        base_url, "POST", "/api/author/comments",
        {"body": "Bình luận trên YouTube Page", "page_id": "page-youtube-demo"},
        {**author, "Idempotency-Key": "yt-cmt-no-post"},
    )
    assert status == 202
    assert yt_cmt["post_id"] is None

    assert store.process_pending_batch() == 3

    status, feed_a = _request(base_url, "GET", f"/api/author/page-comments?page_id={web1_id}&post_id={post_a['post_id']}", headers=author)
    assert status == 200
    assert [item["comment_id"] for item in feed_a["items"]] == [cmt_a["comment_id"]]

    status, feed_b = _request(base_url, "GET", f"/api/author/page-comments?page_id={web1_id}&post_id={post_b['post_id']}", headers=author)
    assert status == 200
    assert [item["comment_id"] for item in feed_b["items"]] == [cmt_b["comment_id"]]

    status, posts_list = _request(base_url, "GET", f"/api/pages/{web1_id}/posts", headers=author)
    assert status == 200
    assert posts_list["posts_enabled"] is True
    by_id = {item["post_id"]: item for item in posts_list["items"]}
    assert by_id[post_a["post_id"]]["comment_count"] == 1
    assert by_id[post_b["post_id"]]["comment_count"] == 1
