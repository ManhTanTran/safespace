"""Mapping from model predictions to the frozen ML inference contract."""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Mapping

from .bundle import LABEL_ORDER
from .inference import InferenceResult, InputValidationError, validate_comment_texts, validate_score_rows


class ContractInputError(InputValidationError):
    """Invalid request for POST /infer (HTTP 422)."""


class ReleaseUnavailableError(RuntimeError):
    """Requested model release is not loaded (HTTP 503)."""


@dataclass(frozen=True)
class ContractResponse:
    status_code: int
    body: dict[str, Any]
    headers: dict[str, str]


def build_infer_response(
    request: Mapping[str, Any], prediction: InferenceResult, inference_latency_ms: float
) -> ContractResponse:
    required = {"request_id", "comment_text", "content_version", "expected_release_id"}
    if not isinstance(request, Mapping) or set(request) != required:
        raise ContractInputError("Request fields do not match the inference contract.")
    if not isinstance(request["request_id"], str) or not request["request_id"].strip():
        raise ContractInputError("request_id must be a non-empty string.")
    if (
        isinstance(request["content_version"], bool)
        or not isinstance(request["content_version"], int)
        or request["content_version"] < 1
    ):
        raise ContractInputError("content_version must be a positive integer.")
    try:
        validate_comment_texts([request["comment_text"]])
    except InputValidationError as exc:
        raise ContractInputError(str(exc)) from exc
    if not isinstance(request["expected_release_id"], str) or not request["expected_release_id"].strip():
        raise ContractInputError("expected_release_id must be a non-empty string.")
    if request["expected_release_id"] != prediction.release_id:
        raise ReleaseUnavailableError("Requested model release is not loaded.")
    if isinstance(inference_latency_ms, bool) or not math.isfinite(float(inference_latency_ms)) or inference_latency_ms < 0:
        raise ValueError("inference_latency_ms must be a finite non-negative number.")

    scores = validate_score_rows([prediction.scores])[0]
    if tuple(scores) != LABEL_ORDER:
        raise ValueError("Score order does not match the contract.")
    return ContractResponse(
        status_code=200,
        body={
            "request_id": request["request_id"],
            "content_version": request["content_version"],
            "release_id": prediction.release_id,
            "score_type": prediction.score_type,
            "calibrated": prediction.calibrated,
            "scores": scores,
            "inference_latency_ms": float(inference_latency_ms),
        },
        # Additive header retains the v1 response body shape (additionalProperties=false).
        headers={"X-Preprocessing-Version": prediction.preprocessing_version},
    )


def build_service_error(
    request_id: str, code: str, message: str, status_code: int
) -> ContractResponse:
    if status_code not in {422, 503}:
        raise ValueError("Inference errors must use HTTP 422 or 503.")
    if not isinstance(request_id, str) or not request_id:
        raise ValueError("request_id must be preserved in service errors.")
    if not isinstance(code, str) or not code or not isinstance(message, str) or not message:
        raise ValueError("Service error code and message must be non-empty strings.")
    return ContractResponse(
        status_code=status_code,
        body={"code": code, "message": message, "request_id": request_id},
        headers={},
    )
