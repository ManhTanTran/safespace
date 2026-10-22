# Phase 0.2 model bundle verification — 2026-10-22

## Result

The supplied DistilBERT checkpoint passed source archive binding, model/tokenizer metadata checks, CPU loading, smoke inference, repeatability, and the current ML response contract check. The latest local package snapshot is stored in `safespace-distilbert-20261012T144924Z_e7ad34e4-draft2`; its manifest `release_id` remains `safespace-distilbert-20261012T144924Z_e7ad34e4-draft1`. `activation_allowed` is `false`. This verifies an inactive draft artifact and does not approve deployment.

The training notebook hash is `cb93201e647adf552a42dd06d2e0b71dbc361515c7905f3e1d9a833958973a3d` and its saved output identifies run `20261012T144924Z_e7ad34e4`. Notebook code confirms `MAX_LENGTH=256`, `AutoTokenizer(..., use_fast=True)`, dynamic batch padding, and training truncation at 256. Raw `comment_text` is sent to the tokenizer; NFKC, whitespace collapse, strip, and casefold are used only for the training deduplication key. Serving preserves request text and rejects tokenized input above 256 tokens, following the no-silent-truncation contract.

Saved prediction CSVs contain IDs, gold labels, and probabilities but no exact source text, so numerical parity against saved predictions could not be checked. The separately referenced `SafeSpace_Phase02_Verifier.zip` was not present; the verifier and tests in this branch were implemented and run directly.

## Independent source-artifact trust anchors

The SHA-256 of the user-supplied `D:\Downloads\results.zip` was computed directly from the ZIP file. Each of the four packaged files was separately streamed from its original ZIP entry and hashed; each extracted counterpart was independently hashed and matched. The values below are pinned in `scripts/package_model_bundle.py`. Packaging now requires the exact ZIP digest, verifies the complete extracted run against the ZIP entry set and bytes, and checks each packaged file against its pinned digest. The archive's `artifact_sha256.json` is an additional consistency check only; its declarations are not the trust root.

| Original source | SHA-256 |
| --- | --- |
| `results.zip` | `832221c371e62ffcb77564dace0ec589b815b5311d3366d941bd69052cb292c0` |
| `best_model/config.json` | `c3896a70f76d40ca88afc2380dac2397d45fd6f47b7f7dad398b8c019b683f83` |
| `best_model/model.safetensors` | `03b8809bf11b2c516e3f74fb0b454eeab02953510cf4da179ed96f3678c5a250` |
| `best_model/tokenizer.json` | `851ca67100d372ca3ae031a6abd168f53489eebfd7d89523f35c5c9b4d372c3c` |
| `best_model/tokenizer_config.json` | `e1c2a61a99bda00f6c55303a210b30e2f92dcf8b555e215812e2eb583e177ffd` |

The source ZIP was supplied directly by the user and contains no upstream signature or separate publisher attestation. These pins establish repeatable identity for that supplied original artifact and reject later substitutions; they do not claim an upstream cryptographic signature.

## Source files and SHA-256

Hashes only are recorded below. Run metadata, prediction CSVs, split ID hashes, notebook outputs, and model payload remain outside Git.

