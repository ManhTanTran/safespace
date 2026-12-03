"""Black-box HTTP smoke tests for the local business API."""

from __future__ import annotations

import json
import sqlite3
from types import SimpleNamespace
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
    # Exercise trained-model routing without downloading weights or using a real provider.
    def predict_batch(texts):
        return [SimpleNamespace(scores=store.analyzer._heuristic_scores(text), release_id="test-bundle") for text in texts]

    monkeypatch.setattr(store.analyzer, "_bundle_engine", SimpleNamespace(predict_batch=predict_batch))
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
        "user_id": moderator_id, "role": "moderator",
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
    assert immediate_feed["items"] == []
    status, clean = _request(base_url, "POST", "/api/author/comments", {
        "body": "Thank you for sharing this helpful explanation.", "page_id": page_id, "post_id": post_id,
    }, {**author, "Idempotency-Key": "clean-comment"})
    assert status == 202
    assert store.process_pending_batch() == 2
    assert store.process_pending_llm_batch() == 1
    _, pending_feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page_id}&post_id={post_id}", headers=author)
    assert [item["comment_id"] for item in pending_feed["items"]] == [clean["comment_id"]]

    _, summary = _request(base_url, "GET", "/api/moderation/pages/summary", headers=moderator)
    row = next(row for row in summary["items"] if row["page_id"] == page_id)
    assert row["pending_comments"] == 1
    assert "primary_moderator" not in row
    assert [member["user_id"] for member in row["moderators"]] == [moderator_id]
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
    status, _ = _request(base_url, "POST", f"/api/admin/pages/{web1_id}/members", {"user_id": moderator_id, "role": "moderator"}, admin)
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


def test_page_creation_platforms_duplicate_youtube_and_equal_moderators(api):
    base_url, _ = api
    admin = _account_headers("community_admin")
    moderator = _account_headers("moderator")
    _, mod_me = _request(base_url, "GET", "/api/auth/me", headers=moderator)
    moderator_id = mod_me["user"]["user_id"]

    # Unsupported platform is rejected.
    status, bad_platform = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "FB Page", "platform": "facebook", "access_mode": "open"},
        admin,
    )
    assert status == 422
    assert bad_platform["code"] == "INVALID_PAGE"

    # Creating a YouTube Page succeeds, and creating another with the same video ID fails.
    status, yt1 = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {
            "name": "YouTube Channel 1",
            "platform": "youtube",
            "external_id": "dQw4w9WgXcQ",
            "access_mode": "open",
        },
        admin,
    )
    assert status == 201
    assert yt1["page"]["external_id"] == "dQw4w9WgXcQ"

    status, dup_yt = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {
            "name": "YouTube Channel 2",
            "platform": "youtube",
            "external_id": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "access_mode": "open",
        },
        admin,
    )
    assert status == 422
    assert dup_yt["code"] == "INVALID_PAGE"

    # Multiple Moderators assigned to the same Page have equal standing (even if legacy is_primary is sent).
    status, web_page = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {
            "name": "Web Equal Moderators",
            "platform": "web",
            "access_mode": "open",
        },
        admin,
    )
    assert status == 201
    web_page_id = web_page["page"]["page_id"]

    status, _ = _request(
        base_url,
        "POST",
        f"/api/admin/pages/{web_page_id}/members",
        {"user_id": moderator_id, "role": "moderator", "is_primary": True},
        admin,
    )
    assert status == 200

    mod2_created = server.AUTH.create_account(
        email="mod2@flow.test",
        display_name="Moderator Two",
        password="DemoTest-Password123",
        role="moderator",
        auto_assign=False,
    )
    moderator2_id = mod2_created["user_id"]
    _, mod2_token = server.AUTH.login(email="mod2@flow.test", password="DemoTest-Password123")
    moderator2 = {"Content-Type": "application/json", "Cookie": f"safespace_session={mod2_token}"}

    status, _ = _request(
        base_url,
        "POST",
        f"/api/admin/pages/{web_page_id}/members",
        {"user_id": moderator2_id, "role": "moderator", "is_primary": False},
        admin,
    )
    assert status == 200

    status, mod3_created = _request(
        base_url,
        "POST",
        "/api/admin/moderators",
        {
            "username": "moderator_three",
            "display_name": "Moderator Three",
            "page_id": web_page_id,
            "is_primary": True,
        },
        admin,
    )
    assert status == 201
    moderator3_id = mod3_created["user"]["user_id"]

    status, members = _request(base_url, "GET", f"/api/admin/pages/{web_page_id}/members", headers=admin)
    assert status == 200
    assigned_mods = [member for member in members["items"] if member["role"] == "moderator"]
    assert {member["user_id"] for member in assigned_mods} == {moderator_id, moderator2_id, moderator3_id}
    assert all("is_primary_moderator" not in member for member in assigned_mods)

    _, summary1 = _request(base_url, "GET", "/api/moderation/pages/summary", headers=moderator)
    _, summary2 = _request(base_url, "GET", "/api/moderation/pages/summary", headers=moderator2)
    row1 = next(row for row in summary1["items"] if row["page_id"] == web_page_id)
    row2 = next(row for row in summary2["items"] if row["page_id"] == web_page_id)
    assert "primary_moderator" not in row1
    assert "primary_moderator" not in row2
    assert {member["user_id"] for member in row1["moderators"]} == {moderator_id, moderator2_id, moderator3_id}
    assert row1["moderators"] == row2["moderators"]

    assert _request(base_url, "GET", f"/api/moderation/queue?page_id={web_page_id}", headers=moderator)[0] == 200
    assert _request(base_url, "GET", f"/api/moderation/queue?page_id={web_page_id}", headers=moderator2)[0] == 200


