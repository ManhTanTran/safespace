"""Workflow tests for durable moderation state, using only a temporary SQLite database."""

from __future__ import annotations

from backend.app.scoring import AnalysisOutcome, LABEL_ORDER
from backend.app.storage import SafeSpaceStore


def test_flagged_comment_is_held_then_can_be_published_by_a_human(tmp_path):
    store = SafeSpaceStore(tmp_path / "workflow.db")

    status, submitted, duplicate = store.submit_comment(
        idempotency_key="workflow-flagged-1",
        body="You are an idiot. Shut up.",
        author="Test Author",
    )

    assert (status, duplicate) == (202, False)
    assert submitted["content_status"] == "PENDING"
    assert store.process_pending_batch() == 1

    cases = store.list_queue_cases()
    assert len(cases) == 1
    case = cases[0]
    assert case["priority"] == "High"
    assert case["status"] == "needs-review"
    assert case["score_source"] == "heuristic_fallback"

    decision_status, decision = store.decide_case(
        case_id=case["case_id"],
        action="APPROVE",
        reason="Allowed after human review",
        explanation="Đã xem lại ngữ cảnh và cho phép hiển thị.",
        expected_version=case["row_version"],
    )

    assert decision_status == 200
    assert decision["content_status"] == "PUBLISHED"
    assert decision["review_status"] == "RESOLVED"
    assert len(store.list_comments_feed()) == 1


def test_failed_analysis_stays_pending_and_creates_a_manual_review_case(tmp_path, monkeypatch):
    store = SafeSpaceStore(tmp_path / "failure.db")

    def fail_batch(_texts):
        return [
            AnalysisOutcome(
                analysis_status="FAILED",
                content_status="PENDING",
                scores={label: 0.0 for label in LABEL_ORDER},
                flagged_labels=[],
                priority="High",
                reason="Simulated ML failure — manual review required",
                release_id="test-release",
                score_source="test",
            )
        ]

    monkeypatch.setattr(store.analyzer, "analyze_batch", fail_batch)
    status, submitted, _ = store.submit_comment(
        idempotency_key="workflow-failure-1",
        body="A valid comment that cannot be analyzed.",
    )

    assert status == 202
    assert store.process_pending_batch() == 1

    case = store.list_queue_cases()[0]
    assert case["comment_id"] == submitted["comment_id"]
    assert case["priority"] == "High"
    assert case["status"] == "needs-review"
    assert store.get_pipeline_stats()["pending_moderation"] == 1


def test_submit_idempotency_reuses_matching_payload_and_rejects_changed_payload(tmp_path):
    store = SafeSpaceStore(tmp_path / "idempotency.db")

    first_status, first, first_duplicate = store.submit_comment(
        idempotency_key="same-key", body="A stable payload"
    )
    second_status, second, second_duplicate = store.submit_comment(
        idempotency_key="same-key", body="A stable payload"
    )
    conflict_status, conflict, conflict_duplicate = store.submit_comment(
        idempotency_key="same-key", body="A changed payload"
    )

    assert (first_status, first_duplicate) == (202, False)
    assert (second_status, second_duplicate) == (202, True)
    assert first["comment_id"] == second["comment_id"]
    assert (conflict_status, conflict_duplicate) == (409, False)
    assert conflict["code"] == "IDEMPOTENCY_CONFLICT"


def test_missing_model_holds_clean_input_and_deleted_page_does_not_block_other_cases(tmp_path):
    from backend.app.auth import AuthStore

    path = tmp_path / "moderation.db"
    store = SafeSpaceStore(path)
    AuthStore(path)
    ids = []
    for key, page in [("a", "page-community-demo"), ("b", "page-youtube-demo")]:
        _, record, _ = store.submit_comment(idempotency_key=key, page_id=page, body="Hello!", author_user_id="author-a")
        ids.append(record["comment_id"])
        assert store.process_pending_batch() == 1
        assert store.list_author_page_comments(page) == []
    before = store.list_queue_cases()
    assert {case["comment_id"] for case in before} == set(ids)
    assert all(case["analysis_status"] == "FAILED" and case["content_status"] == "PENDING" for case in before)
    assert store.delete_page("page-community-demo")["cases"] == 1
    _, new, _ = store.submit_comment(idempotency_key="c", page_id="page-youtube-demo", body="Hello again!")
    assert store.process_pending_batch() == 1
    cases = store.list_queue_cases()
    assert {case["comment_id"] for case in cases} == {ids[1], new["comment_id"]}
    assert len({case["case_id"] for case in before + cases}) == 3
