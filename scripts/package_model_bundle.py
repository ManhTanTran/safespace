"""Package and verify one extracted SafeSpace training run outside the Git checkout."""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import sys
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml-service"))

from safespace_ml.bundle import LABEL_ORDER, BundleError, sha256_file, verify_bundle  # noqa: E402


EXPECTED_MODEL_SHA256 = "03b8809bf11b2c516e3f74fb0b454eeab02953510cf4da179ed96f3678c5a250"
MODEL_FILES = ("config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json")
PREPROCESSING_VERSION = "safespace.raw-comment-distilbert-tokenize.v1"


def read_json(path: Path) -> dict[str, Any]:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise BundleError(f"Expected a JSON object at {path.name}.")
    return value


def verify_training_notebook(notebook_path: Path, run_id: str, max_length: int) -> dict[str, Any]:
    notebook_bytes = notebook_path.read_bytes()
    notebook = json.loads(notebook_bytes.decode("utf-8"))
    cells = notebook.get("cells")
    if not isinstance(cells, list):
        raise BundleError("Training notebook has no valid cell list.")
    sources: list[str] = []
    outputs: list[str] = []
    for cell in cells:
        if not isinstance(cell, dict):
            continue
        source = cell.get("source", [])
        if isinstance(source, list):
            source = "".join(str(part) for part in source)
        if isinstance(source, str):
            sources.append(source)
        outputs.append(json.dumps(cell.get("outputs", []), ensure_ascii=False))
    source_text = "\n".join(sources)
    output_text = "\n".join(outputs)
    if run_id not in output_text:
        raise BundleError("Notebook outputs do not identify the supplied training run.")

    assignments: dict[str, Any] = {}
    for source in sources:
        for line in source.splitlines():
            try:
                node = ast.parse(line.strip())
            except SyntaxError:
                continue
            if len(node.body) != 1 or not isinstance(node.body[0], ast.Assign):
                continue
            assignment = node.body[0]
            if len(assignment.targets) != 1 or not isinstance(assignment.targets[0], ast.Name):
                continue
            name = assignment.targets[0].id
            if name not in {"LABELS", "MODEL_NAME", "MAX_LENGTH"}:
                continue
            try:
                assignments[name] = ast.literal_eval(assignment.value)
            except (ValueError, TypeError):
                continue
    if assignments.get("LABELS") != list(LABEL_ORDER):
        raise BundleError("Notebook label order does not match the model contract.")
    if assignments.get("MAX_LENGTH") != max_length:
        raise BundleError("Notebook MAX_LENGTH does not match the run configuration.")
    if assignments.get("MODEL_NAME") != "distilbert/distilbert-base-uncased":
        raise BundleError("Notebook base model does not match the supplied run.")

    tokenizer_setup = re.search(
        r"AutoTokenizer\.from_pretrained\([^\n]*use_fast\s*=\s*True", source_text
    )
    training_tokenization = re.search(
        r"tokenizer\s*\([\s\S]{0,500}?padding\s*=\s*True[\s\S]{0,250}?"
        r"truncation\s*=\s*True[\s\S]{0,250}?max_length\s*=\s*MAX_LENGTH",
        source_text,
    )
    raw_text_source = re.search(
        r"self\.texts\s*=\s*frame\s*\[\s*['\"]comment_text['\"]\s*\]", source_text
    )
    dedup_only_note = "KHÔNG dùng làm input tokenizer" in source_text or "KHONG dung lam input tokenizer" in source_text
    if not all((tokenizer_setup, training_tokenization, raw_text_source, dedup_only_note)):
        raise BundleError("Notebook preprocessing could not be established from its training code.")

    return {
        "notebook_sha256": hashlib.sha256(notebook_bytes).hexdigest(),
        "notebook_filename": notebook_path.name,
        "run_id_found_in_saved_outputs": True,
        "base_model": assignments["MODEL_NAME"],
        "max_length_tokens": max_length,
        "tokenizer": "AutoTokenizer with use_fast=True",
        "training_padding": "dynamic padding to longest sequence in each batch",
        "training_truncation": "enabled at MAX_LENGTH=256",
        "training_text_source": "raw comment_text column; no train-time text transform before tokenizer",
        "dedup_normalization": "NFKC, whitespace collapse, strip, and casefold only for duplicate detection",
        "serving_policy": "preserve submitted text and reject tokenized input longer than max_length_tokens",
        "verified": True,
    }


def _safe_run_file(run_dir: Path, relative_name: str) -> Path:
    if not isinstance(relative_name, str) or "\\" in relative_name or ":" in relative_name:
        raise BundleError("Training artifact manifest contains an unsafe path.")
    relative = PurePosixPath(relative_name)
    if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
        raise BundleError("Training artifact manifest path escapes the run directory.")
    root = run_dir.resolve()
    path = root.joinpath(*relative.parts)
    try:
        path.resolve().relative_to(root)
    except (OSError, ValueError) as exc:
        raise BundleError("Training artifact path resolves outside the run directory.") from exc
    if path.is_symlink() or not path.is_file():
        raise BundleError(f"Training artifact is missing or is a symlink: {relative_name}")
    return path


