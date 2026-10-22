"""Regenerate PHASE0_FILE_MANIFEST.json from staged Git blob bytes."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = "PHASE0_FILE_MANIFEST.json"


def _staged_paths() -> list[str]:
    raw = subprocess.check_output(["git", "-C", str(ROOT), "ls-files", "-z"])
    return [item.decode("utf-8") for item in raw.split(b"\0") if item]


def _staged_blob(path: str) -> bytes:
    return subprocess.check_output(
        ["git", "-C", str(ROOT), "cat-file", "blob", f":{path}"]
    )


def build_manifest() -> dict:
    entries = []
    for path in sorted(set(_staged_paths()) - {MANIFEST_PATH}):
        blob = _staged_blob(path)
        entries.append(
            {
                "path": path,
                "size": len(blob),
                "sha256": hashlib.sha256(blob).hexdigest(),
            }
        )
    return {
        "package": "SafeSpace Phase 0.2 — DistilBERT model bundle draft",
        "status": "VERIFIED_DRAFT_NOT_APPROVED",
        "file_count": len(entries),
        "notes": "Manifest excludes itself; sizes and SHA-256 values are computed from staged Git blob bytes. Model weights, tokenizer payloads, datasets, prediction rows, and credentials stay outside Git.",
        "files": entries,
    }


def main() -> int:
    manifest = build_manifest()
    path = ROOT / MANIFEST_PATH
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {MANIFEST_PATH} from staged Git blobs: {manifest['file_count']} files.")
    print("Stage PHASE0_FILE_MANIFEST.json, then run scripts/verify_phase0_file_manifest.py.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
