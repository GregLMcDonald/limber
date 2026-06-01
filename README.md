# Limber

A tiny PWA that walks you through a 15-minute hip mobility + core routine for happy lower backs.

## Routine

Eight exercises, three rounds:

1. Glute bridges — 12 reps
2. Dead bugs — 8 each side
3. Bird dogs — 8 each side
4. 90/90 hip switches — 8 each side
5. Bodyweight squats — 10 reps
6. Romanian deadlifts (bodyweight) — 10 reps
7. Standing forward fold — 30 sec hold
8. Child's pose — 30 sec hold

## Using it

Tap **Start**, then tap **Next** (or press space / →) after each exercise. Voice control ("next", "done", "continue") is opt-in — works on Chrome/Edge desktop, less reliable on iOS.

Held stretches show a 30-second countdown with a chime; you still tap Next to move on so you can hold longer if you want.

The app is installable (Add to Home Screen) and works offline.

## Deploying to GitHub Pages

1. Push this repo to GitHub.
2. **Settings → Pages → Source: Deploy from a branch → `main` / root.**
3. Visit `https://<your-user>.github.io/<repo-name>/`.

That's it — no build step.

## Running locally

Anything that serves static files works. For example:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

(The service worker needs `http://`, not `file://`.)

## Customising

Edit the `SEQUENCE` array and `SETS` constant at the top of `app.js`.
