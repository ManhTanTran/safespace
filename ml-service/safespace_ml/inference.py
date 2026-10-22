"""CPU-capable inference that rejects overlength text instead of truncating it."""

from __future__ import annotations

from dataclasses import dataclass
import inspect
import math
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from .bundle import BundleError, LABEL_ORDER, VerifiedBundle, verify_bundle


MAX_COMMENT_CHARS = 5000  # Mirrors contracts/ml-inference.openapi.yaml.
MAX_BATCH_SIZE = 16


class InputValidationError(ValueError):
    """Raised for empty, malformed, or overlength input."""


class InvalidModelOutput(RuntimeError):
    """Raised when model output is not six finite sigmoid scores per input."""


@dataclass(frozen=True)
class InferenceResult:
    scores: dict[str, float]
    release_id: str
    score_type: str
    calibrated: bool
    preprocessing_version: str
    token_count: int


def validate_comment_texts(texts: Sequence[str], max_chars: int = MAX_COMMENT_CHARS) -> list[str]:
    if isinstance(texts, (str, bytes)) or not isinstance(texts, Sequence) or not texts:
        raise InputValidationError("Provide one or more comment strings.")
    if len(texts) > MAX_BATCH_SIZE:
        raise InputValidationError(f"Batch size cannot exceed {MAX_BATCH_SIZE}.")
    values: list[str] = []
    for text in texts:
        if not isinstance(text, str):
            raise InputValidationError("Comment text must be a string.")
        if not text.strip():
            raise InputValidationError("Comment text cannot be empty or whitespace only.")
        if len(text) > max_chars:
            raise InputValidationError(f"Comment text exceeds the {max_chars}-character contract limit.")
        # Preserve the exact submitted text. The verified tokenizer performs its configured
        # lower-casing; training-only NFKC/whitespace/casefold normalization was for deduplication.
        values.append(text)
    return values


def validate_score_rows(rows: Iterable[Mapping[str, Any]]) -> list[dict[str, float]]:
    validated: list[dict[str, float]] = []
    for row in rows:
        if not isinstance(row, Mapping) or set(row) != set(LABEL_ORDER):
            raise InvalidModelOutput("Each prediction must contain exactly the six contract labels.")
        clean: dict[str, float] = {}
        for label in LABEL_ORDER:
            value = row[label]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise InvalidModelOutput("Scores must be numeric.")
            score = float(value)
            if not math.isfinite(score) or not 0.0 <= score <= 1.0:
                raise InvalidModelOutput("Scores must be finite values in [0, 1].")
            clean[label] = score
        validated.append(clean)
    return validated


class BundleInference:
    """Loaded model. Use load_for_verification for offline checks and load_for_serving at runtime."""

    def __init__(
        self,
        verified: VerifiedBundle,
        tokenizer: Any,
        model: Any,
        torch_module: Any,
        device: str,
    ) -> None:
        self.verified = verified
        self.manifest = verified.manifest
        self.tokenizer = tokenizer
        self.model = model
        self.torch = torch_module
        self.device = device

    @classmethod
    def load_for_verification(cls, bundle_dir: str | Path, device: str = "cpu") -> "BundleInference":
        """Load an inactive draft only for local verification; never wire this into serving."""

        return cls._load(bundle_dir, device=device, require_activation=False)

    @classmethod
    def load_for_serving(cls, bundle_dir: str | Path, device: str = "cpu") -> "BundleInference":
        """Fail closed unless an explicitly approved release is marked active."""

        return cls._load(bundle_dir, device=device, require_activation=True)

    @classmethod
    def _load(cls, bundle_dir: str | Path, device: str, require_activation: bool) -> "BundleInference":
        verified = verify_bundle(bundle_dir)
        if require_activation and verified.manifest["activation_allowed"] is not True:
            raise BundleError("Model release is not approved for activation.")

        try:
            import torch
            from transformers import AutoModelForSequenceClassification, AutoTokenizer
        except ImportError as exc:
            raise BundleError("PyTorch and Transformers are required to load the model bundle.") from exc

        try:
            tokenizer = AutoTokenizer.from_pretrained(
                verified.root, local_files_only=True, use_fast=True
            )
            model = AutoModelForSequenceClassification.from_pretrained(
                verified.root, local_files_only=True, use_safetensors=True
            )
            model.to(device)
            model.eval()
        except Exception as exc:
            raise BundleError("Tokenizer or model weights could not be loaded locally.") from exc

        if tuple(model.config.id2label[index] for index in range(len(LABEL_ORDER))) != LABEL_ORDER:
            raise BundleError("Loaded model label order differs from the verified config.")
        if tokenizer.vocab_size != verified.config.get("vocab_size"):
            raise BundleError("Loaded tokenizer vocabulary size differs from model config.")
        return cls(verified, tokenizer, model, torch, device)

    def _token_counts(self, texts: list[str]) -> list[int]:
        try:
            encoded = self.tokenizer(
                texts,
                add_special_tokens=True,
                truncation=False,
                padding=False,
                return_attention_mask=False,
                return_token_type_ids=False,
            )
            token_ids = encoded["input_ids"]
            counts = [len(ids) for ids in token_ids]
        except Exception as exc:
            raise InputValidationError("Text could not be tokenized.") from exc
        limit = self.manifest["max_length_tokens"]
        if any(count > limit for count in counts):
            raise InputValidationError(
                f"Tokenized input exceeds the {limit}-token limit; input was not truncated."
            )
        return counts

    def predict_batch(self, texts: Sequence[str]) -> list[InferenceResult]:
        values = validate_comment_texts(texts)
        token_counts = self._token_counts(values)
        try:
            encoded = self.tokenizer(
                values,
                add_special_tokens=True,
                truncation=False,
                padding=True,
                return_token_type_ids=False,
                return_tensors="pt",
            )
            # Some saved BertTokenizerFast configs emit token_type_ids. DistilBERT does not
            # accept that argument, so only forward keys present in the actual model signature.
            accepted = set(inspect.signature(self.model.forward).parameters)
            model_inputs = {
                key: value.to(self.device)
                for key, value in encoded.items()
                if key in accepted
            }
            if not {"input_ids", "attention_mask"}.issubset(model_inputs):
                raise InvalidModelOutput("Tokenizer did not return the required model inputs.")
            with self.torch.inference_mode():
                logits = self.model(**model_inputs).logits
                score_tensor = self.torch.sigmoid(logits).detach().to("cpu")
            if tuple(score_tensor.shape) != (len(values), len(LABEL_ORDER)):
                raise InvalidModelOutput("Model returned an unexpected score matrix shape.")
            rows = score_tensor.tolist()
        except InvalidModelOutput:
            raise
        except Exception as exc:
            raise InvalidModelOutput("Model inference failed or returned invalid output.") from exc

        if len(rows) != len(values):
            raise InvalidModelOutput("Model returned the wrong number of predictions.")
        score_maps = validate_score_rows(
            [dict(zip(LABEL_ORDER, row, strict=True)) for row in rows]
        )
        return [
            InferenceResult(
                scores=scores,
                release_id=self.manifest["release_id"],
                score_type=self.manifest["score_type"],
                calibrated=self.manifest["calibrated"],
                preprocessing_version=self.manifest["preprocessing_version"],
                token_count=token_count,
            )
            for scores, token_count in zip(score_maps, token_counts, strict=True)
        ]
