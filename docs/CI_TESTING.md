# CI and automated-testing baseline

GitHub Actions runs [`.github/workflows/contracts.yml`](../.github/workflows/contracts.yml) for every push and pull request. The required `contracts` job name is retained so the existing GitHub branch rule can continue to require it.

## What CI verifies

| Job | Checks | Purpose |
| --- | --- | --- |
| `contracts` | Contract/model-bundle tests, SQLite workflow tests, HTTP API smoke tests, extension package guardrails, Python coverage artifact | Catch breaking backend and contract changes before merge. This name stays unchanged for the existing branch rule. |

The Python tests deliberately use temporary SQLite databases and the deterministic local fallback. They do not need an API key, a downloaded ML bundle, real comments, or a live LLM provider.

## Run locally

```bash
python -m pip install -r requirements-contracts.txt
python -m pytest -q --cov=backend --cov=ml-service/safespace_ml --cov-report=term-missing

cd frontend
npm ci
npm run build
```

## Current boundary

The CI pipeline does not deploy. A frontend build job and a deployment job can be added after the project selects a hosting target, creates an isolated staging environment, and stores credentials as GitHub Actions secrets. Deployment should run only after the required CI checks pass, and only for protected tags or a manually approved workflow dispatch.

When staging exists, add a post-deploy smoke check against `/health`, then a scheduled external health check/alert. The current `/health` endpoint is local-prototype health information, not a production readiness or monitoring endpoint.
