"""Pure metadata tests; integrity fixtures are never passed to a model loader."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys

import pytest
import yaml
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ml-service"))

from safespace_ml.bundle import BundleError, EXPECTED_FILES, LABEL_ORDER, verify_bundle  # noqa: E402
from safespace_ml.contract_adapter import (  # noqa: E402
    ContractInputError,
    ReleaseUnavailableError,
    build_infer_response,
    build_service_error,
)
from safespace_ml.inference import (  # noqa: E402
    InferenceResult,
    InputValidationError,
    InvalidModelOutput,
    validate_comment_texts,
    validate_score_rows,
)


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _write_integrity_fixture(root: Path, *, wrong_labels: bool = False, wrong_checksum: bool = False) -> None:
    """Create tiny metadata-only fixture bytes; this is not a valid or loadable checkpoint."""
    root.mkdir(parents=True)
    label_order = list(LABEL_ORDER)
    config_labels = list(label_order)
    if wrong_labels:
        config_labels[0], config_labels[1] = config_labels[1], config_labels[0]
    config = {
        "model_type": "distilbert",
        "architectures": ["DistilBertForSequenceClassification"],
        "problem_type": "multi_label_classification",
        "id2label": {str(i): label for i, label in enumerate(config_labels)},
        "label2id": {label: i for i, label in enumerate(config_labels)},
        "max_position_embeddings": 512,
        "vocab_size": 30522,
    }
    tokenizer_config = {"tokenizer_class": "BertTokenizer", "do_lower_case": True, "model_max_length": 512}
    payloads = {
        "config.json": json.dumps(config).encode(),
        "model.safetensors": b"integrity-test-bytes-only; never loaded as weights",
        "tokenizer.json": b"{}",
        "tokenizer_config.json": json.dumps(tokenizer_config).encode(),
    }
    for name, data in payloads.items():
        (root / name).write_bytes(data)
    manifest = {
        "manifest_version": "1.0.0",
        "release_id": "test-only-metadata-fixture",
        "source_run_id": "test-only",
        "base_model": "distilbert/distilbert-base-uncased",
        "architecture": "DistilBertForSequenceClassification",
        "num_labels": 6,
        "label_order": label_order,
        "score_type": "sigmoid_score",
        "calibrated": False,
        "max_length_tokens": 256,
        "preprocessing_version": "test-only",
        "model_sha256": _sha(payloads["model.safetensors"]),
        "tokenizer_checksums": {
            "tokenizer.json": _sha(payloads["tokenizer.json"]),
            "tokenizer_config.json": _sha(payloads["tokenizer_config.json"]),
        },
        "dependency_versions": {"python": "test-only"},
        "training_metadata": {},
        "evaluation_reference": {},
        "activation_allowed": False,
    }
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    checksummed = {
        name: _sha((root / name).read_bytes())
        for name in EXPECTED_FILES - {"checksums.json"}
    }
    if wrong_checksum:
        checksummed["model.safetensors"] = "0" * 64
    (root / "checksums.json").write_text(
        json.dumps({"schema_version": "1.0.0", "files": checksummed}), encoding="utf-8"
    )


def test_repository_manifest_matches_manifest_schema():
    schema = json.loads((ROOT / "ml-service/model_bundle/manifest.schema.json").read_text(encoding="utf-8"))
    manifest = json.loads((ROOT / "ml-service/model_bundle/model_manifest.draft.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema).validate(manifest)
    assert manifest["activation_allowed"] is False


def test_static_bundle_verifier_rejects_missing_artifact(tmp_path):
    bundle = tmp_path / "missing-model"
    bundle.mkdir()
    with pytest.raises(BundleError, match="Required bundle file is missing"):
        verify_bundle(bundle)


def test_static_bundle_verifier_rejects_checksum_mismatch(tmp_path):
    bundle = tmp_path / "wrong-checksum"
    _write_integrity_fixture(bundle, wrong_checksum=True)
    with pytest.raises(BundleError, match="SHA-256 verification failed"):
        verify_bundle(bundle)


def test_static_bundle_verifier_rejects_wrong_label_mapping(tmp_path):
    bundle = tmp_path / "wrong-labels"
    _write_integrity_fixture(bundle, wrong_labels=True)
    with pytest.raises(BundleError, match="id2label order"):
        verify_bundle(bundle)


def test_input_validation_rejects_empty_and_over_contract_limit():
    with pytest.raises(InputValidationError, match="empty"):
        validate_comment_texts(["   "])
    with pytest.raises(InputValidationError, match="5000-character"):
        validate_comment_texts(["x" * 5001])
    assert validate_comment_texts(["status update"])[0] == "status update"


def test_score_validation_requires_exact_finite_six_label_output():
    valid = {label: 0.5 for label in LABEL_ORDER}
    assert list(validate_score_rows([valid])[0]) == list(LABEL_ORDER)
    with pytest.raises(InvalidModelOutput, match="exactly the six"):
        validate_score_rows([{label: 0.5 for label in LABEL_ORDER[:-1]}])
    non_finite = dict(valid, threat=float("nan"))
    with pytest.raises(InvalidModelOutput, match="finite"):
        validate_score_rows([non_finite])
    out_of_range = dict(valid, toxic=1.01)
    with pytest.raises(InvalidModelOutput, match=r"\[0, 1\]"):
        validate_score_rows([out_of_range])


def test_response_adapter_matches_openapi_body_and_version_header():
    scores = {label: 0.25 for label in LABEL_ORDER}
    prediction = InferenceResult(
        scores=scores,
        release_id="safespace-distilbert-test-draft1",
        score_type="sigmoid_score",
        calibrated=False,
        preprocessing_version="safespace.raw-comment-distilbert-tokenize.v1",
        token_count=8,
    )
    request = {
        "request_id": "contract-test-1",
        "comment_text": "A neutral status update.",
        "content_version": 1,
        "expected_release_id": prediction.release_id,
    }
    response = build_infer_response(request, prediction, 12.5)
    api = yaml.safe_load((ROOT / "contracts/ml-inference.openapi.yaml").read_text(encoding="utf-8"))
    schema = api["components"]["schemas"]["InferResponse"]
    required = set(schema["required"])
    assert required.issubset(response.body)
    assert set(response.body).issubset(schema["properties"])
    score_schema = api["components"]["schemas"]["ToxicityScores"]
    assert set(response.body["scores"]) == set(score_schema["required"])
    for label, value in response.body["scores"].items():
        assert isinstance(value, (int, float)) and not isinstance(value, bool)
        assert score_schema["properties"][label]["minimum"] <= value <= score_schema["properties"][label]["maximum"]
    assert response.status_code == 200
    assert response.body["scores"] == scores
    assert list(response.body["scores"]) == list(LABEL_ORDER)
    assert response.headers == {"X-Preprocessing-Version": prediction.preprocessing_version}
    assert api["paths"]["/infer"]["post"]["responses"]["200"]["headers"]["X-Preprocessing-Version"]["required"]


def test_response_adapter_fails_closed_for_wrong_release_or_invalid_request():
    prediction = InferenceResult(
        scores={label: 0.1 for label in LABEL_ORDER},
        release_id="release-a",
        score_type="sigmoid_score",
        calibrated=False,
        preprocessing_version="preprocess-v1",
        token_count=8,
    )
    base = {
        "request_id": "contract-test-2",
        "comment_text": "A neutral status update.",
        "content_version": 1,
        "expected_release_id": "release-b",
    }
    with pytest.raises(ReleaseUnavailableError):
        build_infer_response(base, prediction, 1.0)
    with pytest.raises(ContractInputError):
        build_infer_response(dict(base, expected_release_id="release-a", extra="not-allowed"), prediction, 1.0)


def test_service_errors_match_contract_required_fields():
    api = yaml.safe_load((ROOT / "contracts/ml-inference.openapi.yaml").read_text(encoding="utf-8"))
    schema = api["components"]["schemas"]["ServiceError"]
    for status in (422, 503):
        response = build_service_error("request-err-1", "INVALID_INPUT", "Request rejected.", status)
        assert response.status_code == status
        assert set(response.body) == set(schema["required"])
