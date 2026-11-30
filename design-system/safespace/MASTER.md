# Design System Master File

> **LOGIC:** When building a specific page, first check `design-system/pages/[page-name].md`.
> If that file exists, its rules **override** this Master file.
> If not, strictly follow the rules below.

---

**Project:** SafeSpace
**Generated:** 2026-10-27 02:23:01
**Updated:** 2026-11-27 (token v1: `frontend/src/styles/tokens.css`)
**Category:** RPA / Automation Dashboard
**Design Dials:** Variance 4/10 (Balanced / Modern) | Motion 3/10 (Subtle) | Density 7/10 (Standard)

---

## Source of truth

All colours, fonts, radii, spacing and motion durations live in
[`frontend/src/styles/tokens.css`](../../frontend/src/styles/tokens.css). It is imported first in
`frontend/src/main.tsx`. Component CSS reads **semantic** tokens (`--ss-bg`, `--ss-text`, `--ss-brand`, …),
never hex values and never primitives (`--ss-ink-*`, `--ss-mint-*`).

- The theme follows `html[data-theme='dark' | 'light']`, which the app sets. Dark is the default.
- Static `/preview/*` pages switch theme with `[data-preview-theme]` on their root element.
- Older variable sets now point at tokens: `--mod-*` (Moderator), `--ops-*` (Page-based workspaces),
  `--dd-*` (previews) and `--workspace-*`. Legacy `:root` variables (`--bg`, `--panel`, …) used by the
  builder pages have **not** been migrated yet.

---

## Global Rules

### Color Palette (semantic tokens)

| Role | Token | Dark | Light |
|------|-------|------|-------|
| Page background | `--ss-bg` | `#0B0F0E` | `#F1F5F3` |
| Panel / card | `--ss-surface` | `#111916` | `#FFFFFF` |
| Raised block | `--ss-raised` | `#17211D` | `#F7F9F8` |
| Inset (inputs, quotes) | `--ss-inset` | `#0E1412` | `#F1F5F3` |
| Hover | `--ss-hover` | `#1B2622` | `#E7EFEB` |
| Border | `--ss-line` | `#24312C` | `#D5DED9` |
| Strong border | `--ss-line-strong` | `#3A4B44` | `#B3C2BB` |
| Text | `--ss-text` | `#E7EFEB` | `#0B0F0E` |
| Secondary text | `--ss-text-secondary` | `#C5D2CC` | `#2C3B35` |
| Muted text | `--ss-text-muted` | `#93A69E` | `#52625C` |
| Placeholder / hint | `--ss-text-subtle` | `#6F837B` | `#6F837B` |
| Brand | `--ss-brand` | `#3DDC97` | `#0A7F50` |
| On brand | `--ss-on-brand` | `#04170E` | `#FFFFFF` |
| Brand soft fill | `--ss-brand-soft` | `#13291F` | `#E3F4EA` |
| Brand border | `--ss-brand-line` | `#2F5C47` | `#B8DFC6` |
| Brand text on soft fill | `--ss-brand-text` | `#CBF3DE` | `#12583A` |
| Focus ring | `--ss-focus` | `#3DDC97` | `#0A7F50` |
| High priority | `--ss-risk-high` | `#FF7A6B` | `#B93A2A` |
| Pending / medium | `--ss-risk-mid` | `#F3B04B` | `#8A5300` |
| Low / info | `--ss-risk-low` | `#7FB5F5` | `#2459A8` |
| LLM evidence | `--ss-evidence` | `#B49CFF` | `#6342C9` |

Each review-state colour also has a `-soft` fill (`--ss-risk-high-soft`, …) for chip backgrounds.

**Workspace sidebar** (same in both themes): `--ss-sidebar` `#102A23`, `--ss-sidebar-active` `#234639`,
`--ss-sidebar-line` `#365447`, `--ss-sidebar-text` `#E4F4EB`, `--ss-sidebar-muted` `#B1C9BF`,
`--ss-sidebar-accent` `#A8ECC8`. Anything placed inside the sidebar uses these, not the page tokens.