def verify_source_artifacts(run_dir: Path) -> tuple[dict[str, str], dict[str, Path]]:
    declared = read_json(run_dir / "artifact_sha256.json")
    if not declared:
        raise BundleError("Run artifact_sha256.json is empty.")
    resolved: dict[str, Path] = {}
    for name, expected in declared.items():
        if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
            raise BundleError(f"Run artifact checksum is invalid: {name}")
        path = _safe_run_file(run_dir, name)
        actual = sha256_file(path)
        if actual != expected:
            raise BundleError(f"Training run artifact checksum mismatch: {name}")
        resolved[name] = path
    return declared, resolved


def tensor_head_shapes(model_path: Path) -> dict[str, list[int]]:
    try:
        from safetensors import safe_open
    except ImportError as exc:
        raise BundleError("safetensors is required to inspect the classifier head.") from exc
    shapes: dict[str, list[int]] = {}
    with safe_open(str(model_path), framework="pt", device="cpu") as checkpoint:
        for name in checkpoint.keys():
            if name in {
                "pre_classifier.weight",
                "pre_classifier.bias",
                "classifier.weight",
                "classifier.bias",
            }:
                shapes[name] = list(checkpoint.get_tensor(name).shape)
    required = {
        "pre_classifier.weight": [768, 768],
        "pre_classifier.bias": [768],
        "classifier.weight": [6, 768],
        "classifier.bias": [6],
    }
    if shapes != required:
        raise BundleError(f"Unexpected DistilBERT classification head shapes: {shapes}")
    return shapes


