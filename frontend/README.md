# SafeSpace moderator dashboard

This folder contains the React/TypeScript moderator dashboard and Embed Lab. When the local backend is running, the dashboard polls its moderation queue, analysis backlog, and published comment feed.

The model evaluation workspace is a separate frontend entry point at `/model-test.html`. It is not linked from the user workspace navigation and builds as its own page. This is UI separation; access control still needs to be enforced by the deployment/backend before exposing the benchmark outside a trusted environment.

## Run locally

```powershell
npm install
npm run dev
```

Open the user workspace at `http://127.0.0.1:5173/` or the isolated model evaluation page at `http://127.0.0.1:5173/model-test.html`.

Start the local backend from the repository root with `py -3.11 -m backend.app.server`. Load the `extension/` folder as an unpacked Chrome or Edge extension to collect YouTube comments.

Create a production bundle with `npm run build`.

## Scope and limitations

- The dashboard includes synthetic sample cases alongside cases read from the local backend.
- The live moderation queue can be shown by priority, oldest received, or newest received; this changes display order and keeps worker processing FIFO.
- Decisions for backend cases are persisted in SQLite; sample case decisions stay in browser state.
- The YouTube player is a standard iframe preview. The separate SafeSpace-style discussion is a front-end mock backed by local published comments when the API is online.
- The `.example` widget URL in Embed Lab is reserved placeholder text; there is no deployable widget yet.
- The local backend saves comments before analysis. Its worker pulls up to 100 queued comments at a time and calls the model in batches of up to 16, as required by the ML inference contract.
- The model release remains inactive (`activation_allowed: false`) unless a separately approved local bundle is configured. The fallback analyzer is only a prototype and must not be treated as production moderation.

See [`docs/FRONTEND_DASHBOARD_REFERENCE.md`](../docs/FRONTEND_DASHBOARD_REFERENCE.md) for open-source references and the YouTube integration boundary.
