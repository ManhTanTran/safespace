"""In-memory offline benchmark: local classifier vs OpenRouter LLM vs hybrid."""

from __future__ import annotations

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from datetime import datetime, timezone
import os
import threading
import uuid
from typing import Any

from .openrouter_client import LABEL_ORDER, OpenRouterClient, OpenRouterError
from .scoring import CANDIDATE_THRESHOLDS, MAX_CHARS


MAX_TEST_SAMPLES = 100_000
EVALUATION_BATCH_SIZE = 200
MAX_PENDING_LLM = 100
_lock = threading.Lock()
_jobs: dict[str, dict[str, Any]] = {}
def _validate_samples(raw_samples: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_samples, list) or not raw_samples:
        raise ValueError("Dataset cần có ít nhất một dòng.")
    if len(raw_samples) > MAX_TEST_SAMPLES:
        raise ValueError(f"Mỗi lượt tối đa {MAX_TEST_SAMPLES} comment để kiểm soát chi phí API.")

    samples: list[dict[str, Any]] = []
    for index, raw in enumerate(raw_samples):
        if not isinstance(raw, dict):
            raise ValueError(f"Dòng {index + 1} không phải object hợp lệ.")
        text = raw.get("text")
        labels = raw.get("labels")
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_CHARS:
            raise ValueError(f"Comment ở dòng {index + 1} rỗng hoặc vượt {MAX_CHARS} ký tự.")
        if not isinstance(labels, dict) or set(labels) != set(LABEL_ORDER):
            raise ValueError(f"Dòng {index + 1} phải có đủ sáu nhãn: {', '.join(LABEL_ORDER)}.")
        normalized: dict[str, bool] = {}
        for label in LABEL_ORDER:
            value = labels[label]
            if value in (0, 1) and not isinstance(value, bool):
                value = bool(value)
            if not isinstance(value, bool):
                raise ValueError(f"Nhãn {label} ở dòng {index + 1} phải là 0/1 hoặc true/false.")
            normalized[label] = value
        samples.append({"text": text.strip(), "labels": normalized})
    return samples


def start_model_test(
    raw_samples: Any,
    *,
    analyzer: Any,
    openrouter: OpenRouterClient,
) -> tuple[int, dict[str, Any]]:
    if analyzer.mode == "heuristic_fallback":
        return 409, {
            "code": "MODEL_NOT_LOADED",
            "message": "Backend đang dùng heuristic fallback, chưa nạp model để benchmark. Hãy cấu hình DETOXIFY_MODEL_DIR hoặc MODEL_BUNDLE_DIR rồi khởi động lại backend.",
        }
    if not openrouter.configured:
        return 503, {
            "code": "LLM_NOT_CONFIGURED",
            "message": "Hãy điền OPENROUTER_API_KEY trong file .env rồi khởi động lại backend.",
        }
    try:
        samples = _validate_samples(raw_samples)
    except ValueError as exc:
        return 422, {"code": "INVALID_DATASET", "message": str(exc)}

    with _lock:
        if any(job["status"] in {"queued", "running"} for job in _jobs.values()):
            return 409, {
                "code": "BENCHMARK_ALREADY_RUNNING",
                "message": "Một lượt Model Test đang chạy. Hãy đợi hoàn tất rồi thử lại.",
            }
        job_id = uuid.uuid4().hex
        job = {
            "job_id": job_id,
            "status": "queued",
            "progress": 0,
            "total": len(samples),
            "completed": 0,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "model_id": openrouter.model,
            "analyzer_mode": analyzer.mode,
            "result": None,
            "error": None,
            "_samples": samples,
            "_analyzer": analyzer,
            "_openrouter": openrouter,
        }
        _jobs[job_id] = job
        _trim_jobs()

    thread = threading.Thread(target=_run_job, args=(job_id,), name="safespace-model-test", daemon=True)
    thread.start()
    return 202, _public_job(job)


def get_model_test(job_id: str) -> dict[str, Any] | None:
    with _lock:
        job = _jobs.get(job_id)
        return _public_job(job) if job else None