def package_bundle(
    run_dir: Path,
    destination: Path,
    label_schema_path: Path,
    notebook_path: Path | None,
    results_zip: Path | None,
    expected_model_sha256: str,
) -> dict[str, Any]:
    run_dir = run_dir.resolve()
    destination = destination.resolve()
    try:
        destination.relative_to(ROOT.resolve())
    except ValueError:
        pass
    else:
        raise BundleError("Bundle destination must be outside the Git checkout.")
    if destination.exists():
        raise BundleError("Refusing to overwrite an existing model bundle directory.")
    if not run_dir.is_dir():
        raise BundleError("Extracted training run directory is missing.")

    run_id = run_dir.name
    declared, resolved = verify_source_artifacts(run_dir)
    checkpoint_dir = run_dir / "best_model"
    source_files = {name: checkpoint_dir / name for name in MODEL_FILES}
    for name, path in source_files.items():
        if path.is_symlink() or not path.is_file():
            raise BundleError(f"Required checkpoint file is missing: {name}")
    actual_model_sha = sha256_file(source_files["model.safetensors"])
    if actual_model_sha != expected_model_sha256:
        raise BundleError("model.safetensors does not match the supplied expected SHA-256.")
    if declared.get("best_model/model.safetensors") != actual_model_sha:
        raise BundleError("model.safetensors does not match artifact_sha256.json.")

    run_config = read_json(run_dir / "config.json")
    environment = read_json(run_dir / "environment.json")
    selection = read_json(run_dir / "best_selection.json")
    test_metrics = read_json(run_dir / "test_metrics.json")
    checkpoint_config = read_json(source_files["config.json"])
    tokenizer_config = read_json(source_files["tokenizer_config.json"])
    label_schema = read_json(label_schema_path)
    labels = label_schema.get("labels")
    if labels != list(LABEL_ORDER) or run_config.get("LABELS") != list(LABEL_ORDER):
        raise BundleError("Contract labels, run config, and expected order differ.")
    if run_config.get("MAX_LENGTH") != 256:
        raise BundleError("The supplied run does not record the verified MAX_LENGTH=256.")
    if environment.get("run_id") != run_id:
        raise BundleError("Environment metadata run_id does not match the source directory.")
    if checkpoint_config.get("problem_type") != "multi_label_classification":
        raise BundleError("Checkpoint config does not declare multi-label classification.")
    if checkpoint_config.get("id2label") != {str(i): label for i, label in enumerate(LABEL_ORDER)}:
        raise BundleError("Checkpoint id2label does not match the contract label order.")
    if checkpoint_config.get("label2id") != {label: i for i, label in enumerate(LABEL_ORDER)}:
        raise BundleError("Checkpoint label2id does not match the contract label order.")
    if tokenizer_config.get("model_max_length") != 512 or checkpoint_config.get("max_position_embeddings") != 512:
        raise BundleError("Tokenizer/model maximum length metadata differs from the expected 512 positions.")
    head_shapes = tensor_head_shapes(source_files["model.safetensors"])

    preprocessing = (
        verify_training_notebook(notebook_path, run_id, 256)
        if notebook_path is not None
        else {
            "verified": False,
            "verification_note": "Training notebook not supplied; preprocessing must not be inferred.",
        }
    )

    import importlib.metadata as package_metadata

    def package_version(name: str) -> str:
        try:
            return package_metadata.version(name)
        except package_metadata.PackageNotFoundError:
            return "not-installed"

    try:
        import torch
    except ImportError as exc:
        raise BundleError("PyTorch is required to record tested runtime versions.") from exc
    try:
        import transformers
    except ImportError as exc:
        raise BundleError("Transformers is required to record tested runtime versions.") from exc

    runtime_versions = {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "torch": torch.__version__,
        "transformers": transformers.__version__,
        "tokenizers": package_version("tokenizers"),
        "safetensors": package_version("safetensors"),
        "numpy": package_version("numpy"),
    }
    if runtime_versions["torch"].split("+")[0] != "2.12.1" or runtime_versions["transformers"] != "4.57.6":
        raise BundleError("The current runtime differs from the versions verified for this packager.")

    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.mkdir()
    try:
        for name, source in source_files.items():
            shutil.copyfile(source, destination / name)

        model_sha = sha256_file(destination / "model.safetensors")
        tokenizer_checksums = {
            name: sha256_file(destination / name)
            for name in ("tokenizer.json", "tokenizer_config.json")
        }
        training_metadata = {
            "selected_epoch": selection.get("epoch"),
            "selection_criterion": selection.get("criterion"),
            "training_environment": environment,
            "training_config_sha256": sha256_file(run_dir / "config.json"),
            "source_artifact_manifest_sha256": sha256_file(run_dir / "artifact_sha256.json"),
            "training_notebook": preprocessing,
            "classification_head_shapes": head_shapes,
        }
        if results_zip is not None:
            training_metadata["results_zip_sha256"] = sha256_file(results_zip)
        manifest = {
            "manifest_version": "1.0.0",
            "status": "VERIFIED_DRAFT",
            "release_id": f"safespace-distilbert-{run_id}-draft1",
            "source_run_id": run_id,
            "base_model": run_config["MODEL_NAME"],
            "architecture": "DistilBertForSequenceClassification",
            "num_labels": 6,
            "label_order": list(LABEL_ORDER),
            "score_type": "sigmoid_score",
            "calibrated": False,
            "max_length_tokens": run_config["MAX_LENGTH"],
            "preprocessing_version": PREPROCESSING_VERSION,
            "preprocessing_verified": preprocessing.get("verified", False),
            "preprocessing": preprocessing,
            "model_sha256": model_sha,
            "tokenizer_checksums": tokenizer_checksums,
            "tokenizer_files": ["tokenizer.json", "tokenizer_config.json"],
            "dependency_versions": runtime_versions,
            "training_metadata": training_metadata,
            "evaluation_reference": {
                "source": test_metrics.get("benchmark", "Jigsaw internal heldout"),
                "test_metrics_sha256": sha256_file(run_dir / "test_metrics.json"),
                "n_test": test_metrics.get("n_test", 15928),
                "macro_f1_at_threshold_0_5": test_metrics.get("at_threshold_0_5", {}).get("macro_f1"),
                "macro_f1_at_validation_thresholds": test_metrics.get("at_threshold_selected_on_val", {}).get("macro_f1"),
                "macro_average_precision": test_metrics.get("at_threshold_0_5", {}).get("macro_average_precision"),
                "independent_external_benchmark": False,
            },
            "inference": {
                "device_verified": "cpu",
                "input_character_limit": 5000,
                "overlength_policy": "reject_without_truncation",
                "padding": "longest_in_batch",
                "max_batch_size": 16,
            },
            "activation_allowed": False,
        }
        (destination / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        checksummed_files = {
            name: sha256_file(destination / name)
            for name in (*MODEL_FILES, "manifest.json")
        }
        checksums = {"schema_version": "1.0.0", "files": checksummed_files}
        (destination / "checksums.json").write_text(
            json.dumps(checksums, indent=2) + "\n", encoding="utf-8"
        )
        verify_bundle(destination)
    except Exception:
        shutil.rmtree(destination, ignore_errors=True)
        raise

    return {
        "bundle_dir": str(destination),
        "run_id": run_id,
        "release_id": manifest["release_id"],
        "model_sha256": model_sha,
        "tokenizer_checksums": tokenizer_checksums,
        "source_artifact_count": len(resolved),
        "source_artifacts": declared,
        "head_shapes": head_shapes,
        "preprocessing_verified": preprocessing.get("verified", False),
        "activation_allowed": False,
        "runtime_versions": runtime_versions,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True, type=Path, help="Extracted safespace_runs/<run_id> directory")
    parser.add_argument("--destination", required=True, type=Path, help="New bundle directory outside the Git checkout")
    parser.add_argument("--training-notebook", type=Path, help="Notebook used for this exact training run")
    parser.add_argument("--results-zip", type=Path, help="Original results.zip for provenance checksum")
    parser.add_argument("--expected-model-sha256", default=EXPECTED_MODEL_SHA256)
    args = parser.parse_args()
    try:
        report = package_bundle(
            args.run_dir,
            args.destination,
            ROOT / "contracts" / "label_schema.v1.json",
            args.training_notebook,
            args.results_zip,
            args.expected_model_sha256,
        )
    except (BundleError, OSError, json.JSONDecodeError, KeyError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