| Source file | SHA-256 |
| --- | --- |
| `__huggingface_repos__.json` | `f0dc960d654c2a6f7c319baf83ff1cd1bd9687aaa1b4ce6bc274c773b76bd541` |
| `artifact_sha256.json` | `57f169faf226ade8fe6d220a38efd2d0689bc7df01856aefe7c8254b46bb8220` |
| `best_model/config.json` | `c3896a70f76d40ca88afc2380dac2397d45fd6f47b7f7dad398b8c019b683f83` |
| `best_model/model.safetensors` | `03b8809bf11b2c516e3f74fb0b454eeab02953510cf4da179ed96f3678c5a250` |
| `best_model/safespace_thresholds.json` | `d81c2da34039e4a8641cc7f201069bd58b79bcdf57c0db3afedffb2fa95086b2` |
| `best_model/tokenizer.json` | `851ca67100d372ca3ae031a6abd168f53489eebfd7d89523f35c5c9b4d372c3c` |
| `best_model/tokenizer_config.json` | `e1c2a61a99bda00f6c55303a210b30e2f92dcf8b555e215812e2eb583e177ffd` |
| `best_selection.json` | `6a57a63250d28573a843797900bec2ef1927c41bc6c2bedfa420e5a9982c71e5` |
| `config.json` | `59af5343cbfc6c2b4dbf8c24fba6452869f34b7ebdc4bc716cb8a3ce79fe1d46` |
| `data_audit.json` | `b76dba215f0714bea95c86df15b70b80599da0fa07730b63413b8257a48a6e5c` |
| `environment.json` | `3f4394d42461933a754349f306841547cc8dd36f69a2bfdd765c36c8d99fc911` |
| `history.jsonl` | `584430b84519fb11ed5bd29602e1bff6c50226ade1e5d3895fcda1e77ba3d533` |
| `pip_freeze.txt` | `26182be2895ba7ea7e41ecd2b7fe393d4178cf6db305efb54ab52c446e208cf3` |
| `split_manifest.json` | `c4d9ea45cc393c7188dad73f6eada2096ef0ed72753828b976128f980c09cb51` |
| `splits/test_ids_hashes.csv` | `902ba10a3c3f372518065e90e5628e25ca6f9a7fae747021086d258d22a8a339` |
| `splits/train_ids_hashes.csv` | `9e86893f1cfdc9b08c5de6e26738b76e795f781dc31b37be30770e53a8567bcd` |
| `splits/val_ids_hashes.csv` | `036f4355a0db81c493f30f94efc2b6a5f92082c1e17581c9a707c468bfc53f3a` |
| `test_metrics.json` | `65f14aa5b7d5a1573c60f7cbed3f572c99eeb98d1978ac6b9a307d5fadbc683f` |
| `test_predictions.csv` | `263680ebaca9b6b0c3af782a3d65e5f76a7b96e2a9a988942ac85493ecbb5b9c` |
| `validation_metrics.json` | `6a5e94edee165a33819524a6031e0c471e863b6f72895e6995c936b5e7718f65` |
| `validation_predictions.csv` | `c4856a7ee0b09e15097682053b7866671862132bd6963e2c3b688a4db6d08d1f` |
| `results.zip` | `832221c371e62ffcb77564dace0ec589b815b5311d3366d941bd69052cb292c0` |
| `distilbert.ipynb` | `cb93201e647adf552a42dd06d2e0b71dbc361515c7905f3e1d9a833958973a3d` |

## Packaged bundle files (local only)

| File | SHA-256 |
| --- | --- |
| `config.json` | `c3896a70f76d40ca88afc2380dac2397d45fd6f47b7f7dad398b8c019b683f83` |
| `manifest.json` | `4eda0d8819c5de329808d8ec27ed294fec8da477c05317fd6d958932613e3480` |
| `model.safetensors` | `03b8809bf11b2c516e3f74fb0b454eeab02953510cf4da179ed96f3678c5a250` |
| `tokenizer.json` | `851ca67100d372ca3ae031a6abd168f53489eebfd7d89523f35c5c9b4d372c3c` |
| `tokenizer_config.json` | `e1c2a61a99bda00f6c55303a210b30e2f92dcf8b555e215812e2eb583e177ffd` |
| `checksums.json` | `21e5feacb2daa992b4763cb58d868f0f71bbc569f9a3cd1049c35260d8b0bd21` |

## Model and tokenizer

- Base: `distilbert/distilbert-base-uncased`; architecture: `DistilBertForSequenceClassification`.
- Labels, in order: `toxic, severe_toxic, obscene, threat, insult, identity_hate`.
- Config maps `id2label` and `label2id` to that order; task is multi-label, with independent sigmoid scores and no `safe` label.
- Model position limit and tokenizer metadata: 512 tokens; training and serving limit: 256 tokens.
- Classifier head shapes: `pre_classifier.weight [768,768]`, `pre_classifier.bias [768]`, `classifier.weight [6,768]`, `classifier.bias [6]`.
- Training environment: Python 3.13.15, Linux-6.18.48+-x86_64-with-glibc2.39, PyTorch 2.11.0+cu128, Transformers 5.16.1.
- Tested runtimes: Python 3.10.11 and Python 3.11.15; both loaded the supplied checkpoint with PyTorch 2.12.1+cpu, Transformers 4.57.6, tokenizers 0.22.2, safetensors 0.8.0, and NumPy 2.2.6.
- The source run did not contain `special_tokens_map.json` or `vocab.txt`; neither was fabricated. The saved tokenizer loaded from the supplied tokenizer JSON and config.

