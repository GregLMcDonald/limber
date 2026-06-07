const SEQUENCE = [
  { name: "Glute bridges",         reps: "12 reps",             form: "Squeeze glutes at the top. Don't arch your lower back.",   cue: "Glute bridges. Twelve reps." },
  { name: "Dead bugs",             reps: "8 each side",         form: "Press low back flat into the floor.",                       cue: "Dead bugs. Eight each side." },
  { name: "Bird dogs",             reps: "8 each side",         form: "Reach long. Don't rotate your hips.",                       cue: "Bird dogs. Eight each side." },
  { name: "90/90 hip switches",    reps: "8 each side",         form: "Keep both knees at 90°. Slow and controlled.",              cue: "Ninety ninety hip switches. Eight each side." },
  { name: "Bodyweight squats",     reps: "10 reps",             form: "Sit back into your hips. Knees track over toes.",           cue: "Bodyweight squats. Ten reps." },
  { name: "Romanian deadlifts",    reps: "10 reps, bodyweight", form: "Hinge from the hips. Soft knees, neutral spine.",           cue: "Romanian deadlifts. Ten reps, bodyweight." },
  { name: "Standing forward fold", reps: "Hold 30 sec",         form: "Soft knees. Let your head hang heavy.",         hold: 30,   cue: "Standing forward fold. Hold thirty seconds." },
  { name: "Child's pose",          reps: "Hold 30 sec",         form: "Sit back to heels. Breathe into your lower back.", hold: 30, cue: "Child's pose. Hold thirty seconds." },
];
const SETS = 3;
const REST_SECONDS = 30;

const $ = (id) => document.getElementById(id);
const screens = {
  start:   $("startScreen"),
  workout: $("workoutScreen"),
  done:    $("doneScreen"),
};

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch (_) { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {} },
};

const state = {
  setIdx: 0,
  exIdx: 0,
  phase: "exercise",   // "exercise" | "rest"
  voice: false,
  autoAdvance: store.get("limber:autoAdvance", true),
  recognition: null,
  timerId: null,
  timerRemaining: 0,
};

function show(name) {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
}

function renderPreview() {
  $("previewList").innerHTML = SEQUENCE.map(ex =>
    `<li><span class="name">${ex.name}</span><span class="reps">${ex.reps}</span></li>`
  ).join("");
}

// --- Streak ---
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function daysBetween(aISO, bISO) {
  const a = new Date(aISO + "T00:00:00");
  const b = new Date(bISO + "T00:00:00");
  return Math.round((b - a) / 86400000);
}
function recordCompletion() {
  const today = todayISO();
  const last  = store.get("limber:lastDate", null);
  let streak  = store.get("limber:streak", 0);
  if (last === today)        { /* already counted */ }
  else if (last && daysBetween(last, today) === 1) streak += 1;
  else                       streak = 1;
  store.set("limber:lastDate", today);
  store.set("limber:streak", streak);
}
function renderStreak() {
  const el = $("streakLine");
  const last   = store.get("limber:lastDate", null);
  const streak = store.get("limber:streak", 0);
  if (!last) { el.textContent = "First time. Welcome."; return; }
  const today = todayISO();
  const gap = daysBetween(last, today);
  const streakStr = `${streak}-day streak`;
  if (gap === 0)      el.textContent = `Already done today. ${streakStr}.`;
  else if (gap === 1) el.textContent = `${streakStr}. Don't break it.`;
  else                el.textContent = `Last done ${gap} days ago.`;
}

function updateProgress() {
  const total = SETS * SEQUENCE.length;
  const done  = state.setIdx * SEQUENCE.length + state.exIdx + (state.phase === "rest" ? 1 : 0);
  $("progressFill").style.width = `${(done / total) * 100}%`;
  $("setLabel").textContent      = `Set ${state.setIdx + 1}/${SETS}`;
  $("exerciseLabel").textContent = `Exercise ${state.exIdx + 1}/${SEQUENCE.length}`;
}

function renderExercise() {
  const ex = SEQUENCE[state.exIdx];
  $("setPill").textContent        = `Set ${state.setIdx + 1} of ${SETS}`;
  $("exerciseName").textContent   = ex.name;
  $("exerciseDetail").textContent = ex.reps;
  $("exerciseForm").textContent   = ex.form || "";

  const next = peekNext();
  $("nextUp").textContent = next ? `Next: ${next.name}` : "Last one — finish strong.";
  $("nextBtn").textContent = "Next";

  if (ex.hold) startTimer(ex.hold, /*onZero=*/() => { chime(); if (state.autoAdvance) setTimeout(advance, 800); });
  else stopTimer();

  updateProgress();
  speak(ex.cue);
  manageRecognition();
}

function renderRest() {
  const nextSet = state.setIdx + 2;
  $("setPill").textContent        = `Rest`;
  $("exerciseName").textContent   = "Rest";
  $("exerciseDetail").textContent = `Set ${state.setIdx + 1} done. Set ${nextSet} starts in…`;
  $("exerciseForm").textContent   = "Shake it out. Breathe.";
  $("nextUp").textContent         = `Up next: ${SEQUENCE[0].name}`;
  $("nextBtn").textContent        = "Skip rest";

  startTimer(REST_SECONDS, /*onZero=*/() => { chime(); advance(); });
  updateProgress();
  speak(`Rest. ${REST_SECONDS} seconds.`);
  manageRecognition();
}

