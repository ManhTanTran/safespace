# SafeSpace moderator dashboard

This folder contains the React/TypeScript user dashboard, system builder dashboard, and Embed Lab. `/user` is for posting and viewing comments; `/builder` is for moderation, model evaluation, and system controls. When the local backend is running, the dashboard polls its moderation queue, analysis backlog, and published comment feed.

## Run locally

```powershell
npm install
npm run dev
```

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