## Inference and benchmark

- Passed: ordinary text, neutral text, batch size 2, empty/whitespace rejection, >256-token rejection without truncation, >5,000-character rejection, finite scores in [0,1], and repeated CPU score stability (maximum absolute difference `0.0`, tolerance `1e-6`).
- The response adapter matches the v1 body schema. `X-Preprocessing-Version` carries the preprocessing version as an additive HTTP response header; the strict JSON body schema is unchanged.
- Runtime: Windows-10-10.0.26200-SP0, CPU, Python 3.10.11, PyTorch 2.12.1+cpu, Transformers 4.57.6, tokenizers 0.22.2, safetensors 0.8.0; 1 PyTorch thread.
- Model load plus integrity check: 18.8143 s; process RSS increase: 141,713,408 bytes.
- Warm-up: 1 (excluded); measured repetitions: 5; ordinary input length: 9 tokens.
- Single input mean/median/min: 58.624 / 58.848 / 55.588 ms.
- Batch size 2 mean/median/min: 68.035 / 69.201 / 56.648 ms.
- These numbers cover local ML inference only; they are not end-to-end SafeSpace latency or a load test.
- Saved prediction parity: not run because the saved CSVs contain no corresponding comment text.

## Clean Python 3.11 verification

- Created a clean venv with Python 3.11.15 and installed both `requirements-contracts.txt` and `requirements-ml-service.txt` without changing either requirements file. All 34 packages installed; `uv pip check` reported no incompatibilities.
- Runtime imports: PyTorch `2.12.1+cpu` (`torch.version.cuda=None`, `torch.cuda.is_available()=False`), Transformers `4.57.6`, tokenizers `0.22.2`, safetensors `0.8.0`, NumPy `2.2.6`, pytest `9.1.1`, jsonschema `4.26.0`.
- Full test suite: `28 passed in 2.93s`, including Phase 0 contracts, P1 negative tests, and manifest verifier tests.
- The exact local model bundle passed `scripts/verify_model_bundle.py` on CPU: load and integrity checks, ordinary/neutral inputs, batch size 2, invalid/overlength rejection, finite score range, repeatability, and response contract. Maximum repeated-score difference was `0.0` (tolerance `1e-6`).
- Python 3.11 local CPU latency (one thread; one warmup excluded; five measured repetitions): single mean/median/min `52.402 / 51.630 / 49.342 ms`; batch size 2 mean/median/min `75.990 / 76.563 / 67.744 ms`. RSS delta was not captured by the report process on this runtime.

## Repository safety and phase status

The bundle directory and verification JSON are under `D:\SafeSpace-Local-Artifacts`, outside the repository. No weights, tokenizer payload, dataset, prediction CSV, or API key is staged. The repository `.gitignore` blocks model binaries and local data artifacts.

`PHASE0_FILE_MANIFEST.json` was regenerated from staged Git blob bytes for all 42 tracked files except itself. The staged manifest was checked against the Git index blobs; CI now runs `scripts/verify_phase0_file_manifest.py` against the committed `HEAD` blobs and checks exact path coverage, byte size, and SHA-256. The new tests reject both an incorrect blob hash and an incorrect size. The old mismatch came from comparing pre-Git CRLF worktree bytes with LF-normalized Git blobs; no source file was edited to preserve the stale hash.

Pending full Phase 0.2 completion: PR review/approval and merge after branch protection is satisfied. Prediction parity remains unverified because saved predictions have no corresponding input text. Keep the model inactive until approvals are recorded. Routing policy and thresholds remain unchanged.