def _run_job(job_id: str) -> None:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            return
        job["status"] = "running"
        samples = job["_samples"]
        analyzer = job["_analyzer"]
        openrouter = job["_openrouter"]

    try:
        margin = _uncertainty_margin()
        model_metrics = _EvaluationAccumulator()
        hybrid_metrics = _EvaluationAccumulator()
        llm_succeeded = 0
        llm_failed = 0
        llm_skipped = 0
        llm_calls = 0
        preview_rows: list[dict[str, Any]] = []

        def update_progress(completed: int) -> bool:
            with _lock:
                current = _jobs.get(job_id)
                if current is None:
                    return False
                current["completed"] = completed
                current["progress"] = round(completed / current["total"] * 100)
                return True

        def add_result(
            index: int,
            sample: dict[str, Any],
            scores: dict[str, float],
            model_labels: dict[str, bool],
            hybrid_labels: dict[str, bool],
            *,
            llm_labels: dict[str, bool] | None = None,
            llm_reason: str = "",
            llm_evidence: list[dict[str, Any]] | None = None,
            llm_moderator_checks: list[str] | None = None,
            uncertain_labels: list[str] | None = None,
            llm_error: dict[str, str] | None = None,
        ) -> None:
            model_metrics.add(sample["labels"], model_labels)
            hybrid_metrics.add(sample["labels"], hybrid_labels)
            changed = any(model_labels[label] != hybrid_labels[label] for label in LABEL_ORDER)
            changed_examples = sum(
                any(row["model_labels"][label] != row["hybrid_labels"][label] for label in LABEL_ORDER)
                for row in preview_rows
            )
            error_examples = sum(bool(row["llm_error"]) for row in preview_rows)
            if len(preview_rows) < 18 and (
                (changed and changed_examples < 10)
                or (llm_error is not None and error_examples < 8)
            ):
                preview_rows.append({
                    "index": index,
                    "text": sample["text"],
                    "truth": sample["labels"],
                    "model_scores": scores,
                    "model_labels": model_labels,
                    "llm_labels": llm_labels,
                    "llm_reason": llm_reason,
                    "llm_evidence": llm_evidence or [],
                    "llm_moderator_checks": llm_moderator_checks or [],
                    "hybrid_labels": hybrid_labels,
                    "hybrid_uses_llm": bool(uncertain_labels),
                    "uncertain_labels": uncertain_labels or [],
                    "llm_cost_usd": None,
                    "llm_error": llm_error,
                })

        concurrency = _llm_concurrency()
        completed_rows = 0
        pending: dict[Any, tuple[Any, ...]] = {}

        def run_one(item: tuple[int, dict[str, Any], dict[str, float], dict[str, bool], list[str]]) -> tuple[Any, ...]:
            _index, sample, _scores, model_labels, uncertain_labels = item
            try:
                llm_result = openrouter.classify(sample["text"])
                llm_labels = llm_result["labels"]
                hybrid_labels = {
                    label: llm_labels[label] if label in uncertain_labels else model_labels[label]
                    for label in LABEL_ORDER
                }
                return (
                    item,
                    llm_labels,
                    hybrid_labels,
                    llm_result["reason"],
                    llm_result["evidence"],
                    llm_result["moderator_checks"],
                    None,
                    llm_result.get("cost_usd"),
                )
            except OpenRouterError as exc:
                return item, None, model_labels, "", [], [], {"code": exc.code, "message": exc.message}, None

        def collect_finished(pool: ThreadPoolExecutor, *, wait_for_one: bool) -> bool:
            nonlocal completed_rows, llm_succeeded, llm_failed
            if not pending:
                return True
            done, _ = wait(
                tuple(pending),
                return_when=FIRST_COMPLETED,
                timeout=None if wait_for_one else 0,
            )
            for future in done:
                item, llm_labels, hybrid_labels, reason, evidence, moderator_checks, error, cost = future.result()
                index, sample, scores, model_labels, uncertain_labels = item
                pending.pop(future, None)
                add_result(
                    index,
                    sample,
                    scores,
                    model_labels,
                    hybrid_labels,
                    llm_labels=llm_labels,
                    llm_reason=reason,
                    llm_evidence=evidence,
                    llm_moderator_checks=moderator_checks,
                    uncertain_labels=uncertain_labels,
                    llm_error=error,
                )
                llm_succeeded += int(llm_labels is not None)
                llm_failed += int(error is not None)
                completed_rows += 1
                with _lock:
                    current = _jobs.get(job_id)
                    if current is None:
                        return False
                    current["completed"] = completed_rows
                    current["progress"] = round(completed_rows / current["total"] * 100)
                    if cost is not None:
                        current["cost_usd"] = float(current.get("cost_usd", 0.0)) + cost
            return update_progress(completed_rows)

        with ThreadPoolExecutor(max_workers=concurrency, thread_name_prefix="openrouter-test") as pool:
            for offset in range(0, len(samples), EVALUATION_BATCH_SIZE):
                batch = samples[offset : offset + EVALUATION_BATCH_SIZE]
                outcomes = analyzer.analyze_batch([sample["text"] for sample in batch])
                if len(outcomes) != len(batch):
                    raise RuntimeError("Model trả về số kết quả không khớp dataset.")

                for local_index, (sample, outcome) in enumerate(zip(batch, outcomes, strict=True)):
                    index = offset + local_index
                    scores = {label: float(outcome.scores.get(label, 0.0)) for label in LABEL_ORDER}
                    model_labels = {
                        label: scores[label] >= CANDIDATE_THRESHOLDS[label]
                        for label in LABEL_ORDER
                    }
                    uncertain_labels = [
                        label for label in LABEL_ORDER
                        if outcome.analysis_status != "COMPLETED"
                        or abs(scores[label] - CANDIDATE_THRESHOLDS[label]) <= margin
                    ]
                    if uncertain_labels:
                        item = (index, sample, scores, model_labels, uncertain_labels)
                        pending[pool.submit(run_one, item)] = item
                        llm_calls += 1
                        if len(pending) >= MAX_PENDING_LLM and not collect_finished(pool, wait_for_one=True):
                            return
                    else:
                        add_result(index, sample, scores, model_labels, model_labels)
                        llm_skipped += 1
                        completed_rows += 1

                if not update_progress(completed_rows):
                    return
                if not collect_finished(pool, wait_for_one=False):
                    return

            while pending:
                if not collect_finished(pool, wait_for_one=True):
                    return

        summary = {
            "total": len(samples),
            "llm_succeeded": llm_succeeded,
            "llm_failed": llm_failed,
            "llm_skipped": llm_skipped,
            "uncertainty_margin": margin,
            "cost_usd": _read_job_cost(job_id),
            "llm_calls_for_hybrid": llm_calls,
            "methods": {
                "model_only": model_metrics.result(),
                "model_plus_llm": hybrid_metrics.result(),
            },
        }
        with _lock:
            current = _jobs.get(job_id)
            if current is not None:
                current.update({"status": "completed", "progress": 100, "completed": len(samples), "result": {"summary": summary, "rows": preview_rows}})
    except Exception as exc:
        with _lock:
            current = _jobs.get(job_id)
            if current is not None:
                current.update({"status": "failed", "error": str(exc)[:240]})
    finally:
        with _lock:
            current = _jobs.get(job_id)
            if current is not None:
                current.pop("_samples", None)
                current.pop("_analyzer", None)
                current.pop("_openrouter", None)


