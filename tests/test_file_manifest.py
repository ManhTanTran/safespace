"""Tests for validating manifest values against exact Git blob bytes."""

from __future__ import annotations

import hashlib

import pytest

from scripts.verify_phase0_file_manifest import ManifestError, validate_manifest_data


def _valid_manifest(blob: bytes) -> dict:
    return {
        "file_count": 1,
        "files": [
            {
                "path": "README.md",
                "size": len(blob),
                "sha256": hashlib.sha256(blob).hexdigest(),
            }
        ],
    }


def test_manifest_accepts_hashes_of_exact_git_blob_bytes():
    blob = b"contents normalized and stored in the Git object\n"
    manifest = _valid_manifest(blob)
    assert validate_manifest_data(
        manifest,
        ["README.md", "PHASE0_FILE_MANIFEST.json"],
        lambda path: blob if path == "README.md" else b"",
    ) == 1


def test_manifest_rejects_wrong_blob_sha256():
    blob = b"committed bytes\n"
    manifest = _valid_manifest(blob)
    manifest["files"][0]["sha256"] = "0" * 64
    with pytest.raises(ManifestError, match="SHA-256 mismatch"):
        validate_manifest_data(manifest, ["README.md"], lambda _: blob)


def test_manifest_rejects_wrong_blob_size():
    blob = b"committed bytes\n"
    manifest = _valid_manifest(blob)
    manifest["files"][0]["size"] += 1
    with pytest.raises(ManifestError, match="size mismatch"):
        validate_manifest_data(manifest, ["README.md"], lambda _: blob)


def test_manifest_allows_additional_tracked_paths_not_listed_in_manifest():
    blob = b"committed bytes\n"
    manifest = _valid_manifest(blob)
    assert validate_manifest_data(
        manifest,
        ["README.md", "frontend/src/App.tsx"],
        lambda path: blob if path == "README.md" else b"",
    ) == 1


def test_manifest_rejects_paths_not_tracked_in_git():
    blob = b"committed bytes\n"
    manifest = _valid_manifest(blob)
    manifest["files"][0]["path"] = "missing.txt"
    with pytest.raises(ManifestError, match="not tracked in Git"):
        validate_manifest_data(manifest, ["README.md"], lambda _: blob)