**Colour rules**
- The brand colour marks identity, the primary action, focus and the selected item. It does not mean
  "approved" or "open".
- Review state always pairs colour with a shape: a stripe for priority, a dot for pending, an icon for
  decisions. Never rely on colour alone.
- Page access chips (Mở, Khóa, Yêu cầu duyệt) use neutral borders with a lock icon.

### Typography

| Role | Token | Family | Use |
|------|-------|--------|-----|
| Display | `--ss-font-display` | Be Vietnam Pro 500–800 | Headings, large numbers |
| Body | `--ss-font-body` | Inter 400–800 (variable) | All running text and controls |
| Mono | `--ss-font-mono` | JetBrains Mono 400–700 | Case IDs, model scores, label names, timestamps |

All three ship a `vietnamese` subset on Google Fonts, so ể, ệ, ợ, ữ render in the same face as the
surrounding text. Fonts load from `frontend/index.html` (`<link>` with preconnect), not from a CSS `@import`.

**Type scale:** `--ss-text-xs` 12 · `--ss-text-sm` 13 · `--ss-text-md` 15 · `--ss-text-lg` 17 ·
`--ss-text-xl` 22 · `--ss-text-2xl` 30 · `--ss-text-3xl` 44 (px). Use `font-variant-numeric: tabular-nums`
wherever digits line up.

### Spacing (4px grid)

| Token | Value |
|-------|-------|
| `--ss-space-1` | 4px |
| `--ss-space-2` | 8px |
| `--ss-space-3` | 12px |
| `--ss-space-4` | 16px |
| `--ss-space-5` | 20px |
| `--ss-space-6` | 24px |
| `--ss-space-8` | 32px |
| `--ss-space-12` | 48px |
| `--ss-space-16` | 64px |

### Radius and sizing

| Token | Value | Use |
|-------|-------|-----|
| `--ss-radius-chip` | 6px | Badges, chips, keyboard hints |
| `--ss-radius-control` | 10px | Buttons, inputs, list rows, small cards inside panels |
| `--ss-radius-panel` | 14px | Panels, metric cards, decision box |
| `--ss-radius-pill` | 999px | Status pills, counters |
| `--ss-control-height` | 40px | Default control height |
| `--ss-touch-target` | 44px | Minimum for anything tapped on mobile |

### Shadow depths

| Token | Dark | Light |
|-------|------|-------|
| `--ss-shadow-sm` | `0 1px 2px rgb(0 0 0 / 25%)` | `0 1px 2px rgb(16 40 30 / 6%)` |
| `--ss-shadow-md` | `0 8px 24px rgb(0 0 0 / 18%)` | `0 8px 22px rgb(16 40 30 / 6%)` |
| `--ss-shadow-lg` | `0 16px 40px rgb(0 0 0 / 28%)` | `0 16px 40px rgb(16 40 30 / 10%)` |

---

## Component Specs

### Buttons

```css
.btn-primary {
  min-height: var(--ss-control-height);
  padding: 0 var(--ss-space-4);
  color: var(--ss-on-brand);
  background: var(--ss-brand);
  border: 0;
  border-radius: var(--ss-radius-control);
  font: 600 var(--ss-text-sm)/1 var(--ss-font-body);
  transition: filter var(--ss-dur-feedback) var(--ss-ease-out);
  cursor: pointer;
}
.btn-primary:hover { filter: brightness(1.06); }

.btn-secondary {
  min-height: var(--ss-control-height);
  padding: 0 var(--ss-space-4);
  color: var(--ss-text);
  background: var(--ss-surface);
  border: 1px solid var(--ss-line);
  border-radius: var(--ss-radius-control);
  transition: background var(--ss-dur-feedback) var(--ss-ease-out);
  cursor: pointer;
}
.btn-secondary:hover { background: var(--ss-hover); }
```

### Cards

```css
.card {
  background: var(--ss-surface);
  border: 1px solid var(--ss-line);
  border-radius: var(--ss-radius-panel);
  padding: var(--ss-space-6);
}
```

Use border, fill, radius and shadow by role: only the element that must stand apart gets a shadow.

### Inputs

