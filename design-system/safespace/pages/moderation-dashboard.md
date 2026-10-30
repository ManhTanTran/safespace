# Moderation Dashboard Page Overrides

> **PROJECT:** SafeSpace
> **Page Type:** Trust and safety operations console
> **Data rule:** Every case, count, and signal in the prototype is synthetic. Never present it as live moderation telemetry.

## Layout

- Use a compact, persistent left navigation rail on wide screens and a collapsible mobile header/navigation.
- Keep the work area within a 1480px canvas. The queue and selected case share a 5/7 split at desktop widths; stack them on narrow screens.
- Put the prototype/data disclosure above the queue and keep model-inactive state visible in the global header.
- Prioritize triage: queue filters and search first, then case context, evidence, and human decision controls.

## Components

- Queue rows show only the fields needed to select work: author, excerpt, source, age, and demo priority.
- Case details show the full sample text, source context, and explicitly synthetic signal bars. Do not call them model predictions.
- Require a reason before enabling a local demo decision. Announce the result with an accessible status message.
- The Embed Lab distinguishes the YouTube video iframe from SafeSpace-owned comments. Any example URL using `.example` is illustrative and non-deployable.
- Use operational status labels such as Needs review, Demo priority, and Local prototype decision; avoid ratings, stars, or conversion CTAs.

## Interaction and accessibility

- Search, filters, case selection, decision reason, mock decision buttons, video ID input, and sample comment form must work locally.
- Keep keyboard focus visible, use semantic buttons and labels, provide descriptive iframe title, and respect reduced-motion preferences.
- Keep the sample-data disclosure visible on both the queue and Embed Lab pages.
- Do not imply that decisions persist, call the backend, publish comments, or moderate comments on YouTube.
