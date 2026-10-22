"""Load an exact local bundle, exercise contract smoke cases, and write a sanitized report."""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import math
from pathlib import Path
import platform
import statistics
import sys
import time
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml-service"))

from safespace_ml.bundle import BundleError, sha256_file, verify_bundle  # noqa: E402
from safespace_ml.contract_adapter import build_infer_response  # noqa: E402
from safespace_ml.inference import (  # noqa: E402
    BundleInference,
    InferenceResult,
    InputValidationError,
    validate_score_rows,
)


NORMAL_TEXT = "The meeting starts at 10 AM."
NEUTRAL_TEXT = "Please share the agenda before the meeting."


def timed(function: Callable[[], Any]) -> tuple[Any, float]:
    started = time.perf_counter()
    value = function()
    return value, time.perf_counter() - started


def _expect_input_rejected(engine: BundleInference, value: str) -> bool:
    try:
        engine.predict_batch([value])
    except InputValidationError:
        return True
    return False


def _validate_contract_response(response: Any) -> None:
    import yaml

    api = yaml.safe_load((ROOT / "contracts" / "ml-inference.openapi.yaml").read_text(encoding="utf-8"))
    schema = api["components"]["schemas"]["InferResponse"]
    if not set(schema["required"]).issubset(response.body):
        raise ValueError("Response is missing fields required by the OpenAPI contract.")
    if not set(response.body).issubset(schema["properties"]):
        raise ValueError("Response contains fields not declared by the OpenAPI contract.")
    score_schema = api["components"]["schemas"]["ToxicityScores"]
    scores = response.body.get("scores")
    if not isinstance(scores, dict) or set(scores) != set(score_schema["required"]):
        raise ValueError("Response scores do not contain the six contract labels.")
    for label, value in scores.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"Response score {label} is not numeric.")
        if not score_schema["properties"][label]["minimum"] <= value <= score_schema["properties"][label]["maximum"]:
            raise ValueError(f"Response score {label} is outside the contract range.")
    header = api["paths"]["/infer"]["post"]["responses"]["200"]["headers"]["X-Preprocessing-Version"]
    if header["schema"]["type"] != "string" or not response.headers.get("X-Preprocessing-Version"):
        raise ValueError("Preprocessing version header does not match the API contract.")


