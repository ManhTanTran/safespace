"""Fail-closed validation for a local SafeSpace model bundle."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
from typing import Any


LABEL_ORDER = (
    "toxic",
    "severe_toxic",
    "obscene",
    "threat",
    "insult",
    "identity_hate",
)

EXPECTED_FILES = frozenset(
    {
        "config.json",
        "model.safetensors",
        "tokenizer.json",
        "tokenizer_config.json",
        "manifest.json",
        "checksums.json",
    }
)
CHECKSUM_RE = re.compile(r"^[0-9a-f]{64}$")


class BundleError(ValueError):
    """Raised when a bundle is incomplete, inconsistent, or modified."""


@dataclass(frozen=True)
class VerifiedBundle:
    root: Path
    manifest: dict[str, Any]
    config: dict[str, Any]
    tokenizer_config: dict[str, Any]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _load_json(path: Path, description: str) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise BundleError(f"Could not read valid {description}.") from exc
    if not isinstance(value, dict):
        raise BundleError(f"{description} must be a JSON object.")
    return value


def _safe_file(root: Path, relative_name: str) -> Path:
    if (
        not isinstance(relative_name, str)
        or not relative_name
        or "\\" in relative_name
        or ":" in relative_name
        or "\x00" in relative_name
    ):
        raise BundleError("Checksum paths must be safe, relative POSIX paths.")
    relative = PurePosixPath(relative_name)
    if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
        raise BundleError("Checksum paths must stay inside the bundle directory.")
    root = root.resolve()
    path = root.joinpath(*relative.parts)
    try:
        path.resolve().relative_to(root)
    except (OSError, ValueError) as exc:
        raise BundleError("A bundle path resolves outside the bundle directory.") from exc
    if path.is_symlink():
        raise BundleError("Symlinks are not allowed in a model bundle.")
    return path


def _label_ids(config: dict[str, Any]) -> tuple[str, ...]:
    id2label = config.get("id2label")
    label2id = config.get("label2id")
    if not isinstance(id2label, dict) or not isinstance(label2id, dict):
        raise BundleError("Model config must include id2label and label2id mappings.")
    try:
        ordered = tuple(str(id2label[str(index)]) for index in range(len(LABEL_ORDER)))
        inverse = {str(label): int(index) for label, index in label2id.items()}
    except (KeyError, TypeError, ValueError) as exc:
        raise BundleError("Model label mappings are malformed.") from exc
    if ordered != LABEL_ORDER:
        raise BundleError("Model id2label order does not match the six-label contract.")
    if inverse != {label: index for index, label in enumerate(LABEL_ORDER)}:
        raise BundleError("Model label2id mapping does not match the six-label contract.")
    return ordered


def verify_bundle(bundle_dir: str | Path) -> VerifiedBundle:
    """Validate hashes, manifest, model config, and tokenizer config without loading weights."""

    root = Path(bundle_dir)
    if not root.is_dir():
        raise BundleError("Model bundle directory is missing.")
    if root.is_symlink():
        raise BundleError("Model bundle directory cannot be a symlink.")

    for name in EXPECTED_FILES:
        path = _safe_file(root, name)
        if not path.is_file():
            raise BundleError(f"Required bundle file is missing: {name}")

    actual_files: set[str] = set()
    for path in root.rglob("*"):
        if path.is_symlink():
            raise BundleError("Symlinks are not allowed in a model bundle.")
        if path.is_file():
            actual_files.add(path.relative_to(root).as_posix())
    if actual_files != EXPECTED_FILES:
        unexpected = sorted(actual_files - EXPECTED_FILES)
        missing = sorted(EXPECTED_FILES - actual_files)
        raise BundleError(
            f"Unexpected bundle contents (unexpected={unexpected}, missing={missing})."
        )

    manifest = _load_json(root / "manifest.json", "manifest")
    required_manifest = {
        "manifest_version",
        "release_id",
        "source_run_id",
        "base_model",
        "architecture",
        "num_labels",
        "label_order",
        "score_type",
        "calibrated",
        "max_length_tokens",
        "preprocessing_version",
        "model_sha256",
        "trusted_source_sha256",
        "tokenizer_checksums",
        "dependency_versions",
        "training_metadata",
        "evaluation_reference",
        "activation_allowed",
    }
    missing_manifest = sorted(required_manifest - manifest.keys())
    if missing_manifest:
        raise BundleError(f"Manifest fields are missing: {missing_manifest}.")
    if not isinstance(manifest["release_id"], str) or not manifest["release_id"].strip():
        raise BundleError("Manifest release_id must be a non-empty string.")
    if not isinstance(manifest["source_run_id"], str) or not manifest["source_run_id"].strip():
        raise BundleError("Manifest source_run_id must be a non-empty string.")
    if manifest["num_labels"] != len(LABEL_ORDER) or manifest["label_order"] != list(LABEL_ORDER):
        raise BundleError("Manifest label count/order does not match the contract.")
    if manifest["score_type"] != "sigmoid_score" or manifest["calibrated"] is not False:
        raise BundleError("Manifest must declare uncalibrated independent sigmoid scores.")
    if not isinstance(manifest["activation_allowed"], bool):
        raise BundleError("Manifest activation_allowed must be a boolean.")
    if (
        not isinstance(manifest["max_length_tokens"], int)
        or isinstance(manifest["max_length_tokens"], bool)
        or not 1 <= manifest["max_length_tokens"] <= 512
    ):
        raise BundleError("Manifest max_length_tokens is outside the supported model range.")
    if not isinstance(manifest["preprocessing_version"], str) or not manifest["preprocessing_version"].strip():
        raise BundleError("Manifest preprocessing_version must be a non-empty string.")

    checksums = _load_json(root / "checksums.json", "checksums")
    files = checksums.get("files")
    if checksums.get("schema_version") != "1.0.0" or not isinstance(files, dict):
        raise BundleError("checksums.json has an unsupported schema.")
    expected_hashed_files = EXPECTED_FILES - {"checksums.json"}
    if set(files) != expected_hashed_files:
        raise BundleError("checksums.json must cover every bundle file except itself.")
    for relative_name, expected_digest in files.items():
        path = _safe_file(root, relative_name)
        if not path.is_file():
            raise BundleError(f"Checksummed file is missing: {relative_name}")
        if not isinstance(expected_digest, str) or not CHECKSUM_RE.fullmatch(expected_digest):
            raise BundleError(f"Invalid SHA-256 entry for {relative_name}.")
        if sha256_file(path) != expected_digest:
            raise BundleError(f"SHA-256 verification failed for {relative_name}.")

    if manifest["model_sha256"] != files["model.safetensors"]:
        raise BundleError("Manifest model_sha256 does not match checksums.json.")
    trusted_source = manifest["trusted_source_sha256"]
    trusted_source_files = {
        "config.json",
        "model.safetensors",
        "tokenizer.json",
        "tokenizer_config.json",
    }
    if not isinstance(trusted_source, dict) or set(trusted_source) != trusted_source_files | {"results.zip"}:
        raise BundleError("Manifest trusted_source_sha256 does not cover the original source artifacts.")
    if any(
        not isinstance(value, str) or not CHECKSUM_RE.fullmatch(value)
        for value in trusted_source.values()
    ):
        raise BundleError("Manifest contains an invalid trusted source SHA-256.")
    if any(trusted_source[name] != files[name] for name in trusted_source_files):
        raise BundleError("Bundle file checksums differ from the trusted source artifact SHA-256 values.")
    training_metadata = manifest["training_metadata"]
    if (
        not isinstance(training_metadata, dict)
        or training_metadata.get("results_zip_sha256") != trusted_source["results.zip"]
    ):
        raise BundleError("Manifest results.zip SHA-256 differs from its trusted source digest.")
    tokenizer_checksums = manifest["tokenizer_checksums"]
    expected_tokenizer_files = {"tokenizer.json", "tokenizer_config.json"}
    if not isinstance(tokenizer_checksums, dict) or set(tokenizer_checksums) != expected_tokenizer_files:
        raise BundleError("Manifest tokenizer_checksums must cover both tokenizer files.")
    if any(tokenizer_checksums[name] != files[name] for name in expected_tokenizer_files):
        raise BundleError("Manifest tokenizer checksums do not match checksums.json.")

    config = _load_json(root / "config.json", "model config")
    if config.get("model_type") != "distilbert":
        raise BundleError("Model config is not a DistilBERT config.")
    if config.get("architectures") != ["DistilBertForSequenceClassification"]:
        raise BundleError("Model architecture does not match the supported classifier.")
    if config.get("problem_type") != "multi_label_classification":
        raise BundleError("Model config must declare multi-label classification.")
    _label_ids(config)
    if manifest["architecture"] != "DistilBertForSequenceClassification":
        raise BundleError("Manifest architecture does not match config.json.")
    if manifest["num_labels"] != len(config["id2label"]):
        raise BundleError("Manifest and model config label counts differ.")
    max_positions = config.get("max_position_embeddings")
    if not isinstance(max_positions, int) or manifest["max_length_tokens"] > max_positions:
        raise BundleError("Inference length exceeds model position embeddings.")

    tokenizer_config = _load_json(root / "tokenizer_config.json", "tokenizer config")
    if tokenizer_config.get("tokenizer_class") not in {"BertTokenizer", "BertTokenizerFast"}:
        raise BundleError("Unexpected tokenizer class for this model bundle.")
    if tokenizer_config.get("do_lower_case") is not True:
        raise BundleError("Tokenizer must preserve the verified lower-case behavior.")
    tokenizer_max = tokenizer_config.get("model_max_length")
    if not isinstance(tokenizer_max, int) or manifest["max_length_tokens"] > tokenizer_max:
        raise BundleError("Inference length exceeds tokenizer model_max_length.")
    if manifest["base_model"] not in {
        "distilbert/distilbert-base-uncased",
        "distilbert-base-uncased",
    }:
        raise BundleError("Unexpected base model in manifest.")

    return VerifiedBundle(root.resolve(), manifest, config, tokenizer_config)
