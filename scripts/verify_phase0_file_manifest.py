"""Verify PHASE0_FILE_MANIFEST.json against committed Git blob bytes."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
from typing import Any, Callable, Iterable


ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = "PHASE0_FILE_MANIFEST.json"
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class ManifestError(ValueError):
    """Raised when the repository file manifest differs from Git blobs."""


def validate_manifest_data(
    manifest: Any,
    tracked_paths: Iterable[str],
    read_blob: Callable[[str], bytes],
) -> int:
    """Validate the complete tracked-file list using exact committed blob bytes."""
    if not isinstance(manifest, dict):
        raise ManifestError("Manifest must be a JSON object.")
    entries = manifest.get("files")
    if not isinstance(entries, list):
        raise ManifestError("Manifest files must be a list.")
    if isinstance(manifest.get("file_count"), bool) or manifest.get("file_count") != len(entries):
        raise ManifestError("Manifest file_count does not match its entries.")

    expected_paths = set(tracked_paths) - {MANIFEST_PATH}
    entry_paths: list[str] = []
    for entry in entries:
        if not isinstance(entry, dict):
            raise ManifestError("Each manifest entry must be an object.")
        path = entry.get("path")
        if not isinstance(path, str) or not path or "\\" in path:
            raise ManifestError("Manifest paths must be non-empty POSIX paths.")
        relative = PurePosixPath(path)
        if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
            raise ManifestError(f"Unsafe manifest path: {path}")
        entry_paths.append(path)
    if len(entry_paths) != len(set(entry_paths)):
        raise ManifestError("Manifest contains duplicate paths.")
    if set(entry_paths) != expected_paths:
        missing = sorted(expected_paths - set(entry_paths))
        extra = sorted(set(entry_paths) - expected_paths)
        raise ManifestError(f"Manifest path coverage differs from Git (missing={missing}, extra={extra}).")

    by_path = {entry["path"]: entry for entry in entries}
    for path in sorted(expected_paths):
        entry = by_path[path]
        size = entry.get("size")
        digest = entry.get("sha256")
        if isinstance(size, bool) or not isinstance(size, int) or size < 0:
            raise ManifestError(f"Invalid size for {path}.")
        if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
            raise ManifestError(f"Invalid SHA-256 for {path}.")
        blob = read_blob(path)
        if len(blob) != size:
            raise ManifestError(f"Git blob size mismatch for {path}.")
        if hashlib.sha256(blob).hexdigest() != digest:
            raise ManifestError(f"Git blob SHA-256 mismatch for {path}.")
    return len(entries)


def _git_blob(path: str) -> bytes:
    return subprocess.check_output(
        ["git", "-C", str(ROOT), "cat-file", "blob", f"HEAD:{path}"]
    )


def _head_paths() -> list[str]:
    raw = subprocess.check_output(
        ["git", "-C", str(ROOT), "ls-tree", "-r", "-z", "--name-only", "HEAD"]
    )
    return [item.decode("utf-8") for item in raw.split(b"\0") if item]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    try:
        manifest = json.loads(_git_blob(MANIFEST_PATH).decode("utf-8"))
        count = validate_manifest_data(manifest, _head_paths(), _git_blob)
    except (OSError, UnicodeError, json.JSONDecodeError, subprocess.CalledProcessError, ManifestError) as exc:
        parser.error(str(exc))
    print(f"Git blob manifest verified: {count} files.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