// Turn mic on only when voice control is actually useful — i.e. exercises that
// don't auto-advance. Rest and timed holds (with auto-advance) advance on their own.
function manageRecognition() {
  if (!state.voice) return;
  const ex = SEQUENCE[state.exIdx];
  const screenAutoAdvances =
    state.phase === "rest" ||
    (state.phase === "exercise" && ex.hold && state.autoAdvance);
  if (screenAutoAdvances) stopRecognition();
  else if (!state.recognition) startRecognition();
}

function peekNext() {
  if (state.phase === "rest") return SEQUENCE[0];
  let s = state.setIdx, e = state.exIdx + 1;
  if (e >= SEQUENCE.length) { s++; e = 0; }
  if (s >= SETS) return null;
  return SEQUENCE[e];
}

function advance() {
  if (state.phase === "rest") {
    state.phase = "exercise";
    state.setIdx++;
    state.exIdx = 0;
    if (state.setIdx >= SETS) { finish(); return; }
    renderExercise();
    return;
  }

  state.exIdx++;
  if (state.exIdx >= SEQUENCE.length) {
    // End of a set
    if (state.setIdx >= SETS - 1) { finish(); return; }
    state.exIdx = SEQUENCE.length - 1;  // freeze position for progress
    state.phase = "rest";
    renderRest();
    return;
  }
  renderExercise();
}

function back() {
  if (state.phase === "rest") {
    // Back from rest returns to last exercise of current set
    state.phase = "exercise";
    state.exIdx = SEQUENCE.length - 1;
    renderExercise();
    return;
  }
  if (state.exIdx === 0 && state.setIdx === 0) return;
  state.exIdx--;
  if (state.exIdx < 0) {
    state.exIdx = SEQUENCE.length - 1;
    state.setIdx--;
  }
  renderExercise();
}

function startWorkout() {
  state.setIdx = 0;
  state.exIdx  = 0;
  state.phase  = "exercise";
  show("workout");
  renderExercise();   // manageRecognition() inside will start the mic if voice is on
}

function finish() {
  stopTimer();
  stopRecognition();
  recordCompletion();
  speak("Done. Nice work.");
  $("progressFill").style.width = "100%";
  show("done");
  renderStreak();
}

function quit() {
  stopTimer();
  stopRecognition();
  cancelSpeech();
  show("start");
  renderStreak();
}

// --- Timer (shared by held stretches and rests) ---
function startTimer(seconds, onZero) {
  stopTimer();
  state.timerRemaining = seconds;
  const timerEl = $("timer");
  const ring    = timerEl.querySelector(".timer-ring");
  timerEl.classList.remove("hidden");
  ring.classList.add("active");
  $("timerText").textContent = seconds;
  state.timerId = setInterval(() => {
    state.timerRemaining--;
    $("timerText").textContent = Math.max(0, state.timerRemaining);
    if (state.timerRemaining <= 0) {
      stopTimer();
      if (onZero) onZero();
    }
  }, 1000);
}
function stopTimer() {
  if (state.timerId) clearInterval(state.timerId);
  state.timerId = null;
  const timerEl = $("timer");
  timerEl.classList.add("hidden");
  timerEl.querySelector(".timer-ring").classList.remove("active");
}

// --- Audio cues ---
function speak(text) {
  if (!("speechSynthesis" in window)) return;
  cancelSpeech();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.0;
  speechSynthesis.speak(u);
}
function cancelSpeech() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

let audioCtx = null;
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 660;
    o.type = "sine";
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.2, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.5);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.5);
  } catch (_) {}
}

// --- Voice recognition ---
function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = false;
  rec.lang = "en-US";
  rec.onresult = (e) => {
    const text = Array.from(e.results).slice(e.resultIndex)
      .map(r => r[0].transcript.toLowerCase()).join(" ");
    if (/\b(next|done|continue|go|finished|skip)\b/.test(text)) advance();
    else if (/\bback\b/.test(text)) back();
  };
  rec.onend = () => { if (state.voice) { try { rec.start(); } catch (_) {} } };
  rec.onerror = () => {};
  try { rec.start(); state.recognition = rec; $("voiceStatus").hidden = false; } catch (_) {}
}
function stopRecognition() {
  if (state.recognition) { try { state.recognition.stop(); } catch (_) {} state.recognition = null; }
  $("voiceStatus").hidden = true;
}

// --- Wake lock ---
let wakeLock = null;
async function requestWakeLock() {
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); }
  catch (_) {}
}
document.addEventListener("visibilitychange", () => {
  if (wakeLock !== null && document.visibilityState === "visible") requestWakeLock();
});

// --- Wire up ---
$("startBtn").addEventListener("click", () => {
  state.voice = $("voiceToggle").checked;
  state.autoAdvance = $("autoAdvanceToggle").checked;
  store.set("limber:autoAdvance", state.autoAdvance);
  speak(" "); // prime TTS on user gesture
  requestWakeLock();
  startWorkout();
});
$("nextBtn").addEventListener("click", advance);
$("prevBtn").addEventListener("click", back);
$("quitBtn").addEventListener("click", quit);
$("restartBtn").addEventListener("click", startWorkout);

document.addEventListener("keydown", (e) => {
  if (!screens.workout.classList.contains("active")) return;
  if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); advance(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
});

// Initial render
$("autoAdvanceToggle").checked = state.autoAdvance;
renderPreview();
renderStreak();

// --- Service worker registration + auto-reload on update ---
if ("serviceWorker" in navigator) {
  // Skip the first auto-reload when there's no existing controller (first install)
  let refreshing = navigator.serviceWorker.controller === null;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