class _EvaluationAccumulator:
    def __init__(self) -> None:
        self.rows = 0
        self.exact_matches = 0
        self.counts = {
            label: {"tp": 0, "fp": 0, "fn": 0, "tn": 0}
            for label in LABEL_ORDER
        }

    def add(self, truth: dict[str, bool], prediction: dict[str, bool]) -> None:
        self.rows += 1
        self.exact_matches += int(all(truth[label] == prediction[label] for label in LABEL_ORDER))
        for label in LABEL_ORDER:
            expected = bool(truth[label])
            actual = bool(prediction[label])
            if expected and actual:
                self.counts[label]["tp"] += 1
            elif not expected and actual:
                self.counts[label]["fp"] += 1
            elif expected and not actual:
                self.counts[label]["fn"] += 1
            else:
                self.counts[label]["tn"] += 1

    def result(self) -> dict[str, Any]:
        per_label: dict[str, dict[str, Any]] = {}
        f1_values: list[float] = []
        correct_pairs = 0
        for label in LABEL_ORDER:
            counts = self.counts[label]
            tp, fp, fn, tn = counts["tp"], counts["fp"], counts["fn"], counts["tn"]
            precision = tp / (tp + fp) if tp + fp else 0.0
            recall = tp / (tp + fn) if tp + fn else 0.0
            f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
            f1_values.append(f1)
            correct_pairs += tp + tn
            per_label[label] = {
                "precision": round(precision, 4),
                "recall": round(recall, 4),
                "f1": round(f1, 4),
                "support": tp + fn,
                "false_positives": fp,
                "false_negatives": fn,
            }
        total_pairs = self.rows * len(LABEL_ORDER)
        return {
            "sample_count": self.rows,
            "macro_f1": round(sum(f1_values) / len(f1_values), 4) if f1_values else 0.0,
            "label_accuracy": round(correct_pairs / total_pairs, 4) if total_pairs else 0.0,
            "exact_match": round(self.exact_matches / self.rows, 4) if self.rows else 0.0,
            "per_label": per_label,
        }