def run(bundle_dir: Path, repeat_count: int) -> dict[str, Any]:
    if repeat_count < 3:
        raise ValueError("Use at least three benchmark repetitions.")
    verified, verify_seconds = timed(lambda: verify_bundle(bundle_dir))
    if verified.manifest.get("activation_allowed") is not False:
        raise BundleError("Verification script expects an inactive draft release.")

    import torch
    import transformers

    torch.set_num_threads(1)
    torch.manual_seed(20261022)
    rss_before = None
    try:
        import psutil

        process = psutil.Process()
        rss_before = process.memory_info().rss
    except ImportError:
        process = None

    engine, load_seconds = timed(lambda: BundleInference.load_for_verification(bundle_dir, device="cpu"))
    if process is not None:
        rss_after = process.memory_info().rss
        model_rss_increase = max(0, rss_after - (rss_before or 0))
    else:
        model_rss_increase = None

    # One warm-up is excluded from the measured single and batch latency samples.
    engine.predict_batch([NORMAL_TEXT])
    single_samples: list[float] = []
    single_results = []
    for _ in range(repeat_count):
        result, elapsed = timed(lambda: engine.predict_batch([NORMAL_TEXT])[0])
        single_samples.append(elapsed * 1000)
        single_results.append(result)

    neutral_result = engine.predict_batch([NEUTRAL_TEXT])[0]
    batch_inputs = [NORMAL_TEXT, NEUTRAL_TEXT]
    batch_samples: list[float] = []
    for _ in range(repeat_count):
        result, elapsed = timed(lambda: engine.predict_batch(batch_inputs))
        if len(result) != len(batch_inputs):
            raise ValueError("Batch inference returned the wrong number of results.")
        batch_samples.append(elapsed * 1000)

    too_long_text = "status " * 400
    negative_cases = {
        "empty_input_rejected": _expect_input_rejected(engine, ""),
        "whitespace_input_rejected": _expect_input_rejected(engine, "   "),
        "over_256_tokens_rejected_without_truncation": _expect_input_rejected(engine, too_long_text),
        "over_5000_characters_rejected": _expect_input_rejected(engine, "x" * 5001),
    }
    if not all(negative_cases.values()):
        raise ValueError(f"An invalid-input smoke case was accepted: {negative_cases}")

    scores = validate_score_rows([single_results[-1].scores, neutral_result.scores])
    max_repeat_diff = max(
        abs(single_results[0].scores[label] - single_results[-1].scores[label])
        for label in single_results[-1].scores
    )
    if max_repeat_diff > 1e-6:
        raise ValueError(f"CPU inference did not repeat within tolerance 1e-6: {max_repeat_diff}")

    request = {
        "request_id": "phase02-smoke-001",
        "comment_text": NORMAL_TEXT,
        "content_version": 1,
        "expected_release_id": engine.manifest["release_id"],
    }
    contract_response = build_infer_response(request, single_results[-1], single_samples[-1])
    _validate_contract_response(contract_response)

    activation_guard = "blocked"
    try:
        BundleInference.load_for_serving(bundle_dir, device="cpu")
    except BundleError as exc:
        if "not approved" not in str(exc):
            raise
    else:
        activation_guard = "unexpectedly_allowed"
    if activation_guard != "blocked":
        raise ValueError("Inactive model release passed the serving activation gate.")

    max_score = max(score for row in scores for score in row.values())
    min_score = min(score for row in scores for score in row.values())
    report = {
        "report_version": "1.0.0",
        "verification_status": "PASS",
        "release_id": engine.manifest["release_id"],
        "source_run_id": engine.manifest["source_run_id"],
        "activation_allowed": engine.manifest["activation_allowed"],
        "model_sha256": engine.manifest["model_sha256"],
        "tokenizer_checksums": engine.manifest["tokenizer_checksums"],
        "preprocessing_version": engine.manifest["preprocessing_version"],
        "preprocessing_verified_from_notebook": engine.manifest.get("preprocessing_verified", False),
        "environment": {
            "os": platform.platform(),
            "processor": platform.processor() or "not-reported",
            "python": platform.python_version(),
            "torch": torch.__version__,
            "transformers": transformers.__version__,
            "tokenizers": importlib.metadata.version("tokenizers"),
            "safetensors": importlib.metadata.version("safetensors"),
            "device": "cpu",
            "torch_threads": torch.get_num_threads(),
        },
        "integrity": {
            "bundle_verification_seconds": round(verify_seconds, 4),
            "model_load_seconds_including_integrity_check": round(load_seconds, 4),
            "model_rss_increase_bytes": model_rss_increase,
            "head_shapes": engine.manifest["training_metadata"].get("classification_head_shapes"),
        },
        "smoke_cases": {
            "ordinary_comment": "PASS",
            "neutral_comment": "PASS",
            "batch_size_2": "PASS",
            "repeatability_max_absolute_score_difference": max_repeat_diff,
            "repeatability_tolerance": 1e-6,
            **{name: "PASS" for name in negative_cases},
            "finite_score_range": [min_score, max_score],
            "successful_inputs": 4,
            "rejected_inputs": len(negative_cases),
        },
        "contract": {
            "response_schema": "PASS",
            "response_body_fields": list(contract_response.body),
            "response_score_fields": list(contract_response.body["scores"]),
            "preprocessing_header": contract_response.headers["X-Preprocessing-Version"],
        },
        "latency_ms": {
            "warmup_runs_excluded": 1,
            "repetitions": repeat_count,
            "single_input_tokens": single_results[-1].token_count,
            "single_input_mean": round(statistics.mean(single_samples), 3),
            "single_input_median": round(statistics.median(single_samples), 3),
            "single_input_min": round(min(single_samples), 3),
            "batch_size": 2,
            "batch_mean": round(statistics.mean(batch_samples), 3),
            "batch_median": round(statistics.median(batch_samples), 3),
            "batch_min": round(min(batch_samples), 3),
            "benchmark_scope": "local CPU inference only; not end-to-end SafeSpace latency",
        },
        "sample_scores": single_results[-1].scores,
        "saved_prediction_comparison": {
            "status": "NOT_RUN",
            "reason": "Saved CSV contains IDs, labels, and probabilities but no exact source text inputs.",
        },
        "serving_activation_guard": activation_guard,
    }
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", required=True, type=Path, help="Local bundle directory outside Git")
    parser.add_argument("--report", type=Path, help="Sanitized JSON report path outside Git")
    parser.add_argument("--repeats", type=int, default=5)
    args = parser.parse_args()
    try:
        report = run(args.bundle, args.repeats)
        encoded = json.dumps(report, ensure_ascii=True, indent=2) + "\n"
        if args.report:
            report_path = args.report.resolve()
            if report_path.is_relative_to(ROOT.resolve()):
                parser.error("Report path must remain outside the Git checkout.")
            report_path.parent.mkdir(parents=True, exist_ok=True)
            report_path.write_text(encoded, encoding="utf-8")
        print(encoded, end="")
    except (BundleError, OSError, ValueError, ImportError, KeyError) as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
