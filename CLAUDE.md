# Limber — project context for Claude

## What this is
A static PWA for guided mobility/core workouts — originally a single hardcoded lower-back routine, now a small CRUD app: the user can create, edit, reorder, and run multiple routines, and review a log of past workouts. The seeded routine "Lower back health" preserves the original sequence. Single page, no build step, deployed via GitHub Pages.

## Target platform
- **Primary:** Chrome on Android (used standalone after Add-to-Home-Screen).
- **Secondary:** desktop Chrome/Edge for development.
- iOS Safari is **not** a constraint. Speech recognition (Web Speech API) works well in Android Chrome — keep voice control as a first-class feature and don't trim it for iOS compatibility.

## Hard constraints
- The default "Lower back health" routine should stay around **15 minutes** (sequence × sets). User-created routines are their own business, but the seed and any defaults should respect this.
- No build step, no framework, no bundler. Vanilla HTML/CSS/JS only — must remain hostable as GitHub Pages from repo root.
- No backend, no analytics, no external requests at runtime. All user data (routines, log, settings) lives in `localStorage` under the single key `limber.state.v1`.

## Architecture
- [index.html](index.html) — six screens (home / detail / editor / workout / done / log) toggled by the `.active` class, plus two bottom-sheet modals (settings, exercise editor). `body[data-screen]` drives screen-specific chrome.
- [app.js](app.js) — single module. **Persisted `state`** (routines, log, settings) is the source of truth; **`run`** is the ephemeral workout-runtime object. `validateState()` defensively coerces anything read/imported (also the migration path). State machine drives exercise → rest → exercise; supports pause/resume and ending early.
- [styles.css](styles.css) — dark, mobile-first, no external fonts. Reuse the `:root` tokens.
- [sw.js](sw.js) — service worker. Cache-first with background refresh.
- [manifest.webmanifest](manifest.webmanifest) — PWA install metadata.
- [docs/ui-guidelines.md](docs/ui-guidelines.md) — the UI patterns (bottom sheets, reorderable cards, steppers, toggles, toast) borrowed from the sibling app `allure`. Read before adding UI.

## Data model (`localStorage` key `limber.state.v1`)
```
{ version, routines, log, settings }
routine:  { id, name, sets, exercises: [ exercise ] }
exercise: { id, name, form, measure: { type, value } }   // type: "reps" | "side" | "time"
log entry:{ id, routineId, routineName, dateISO, durationSeconds, completed }
settings: { restSeconds, voice, autoAdvance }
```
- `measure.type` — `reps` ("12 reps"), `side` ("8 each side"), or `time` (`value` = seconds, drives the timer ring + auto-advance; replaces the old `hold`).
- Rest seconds, voice control, and auto-advance are **global settings** (settings sheet). Sets are **per-routine**.
- The spoken TTS cue is auto-generated from name + measure (`measureSpoken`); there is no separate cue field.
- IDs come from `uid(prefix)`. First run seeds "Lower back health" and migrates any legacy `limber:streak`/`limber:lastDate`/`limber:autoAdvance` keys.

## Service-worker release flow
**Bump `CACHE` in [sw.js](sw.js)** on every release that changes assets (e.g. `limber-v3` → `limber-v4`). The page listens for `controllerchange` and auto-reloads when a new SW takes over, so users on an open app will see updates within a second of returning to it. If you forget to bump the cache name, users may see stale assets until the cache happens to be evicted.

## Editing routines
Routines are edited **in-app** (home → tap a routine → Edit), not in source. The editor handles add/edit/remove (exercise bottom sheet), reorder (▲▼), sets stepper, and routine delete. To change the *seed* routine, edit `seededState()` in [app.js](app.js) via `mkEx(name, form, type, value)`.

Keep the form cue short and useful. The user is doing this for lower-back relief — favour cues that prevent common form mistakes that aggravate the lower back.

## What to avoid
- Adding dependencies, bundlers, or frameworks.
- Removing the big "Next" button in favour of voice-only — voice should remain optional even though it works well on the target device.
- Backend persistence. Keep it offline-first; everything lives in `localStorage`.
- Lengthening the **default** routine past ~15 min without explicit ask.
- Adding a build step. Build DOM with the `el()` helper; never put user-supplied text through `innerHTML`.
