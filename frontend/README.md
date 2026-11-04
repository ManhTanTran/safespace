# SafeSpace dashboard

This folder contains the main React/TypeScript moderation dashboard and Embed Lab. The dashboard is served at `/`; it does not include the separate Model Benchmark workspace.

## Run locally on Windows

From the repository root, start the backend in one PowerShell window:

```powershell
py -3.11 -m backend.app.server
```

In a second PowerShell window, start the frontend:

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://127.0.0.1:5173/`. If the backend is stopped, the page still shows sample cases; live comments and saved moderation decisions require the local backend at `http://127.0.0.1:8000`.

To collect YouTube comments, load the repository's `extension/` directory as an unpacked Chrome or Edge extension. See [`../backend/README.md`](../backend/README.md) for the local processing flow and [`../docs/FRONTEND_DASHBOARD_REFERENCE.md`](../docs/FRONTEND_DASHBOARD_REFERENCE.md) for the YouTube integration boundary.

## Build

```powershell
npm run build
```

## Scope and limitations

- The dashboard includes synthetic sample cases alongside cases read from the local backend.
- The live moderation queue can be shown by priority, oldest received, or newest received; this changes display order and keeps worker processing FIFO.
- Decisions for backend cases are persisted in SQLite; sample case decisions stay in browser state.
- The YouTube player is a standard iframe preview. The separate SafeSpace-style discussion is a front-end mock backed by local published comments when the API is online.
- The `.example` widget URL in Embed Lab is reserved placeholder text; there is no deployable widget yet.
- The local backend saves comments before analysis. Its worker pulls up to 100 queued comments at a time and calls the model in batches of up to 16, as required by the ML inference contract.
- The model release remains inactive (`activation_allowed: false`) unless a separately approved local bundle is configured. The fallback analyzer is only a prototype and must not be treated as production moderation.
- The Model Benchmark is a separate tool and is not linked from the main dashboard. Its frontend is maintained on the [`feat/model-test-workbench` branch](https://github.com/ManhTanTran/safespace/tree/feat/model-test-workbench) until its separate change is merged.
