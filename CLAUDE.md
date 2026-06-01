# Limber — project context for Claude

## What this is
A static PWA that guides the user through a hip-mobility + core routine aimed at relieving lower-back discomfort. Single page, no build step, deployed via GitHub Pages.

## Target platform
- **Primary:** Chrome on Android (used standalone after Add-to-Home-Screen).
- **Secondary:** desktop Chrome/Edge for development.
- iOS Safari is **not** a constraint. Speech recognition (Web Speech API) works well in Android Chrome — keep voice control as a first-class feature and don't trim it for iOS compatibility.

## Hard constraints
- Total routine (sequence × sets) must fit in roughly **15 minutes**.
- No build step, no framework, no bundler. Vanilla HTML/CSS/JS only — must remain hostable as GitHub Pages from repo root.
- No backend, no analytics, no external requests at runtime. Anything user-specific (streak, settings) lives in `localStorage`.

## Architecture
- [index.html](index.html) — three screens (start / workout / done), toggled by `.active` class.
- [app.js](app.js) — single module. `SEQUENCE` + `SETS` at the top are the source of truth for the routine. State machine drives exercise → rest → exercise transitions.
- [styles.css](styles.css) — dark, mobile-first, no external fonts.
- [sw.js](sw.js) — service worker. Cache-first with background refresh.
- [manifest.webmanifest](manifest.webmanifest) — PWA install metadata.

## Service-worker release flow
**Bump `CACHE` in [sw.js](sw.js)** on every release that changes assets (e.g. `limber-v2` → `limber-v3`). The page listens for `controllerchange` and auto-reloads when a new SW takes over, so users on an open app will see updates within a second of returning to it. If you forget to bump the cache name, users may see stale assets until the cache happens to be evicted.

## Editing the routine
Change [app.js](app.js#L1-L10) — the `SEQUENCE` array. Each entry: `{ name, reps, form, cue, hold? }`.
- `reps` — displayed under the name (e.g. "12 reps", "8 each side", "Hold 30 sec")
- `form` — one-line cue shown under reps (the *how-to-not-hurt-yourself* line)
- `cue`  — what TTS speaks aloud
- `hold` — optional; seconds to count down (used by stretches). Triggers the timer ring and auto-advance.

Keep the form cue short and useful. The user is doing this for lower-back relief — favour cues that prevent common form mistakes that aggravate the lower back.

## What to avoid
- Adding dependencies, bundlers, or frameworks.
- Removing the big "Next" button in favour of voice-only — voice should remain optional even though it works well on the target device.
- Backend persistence. Keep it offline-first.
- Lengthening the routine past ~15 min without explicit ask.
