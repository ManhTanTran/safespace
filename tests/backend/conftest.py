"""Keep backend tests deterministic and isolated from local .env model/LLM settings."""

from __future__ import annotations

import os
import pytest

_ISOLATED_ENV_KEYS = (
    "HATEBERT_MODEL_DIR",
    "DETOXIFY_MODEL_DIR",
    "MODEL_BUNDLE_DIR",
    "OPENROUTER_API_KEY",
)

# Set empty values before backend.app.server imports load_local_env(), which uses setdefault().
for _key in _ISOLATED_ENV_KEYS:
    os.environ[_key] = ""


@pytest.fixture(autouse=True)
def _isolate_backend_model_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in _ISOLATED_ENV_KEYS:
        monkeypatch.setenv(key, "")