def _evaluate(rows: list[dict[str, Any]], prediction_key: str) -> dict[str, Any]:
    per_label: dict[str, dict[str, Any]] = {}
    f1_values: list[float] = []
    exact_matches = 0
    for row in rows:
        if all(row["truth"][label] == row[prediction_key][label] for label in LABEL_ORDER):
            exact_matches += 1

    total_pairs = len(rows) * len(LABEL_ORDER)
    correct_pairs = 0
    for label in LABEL_ORDER:
        tp = fp = fn = tn = 0
        for row in rows:
            expected = bool(row["truth"][label])
            actual = bool(row[prediction_key][label])
            if expected and actual:
                tp += 1
            elif not expected and actual:
                fp += 1
            elif expected and not actual:
                fn += 1
            else:
                tn += 1
            correct_pairs += int(expected == actual)
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        f1_values.append(f1)
        per_label[label] = {
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "f1": round(f1, 4),
            "support": tp + fn,
            "false_positives": fp,
            "false_negatives": fn,
        }

    return {
        "sample_count": len(rows),
        "macro_f1": round(sum(f1_values) / len(f1_values), 4) if f1_values else 0.0,
        "label_accuracy": round(correct_pairs / total_pairs, 4) if total_pairs else 0.0,
        "exact_match": round(exact_matches / len(rows), 4) if rows else 0.0,
        "per_label": per_label,
    }


def _uncertainty_margin() -> float:
    try:
        return min(0.4, max(0.0, float(os.environ.get("LLM_UNCERTAINTY_MARGIN", "0.15"))))
    except ValueError:
        return 0.15


def _llm_concurrency() -> int:
    try:
        return min(4, max(1, int(os.environ.get("OPENROUTER_CONCURRENCY", "2"))))
    except ValueError:
        return 2


def _read_job_cost(job_id: str) -> float | None:
    with _lock:
        job = _jobs.get(job_id, {})
        value = job.get("cost_usd")
        return round(value, 8) if value is not None else None


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    return {
        key: job.get(key)
        for key in (
            "job_id", "status", "progress", "total", "completed", "created_at",
            "model_id", "analyzer_mode", "result", "error", "cost_usd",
        )
    }


def _trim_jobs() -> None:
    completed = [job_id for job_id, job in _jobs.items() if job["status"] not in {"queued", "running"}]
    while len(_jobs) > 4 and completed:
        _jobs.pop(completed.pop(0), None)
