# Limber

A tiny PWA that walks you through a (seeded) 15-minute hip mobility + core routine for happy lower backs. Also supports adding custom routines and import/export via JSON. Export dumps all routines and the full workout log. Import deep merges, does not replace all state.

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

That's it — no build step. The Google client id isn't committed; you paste it
into the app once per device (see below), so there's nothing to inject at deploy.

## Google Drive sync setup (Beta)

Limber can back up your routines, log and settings to a single file
(`limber-backup.json`) in your own Google Drive, and restore from it on another
device. It's an opt-in **Beta** feature (flask badge in Settings) and stays off
until you paste in an OAuth client id. Creating that id **can't be automated** —
it's a one-time setup in the
[Google Cloud Console](https://console.cloud.google.com/):

1. Create (or pick) a project.
2. **APIs & Services → Library →** enable the **Google Drive API**.
3. **APIs & Services → OAuth consent screen →** configure it (External is fine),
   and add yourself as a Test user while it's in testing.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID →**
   Application type **Web application**.
5. Under **Authorized JavaScript origins**, add the exact origin the app is
   served from — e.g. `https://<your-user>.github.io` for GitHub Pages, and
   `http://localhost:8000` for local testing. (Origins only — no path.)
6. Copy the generated **Client ID** (it looks like
   `1234-abcd.apps.googleusercontent.com`), then open
   **Settings → Google Drive sync** in the app and paste it into the client-ID
   field. It's saved to that device's `localStorage` only — never committed,
   never uploaded — so each device/browser you want to sync needs it pasted once.

That's the only credential involved, and it's **public by design** — there is no
client secret, no refresh token, and nothing else to keep private. The real
protection is the narrow `drive.file` scope (the app sees only files it creates)
plus the Authorized-JavaScript-origins allowlist. Access tokens are held in
memory and never written to storage.

Once the id is pasted, tap **Connect Google Drive**. After connecting, edits
auto-back-up a few seconds later, and you can also **Backup now** or **Restore
from Drive** manually. With no id entered, the Settings section shows "Not set
up" and the rest of the app behaves exactly as before.

## ElevenLabs voice assets (Beta)

By default the spoken cues use the browser's built-in speech synthesis (Web
Speech API) — no setup, works offline, the experience for everyone. As an opt-in
**Beta** (flask badge in the routine editor → **ElevenLabs assets**) you can
pre-render a routine's cues with your own [ElevenLabs](https://elevenlabs.io)
voice for a nicer sound.

How it works and what to know:

- You supply your **own** ElevenLabs API key and a **voice ID**. Open a routine →
  **Edit** → **ElevenLabs assets**, paste both, and tap **Generate**.
- The key is held in memory for that one generation batch and **never stored** —
  not in `localStorage`, not in the export/Drive backup, not in logs. You'll
  re-enter it each time you generate. Recommendation: create a **TTS-only key with
  a monthly character cap** so a leaked key can't run up a bill.
- Generation is **idempotent**: each cue is rendered once and cached locally
  (IndexedDB). Re-running generation for the same routine and voice makes **zero**
  ElevenLabs calls — already-cached cues are skipped. Only successful renders are
  cached, so a failed/quota'd run can be retried later without re-billing the ones
  that succeeded.
- At workout time, if a cached asset exists for the active voice it plays;
  otherwise playback falls back to Web Speech, unchanged. Removing the voice ID
  (or never setting one) is exactly the original experience.
- The cached audio is **local to this device** and is deliberately **not** part of
  the JSON export or Google Drive backup (those stay small and text-only). The
  voice ID *is* saved in settings (it's not secret) so playback can find the
  assets; it travels with your backup.
- ElevenLabs must allow direct browser (CORS) calls for generation to work. If the
  browser is blocked, the app says so rather than failing silently — generation
  just won't produce assets and playback keeps using Web Speech.

## Running locally

Anything that serves static files works. For example:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

(The service worker needs `http://`, not `file://`.)

## Customising

Edit the `SEQUENCE` array and `SETS` constant at the top of `app.js`.

test
