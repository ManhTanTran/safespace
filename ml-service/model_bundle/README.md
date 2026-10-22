# SafeSpace DistilBERT bundle

The repository stores the draft manifest and its schema only. It intentionally excludes model weights, tokenizer payloads, datasets, and the generated local verification report. The manifest points to the exact source run and records SHA-256 values. `activation_allowed` remains `false`.

## Package on Windows

Keep the extracted run and bundle outside this Git checkout. Use a new destination directory; the packager refuses to overwrite an existing bundle. It requires the pinned original `results.zip`, checks the ZIP digest, binds every extracted run file to the corresponding ZIP entry, and checks the four packaged files against independently pinned SHA-256 values. `artifact_sha256.json` is checked as an additional consistency record, not used as the trust root.

```powershell
$artifactRoot = 'D:\SafeSpace-Local-Artifacts'
$extractRoot = Join-Path $artifactRoot 'results-20261022'
$bundle = Join-Path $artifactRoot 'safespace-distilbert-20261012T144924Z_e7ad34e4-draft1'

if (Test-Path -LiteralPath $extractRoot) { throw "Choose a new extraction directory: $extractRoot" }
Expand-Archive -LiteralPath 'D:\Downloads\results.zip' -DestinationPath $extractRoot

py -3.10 'scripts\package_model_bundle.py' `
  --run-dir (Join-Path $extractRoot 'safespace_runs\20261012T144924Z_e7ad34e4') `
  --destination $bundle `
  --training-notebook 'D:\Downloads\distilbert.ipynb' `
  --results-zip 'D:\Downloads\results.zip'

py -3.10 'scripts\verify_model_bundle.py' `
  --bundle $bundle `
  --report (Join-Path $artifactRoot 'phase02-verification.json')
```

For a fresh local environment, create the venv under `$artifactRoot` and install both the contract and ML requirements there. The package set is pinned to the runtime actually used for the verification report.

```powershell
py -3.10 -m venv (Join-Path $artifactRoot 'phase02-venv')
& (Join-Path $artifactRoot 'phase02-venv\Scripts\python.exe') -m pip install `
  -r 'requirements-contracts.txt' -r 'requirements-ml-service.txt'
```

The packager copies only `config.json`, `model.safetensors`, `tokenizer.json`, and `tokenizer_config.json`. The source did not contain `special_tokens_map.json` or `vocab.txt`; neither is fabricated. The saved tokenizer loaded locally from the two supplied tokenizer files.

## Loading policy

`BundleInference.load_for_verification(...)` is for offline checks and may load an inactive draft. It must not be wired into serving. `BundleInference.load_for_serving(...)` fails closed until a release is explicitly approved. This repository does not yet contain a running FastAPI application or release activation workflow.

Inference preserves submitted text, applies the saved uncased tokenizer, pads to the longest item in a batch, and rejects tokenized input above 256 tokens without truncation. It enforces the contract's 5,000-character cap and limits batches to 16.

## Transfer and rollback

Keep complete bundles in a private, access-controlled artifact store with immutable versioning. Share access through named users or service identities and verify `checksums.json` after each transfer. Do not place weights, tokenizer files, or run output CSVs in GitHub or a public model registry.

Deployments should pin an immutable `release_id` and checksum. Rollback means switching the deployment pointer to a previously approved release whose files remain in the private store; do not overwrite a release directory. Threshold policy stays separate from the model bundle.

## Runtime evidence and limits

The verification report records the Windows CPU runtime used for smoke inference. Python 3.11 compatibility must be checked independently before claiming Phase 0.2 complete. Training ran on Python 3.13.15/Linux/CUDA. The supplied checkpoint loaded on the tested Windows CPU dependencies.
