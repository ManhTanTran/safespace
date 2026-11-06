"""Guardrails for the Chrome extension package without requiring a browser runner."""

from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
EXTENSION = ROOT / "extension"


def test_manifest_declares_only_expected_local_backend_and_youtube_hosts():
    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))

    assert manifest["manifest_version"] == 3
    assert manifest["background"]["service_worker"] == "background.js"
    assert set(manifest["permissions"]) == {"activeTab", "scripting", "storage"}
    assert set(manifest["host_permissions"]) == {
        "https://www.youtube.com/*",
        "http://127.0.0.1:8000/*",
        "http://localhost:8000/*",
        "http://127.0.0.1:8001/*",
        "http://localhost:8001/*",
    }


def test_manifest_references_existing_extension_assets():
    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    assets = [
        manifest["background"]["service_worker"],
        manifest["action"]["default_popup"],
        *manifest["content_scripts"][0]["js"],
    ]

    assert all((EXTENSION / asset).is_file() for asset in assets)


def test_background_respects_the_ml_batch_limit_and_local_default_backend():
    source = (EXTENSION / "background.js").read_text(encoding="utf-8")

    assert 'const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000"' in source
    assert "const MAX_BATCH_SIZE = 16" in source
    assert "comments.slice(i, i + MAX_BATCH_SIZE)" in source
