# Limber UI guidelines

These are the interaction patterns Limber uses for its CRUD/editor/settings UI. They were
adapted from the sibling PWA **allure** so the two apps feel
consistent. Limber keeps its own dark visual theme — only the *mechanics* are borrowed, restyled
against Limber's `:root` tokens in [styles.css](../styles.css).

Everything here is vanilla HTML/CSS/JS — no framework, no build step. Build DOM with the small
`el()` helper in [app.js](../app.js); never interpolate user-supplied text into `innerHTML`
(routine/exercise names are user data — use `textContent`).

## Screens

One `<section class="screen">` per view; only the one with `.active` is shown
(`.screen { display: none } .screen.active { display: flex }`). `show(name)` toggles the class and
sets `document.body.dataset.screen`, which CSS uses to show/hide chrome (e.g. the workout
progress bar and the home-only header actions). No router, no hash — navigation is a function call
plus `show()`.

Screens: `home → detail → editor`, `home → log`, and `detail → workout → done`.

## Bottom-sheet modals

Markup: a full-screen `.modal` (fixed, `inset: 0`, translucent backdrop, `align-items: flex-end`)
containing a `.modal-card` that slides up from the bottom.

```html
<div id="settingsModal" class="modal" hidden>
  <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
    <div class="modal-head">
      <h2 id="settingsTitle" class="modal-title">Settings</h2>
      <button class="icon-btn" data-close-modal aria-label="Close">✕</button>
    </div>
    …fields…
  </div>
</div>
```

- Open/close = toggling the `hidden` attribute (`openModal` / `closeModal`). `[hidden] { display: none !important }` guarantees it wins over the flex display.
- The card animates in with `@keyframes slide-up` (translateY 100% → 0); the backdrop with `fade-in`.
- Close affordances are wired generically: every `[data-close-modal]` button and a click on the
  backdrop itself (`e.target === modal`) closes the containing `.modal`.
- Limber has two sheets: **Settings** (rest stepper, voice + auto-advance toggles, export/import)
  and **Exercise** (name, measure segmented control + stepper, form cue, delete/done).

## Reorderable cards

Reordering is **▲▼ buttons**, not drag-and-drop (matches allure; robust on touch, accessible).
Each editor card renders a `.ex-info` button (tap to edit in the sheet) plus an `.ex-ctrls` group
of `mini-btn`s: `▲` move up, `▼` move down (disabled at the ends), `✕` delete (the `.danger`
variant). Moving swaps adjacent array entries, then `saveState()` + re-render:

```js
[arr[i], arr[j]] = [arr[j], arr[i]];
```

`miniBtn(glyph, label, disabled, onClick, danger)` builds these consistently.

## Editable values

- **Inline text**: routine name is a borderless `<input>` with a dashed underline (`.editor-name`)
  that saves on every `input` event.
- **Steppers** (`.stepper` = `−` / value / `+`): used for sets, rest seconds, and the exercise
  measure value. Bounds/step are clamped in JS (`clampSets`, `clampRest`, `clampMeasureValue`).
- **Segmented control** (`.segmented` with `.seg-btn`s, one `.active`): used to pick the measure
  type — Reps / Per side / Time. Switching type resets the value to a sensible default.
- **Toggle switch** (`.switch` = hidden checkbox + styled `.switch-track`): boolean settings.

All edits persist immediately via `saveState()` (write the whole `state` object to one
`localStorage` key) — there is no explicit "save" button in the editor.

## Data model & persistence

Single key `limber.state.v1` holding `{ version, routines, log, settings }`. IDs come from
`uid(prefix)` (`prefix_<base36 time>_<counter>`). On read, `validateState()` defensively coerces
every field and drops malformed entries, so a partial/old/imported blob can never crash the app —
this doubles as the migration path. Export writes the same shape to a JSON file; import runs it
through `validateState()` and **merges** (imported routines get fresh ids; log dedups by id).

## Toast & confirmation

Transient feedback uses a single fixed `.toast` (`showToast(msg)`, auto-hides ~2.2s) — used for
export/import results. Destructive actions (delete routine/exercise, clear log) use a
`window.confirm()` guard.

## Tokens & styling

Reuse the existing palette in `:root` (`--bg`, `--bg-2`, `--fg`, `--muted`, `--accent`, `--warn`,
`--danger`, `--radius`, `--shadow`). Cards are `--bg-2` on `--bg`; the accent green marks active
state, primary actions, and the timer ring; `--warn`/`--danger` flag "ended early" and destructive
buttons. Keep it mobile-first and touch-friendly (≥36–40px tap targets).
