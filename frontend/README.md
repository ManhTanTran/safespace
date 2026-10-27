# SafeSpace moderator UI prototype

This folder contains a React/TypeScript prototype for a moderator review queue and an Embed Lab.

## Run locally

```powershell
npm install
npm run dev
```

Create a production bundle with `npm run build`.

## Scope and limitations

- All review cases, queue counts, and demo signal values are synthetic.
- Decisions and the sample discussion are held in browser state only; they are not sent to an API or persisted.
- The YouTube player is a standard iframe preview. The separate SafeSpace-style discussion is a front-end mock.
- The `.example` widget URL in Embed Lab is reserved placeholder text. There is no deployable widget or backend yet.
- The model release remains inactive (`activation_allowed: false`). This prototype does not call the model.

See [`docs/FRONTEND_DASHBOARD_REFERENCE.md`](../docs/FRONTEND_DASHBOARD_REFERENCE.md) for open-source references and the YouTube integration boundary.
