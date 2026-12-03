"""Six-label toxicity scoring and routing engine aligned with Phase 0 contracts."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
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
DETOXIFY_CHECKPOINT_SHA256 = "c1212f89ac23307ab33932ce29dc446a6e030fb3f384a500890bbe662b7b544a"
HATEBERT_CHECKPOINT_SHA256 = "1db624681d997ee9813441dc25a70f630af2d76f6e6fcd749faa7ba343430ad8"
DETOXIFY_LABEL_MAP = {
    "toxicity": "toxic",
    "toxic": "toxic",
    "severe_toxicity": "severe_toxic",
    "severe_toxic": "severe_toxic",
    "obscene": "obscene",
    "threat": "threat",
    "insult": "insult",
    "identity_attack": "identity_hate",
    "identity_hate": "identity_hate",
}


@dataclass(frozen=True)
class AnalysisOutcome:
    analysis_status: str  # COMPLETED | FAILED
    content_status: str   # PUBLISHED | HELD | PENDING
    scores: dict[str, float]
    flagged_labels: list[str]
    priority: str         # High | Normal
    reason: str
    release_id: str
    score_source: str     # distilbert_bundle | hatebert_finetuned | detoxify_original_candidate | heuristic_fallback


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


class _DetoxifyOriginalEngine:
    """Load the pinned Detoxify checkpoint locally without executing pickle globals."""

    release_id = "detoxify-original-c1212f89"
    checkpoint_name = "model/toxic_original-c1212f89.ckpt"
    required_assets = (
        checkpoint_name,
        "tokenizer/config.json",
        "tokenizer/tokenizer_config.json",
        "tokenizer/vocab.txt",
    )

    def __init__(self, bundle_dir: Path) -> None:
        self.root = bundle_dir.resolve()
        if self.root.is_symlink() or not self.root.is_dir():
            raise ValueError("Thư mục Detoxify model không hợp lệ.")

        checksums = self._read_checksums()
        checkpoint_path = self._verify_assets(checksums)

        try:
            import torch
            from transformers import BertConfig, BertForSequenceClassification, BertTokenizer
        except ImportError as exc:
            raise RuntimeError("Cần cài PyTorch và Transformers để nạp Detoxify model.") from exc

        try:
            checkpoint = torch.load(
                checkpoint_path,
                map_location="cpu",
                weights_only=True,
            )
            checkpoint_config = checkpoint["config"]
            architecture = checkpoint_config["arch"]["args"]
            if (
                architecture.get("model_type") != "bert-base-uncased"
                or architecture.get("model_name") != "BertForSequenceClassification"
                or int(architecture.get("num_classes", 0)) != len(LABEL_ORDER)
            ):
                raise ValueError("Kiến trúc Detoxify checkpoint không khớp SafeSpace.")

            source_labels = checkpoint_config["dataset"]["args"]["classes"]
            self.label_order = [DETOXIFY_LABEL_MAP.get(str(label)) for label in source_labels]
            if (
                len(self.label_order) != len(LABEL_ORDER)
                or any(label is None for label in self.label_order)
                or set(self.label_order) != set(LABEL_ORDER)
            ):
                raise ValueError("Thứ tự nhãn Detoxify checkpoint không khớp SafeSpace.")

            tokenizer_dir = self.root / "tokenizer"
            self.tokenizer = BertTokenizer.from_pretrained(
                tokenizer_dir,
                local_files_only=True,
            )
            config = BertConfig.from_pretrained(
                tokenizer_dir,
                local_files_only=True,
                num_labels=len(LABEL_ORDER),
            )
            if config.model_type != "bert" or self.tokenizer.vocab_size != config.vocab_size:
                raise ValueError("Tokenizer không khớp cấu hình BERT trong bundle.")

            self.model = BertForSequenceClassification(config)
            state_dict = checkpoint["state_dict"]
            if not isinstance(state_dict, dict) or any(
                not isinstance(value, torch.Tensor) for value in state_dict.values()
            ):
                raise ValueError("Checkpoint không chứa state_dict tensor hợp lệ.")
            # Newer Transformers derives position_ids from the config instead of loading
            # this deterministic legacy buffer stored in the official Detoxify checkpoint.
            state_dict = dict(state_dict)
            state_dict.pop("bert.embeddings.position_ids", None)
            missing, unexpected = self.model.load_state_dict(state_dict, strict=False)
            if missing or unexpected:
                raise ValueError(
                    f"Checkpoint weights không khớp (missing={len(missing)}, unexpected={len(unexpected)})."
                )
            self.model.to("cpu")
            self.model.eval()
            self.torch = torch
        except Exception as exc:
            raise RuntimeError("Không thể nạp Detoxify checkpoint đã xác minh.") from exc

    def _read_checksums(self) -> dict[str, str]:
        sums_path = self.root / "SHA256SUMS.txt"
        if sums_path.is_symlink() or not sums_path.is_file():
            raise ValueError("Thiếu SHA256SUMS.txt trong Detoxify bundle.")
        checksums: dict[str, str] = {}
        for line in sums_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            parts = line.split(maxsplit=1)
            if len(parts) != 2 or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
                raise ValueError("SHA256SUMS.txt có dòng checksum không hợp lệ.")
            relative_path = parts[1].lstrip("*")
            if "\\" in relative_path or relative_path.startswith("/") or ".." in Path(relative_path).parts:
                raise ValueError("SHA256SUMS.txt chứa đường dẫn không an toàn.")
            checksums[relative_path] = parts[0]
        return checksums

    def _verify_assets(self, checksums: dict[str, str]) -> Path:
        checkpoint_path: Path | None = None
        for relative_path in self.required_assets:
            expected = checksums.get(relative_path)
            path = self.root / Path(relative_path)
            if path.is_symlink() or not path.is_file() or expected is None:
                raise ValueError(f"Thiếu file model hoặc checksum: {relative_path}")
            actual = _sha256_file(path)
            if actual != expected:
                raise ValueError(f"Checksum không khớp: {relative_path}")
            if relative_path == self.checkpoint_name:
                if actual != DETOXIFY_CHECKPOINT_SHA256:
                    raise ValueError("Checkpoint không trùng bản Detoxify chính thức đã ghim checksum.")
                checkpoint_path = path
        if checkpoint_path is None:
            raise ValueError("Không tìm thấy Detoxify checkpoint.")
        return checkpoint_path

    def predict_batch(self, texts: list[str]) -> list[dict[str, float]]:
        if not texts:
            return []
        encoded = self.tokenizer(
            texts,
            return_tensors="pt",
            padding=True,
            truncation=False,
        )
        if encoded["input_ids"].shape[1] > MAX_TOKENS:
            raise ValueError("Detoxify tokenizer phát hiện bình luận dài hơn giới hạn 256 token.")
        with self.torch.inference_mode():
            probabilities = self.torch.sigmoid(self.model(**encoded).logits).cpu().tolist()
        if len(probabilities) != len(texts):
            raise ValueError("Số kết quả Detoxify không khớp số bình luận đầu vào.")
        return [
            {
                label: round(float(value), 4)
                for label, value in zip(self.label_order, row, strict=True)
            }
            for row in probabilities
        ]

    def token_count(self, text: str) -> int:
        encoded = self.tokenizer(text, add_special_tokens=True, truncation=False)
        return len(encoded["input_ids"])


class _HateBERTEngine:
    """Load the locally fine-tuned six-label HateBERT checkpoint safely."""

    release_id = "hatebert-jigsaw-seed42-2ep"
    display_name = "HateBERT · fine-tuned trên Jigsaw"
    required_assets = (
        "config.json",
        "model.safetensors",
        "safespace_metadata.json",
        "special_tokens_map.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "vocab.txt",
    )

    def __init__(self, bundle_dir: Path) -> None:
        self.root = bundle_dir.resolve()
        if self.root.is_symlink() or not self.root.is_dir():
            raise ValueError("Thư mục HateBERT model không hợp lệ.")

        self._verify_assets()
        config_data = json.loads((self.root / "config.json").read_text(encoding="utf-8"))
        metadata = json.loads(
            (self.root / "safespace_metadata.json").read_text(encoding="utf-8")
        )
        source_labels = [
            str(config_data.get("id2label", {}).get(str(index), ""))
            for index in range(len(LABEL_ORDER))
        ]
        if (
            config_data.get("model_type") != "bert"
            or "BertForSequenceClassification" not in config_data.get("architectures", [])
            or source_labels != list(LABEL_ORDER)
            or config_data.get("problem_type") != "multi_label_classification"
        ):
            raise ValueError("Cấu hình HateBERT không khớp classifier sáu nhãn SafeSpace.")
        if (
            metadata.get("labels") != list(LABEL_ORDER)
            or metadata.get("problem_type") != "multi_label_classification"
            or int(metadata.get("max_length", 0)) != MAX_TOKENS
        ):
            raise ValueError("Metadata HateBERT không khớp hợp đồng model SafeSpace.")

        try:
            import torch
            from transformers import AutoConfig, AutoModelForSequenceClassification, AutoTokenizer
        except ImportError as exc:
            raise RuntimeError("Cần cài PyTorch và Transformers để nạp HateBERT.") from exc

        try:
            self.tokenizer = AutoTokenizer.from_pretrained(
                self.root,
                local_files_only=True,
                trust_remote_code=False,
                use_fast=True,
            )
            model_config = AutoConfig.from_pretrained(
                self.root,
                local_files_only=True,
                trust_remote_code=False,
                num_labels=len(LABEL_ORDER),
            )
            model_config.problem_type = "multi_label_classification"
            model_config.id2label = {index: label for index, label in enumerate(LABEL_ORDER)}
            model_config.label2id = {label: index for index, label in enumerate(LABEL_ORDER)}
            self.model = AutoModelForSequenceClassification.from_pretrained(
                self.root,
                config=model_config,
                local_files_only=True,
                trust_remote_code=False,
                use_safetensors=True,
            )
            if self.model.config.num_labels != len(LABEL_ORDER):
                raise ValueError("HateBERT không trả đủ sáu nhãn.")

            self.torch = torch
            self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
            self.model.to(self.device)
            self.model.eval()
        except Exception as exc:
            raise RuntimeError("Không thể nạp checkpoint HateBERT đã xác minh.") from exc

    def _verify_assets(self) -> None:
        sums_path = self.root / "SHA256SUMS.txt"
        if sums_path.is_symlink() or not sums_path.is_file():
            raise ValueError("Thiếu SHA256SUMS.txt trong HateBERT bundle.")

        checksums: dict[str, str] = {}
        for line in sums_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            parts = line.split(maxsplit=1)
            if len(parts) != 2 or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
                raise ValueError("SHA256SUMS.txt của HateBERT không hợp lệ.")
            relative_path = parts[1].lstrip("*")
            if (
                "\\" in relative_path
                or relative_path.startswith("/")
                or ".." in Path(relative_path).parts
            ):
                raise ValueError("SHA256SUMS.txt chứa đường dẫn không an toàn.")
            checksums[relative_path] = parts[0]

        for relative_path in self.required_assets:
            path = self.root / relative_path
            expected = checksums.get(relative_path)
            if path.is_symlink() or not path.is_file() or expected is None:
                raise ValueError(f"Thiếu asset hoặc checksum HateBERT: {relative_path}")
            actual = _sha256_file(path)
            if actual != expected:
                raise ValueError(f"Checksum HateBERT không khớp: {relative_path}")
            if relative_path == "model.safetensors" and actual != HATEBERT_CHECKPOINT_SHA256:
                raise ValueError("Checkpoint không trùng trọng số HateBERT đã được cung cấp.")

    def token_count(self, text: str) -> int:
        encoded = self.tokenizer(text, add_special_tokens=True, truncation=False)
        return len(encoded["input_ids"])

    def predict_batch(self, texts: list[str]) -> list[dict[str, float]]:
        if not texts:
            return []
        encoded = self.tokenizer(
            texts,
            return_tensors="pt",
            padding=True,
            truncation=False,
        )
        if encoded["input_ids"].shape[1] > MAX_TOKENS:
            raise ValueError("HateBERT tokenizer phát hiện bình luận dài hơn giới hạn 256 token.")
        encoded = {name: tensor.to(self.device) for name, tensor in encoded.items()}
        with self.torch.inference_mode():
            logits = self.model(**encoded).logits
            if logits.ndim != 2 or logits.shape != (len(texts), len(LABEL_ORDER)):
                raise ValueError("Kích thước kết quả HateBERT không khớp sáu nhãn.")
            probabilities = self.torch.sigmoid(logits).cpu().tolist()
        return [
            {label: round(float(value), 4) for label, value in zip(LABEL_ORDER, row, strict=True)}
            for row in probabilities
        ]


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
    """Run a configured local model or the deterministic prototype fallback."""

    def __init__(self) -> None:
        self._bundle_engine: Any = None
        self._detoxify_engine: _DetoxifyOriginalEngine | None = None
        self._hatebert_engine: _HateBERTEngine | None = None
        self._bundle_release_id: str | None = None
        self._try_load_bundle()
        self._try_load_hatebert_bundle()
        self._try_load_detoxify_bundle()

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

    def _try_load_hatebert_bundle(self) -> None:
        bundle_dir = os.environ.get("HATEBERT_MODEL_DIR", "").strip()
        if not bundle_dir:
            return
        if self._bundle_engine is not None:
            raise RuntimeError("Chỉ cấu hình một model bundle cho backend mỗi lần chạy.")
        path = Path(bundle_dir).expanduser()
        if not path.is_absolute():
            path = ROOT / path
        if not path.is_dir():
            raise RuntimeError(f"Không tìm thấy HateBERT bundle tại: {path}")
        self._hatebert_engine = _HateBERTEngine(path)

    def _try_load_detoxify_bundle(self) -> None:
        bundle_dir = os.environ.get("DETOXIFY_MODEL_DIR", "").strip()
        if not bundle_dir:
            return
        if self._bundle_engine is not None or self._hatebert_engine is not None:
            raise RuntimeError("Chỉ cấu hình một model bundle cho backend mỗi lần chạy.")
        path = Path(bundle_dir)
        if not path.is_dir():
            raise RuntimeError(f"Không tìm thấy Detoxify bundle tại: {path}")
        self._detoxify_engine = _DetoxifyOriginalEngine(path)

    @property
    def mode(self) -> str:
        if self._bundle_engine is not None:
            return "distilbert_bundle"
        if self._hatebert_engine is not None:
            return "hatebert_finetuned"
        if self._detoxify_engine is not None:
            return "detoxify_original_candidate"
        return "heuristic_fallback"

    @property
    def release_id(self) -> str:
        if self._bundle_release_id:
            return self._bundle_release_id
        if self._hatebert_engine is not None:
            return self._hatebert_engine.release_id
        if self._detoxify_engine is not None:
            return self._detoxify_engine.release_id
        return "safespace-heuristic-fallback-v1"

    @property
    def display_name(self) -> str:
        if self._bundle_engine is not None:
            return "DistilBERT · model bundle"
        if self._hatebert_engine is not None:
            return self._hatebert_engine.display_name
        if self._detoxify_engine is not None:
            return "Detoxify Original"
        return "Heuristic dự phòng"

    @property
    def device(self) -> str:
        if self._hatebert_engine is not None:
            return str(self._hatebert_engine.device)
        if self._detoxify_engine is not None:
            return "cpu"
        if self._bundle_engine is not None:
            return "not_reported"
        return "none"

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
            return self._overlength_outcome(approx_tokens)

        if self._detoxify_engine is not None or self._hatebert_engine is not None:
            try:
                engine = self._hatebert_engine or self._detoxify_engine
                model_tokens = engine.token_count(cleaned)
            except Exception as exc:
                return self._inference_failed(exc)
            if model_tokens > MAX_TOKENS:
                return self._overlength_outcome(model_tokens)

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

        if self._detoxify_engine is not None:
            try:
                scores = self._detoxify_engine.predict_batch([cleaned])[0]
                return self._route_scores(scores, self.release_id, self.mode)
            except Exception as exc:
                return self._inference_failed(exc)

        if self._hatebert_engine is not None:
            try:
                scores = self._hatebert_engine.predict_batch([cleaned])[0]
                return self._route_scores(scores, self.release_id, self.mode)
            except Exception as exc:
                return self._inference_failed(exc)

        scores = self._heuristic_scores(cleaned)
        signals = self._route_scores(scores, self.release_id, self.mode)
        return AnalysisOutcome(
            analysis_status="FAILED", content_status="PENDING", scores=scores,
            flagged_labels=signals.flagged_labels, priority=signals.priority,
            reason="Chưa nạp model ML. Bình luận đang chờ Moderator kiểm tra.",
            release_id=self.release_id, score_source=self.mode,
        )

    def analyze_batch(self, texts: list[str]) -> list[AnalysisOutcome]:
        """Analyze a queue slice while respecting the ML contract's 16-text limit."""
        if not texts:
            return []
        if (
            self._bundle_engine is None
            and self._detoxify_engine is None
            and self._hatebert_engine is None
        ):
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
            if self._detoxify_engine is not None or self._hatebert_engine is not None:
                try:
                    engine = self._hatebert_engine or self._detoxify_engine
                    model_tokens = engine.token_count(cleaned)
                except Exception as exc:
                    outcomes[index] = self._inference_failed(exc)
                    continue
                if model_tokens > MAX_TOKENS:
                    outcomes[index] = self._overlength_outcome(model_tokens)
                    continue
            valid_indices.append(index)
            valid_texts.append(cleaned)

        for start in range(0, len(valid_texts), MODEL_BATCH_SIZE):
            indices = valid_indices[start : start + MODEL_BATCH_SIZE]
            batch = valid_texts[start : start + MODEL_BATCH_SIZE]
            try:
                if self._bundle_engine is not None:
                    predictions = self._bundle_engine.predict_batch(batch)
                    for index, prediction in zip(indices, predictions, strict=True):
                        scores = {
                            label: round(float(prediction.scores[label]), 4)
                            for label in LABEL_ORDER
                        }
                        outcomes[index] = self._route_scores(
                            scores, prediction.release_id, "distilbert_bundle"
                        )
                elif self._hatebert_engine is not None:
                    score_batch = self._hatebert_engine.predict_batch(batch)
                    for index, scores in zip(indices, score_batch, strict=True):
                        outcomes[index] = self._route_scores(
                            scores, self.release_id, self.mode
                        )
                else:
                    score_batch = self._detoxify_engine.predict_batch(batch)
                    for index, scores in zip(indices, score_batch, strict=True):
                        outcomes[index] = self._route_scores(
                            scores, self.release_id, self.mode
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
            score_source=self.mode,
        )

    def _overlength_outcome(self, token_count: int) -> AnalysisOutcome:
        return AnalysisOutcome(
            analysis_status="FAILED",
            content_status="PENDING",
            scores={label: 0.0 for label in LABEL_ORDER},
            flagged_labels=[],
            priority="Normal",
            reason=f"Overlength input ({token_count} > {MAX_TOKENS} tokens) — manual review required",
            release_id=self.release_id,
            score_source=self.mode,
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