def test_archive_restore_blocks_writes_appeals_orphan_moderators_and_pauses_workers(api):
    base_url, store = api
    admin = _account_headers("community_admin")
    moderator = _account_headers("moderator")
    author = _account_headers("author")
    _, mod_me = _request(base_url, "GET", "/api/auth/me", headers=moderator)
    moderator_id = mod_me["user"]["user_id"]

    status, web = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "Lifecycle Web", "platform": "web", "access_mode": "open"},
        admin,
    )
    assert status == 201
    page_id = web["page"]["page_id"]
    assert _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/members",
        {"user_id": moderator_id, "role": "moderator"},
        admin,
    )[0] == 200
    assert _request(base_url, "POST", "/api/pages", {"page_id": page_id}, author)[0] == 200

    status, post_resp = _request(
        base_url,
        "POST",
        f"/api/pages/{page_id}/posts",
        {"title": "Chủ đề 1", "body": "Nội dung bài viết 1"},
        admin,
    )
    assert status == 201
    post_id = post_resp["post"]["post_id"]

    # Create one resolved case (for appeal check) and one PENDING comment (for worker pause check).
    status, flagged = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are an idiot. Shut up."},
        {**author, "Idempotency-Key": "arch-flagged"},
    )
    assert status == 202
    assert store.process_pending_batch() == 1
    _, queue = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=moderator)
    case = queue["items"][0]
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{case['case_id']}/decision",
        {
            "action": "HIDE",
            "reason": "INSULT",
            "explanation": "Ngôn từ xúc phạm.",
            "expected_version": case["row_version"],
        },
        moderator,
    )[0] == 200

    status, pending_cmt = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "Thank you for sharing!"},
        {**author, "Idempotency-Key": "arch-pending"},
    )
    assert status == 202

    # Archive the Page.
    status, archived = _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/archive",
        {"archived": True},
        admin,
    )
    assert status == 200
    assert archived["page"]["archived_at"] is not None

    # All write / mutation / join / appeal actions on the archived Page are rejected cleanly.
    assert _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/settings",
        {"name": "Renamed", "external_id": "", "access_mode": "locked"},
        admin,
    )[0] == 409
    assert _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/policy",
        {"policy_text": "Updated"},
        admin,
    )[0] == 409
    assert _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/members",
        {"user_id": moderator_id, "role": "moderator"},
        admin,
    )[0] == 409
    status, mod_create = _request(
        base_url,
        "POST",
        "/api/admin/moderators",
        {"username": "orphan_mod_check", "page_id": page_id},
        admin,
    )
    assert status == 409
    assert mod_create["code"] == "PAGE_ARCHIVED"
    with sqlite3.connect(store.db_path) as conn:
        assert conn.execute(
            "SELECT 1 FROM auth_users WHERE username = 'orphan_mod_check'"
        ).fetchone() is None

    assert _request(
        base_url,
        "POST",
        f"/api/pages/{page_id}/posts",
        {"title": "Blocked", "body": "Blocked"},
        admin,
    )[0] == 409
    assert _request(
        base_url,
        "POST",
        "/api/pages",
        {"page_id": page_id},
        author,
    )[0] == 409
    assert _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": flagged["comment_id"], "reason": "Xin xem lại"},
        author,
    )[0] == 409

    # Worker skips PENDING comments on archived Pages and /health excludes them from pending_analysis.
    assert store.process_pending_batch() == 0
    _, health = _request(base_url, "GET", "/health")
    assert health["pending_analysis"] == 0

    # Restoring the Page resumes worker processing.
    status, restored = _request(
        base_url,
        "POST",
        f"/api/admin/pages/{page_id}/archive",
        {"archived": False},
        admin,
    )
    assert status == 200
    assert restored["page"]["archived_at"] is None
    assert store.process_pending_batch() == 1

    # Registering a new Author when default web Page is archived succeeds without assigning the archived Page.
    assert _request(
        base_url,
        "POST",
        "/api/admin/pages/page-community-demo/archive",
        {"archived": True},
        admin,
    )[0] == 200
    status, new_author = _request(
        base_url,
        "POST",
        "/api/auth/register",
        {"email": "newauthor@test.local", "display_name": "New Author", "password": "Password1234"},
        {"Content-Type": "application/json"},
    )
    assert status == 201
    assert new_author["user"]["memberships"] == []
    with sqlite3.connect(store.db_path) as conn:
        assert conn.execute(
            "SELECT 1 FROM page_memberships WHERE user_id = ? AND page_id = 'page-community-demo'",
            (new_author["user"]["user_id"],),
        ).fetchone() is None

    # A newly registered Author with 0 memberships can still load their comments (empty) and discover active Pages.
    _, new_author_tok = server.AUTH.login(email="newauthor@test.local", password="Password1234")
    new_author_headers = {"Content-Type": "application/json", "Cookie": f"safespace_session={new_author_tok}"}
    zero_cmt_status, zero_cmts = _request(base_url, "GET", "/api/author/comments", headers=new_author_headers)
    assert zero_cmt_status == 200
    assert zero_cmts["items"] == []
    zero_pages_status, zero_pages = _request(base_url, "GET", "/api/pages", headers=new_author_headers)
    assert zero_pages_status == 200
    assert any(item["page_id"] == page_id for item in zero_pages["items"])

    # Archiving page-youtube-demo blocks YouTube ingest endpoints.
    assert _request(
        base_url,
        "POST",
        "/api/admin/pages/page-youtube-demo/archive",
        {"archived": True},
        admin,
    )[0] == 200
    assert _request(
        base_url,
        "POST",
        "/api/comments",
        {"body": "YT comment", "video_id": "M7lc1UVf-VE"},
        {"Content-Type": "application/json", "Idempotency-Key": "yt-arch-single"},
    )[0] == 409
    batch_status, batch_res = _request(
        base_url,
        "POST",
        "/api/comments/batch",
        {"video_id": "M7lc1UVf-VE", "comments": [{"comment_id": "yt-c1", "body": "YT batch"}]},
        {"Content-Type": "application/json"},
    )
    assert batch_status == 207
    assert batch_res["error_count"] == 1
    assert _request(
        base_url,
        "POST",
        "/api/admin/pages/page-youtube-demo/youtube-import",
        {"items": [{"comment_id": "yt-c2", "body": "YT import"}]},
        admin,
    )[0] == 409
    assert pending_cmt["comment_id"]


