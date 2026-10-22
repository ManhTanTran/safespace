"""Pure metadata tests; integrity fixtures are never passed to a model loader."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys
import zipfile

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
from scripts.package_model_bundle import (  # noqa: E402
    MODEL_FILES,
    verify_pinned_digest,
    verify_extracted_run_matches_archive,
    verify_trusted_source_files,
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
        "trusted_source_sha256": {
            "results.zip": "a" * 64,
            **{name: _sha(payloads[name]) for name in MODEL_FILES},
        },
        "tokenizer_checksums": {
            "tokenizer.json": _sha(payloads["tokenizer.json"]),
            "tokenizer_config.json": _sha(payloads["tokenizer_config.json"]),
        },
        "dependency_versions": {"python": "test-only"},
        "training_metadata": {"results_zip_sha256": "a" * 64},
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


@pytest.mark.parametrize("replaced_file", ["config.json", "tokenizer.json"])
def test_bundle_rejects_replaced_file_after_internal_checksum_is_rewritten(tmp_path, replaced_file):
    bundle = tmp_path / "rewritten-checksum"
    _write_integrity_fixture(bundle)
    replacement = b"substituted payload with a valid new internal checksum"
    (bundle / replaced_file).write_bytes(replacement)
    checksums = json.loads((bundle / "checksums.json").read_text(encoding="utf-8"))
    checksums["files"][replaced_file] = _sha(replacement)
    (bundle / "checksums.json").write_text(json.dumps(checksums), encoding="utf-8")

    with pytest.raises(BundleError, match="trusted source artifact SHA-256"):
        verify_bundle(bundle)


@pytest.mark.parametrize("replaced_file", ["config.json", "tokenizer.json"])
def test_rewritten_archive_checksum_cannot_bypass_trusted_source_pin(tmp_path, replaced_file):
    run_dir = tmp_path / "source-run"
    checkpoint = run_dir / "best_model"
    checkpoint.mkdir(parents=True)
    source_files = {}
    trusted_digests = {}
    for name in MODEL_FILES:
        path = checkpoint / name
        payload = f"original trusted fixture: {name}".encode("utf-8")
        path.write_bytes(payload)
        source_files[name] = path
        trusted_digests[name] = _sha(payload)

    declared = {
        f"best_model/{name}": _sha(path.read_bytes())
        for name, path in source_files.items()
    }
    artifact_manifest = run_dir / "artifact_sha256.json"
    artifact_manifest.write_text(json.dumps(declared), encoding="utf-8")

    replacement = b"substituted artifact with a newly generated internal digest"
    source_files[replaced_file].write_bytes(replacement)
    declared[f"best_model/{replaced_file}"] = _sha(replacement)
    artifact_manifest.write_text(json.dumps(declared), encoding="utf-8")
    rewritten_manifest = json.loads(artifact_manifest.read_text(encoding="utf-8"))
    assert rewritten_manifest[f"best_model/{replaced_file}"] == _sha(
        source_files[replaced_file].read_bytes()
    )

    with pytest.raises(BundleError, match="trusted SHA-256"):
        verify_trusted_source_files(source_files, trusted_digests)


def test_pinned_results_zip_digest_rejects_a_substituted_archive(tmp_path):
    archive = tmp_path / "results.zip"
    original = b"original archive fixture"
    archive.write_bytes(original)
    expected = _sha(original)
    assert verify_pinned_digest(archive, expected, "results.zip") == expected
    archive.write_bytes(b"changed archive fixture")
    with pytest.raises(BundleError, match="trusted SHA-256"):
        verify_pinned_digest(archive, expected, "results.zip")


def _source_archive_fixture(tmp_path):
    run_dir = tmp_path / "safespace_runs" / "test-run"
    checkpoint = run_dir / "best_model"
    checkpoint.mkdir(parents=True)
    payloads = {
        "best_model/config.json": b"config fixture",
        "best_model/model.safetensors": b"weight fixture bytes; never loaded",
        "best_model/tokenizer.json": b"tokenizer fixture",
        "best_model/tokenizer_config.json": b"tokenizer config fixture",
        "test_metrics.json": b"metrics fixture",
    }
    for relative_name, payload in payloads.items():
        path = run_dir / relative_name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
    declared = {name: _sha(payload) for name, payload in payloads.items()}
    (run_dir / "artifact_sha256.json").write_text(json.dumps(declared), encoding="utf-8")
    archive_path = tmp_path / "results.zip"
    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_STORED) as archive:
        for relative_name in [*payloads, "artifact_sha256.json"]:
            archive.write(run_dir / relative_name, f"safespace_runs/test-run/{relative_name}")
    return run_dir, archive_path, declared, hashlib.sha256(archive_path.read_bytes()).hexdigest()


def test_extracted_run_is_bound_to_the_original_zip(tmp_path):
    run_dir, archive_path, declared, trusted_zip_sha = _source_archive_fixture(tmp_path)
    assert verify_extracted_run_matches_archive(
        run_dir, archive_path, declared, trusted_zip_sha
    ) == trusted_zip_sha


@pytest.mark.parametrize("replaced_file", ["config.json", "tokenizer.json"])
def test_rewritten_internal_checksum_cannot_hide_run_directory_substitution(tmp_path, replaced_file):
    run_dir, archive_path, declared, trusted_zip_sha = _source_archive_fixture(tmp_path)
    path = run_dir / "best_model" / replaced_file
    path.write_bytes(b"substituted after extraction")
    declared[f"best_model/{replaced_file}"] = _sha(path.read_bytes())
    (run_dir / "artifact_sha256.json").write_text(json.dumps(declared), encoding="utf-8")
    assert declared[f"best_model/{replaced_file}"] == _sha(path.read_bytes())

    with pytest.raises(BundleError, match="differs from original results.zip|artifact_sha256.json|size differs"):
        verify_extracted_run_matches_archive(
            run_dir, archive_path, declared, trusted_zip_sha
        )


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
