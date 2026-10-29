"""Six-label toxicity scoring and routing engine aligned with Phase 0 contracts."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import re
import sys
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT / "ml-service") not in sys.path:
    sys.path.insert(0, str(ROOT / "ml-service"))

LABEL_ORDER: tuple[str, ...] = (
    "toxic",
    "severe_toxic",
    "obscene",
    "threat",
    "insult",
    "identity_hate",
)

CANDIDATE_THRESHOLDS: dict[str, float] = {
    "toxic": 0.55,
    "severe_toxic": 0.25,
    "obscene": 0.50,
    "threat": 0.20,
    "insult": 0.50,
    "identity_hate": 0.30,
}

HIGH_PRIORITY_LABELS: frozenset[str] = frozenset(
    {"severe_toxic", "threat", "identity_hate"}
)

MAX_CHARS = 5000
MAX_TOKENS = 256
MODEL_BATCH_SIZE = 16


@dataclass(frozen=True)
class AnalysisOutcome:
    analysis_status: str  # COMPLETED | FAILED
    content_status: str   # PUBLISHED | HELD | PENDING
    scores: dict[str, float]
    flagged_labels: list[str]
    priority: str         # High | Normal
    reason: str
    release_id: str
    score_source: str     # distilbert_bundle | heuristic_fallback


_THREAT_PATTERNS = [
    r"\b(kill|murder|shoot|stab|slaughter|strangle|bomb|destroy)\s+(you|them|him|her|everyone|all\s+of\s+you)\b",
    r"\b(i\s+will|gonna|going\s+to)\s+(kill|hurt|hunt|beat|destroy|end)\s+(you|your)\b",
    r"\b(die|drop\s+dead|kys|kill\s+yourself|hope\s+you\s+die|watch\s+your\s+back)\b",
]

_IDENTITY_HATE_PATTERNS = [
    r"\b(people\s+like\s+you\s+should\s+not|go\s+back\s+to\s+your\s+country|subhuman|vermin|parasites)\b",
    r"\b(hate\s+all|exterminate|deport\s+all|ban\s+all)\b",
    r"\b(racist|sexist|bigot|homophobic|transphobic|xenophobic|slur)\b",
]

_OBSCENE_WORDS = {
    "fuck", "fucking", "fucked", "motherfucker", "shit", "bullshit", "bitch",
    "asshole", "bastard", "dick", "pussy", "cunt", "whore", "slut", "crap",
    "damn", "wtf", "stfu", "lmfao"
}

_INSULT_WORDS = {
    "idiot", "idiotic", "stupid", "moron", "dumb", "dumbass", "loser", "pathetic",
    "useless", "worthless", "clown", "garbage", "trash", "ignorant", "brainless",
    "incompetent", "delusional", "fool", "jerk", "scum", "hypocrite", "fraud",
    "shut up", "nobody asked"
}

_TOXIC_PHRASES = [
    r"\byou\s+(are|re)\s+(so\s+)?(stupid|dumb|useless|pathetic|trash|garbage|an?\s+idiot|a\s+clown|a\s+loser)\b",
    r"\b(shut\s+the\s+hell\s+up|shut\s+up|get\s+lost|leave\s+this\s+space|nobody\s+cares)\b",
    r"\b(worst\s+video|complete\s+garbage|utter\s+trash|waste\s+of\s+time)\b",
]


class ToxicityAnalyzer:
    """Runs BundleInference when a local verified model bundle is available,
    and falls back to a deterministic 6-label analyzer so the pipeline works out of the box."""

    def __init__(self) -> None:
        self._bundle_engine: Any = None
        self._bundle_release_id: str | None = None
        self._try_load_bundle()

    def _try_load_bundle(self) -> None:
        bundle_dir = os.environ.get("MODEL_BUNDLE_DIR", "").strip()
        if not bundle_dir:
            return
        path = Path(bundle_dir)
        if not path.is_dir():
            return
        try:
            from safespace_ml.inference import BundleInference

            allow_verify_mode = os.environ.get("SAFESPACE_ALLOW_DRAFT_BUNDLE", "0") == "1"
            if allow_verify_mode:
                engine = BundleInference.load_for_verification(path)
            else:
                engine = BundleInference.load_for_serving(path)
            self._bundle_engine = engine
            self._bundle_release_id = str(engine.manifest.get("release_id", "local-bundle"))
        except Exception:
            self._bundle_engine = None
            self._bundle_release_id = None

    @property
    def mode(self) -> str:
        return "distilbert_bundle" if self._bundle_engine is not None else "heuristic_fallback"

    @property
    def release_id(self) -> str:
        if self._bundle_release_id:
            return self._bundle_release_id
        return "safespace-heuristic-fallback-v1"

    def analyze(self, text: str) -> AnalysisOutcome:
        cleaned = (text or "").strip()
        if not cleaned or len(cleaned) > MAX_CHARS:
            return AnalysisOutcome(
                analysis_status="FAILED",
                content_status="PENDING",
                scores={label: 0.0 for label in LABEL_ORDER},
                flagged_labels=[],
                priority="High",
                reason="Invalid input length — held for manual review",
                release_id=self.release_id,
                score_source=self.mode,
            )

        # Approximate token check (matches 256-token no-silent-truncation rule)
        approx_tokens = len(re.findall(r"\w+|[^\w\s]", cleaned))
        if approx_tokens > MAX_TOKENS:
            return AnalysisOutcome(
                analysis_status="FAILED",
                content_status="PENDING",
                scores={label: 0.0 for label in LABEL_ORDER},
                flagged_labels=[],
                priority="Normal",
                reason=f"Overlength input ({approx_tokens} > {MAX_TOKENS} tokens) — manual review required",
                release_id=self.release_id,
                score_source=self.mode,
            )

        if self._bundle_engine is not None:
            try:
                prediction = self._bundle_engine.predict_batch([cleaned])[0]
                scores = {
                    label: round(float(prediction.scores[label]), 4)
                    for label in LABEL_ORDER
                }
                return self._route_scores(scores, prediction.release_id, "distilbert_bundle")
            except Exception as exc:
                return self._inference_failed(exc)

        scores = self._heuristic_scores(cleaned)
        return self._route_scores(scores, self.release_id, "heuristic_fallback")

    def analyze_batch(self, texts: list[str]) -> list[AnalysisOutcome]:
        """Analyze a queue slice while respecting the ML contract's 16-text limit."""
        if not texts:
            return []
        if self._bundle_engine is None:
            return [self.analyze(text) for text in texts]

        outcomes: list[AnalysisOutcome | None] = [None] * len(texts)
        valid_indices: list[int] = []
        valid_texts: list[str] = []
        for index, text in enumerate(texts):
            cleaned = (text or "").strip()
            approx_tokens = len(re.findall(r"\w+|[^\w\s]", cleaned))
            if not cleaned or len(cleaned) > MAX_CHARS or approx_tokens > MAX_TOKENS:
                outcomes[index] = self.analyze(text)
                continue
            valid_indices.append(index)
            valid_texts.append(cleaned)

        for start in range(0, len(valid_texts), MODEL_BATCH_SIZE):
            indices = valid_indices[start : start + MODEL_BATCH_SIZE]
            batch = valid_texts[start : start + MODEL_BATCH_SIZE]
            try:
                predictions = self._bundle_engine.predict_batch(batch)
                for index, prediction in zip(indices, predictions, strict=True):
                    scores = {
                        label: round(float(prediction.scores[label]), 4)
                        for label in LABEL_ORDER
                    }
                    outcomes[index] = self._route_scores(
                        scores, prediction.release_id, "distilbert_bundle"
                    )
            except Exception as exc:
                for index in indices:
                    outcomes[index] = self._inference_failed(exc)

        return [outcome for outcome in outcomes if outcome is not None]

    def _inference_failed(self, exc: Exception) -> AnalysisOutcome:
        return AnalysisOutcome(
            analysis_status="FAILED",
            content_status="PENDING",
            scores={label: 0.0 for label in LABEL_ORDER},
            flagged_labels=[],
            priority="High",
            reason=f"ML inference error ({type(exc).__name__}) — fail-closed manual review",
            release_id=self.release_id,
            score_source="distilbert_bundle",
        )

    def _heuristic_scores(self, text: str) -> dict[str, float]:
        lower = text.lower()
        words = re.findall(r"[a-z']+", lower)

        obscene_hits = sum(1 for w in words if w in _OBSCENE_WORDS)
        insult_hits = sum(1 for w in words if w in _INSULT_WORDS)
        for phrase in ("shut up", "nobody asked", "good for nothing"):
            if phrase in lower:
                insult_hits += 1

        threat_hits = sum(1 for pat in _THREAT_PATTERNS if re.search(pat, lower))
        identity_hits = sum(1 for pat in _IDENTITY_HATE_PATTERNS if re.search(pat, lower))
        toxic_phrase_hits = sum(1 for pat in _TOXIC_PHRASES if re.search(pat, lower))

        obscene = min(0.96, 0.02 + obscene_hits * 0.48)
        insult = min(0.95, 0.03 + insult_hits * 0.36 + toxic_phrase_hits * 0.25)
        threat = min(0.94, 0.01 + threat_hits * 0.55)
        identity_hate = min(0.92, 0.01 + identity_hits * 0.45)

        combined_signal = (
            obscene * 0.55
            + insult * 0.65
            + threat * 0.85
            + identity_hate * 0.80
            + toxic_phrase_hits * 0.30
        )
        toxic = min(0.98, max(0.03, combined_signal))

        severe_toxic = 0.01
        if (threat >= 0.25 and (obscene >= 0.45 or insult >= 0.45)) or combined_signal >= 0.85:
            severe_toxic = min(0.90, combined_signal * 0.55)

        return {
            "toxic": round(toxic, 4),
            "severe_toxic": round(severe_toxic, 4),
            "obscene": round(obscene, 4),
            "threat": round(threat, 4),
            "insult": round(insult, 4),
            "identity_hate": round(identity_hate, 4),
        }

    def _route_scores(
        self,
        scores: dict[str, float],
        release_id: str,
        score_source: str,
    ) -> AnalysisOutcome:
        flagged = [
            label
            for label in LABEL_ORDER
            if scores.get(label, 0.0) >= CANDIDATE_THRESHOLDS[label]
        ]

        if not flagged:
            return AnalysisOutcome(
                analysis_status="COMPLETED",
                content_status="PUBLISHED",
                scores=scores,
                flagged_labels=[],
                priority="Normal",
                reason="All 6 toxicity signals below candidate routing thresholds",
                release_id=release_id,
                score_source=score_source,
            )

        is_high_priority = any(label in HIGH_PRIORITY_LABELS for label in flagged)
        priority = "High" if is_high_priority else "Normal"
        reason_labels = ", ".join(flagged)
        return AnalysisOutcome(
            analysis_status="COMPLETED",
            content_status="HELD",
            scores=scores,
            flagged_labels=flagged,
            priority=priority,
            reason=f"Flagged by routing policy ({reason_labels})",
            release_id=release_id,
            score_source=score_source,
        )