```css
.input {
  min-height: var(--ss-control-height);
  padding: 0 var(--ss-space-3);
  color: var(--ss-text);
  background: var(--ss-inset);
  border: 1px solid var(--ss-line-strong);
  border-radius: var(--ss-radius-control);
  transition: border-color var(--ss-dur-feedback) var(--ss-ease-out), box-shadow var(--ss-dur-feedback) var(--ss-ease-out);
}
.input::placeholder { color: var(--ss-text-subtle); }
.input:focus {
  outline: none;
  border-color: var(--ss-focus);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ss-focus) 20%, transparent);
}
```

### Modals

```css
.modal-overlay { background: var(--ss-overlay); backdrop-filter: blur(4px); }
.modal {
  background: var(--ss-surface);
  border: 1px solid var(--ss-line);
  border-radius: var(--ss-radius-panel);
  padding: var(--ss-space-8);
  box-shadow: var(--ss-shadow-lg);
  max-width: 500px;
  width: 90%;
}
```

---

## Style Guidelines

**Style:** Dark-first operations console with a matching light theme.

**Keywords:** Green-tinted neutrals, pine sidebar, one mint accent, high readability, visible focus.

### Page Pattern

**Pattern Name:** Real-Time / Operations Landing

- **Conversion Strategy:** Offer a demo or sandbox and show trust signals. Label telemetry as live only when backed by a current source, with update time and stale state. Provide pause/hide or update-frequency controls for tickers and previews, stop offscreen/hidden work, support keyboard controls, and render a static final snapshot under reduced motion.
- **CTA Placement:** Primary CTA in nav + After metrics
- **Section Order:** Hero (product + live preview or status) > Key metrics/indicators > How it works > CTA (Start trial / Contact)

---

## Motion

Three tiers. Durations come from tokens and drop to `0ms` under `prefers-reduced-motion`.

| Tier | Token | Value | Use |
|------|-------|-------|-----|
| Feedback | `--ss-dur-feedback` | 140ms | Hover, press, focus, filter chips |
| State | `--ss-dur-state` | 260ms | Case entering/leaving the queue, drawers, sheets, toasts, count changes |
| Story | `--ss-dur-story` | 3200ms, looped | Live pipeline on sign-in and the Pipeline page only |

Easing: `--ss-ease-out` `cubic-bezier(.2, .8, .2, 1)` for most transitions; `--ss-ease-in-out` for loops.

- ✅ Keep entrance offsets small (8–16px) so they read as a fade, not a slide.
- ✅ Stop looping animation when the element is off screen or the tab is hidden.
- ❌ No parallax, scroll-jacking, custom cursors or marquees inside the workspaces.
- ❌ Animations never block input: keyboard shortcuts act immediately.

---

## Anti-Patterns (Do NOT Use)

- ❌ Slow dashboards
- ❌ decorative charts
- ❌ hidden error states
- ❌ Hex colours or font names in component CSS (use tokens)

### Additional Forbidden Patterns

- ❌ **Emojis as icons** — Use SVG icons (Heroicons, Lucide, Simple Icons)
- ❌ **Missing cursor:pointer** — All clickable elements must have cursor:pointer
- ❌ **Layout-shifting hovers** — Avoid scale transforms that shift layout
- ❌ **Low contrast text** — Maintain 4.5:1 minimum contrast ratio
- ❌ **Instant state changes** — Always use transitions (150-300ms)
- ❌ **Invisible focus states** — Focus states must be visible for a11y

---

## Pre-Delivery Checklist

Before delivering any UI code, verify:

- [ ] Colours, fonts, radii and durations come from `styles/tokens.css`
- [ ] Vietnamese text renders in one face (no fallback glyphs for ể, ệ, ợ, ữ)
- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons from consistent icon set (Heroicons/Lucide)
- [ ] `cursor-pointer` on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms)
- [ ] Light mode: text contrast 4.5:1 minimum
- [ ] Focus states visible for keyboard navigation
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive: 375px, 768px, 1024px, 1440px
- [ ] No content hidden behind fixed navbars
- [ ] No horizontal scroll on mobile