def test_delete_page_guards_cleanup_and_registration_after_deleting_defaults(api):
    base_url, store = api
    admin = _account_headers("community_admin")
    author = _account_headers("author")

    # Create a custom Website Page and Moderator, plus post, comment, case, decision, appeal.
    status, created = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "Delete Me", "platform": "web", "access_mode": "open"},
        admin,
    )
    assert status == 201
    page_id = created["page"]["page_id"]

    status, mod_res = _request(
        base_url,
        "POST",
        "/api/admin/moderators",
        {"username": "del_mod", "page_id": page_id},
        admin,
    )
    assert status == 201
    _, mod_tok = server.AUTH.login(email="del_mod", password=mod_res["temporary_password"])
    mod_headers = {"Content-Type": "application/json", "Cookie": f"safespace_session={mod_tok}"}
    assert _request(
        base_url,
        "POST",
        "/api/auth/change-password",
        {"current_password": mod_res["temporary_password"], "new_password": "NewModPassword123"},
        mod_headers,
    )[0] == 200

    assert _request(base_url, "POST", "/api/pages", {"page_id": page_id}, author)[0] == 200
    status, post_resp = _request(
        base_url,
        "POST",
        f"/api/pages/{page_id}/posts",
        {"title": "Post to delete", "body": "Body to delete"},
        admin,
    )
    assert status == 201
    post_id = post_resp["post"]["post_id"]

    status, cmt = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are an idiot. Shut up."},
        {**author, "Idempotency-Key": "del-cmt-1"},
    )
    assert status == 202
    assert store.process_pending_batch() == 1
    _, queue = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=mod_headers)
    case = queue["items"][0]
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{case['case_id']}/decision",
        {
            "action": "HIDE",
            "reason": "INSULT",
            "explanation": "Xúc phạm.",
            "expected_version": case["row_version"],
        },
        mod_headers,
    )[0] == 200
    assert _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": cmt["comment_id"], "reason": "Kháng nghị thử"},
        author,
    )[0] == 201

    # Wrong confirmation is rejected.
    status, bad_confirm = _request(
        base_url,
        "DELETE",
        f"/api/admin/pages/{page_id}",
        {"confirm": f"DELETE_PAGE:{page_id}", "confirm_page_name": "Wrong Name"},
        admin,
    )
    assert status == 422
    assert bad_confirm["code"] == "CONFIRMATION_REQUIRED"

    # Deleting while a comment is PROCESSING is blocked with 409.
    with sqlite3.connect(store.db_path) as conn:
        conn.execute("UPDATE comments SET analysis_status = 'PROCESSING' WHERE comment_id = ?", (cmt["comment_id"],))
    status, busy = _request(
        base_url,
        "DELETE",
        f"/api/admin/pages/{page_id}",
        {"confirm": f"DELETE_PAGE:{page_id}", "confirm_page_name": "Delete Me"},
        admin,
    )
    assert status == 409
    assert busy["code"] == "ANALYSIS_IN_PROGRESS"

    with sqlite3.connect(store.db_path) as conn:
        conn.execute("UPDATE comments SET analysis_status = 'COMPLETED' WHERE comment_id = ?", (cmt["comment_id"],))

    # Delete succeeds and cleans up all child rows.
    status, deleted = _request(
        base_url,
        "DELETE",
        f"/api/admin/pages/{page_id}",
        {"confirm": f"DELETE_PAGE:{page_id}", "confirm_page_name": "Delete Me"},
        admin,
    )
    assert status == 200
    assert deleted["deleted"] == {
        "comments": 1,
        "posts": 1,
        "cases": 1,
        "decisions": 1,
        "appeals": 1,
    }
    with sqlite3.connect(store.db_path) as conn:
        for table in ("comments", "page_posts", "moderation_cases", "moderation_decisions", "moderation_appeals"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0

    # Deleting both default Pages prevents re-seeding AND allows subsequent Author/Moderator creation without FK failure.
    assert _request(
        base_url,
        "DELETE",
        "/api/admin/pages/page-community-demo",
        {"confirm": "DELETE_PAGE:page-community-demo", "confirm_page_name": "SafeSpace · Cộng đồng"},
        admin,
    )[0] == 200

    # Last managed Page (page-youtube-demo) cannot be deleted.
    status, last_page = _request(
        base_url,
        "DELETE",
        "/api/admin/pages/page-youtube-demo",
        {"confirm": "DELETE_PAGE:page-youtube-demo", "confirm_page_name": "YouTube · Demo"},
        admin,
    )
    assert status == 409
    assert last_page["code"] == "LAST_MANAGED_PAGE"

    # Re-initialize AuthStore: deleted default web Page stays deleted, and Author self-registration succeeds.
    reloaded_auth = AuthStore(store.db_path)
    assert reloaded_auth.get_page("page-community-demo") is None

    status, reg_after_del = _request(
        base_url,
        "POST",
        "/api/auth/register",
        {"email": "afterdel@test.local", "display_name": "After Del", "password": "Password1234"},
        {"Content-Type": "application/json"},
    )
    assert status == 201
    assert reg_after_del["user"]["memberships"] == []

    # Create a new web Page, delete page-youtube-demo, then verify CLI-style Moderator creation succeeds without FK failure.
    status, extra_web = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "Replacement Web", "platform": "web", "access_mode": "open"},
        admin,
    )
    assert status == 201
    assert _request(
        base_url,
        "DELETE",
        "/api/admin/pages/page-youtube-demo",
        {"confirm": "DELETE_PAGE:page-youtube-demo", "confirm_page_name": "YouTube · Demo"},
        admin,
    )[0] == 200
    cli_mod = AuthStore(store.db_path).create_account(
        email="cli_mod@moderator.safespace.local",
        username="cli_mod",
        display_name="cli_mod",
        password="TempPassword123",
        role="moderator",
        must_change_password=True,
    )
    assert cli_mod["username"] == "cli_mod"
    assert cli_mod["memberships"] == []
    assert extra_web["page"]["page_id"]


