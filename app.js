const SEQUENCE = [
  { name: "Glute bridges",          reps: "12 reps",                cue: "Glute bridges. Twelve reps." },
  { name: "Dead bugs",              reps: "8 each side",            cue: "Dead bugs. Eight each side." },
  { name: "Bird dogs",              reps: "8 each side",            cue: "Bird dogs. Eight each side." },
  { name: "90/90 hip switches",     reps: "8 each side",            cue: "Ninety ninety hip switches. Eight each side." },
  { name: "Bodyweight squats",      reps: "10 reps",                cue: "Bodyweight squats. Ten reps." },
  { name: "Romanian deadlifts",     reps: "10 reps, bodyweight",    cue: "Romanian deadlifts. Ten reps, bodyweight." },
  { name: "Standing forward fold",  reps: "Hold 30 sec",   hold: 30, cue: "Standing forward fold. Hold thirty seconds." },
  { name: "Child's pose",           reps: "Hold 30 sec",   hold: 30, cue: "Child's pose. Hold thirty seconds." },
];
const SETS = 3;

const $ = (id) => document.getElementById(id);
const screens = {
  start:   $("startScreen"),
  workout: $("workoutScreen"),
  done:    $("doneScreen"),
};

const state = {
  setIdx: 0,
  exIdx: 0,
  voice: false,
  recognition: null,
  timerId: null,
  timerRemaining: 0,
};

function show(name) {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
}

function renderPreview() {
  const ul = $("previewList");
  ul.innerHTML = SEQUENCE.map(ex =>
    `<li><span class="name">${ex.name}</span><span class="reps">${ex.reps}</span></li>`
  ).join("");
}

function updateProgress() {
  const total = SETS * SEQUENCE.length;
  const done  = state.setIdx * SEQUENCE.length + state.exIdx;
  $("progressFill").style.width = `${(done / total) * 100}%`;
  $("setLabel").textContent      = `Set ${state.setIdx + 1}/${SETS}`;
  $("exerciseLabel").textContent = `Exercise ${state.exIdx + 1}/${SEQUENCE.length}`;
}

function renderExercise() {
  const ex = SEQUENCE[state.exIdx];
  $("setPill").textContent       = `Set ${state.setIdx + 1} of ${SETS}`;
  $("exerciseName").textContent  = ex.name;
  $("exerciseDetail").textContent = ex.reps;

  const next = peekNext();
  $("nextUp").textContent = next ? `Next: ${next.name}` : "Last one — finish strong.";

  if (ex.hold) {
    startTimer(ex.hold);
  } else {
    stopTimer();
  }

  updateProgress();
  speak(ex.cue);
}

function peekNext() {
  let s = state.setIdx, e = state.exIdx + 1;
  if (e >= SEQUENCE.length) { s++; e = 0; }
  if (s >= SETS) return null;
  return SEQUENCE[e];
}

function advance() {
  state.exIdx++;
  if (state.exIdx >= SEQUENCE.length) {
    state.exIdx = 0;
    state.setIdx++;
  }
  if (state.setIdx >= SETS) {
    finish();
    return;
  }
  renderExercise();
}

function back() {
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
  if (state.voice) startRecognition();
  show("workout");
  renderExercise();
}

function finish() {
  stopTimer();
  stopRecognition();
  speak("Done. Nice work.");
  $("progressFill").style.width = "100%";
  show("done");
}

function quit() {
  stopTimer();
  stopRecognition();
  cancelSpeech();
  show("start");
}

// --- Timer for held stretches ---
function startTimer(seconds) {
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
      // Soft chime: short beep via Web Audio
      chime();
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
  u.pitch = 1.0;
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

// --- Voice recognition (best-effort; iOS Safari support is limited) ---
function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = false;
  rec.lang = "en-US";
  rec.onresult = (e) => {
    const text = Array.from(e.results)
      .slice(e.resultIndex)
      .map(r => r[0].transcript.toLowerCase())
      .join(" ");
    if (/\b(next|done|continue|go|finished)\b/.test(text)) advance();
    else if (/\bback\b/.test(text)) back();
  };
  rec.onend = () => { if (state.voice) { try { rec.start(); } catch (_) {} } };
  rec.onerror = () => {};
  try { rec.start(); state.recognition = rec; $("voiceStatus").hidden = false; } catch (_) {}
}
function stopRecognition() {
  if (state.recognition) {
    try { state.recognition.stop(); } catch (_) {}
    state.recognition = null;
  }
  $("voiceStatus").hidden = true;
}

// --- Wake lock (keep screen on during workout) ---
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
  } catch (_) {}
}
document.addEventListener("visibilitychange", () => {
  if (wakeLock !== null && document.visibilityState === "visible") requestWakeLock();
});

// --- Wire up ---
$("startBtn").addEventListener("click", () => {
  state.voice = $("voiceToggle").checked;
  // Prime speech synthesis on iOS (requires user gesture)
  speak(" ");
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

renderPreview();

// --- Service worker registration ---
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
