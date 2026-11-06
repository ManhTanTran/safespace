# System Control Dashboard

> **PROJECT:** SafeSpace
> **PAGE TYPE:** Internal model operations dashboard
> **AUDIENCE:** System operator / model evaluator

## Layout

- Keep the moderation workspace and system-control workspace as separate top-level modes in the persistent sidebar.
- The moderation mode contains Review Queue and Embed Lab. The system-control mode opens on Pipeline and keeps Model Test as a separate destination.
- Put current backend and queue health above the pipeline view; label the sample pipeline as a demo and distinguish it from live health values.
- Show the shared path from YouTube Extension or `/user` through persistence, the FIFO model queue, model scoring, conditional LLM review, and moderator decision. Keep the clean path visibly separate and show that it skips LLM.
- Keep the existing dark SafeSpace palette and type scale from `MASTER.md`; use clear status colors and avoid decorative glass effects.
- Stack the health cards and benchmark panels at narrow widths. Keep actions and labels visible at 375px.

## Data and trust

- Use live values only when they come from the backend health endpoint; otherwise label them unavailable.
- Make it clear that Model Test sends only eligible benchmark comments to OpenRouter and does not change moderation records.
- Pipeline walkthrough comments and model/LLM outputs are synthetic examples. The walkthrough controls must not call the backend or write to the database.
- Live queue counts may only be shown from `/health`; do not invent sample counts or present demo trace details as live processing.
- For live moderation, explain that YouTube and dashboard comments go through the local model first; only model-flagged comments are held and checked by the async LLM worker.
- State that the LLM provides a second opinion, while a moderator makes the final decision. RAG examples from moderator-confirmed cases are a future phase and are not wired yet.
- State that account role enforcement is not enabled.
- Do not present the mode switch as authentication or access control.

## Interaction and accessibility

- Use labeled buttons for switching modes and expose the selected mode with `aria-pressed`.
- Keep keyboard focus visible and retain text labels on mobile mode controls.
- Preserve loading, error, and disabled states on the dataset benchmark.
- Let operators choose a clean or model-flagged sample, run the full trace automatically, and stop/reset it with labeled buttons.
- Announce the active demo step without moving keyboard focus. Use text labels alongside colors and support reduced motion.
- Respect `prefers-reduced-motion`; avoid status animations that imply continuous model activity.