def test_appeal_visible_to_all_page_moderators_single_appeal_per_comment_and_restore(api):
    base_url, store = api
    admin = _account_headers("community_admin")
    author = _account_headers("author")

    # Create target Website Page and an unrelated Website Page.
    status, target_page_resp = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "Appeal Forum", "platform": "web", "access_mode": "open"},
        admin,
    )
    assert status == 201
    page_id = target_page_resp["page"]["page_id"]

    status, other_page_resp = _request(
        base_url,
        "POST",
        "/api/admin/pages",
        {"name": "Other Forum", "platform": "web", "access_mode": "open"},
        admin,
    )
    assert status == 201
    other_page_id = other_page_resp["page"]["page_id"]

    def _create_logged_in_mod(username: str, assigned_page_id: str) -> dict[str, str]:
        create_status, created = _request(
            base_url,
            "POST",
            "/api/admin/moderators",
            {"username": username, "page_id": assigned_page_id},
            admin,
        )
        assert create_status == 201
        login_res = server.AUTH.login(email=username, password=created["temporary_password"])
        assert login_res is not None
        _, tmp_token = login_res
        tmp_headers = {"Content-Type": "application/json", "Cookie": f"safespace_session={tmp_token}"}
        chg_status, _ = _request(
            base_url,
            "POST",
            "/api/auth/change-password",
            {"current_password": created["temporary_password"], "new_password": "DemoModPassword-123"},
            tmp_headers,
        )
        assert chg_status == 200
        return tmp_headers

    mod1 = _create_logged_in_mod("appeal_mod_1", page_id)
    mod2 = _create_logged_in_mod("appeal_mod_2", page_id)
    other_mod = _create_logged_in_mod("appeal_other_mod", other_page_id)

    assert _request(base_url, "POST", "/api/pages", {"page_id": page_id}, author)[0] == 200
    status, post_resp = _request(
        base_url,
        "POST",
        f"/api/pages/{page_id}/posts",
        {"title": "Thảo luận", "body": "Bài viết kiểm tra kháng nghị."},
        admin,
    )
    assert status == 201
    post_id = post_resp["post"]["post_id"]

    # Submit two flagged comments: one will be approved (not appealable), one hidden (appealable).
    status, approved_cmt = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are an idiot. Shut up."},
        {**author, "Idempotency-Key": "appeal-approved-1"},
    )
    assert status == 202
    status, hidden_cmt = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are completely stupid and useless."},
        {**author, "Idempotency-Key": "appeal-hidden-1"},
    )
    assert status == 202
    assert store.process_pending_batch() == 2

    _, queue = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=mod1)
    cases_by_comment = {item["comment_id"]: item for item in queue["items"]}

    approved_case = cases_by_comment[approved_cmt["comment_id"]]
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{approved_case['case_id']}/decision",
        {"action": "APPROVE", "reason": "OK", "explanation": "Cho hiển thị.", "expected_version": approved_case["row_version"]},
        mod1,
    )[0] == 200

    # Approved comment cannot be appealed.
    not_hidden_status, not_hidden_payload = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": approved_cmt["comment_id"], "reason": "Thử kháng nghị"},
        author,
    )
    assert not_hidden_status == 409
    assert not_hidden_payload["code"] == "COMMENT_NOT_HIDDEN"

    hidden_case = cases_by_comment[hidden_cmt["comment_id"]]
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{hidden_case['case_id']}/decision",
        {"action": "HIDE", "reason": "INSULT", "explanation": "Xúc phạm.", "expected_version": hidden_case["row_version"]},
        mod1,
    )[0] == 200

    # Author submits one appeal for the hidden comment; duplicate appeal is rejected.
    appeal_status, appeal_created = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt["comment_id"], "reason": "Tôi chỉ trích dẫn lại ngữ cảnh."},
        author,
    )
    assert appeal_status == 201
    appeal_id = appeal_created["appeal_id"]

    dup_status, dup_payload = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt["comment_id"], "reason": "Gửi lại lần 2"},
        author,
    )
    assert dup_status == 409
    assert dup_payload["code"] == "APPEAL_ALREADY_SUBMITTED"

    # Both moderators on the Page see the appeal directly in queue and appeals list without Admin assignment.
    for mod_headers in (mod1, mod2):
        q_status, mod_queue = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=mod_headers)
        assert q_status == 200
        case_row = next(item for item in mod_queue["items"] if item["comment_id"] == hidden_cmt["comment_id"])
        assert case_row["appeal_id"] == appeal_id
        assert case_row["appeal_status"] == "PENDING_ASSIGNMENT"
        assert case_row["appeal_reason"] == "Tôi chỉ trích dẫn lại ngữ cảnh."

        a_status, mod_appeals = _request(base_url, "GET", f"/api/moderation/appeals?page_id={page_id}", headers=mod_headers)
        assert a_status == 200
        assert [item["appeal_id"] for item in mod_appeals["items"]] == [appeal_id]

    # Moderator on another Page cannot view or decide this appeal.
    assert _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=other_mod)[0] == 403
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/appeals/{appeal_id}/decision",
        {"action": "APPROVE", "explanation": "Không thuộc Page."},
        other_mod,
    )[0] == 403

    # Admin must choose an independent reviewer before a Page moderator can decide.
    reviewer_id = _request(base_url, "GET", "/api/auth/me", headers=mod2)[1]["user"]["user_id"]
    original_id = _request(base_url, "GET", "/api/auth/me", headers=mod1)[1]["user"]["user_id"]
    assign_url = f"/api/admin/pages/{page_id}/appeals/{appeal_id}/assign"
    decision_url = f"/api/moderation/appeals/{appeal_id}/decision"
    action = {"action": "APPROVE", "explanation": "Đã xem lại."}
    assert _request(base_url, "POST", decision_url, action, mod2)[0] == 403
    assert _request(base_url, "POST", f"/api/moderation/cases/{hidden_case['case_id']}/decision",
                    {**action, "reason": "Xem lại", "expected_version": case_row["row_version"]}, mod1)[0] == 409
    assert _request(base_url, "POST", assign_url, {"moderator_id": original_id}, admin)[0] == 422
    assert _request(base_url, "POST", assign_url, {"moderator_id": reviewer_id}, admin)[0] == 200
    assert _request(base_url, "POST", decision_url, action, mod1)[0] == 403
    res_status, res_payload = _request(
        base_url,
        "POST",
        f"/api/moderation/appeals/{appeal_id}/decision",
        {"action": "APPROVE", "explanation": "Đã kiểm tra ngữ cảnh và khôi phục bình luận."},
        mod2,
    )
    assert res_status == 200
    assert res_payload["outcome"] == "Approved"
    assert res_payload["content_status"] == "PUBLISHED"

    conflict_status, conflict_payload = _request(
        base_url,
        "POST",
        f"/api/moderation/appeals/{appeal_id}/decision",
        {"action": "HIDE", "explanation": "Thử ghi đè lại."},
        mod1,
    )
    assert conflict_status == 409
    assert conflict_payload["code"] == "APPEAL_ALREADY_RESOLVED"

    # Author sees restored status & appeal explanation, and cannot appeal the same comment again.
    _, author_comments = _request(base_url, "GET", "/api/author/comments", headers=author)
    restored = next(item for item in author_comments["items"] if item["comment_id"] == hidden_cmt["comment_id"])
    assert restored["content_status"] == "PUBLISHED"
    assert restored["appeal_status"] == "RESOLVED"
    assert restored["appeal_outcome"] == "Approved"
    assert restored["appeal_explanation"] == "Đã kiểm tra ngữ cảnh và khôi phục bình luận."

    with sqlite3.connect(store.db_path) as conn:
        decisions = conn.execute(
            "SELECT action, appeal_id FROM moderation_decisions WHERE case_id = ? ORDER BY created_at",
            (hidden_case["case_id"],),
        ).fetchall()
    assert len(decisions) == 2
    assert decisions[0] == ("Hidden", None)
    assert decisions[1] == ("Approved", appeal_id)

    # Even if an appeal outcome keeps the comment HIDE, the Author still cannot appeal that comment a second time.
    status, hidden_cmt_2 = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are an idiot loser!"},
        {**author, "Idempotency-Key": "appeal-hidden-2"},
    )
    assert status == 202
    assert store.process_pending_batch() == 1
    _, queue2 = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=mod1)
    hidden_case_2 = next(item for item in queue2["items"] if item["comment_id"] == hidden_cmt_2["comment_id"])
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{hidden_case_2['case_id']}/decision",
        {"action": "HIDE", "reason": "INSULT", "explanation": "Xúc phạm lần 2.", "expected_version": hidden_case_2["row_version"]},
        mod1,
    )[0] == 200
    status2, appeal2 = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt_2["comment_id"], "reason": "Xin xem xét lại."},
        author,
    )
    assert status2 == 201
    assign_second = f"/api/admin/pages/{page_id}/appeals/{appeal2['appeal_id']}/assign"
    assert _request(base_url, "POST", assign_second, {"moderator_id": reviewer_id}, admin)[0] == 200
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/appeals/{appeal2['appeal_id']}/decision",
        {"action": "HIDE", "explanation": "Giữ nguyên quyết định ẩn."},
        mod2,
    )[0] == 200
    assert _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt_2["comment_id"], "reason": "Kháng nghị lại lần 2"},
        author,
    )[0] == 409

    # Submit a third hidden comment + open appeal, then ban the Author: open appeal auto-resolves as Hidden and new appeals are blocked.
    status, hidden_cmt_3 = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are a pathetic idiot!"},
        {**author, "Idempotency-Key": "appeal-hidden-3"},
    )
    assert status == 202
    status, hidden_cmt_4 = _request(
        base_url,
        "POST",
        "/api/author/comments",
        {"page_id": page_id, "post_id": post_id, "body": "You are completely worthless trash!"},
        {**author, "Idempotency-Key": "appeal-hidden-4"},
    )
    assert status == 202
    assert store.process_pending_batch() == 2
    _, queue3 = _request(base_url, "GET", f"/api/moderation/queue?page_id={page_id}", headers=mod1)
    case3 = next(item for item in queue3["items"] if item["comment_id"] == hidden_cmt_3["comment_id"])
    case4 = next(item for item in queue3["items"] if item["comment_id"] == hidden_cmt_4["comment_id"])
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{case3['case_id']}/decision",
        {"action": "HIDE", "reason": "INSULT", "explanation": "Xúc phạm lần 3.", "expected_version": case3["row_version"]},
        mod1,
    )[0] == 200
    assert _request(
        base_url,
        "POST",
        f"/api/moderation/cases/{case4['case_id']}/decision",
        {"action": "HIDE", "reason": "INSULT", "explanation": "Xúc phạm lần 4.", "expected_version": case4["row_version"]},
        mod1,
    )[0] == 200
    status3, appeal3 = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt_3["comment_id"], "reason": "Mở kháng nghị trước khi bị chặn."},
        author,
    )
    assert status3 == 201
    author_user_id = case3["author_user_id"]
    ban_status, _ = _request(
        base_url,
        "POST",
        f"/api/moderation/pages/{page_id}/authors/{author_user_id}/ban",
        {"reason": "Tái phạm nhiều lần trên Page."},
        mod1,
    )
    assert ban_status == 200

    _, mod_appeals_after_ban = _request(base_url, "GET", f"/api/moderation/appeals?page_id={page_id}", headers=mod2)
    assert mod_appeals_after_ban["items"] == []
    with sqlite3.connect(store.db_path) as conn:
        row3 = conn.execute(
            "SELECT status, outcome, explanation FROM moderation_appeals WHERE appeal_id = ?",
            (appeal3["appeal_id"],),
        ).fetchone()
    assert row3 == ("RESOLVED", "CancelledByBan", "Tái phạm nhiều lần trên Page.")

    banned_appeal_status, banned_appeal_payload = _request(
        base_url,
        "POST",
        "/api/author/appeals",
        {"comment_id": hidden_cmt_4["comment_id"], "reason": "Thử kháng nghị khi đã bị chặn"},
        author,
    )
    assert banned_appeal_status == 403
    assert banned_appeal_payload["code"] == "PAGE_BANNED"


def test_shared_post_excludes_held_and_failed_comments_from_another_author(api):
    base_url, store = api
    author = _account_headers("author")
    admin = _account_headers("community_admin")
    page = "page-community-demo"
    post = _request(base_url, "POST", f"/api/pages/{page}/posts", {"title": "Tin", "body": "Tin mới"}, admin)[1]["post"]["post_id"]
    server.AUTH.create_account(email="other@flow.test", display_name="Author B", password="Password-Other123", role="author")
    _, token = server.AUTH.login(email="other@flow.test", password="Password-Other123")
    other = {"Cookie": f"safespace_session={token}"}
    for key, body in [("clean", "Thank you"), ("flagged", "You are an idiot. Shut up."), ("long", "word " * 280)]:
        assert _request(base_url, "POST", "/api/author/comments", {"page_id": page, "post_id": post, "body": body},
                        {**author, "Idempotency-Key": key})[0] == 202
    assert store.process_pending_batch() == 3
    for suffix in ("", f"&post_id={post}"):
        status, feed = _request(base_url, "GET", f"/api/author/page-comments?page_id={page}&view=all{suffix}", headers=other)
        assert status == 200
        assert [row["body"] for row in feed["items"]] == ["Thank you"]
    posts = _request(base_url, "GET", f"/api/pages/{page}/posts", headers=other)[1]["items"]
    assert next(row for row in posts if row["post_id"] == post)["comment_count"] == 1
    mine = _request(base_url, "GET", "/api/author/comments", headers=author)[1]["items"]
    assert len(mine) == 3


def test_page_settings_merge_independent_changes_and_reject_conflicts(api):
    base_url, _ = api
    admin = _account_headers("community_admin")
    page = _request(base_url, "POST", "/api/admin/pages", {"name": "Page UX", "platform": "web"}, admin)[1]["page"]
    path = f"/api/admin/pages/{page['page_id']}/settings"

    def update(changes, expected):
        return _request(base_url, "POST", path, {"changes": changes, "expected": expected}, admin)

    assert update({"name": "Tên mới"}, {"name": "Page UX"})[0] == 200
    assert update({"policy_text": "Giữ lịch sự"}, {"policy_text": ""})[0] == 200
    status, conflict = update({"name": "Tên cũ bị ghi đè", "policy_text": "Sai"}, {"name": "Page UX", "policy_text": "Giữ lịch sự"})
    assert status == 409
    assert conflict["code"] == "PAGE_SETTINGS_CONFLICT"
    saved = server.AUTH.get_page(page["page_id"])
    assert (saved["name"], saved["policy_text"]) == ("Tên mới", "Giữ lịch sự")
