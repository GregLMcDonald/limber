// Limber — multi-routine mobility/core trainer.
// Vanilla, no build step. All persistence is localStorage under STORAGE_KEY.

const STORAGE_KEY = "limber.state.v1";

const $ = (id) => document.getElementById(id);

// ───────── tiny DOM helper ─────────
// Build elements with textContent (never innerHTML for user data — names are
// user-controlled and must not be parsed as HTML).
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c == null || c === false) return;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  });
  return node;
}

const screens = {
  home:    $("homeScreen"),
  detail:  $("detailScreen"),
  editor:  $("editorScreen"),
  workout: $("workoutScreen"),
  done:    $("doneScreen"),
  log:     $("logScreen"),
};

function show(name) {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
  document.body.dataset.screen = name;
  window.scrollTo(0, 0);
}

// ───────── ids ─────────
let _idCounter = 0;
function uid(prefix) {
  _idCounter += 1;
  return prefix + "_" + Date.now().toString(36) + "_" + _idCounter.toString(36);
}

// ───────── persistence ─────────
let state = loadState();
let currentRoutineId = null; // routine being viewed/edited

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
}

function defaultSettings() {
  return { restSeconds: 30, voice: false, autoAdvance: true };
}

function clampInt(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
// Function declarations (not const arrows) so they're hoisted — loadState() runs
// at module-eval time, before this point, and calls these via validateState().
function clampSets(v) { return clampInt(v, 1, 10, 3); }
function clampRest(v) { return clampInt(v, 0, 180, 30); }
function clampMeasureValue(type, v) {
  return type === "time" ? clampInt(v, 5, 600, 30) : clampInt(v, 1, 99, 10);
}

function validateMeasure(m) {
  const type = ["reps", "side", "time"].includes(m && m.type) ? m.type : "reps";
  return { type, value: clampMeasureValue(type, m && m.value) };
}

function validateExercise(e) {
  if (!e || typeof e !== "object") return null;
  return {
    id: typeof e.id === "string" ? e.id : uid("ex"),
    name: typeof e.name === "string" && e.name.trim() ? e.name : "Exercise",
    form: typeof e.form === "string" ? e.form : "",
    measure: validateMeasure(e.measure),
  };
}

function validateRoutine(r) {
  if (!r || typeof r !== "object") return null;
  return {
    id: typeof r.id === "string" ? r.id : uid("rt"),
    name: typeof r.name === "string" && r.name.trim() ? r.name : "Routine",
    sets: clampSets(r.sets),
    exercises: Array.isArray(r.exercises) ? r.exercises.map(validateExercise).filter(Boolean) : [],
  };
}

function validateLogEntry(x) {
  if (!x || typeof x !== "object") return null;
  return {
    id: typeof x.id === "string" ? x.id : uid("log"),
    routineId: typeof x.routineId === "string" ? x.routineId : null,
    routineName: typeof x.routineName === "string" ? x.routineName : "Workout",
    dateISO: typeof x.dateISO === "string" ? x.dateISO : todayISO(),
    durationSeconds: clampInt(x.durationSeconds, 0, 86400, 0),
    completed: !!x.completed,
  };
}

function validateState(input) {
  const s = input && typeof input === "object" ? input : {};
  const routines = Array.isArray(s.routines) ? s.routines.map(validateRoutine).filter(Boolean) : [];
  const log = Array.isArray(s.log) ? s.log.map(validateLogEntry).filter(Boolean) : [];
  const set = s.settings && typeof s.settings === "object" ? s.settings : {};
  const settings = {
    restSeconds: clampRest(set.restSeconds),
    voice: !!set.voice,
    autoAdvance: set.autoAdvance == null ? true : !!set.autoAdvance,
  };
  return { version: 1, routines, log, settings };
}

function loadState() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch (_) { return seededState(); }
  if (!raw) return seededState();
  try { return validateState(JSON.parse(raw)); } catch (_) { return seededState(); }
}

// First run: seed the "Lower back health" routine and carry over any legacy
// streak so a returning user doesn't lose it.
function seededState() {
  const routine = {
    id: uid("rt"),
    name: "Lower back health",
    sets: 3,
    exercises: [
      mkEx("Glute bridges",         "Squeeze glutes at the top. Don't arch your lower back.", "reps", 12),
      mkEx("Dead bugs",             "Press low back flat into the floor.",                    "side", 8),
      mkEx("Bird dogs",             "Reach long. Don't rotate your hips.",                    "side", 8),
      mkEx("90/90 hip switches",    "Keep both knees at 90°. Slow and controlled.",           "side", 8),
      mkEx("Bodyweight squats",     "Sit back into your hips. Knees track over toes.",        "reps", 10),
      mkEx("Romanian deadlifts",    "Hinge from the hips. Soft knees, neutral spine.",        "reps", 10),
      mkEx("Standing forward fold", "Soft knees. Let your head hang heavy.",                  "time", 30),
      mkEx("Child's pose",          "Sit back to heels. Breathe into your lower back.",       "time", 30),
    ],
  };

  let legacyAuto = true;
  let legacyStreak = 0, legacyLast = null;
  try {
    const a = localStorage.getItem("limber:autoAdvance");
    if (a !== null) legacyAuto = JSON.parse(a);
    const s = localStorage.getItem("limber:streak");
    if (s !== null) legacyStreak = JSON.parse(s) | 0;
    const l = localStorage.getItem("limber:lastDate");
    if (l !== null) legacyLast = JSON.parse(l);
  } catch (_) {}

  const log = [];
  if (legacyLast && legacyStreak > 0) {
    const dur = estimateDuration(routine, 30);
    for (let k = 0; k < legacyStreak; k++) {
      log.push({
        id: uid("log"),
        routineId: routine.id,
        routineName: routine.name,
        dateISO: addDays(legacyLast, -k),
        durationSeconds: dur,
        completed: true,
      });
    }
  }

  return {
    version: 1,
    routines: [routine],
    log,
    settings: { restSeconds: 30, voice: false, autoAdvance: !!legacyAuto },
  };
}
function mkEx(name, form, type, value) {
  return { id: uid("ex"), name, form, measure: { type, value } };
}

// ───────── measures & formatting ─────────
function measureLabel(m) {
  if (m.type === "time") return `Hold ${formatClock(m.value)}`;
  if (m.type === "side") return `${m.value} each side`;
  return `${m.value} reps`;
}
function measureSpoken(m) {
  if (m.type === "time") return `Hold ${m.value} seconds`;
  if (m.type === "side") return `${m.value} each side`;
  return `${m.value} reps`;
}
function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
// Rough work-time estimate per exercise (for the "~N min" labels only).
function exerciseSeconds(ex) {
  if (ex.measure.type === "time") return ex.measure.value;
  if (ex.measure.type === "side") return ex.measure.value * 2 * 3;
  return ex.measure.value * 3;
}
function estimateDuration(routine, restSeconds) {
  const work = routine.exercises.reduce((sum, ex) => sum + exerciseSeconds(ex), 0);
  const rest = Math.max(0, routine.sets - 1) * restSeconds;
  return routine.sets * work + rest;
}
function estimateMinutes(routine) {
  return Math.max(1, Math.round(estimateDuration(routine, state.settings.restSeconds) / 60));
}

// ───────── dates / streak ─────────
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function daysBetween(aISO, bISO) {
  const a = new Date(aISO + "T00:00:00");
  const b = new Date(bISO + "T00:00:00");
  return Math.round((b - a) / 86400000);
}
function addDays(iso, delta) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function computeStreak() {
  const days = [...new Set(state.log.filter((e) => e.completed).map((e) => e.dateISO))].sort().reverse();
  if (!days.length) return { streak: 0, last: null };
  let streak = 1;
  for (let i = 1; i < days.length; i++) {
    if (daysBetween(days[i], days[i - 1]) === 1) streak++;
    else break;
  }
  return { streak, last: days[0] };
}
function streakText() {
  const { streak, last } = computeStreak();
  if (!last) return "First time. Welcome.";
  const gap = daysBetween(last, todayISO());
  const s = `${streak}-day streak`;
  if (gap === 0) return `Done today. ${s}.`;
  if (gap === 1) return `${s}. Don't break it.`;
  return `Last done ${gap} days ago.`;
}

// ───────── HOME ─────────
function renderHome() {
  $("streakLine").textContent = streakText();
  const list = $("routineList");
  list.innerHTML = "";
  $("routinesEmpty").hidden = state.routines.length > 0;
  state.routines.forEach((r) => {
    const card = el("li", { class: "routine-card", role: "button", tabindex: "0", onclick: () => openDetail(r.id) }, [
      el("span", { class: "routine-name", text: r.name }),
      el("span", { class: "routine-sub", text: `${r.exercises.length} exercise${r.exercises.length === 1 ? "" : "s"} · ~${estimateMinutes(r)} min · ${r.sets} set${r.sets === 1 ? "" : "s"}` }),
    ]);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(r.id); } });
    list.appendChild(card);
  });
}

function getRoutine(id) {
  return state.routines.find((r) => r.id === id) || null;
}

// ───────── DETAIL ─────────
function openDetail(id) {
  currentRoutineId = id;
  renderDetail();
  show("detail");
}
function renderDetail() {
  const r = getRoutine(currentRoutineId);
  if (!r) { show("home"); return; }
  $("detailName").textContent = r.name;
  $("detailMeta").textContent = `~${estimateMinutes(r)} min · ${r.sets} set${r.sets === 1 ? "" : "s"}`;
  const list = $("detailList");
  list.innerHTML = "";
  r.exercises.forEach((ex) => {
    list.appendChild(el("li", {}, [
      el("span", { class: "name", text: ex.name }),
      el("span", { class: "reps", text: measureLabel(ex.measure) }),
    ]));
  });
  $("startBtn").disabled = r.exercises.length === 0;
}

// ───────── EDITOR ─────────
function openEditor(id) {
  currentRoutineId = id;
  renderEditor();
  show("editor");
}
function renderEditor() {
  const r = getRoutine(currentRoutineId);
  if (!r) { show("home"); return; }
  $("editorName").value = r.name;
  $("setsVal").textContent = r.sets;
  const list = $("editorList");
  list.innerHTML = "";
  $("exercisesEmpty").hidden = r.exercises.length > 0;
  r.exercises.forEach((ex, i) => list.appendChild(renderExerciseCard(r, ex, i)));
}
function renderExerciseCard(r, ex, i) {
  const info = el("button", { class: "ex-info", type: "button", onclick: () => openExerciseSheet(i) }, [
    el("span", { class: "ex-name", text: ex.name }),
    el("span", { class: "ex-measure", text: measureLabel(ex.measure) }),
  ]);
  const ctrls = el("div", { class: "ex-ctrls" }, [
    miniBtn("▲", "Move up", i === 0, () => moveExercise(i, -1)),
    miniBtn("▼", "Move down", i === r.exercises.length - 1, () => moveExercise(i, 1)),
    miniBtn("✕", "Delete", false, () => deleteExercise(i), true),
  ]);
  return el("li", { class: "ex-card" }, [info, ctrls]);
}
function miniBtn(glyph, label, disabled, onClick, danger) {
  return el("button", {
    class: "mini-btn" + (danger ? " danger" : ""),
    type: "button",
    "aria-label": label,
    disabled: !!disabled,
    text: glyph,
    onclick: disabled ? undefined : onClick,
  });
}
function moveExercise(i, delta) {
  const r = getRoutine(currentRoutineId);
  const j = i + delta;
  if (!r || j < 0 || j >= r.exercises.length) return;
  [r.exercises[i], r.exercises[j]] = [r.exercises[j], r.exercises[i]];
  saveState();
  renderEditor();
}
function deleteExercise(i) {
  const r = getRoutine(currentRoutineId);
  if (!r) return;
  if (!window.confirm(`Delete "${r.exercises[i].name}"?`)) return;
  r.exercises.splice(i, 1);
  saveState();
  renderEditor();
}
function newRoutine() {
  const r = { id: uid("rt"), name: "New routine", sets: 3, exercises: [] };
  state.routines.push(r);
  saveState();
  openEditor(r.id);
}
function deleteRoutine() {
  const r = getRoutine(currentRoutineId);
  if (!r) return;
  if (!window.confirm(`Delete the routine "${r.name}"? This can't be undone.`)) return;
  state.routines = state.routines.filter((x) => x.id !== r.id);
  saveState();
  showHome();
}

// ───────── EXERCISE BOTTOM SHEET ─────────
let editing = null; // { index | null, draft }
function openExerciseSheet(index) {
  const r = getRoutine(currentRoutineId);
  if (!r) return;
  if (index == null) {
    editing = { index: null, draft: { id: uid("ex"), name: "", form: "", measure: { type: "reps", value: 12 } } };
    $("exerciseTitle").textContent = "New exercise";
    $("exDeleteBtn").textContent = "Cancel";
  } else {
    const src = r.exercises[index];
    editing = { index, draft: { id: src.id, name: src.name, form: src.form, measure: { ...src.measure } } };
    $("exerciseTitle").textContent = "Edit exercise";
    $("exDeleteBtn").textContent = "Delete";
  }
  $("exName").value = editing.draft.name;
  $("exForm").value = editing.draft.form;
  syncMeasure();
  openModal($("exerciseModal"));
  setTimeout(() => $("exName").focus(), 50);
}
// Only the measure controls — never touches the name/form inputs, so typed text
// survives a measure-type change.
function syncMeasure() {
  const d = editing.draft;
  document.querySelectorAll("#measureSeg .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.measure === d.measure.type);
  });
  $("measureVal").textContent = d.measure.type === "time" ? formatClock(d.measure.value) : d.measure.value;
}
function setMeasureType(type) {
  const m = editing.draft.measure;
  if (m.type === type) return;
  m.type = type;
  m.value = clampMeasureValue(type, type === "time" ? 30 : (type === "side" ? 8 : 12));
  syncMeasure();
}
function stepMeasure(delta) {
  const m = editing.draft.measure;
  const step = m.type === "time" ? 5 : 1;
  m.value = clampMeasureValue(m.type, m.value + delta * step);
  syncMeasure();
}
function commitExercise() {
  const r = getRoutine(currentRoutineId);
  if (!r || !editing) return;
  const d = editing.draft;
  d.name = $("exName").value.trim() || "Exercise";
  d.form = $("exForm").value.trim();
  if (editing.index == null) r.exercises.push(d);
  else r.exercises[editing.index] = d;
  saveState();
  editing = null;
  closeModal($("exerciseModal"));
  renderEditor();
}
function exerciseSheetDeleteOrCancel() {
  if (editing && editing.index != null) {
    const r = getRoutine(currentRoutineId);
    if (r && window.confirm(`Delete "${r.exercises[editing.index].name}"?`)) {
      r.exercises.splice(editing.index, 1);
      saveState();
      renderEditor();
    } else { return; }
  }
  editing = null;
  closeModal($("exerciseModal"));
}

// ───────── SETTINGS BOTTOM SHEET ─────────
function openSettings() {
  $("restVal").textContent = `${state.settings.restSeconds}s`;
  $("voiceToggle").checked = state.settings.voice;
  $("autoAdvanceToggle").checked = state.settings.autoAdvance;
  openModal($("settingsModal"));
}
function stepRest(delta) {
  state.settings.restSeconds = clampRest(state.settings.restSeconds + delta * 5);
  $("restVal").textContent = `${state.settings.restSeconds}s`;
  saveState();
}

// ───────── modals ─────────
function openModal(m) { m.hidden = false; }
function closeModal(m) { m.hidden = true; }

// ───────── toast ─────────
let toastTimer = null;
function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  t.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove("show"); t.hidden = true; }, 2200);
}

// ───────── export / import ─────────
function exportData() {
  const payload = { app: "limber", version: 1, routines: state.routines, log: state.log, settings: state.settings };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: `limber-${todayISO()}.json` });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast("Exported");
}
function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const incoming = validateState({
        routines: data.routines,
        log: data.log,
        settings: data.settings || state.settings,
      });
      // Merge: append imported routines with fresh ids; dedup log by id.
      incoming.routines.forEach((r) => { r.id = uid("rt"); state.routines.push(r); });
      const seen = new Set(state.log.map((e) => e.id));
      incoming.log.forEach((e) => { if (!seen.has(e.id)) { state.log.push(e); seen.add(e.id); } });
      if (data.settings) state.settings = incoming.settings;
      saveState();
      renderHome();
      showToast(`Imported ${incoming.routines.length} routine${incoming.routines.length === 1 ? "" : "s"}`);
    } catch (_) {
      showToast("Couldn't read that file");
    }
  };
  reader.readAsText(file);
}

// ───────── LOG ─────────
function renderLog() {
  const list = $("logList");
  list.innerHTML = "";
  const entries = [...state.log].sort((a, b) => (a.dateISO < b.dateISO ? 1 : a.dateISO > b.dateISO ? -1 : 0));
  $("logEmpty").hidden = entries.length > 0;
  $("clearLogBtn").hidden = entries.length === 0;
  entries.forEach((e) => {
    list.appendChild(el("li", { class: "log-item" }, [
      el("div", { class: "log-main" }, [
        el("span", { class: "log-name", text: e.routineName }),
        el("span", { class: "log-date", text: formatLogDate(e.dateISO) }),
      ]),
      el("div", { class: "log-side" }, [
        el("span", { class: "log-dur", text: formatClock(e.durationSeconds) }),
        el("span", { class: "log-badge " + (e.completed ? "ok" : "partial"), text: e.completed ? "Completed" : "Ended early" }),
      ]),
      miniBtn("✕", "Delete entry", false, () => deleteLogEntry(e.id), true),
    ]));
  });
}
function deleteLogEntry(id) {
  const entry = state.log.find((e) => e.id === id);
  if (!entry) return;
  if (!window.confirm(`Delete this ${entry.routineName} entry from ${formatLogDate(entry.dateISO)}?`)) return;
  state.log = state.log.filter((e) => e.id !== id);
  saveState();
  renderLog();
}
function formatLogDate(iso) {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
function clearLog() {
  if (!window.confirm("Clear the entire workout log?")) return;
  state.log = [];
  saveState();
  renderLog();
}

// ═════════ WORKOUT RUNTIME ═════════
const run = {
  routine: null,
  setIdx: 0,
  exIdx: 0,
  phase: "exercise", // "exercise" | "rest"
  paused: false,
  finished: false,
  startedAt: 0,
  voice: false,
  autoAdvance: true,
  recognition: null,
  timerId: null,
  timerRemaining: 0,
  timerPaused: false,
  onZero: null,
};
const exList = () => run.routine.exercises;
const setCount = () => run.routine.sets;

function startWorkout(id) {
  const r = getRoutine(id);
  if (!r || r.exercises.length === 0) return;
  run.routine = r;
  run.setIdx = 0;
  run.exIdx = 0;
  run.phase = "exercise";
  run.paused = false;
  run.finished = false;
  run.startedAt = Date.now();
  run.voice = state.settings.voice;
  run.autoAdvance = state.settings.autoAdvance;
  $("pauseOverlay").hidden = true;
  speak(" "); // prime TTS on the user gesture
  requestWakeLock();
  show("workout");
  renderExercise();
}

function updateProgress() {
  const total = setCount() * exList().length;
  const done = run.setIdx * exList().length + run.exIdx + (run.phase === "rest" ? 1 : 0);
  $("progressFill").style.width = `${(done / total) * 100}%`;
  $("setLabel").textContent = `Set ${run.setIdx + 1}/${setCount()}`;
  $("exerciseLabel").textContent = `Exercise ${run.exIdx + 1}/${exList().length}`;
}

function renderExercise() {
  const ex = exList()[run.exIdx];
  $("setPill").textContent = `Set ${run.setIdx + 1} of ${setCount()}`;
  $("exerciseName").textContent = ex.name;
  $("exerciseDetail").textContent = measureLabel(ex.measure);
  $("exerciseForm").textContent = ex.form || "";

  const next = peekNext();
  $("nextUp").textContent = next ? `Next: ${next.name}` : "Last one — finish strong.";
  $("nextBtn").textContent = "Next";

  if (ex.measure.type === "time") {
    startTimer(ex.measure.value, () => { chime(); if (run.autoAdvance) setTimeout(advance, 800); });
  } else {
    stopTimer();
  }

  updateProgress();
  speak(`${ex.name}. ${measureSpoken(ex.measure)}.`);
  manageRecognition();
}

function renderRest() {
  const rest = state.settings.restSeconds;
  const nextSet = run.setIdx + 2;
  $("setPill").textContent = "Rest";
  $("exerciseName").textContent = "Rest";
  $("exerciseDetail").textContent = `Set ${run.setIdx + 1} done. Set ${nextSet} starts in…`;
  $("exerciseForm").textContent = "Shake it out. Breathe.";
  $("nextUp").textContent = `Up next: ${exList()[0].name}`;
  $("nextBtn").textContent = "Skip rest";

  startTimer(rest, () => { chime(); advance(); });
  updateProgress();
  speak(`Rest. ${rest} seconds.`);
  manageRecognition();
}

// Mic on only when voice control is useful — i.e. screens that don't auto-advance.
function manageRecognition() {
  if (!run.voice || run.paused) { stopRecognition(); return; }
  const ex = exList()[run.exIdx];
  const screenAutoAdvances =
    run.phase === "rest" ||
    (run.phase === "exercise" && ex.measure.type === "time" && run.autoAdvance);
  if (screenAutoAdvances) stopRecognition();
  else if (!run.recognition) startRecognition();
}

function peekNext() {
  if (run.phase === "rest") return exList()[0];
  let s = run.setIdx, e = run.exIdx + 1;
  if (e >= exList().length) { s++; e = 0; }
  if (s >= setCount()) return null;
  return exList()[e];
}

function advance() {
  if (run.paused) return;
  if (run.phase === "rest") {
    run.phase = "exercise";
    run.setIdx++;
    run.exIdx = 0;
    if (run.setIdx >= setCount()) { finish(); return; }
    renderExercise();
    return;
  }
  run.exIdx++;
  if (run.exIdx >= exList().length) {
    if (run.setIdx >= setCount() - 1) { finish(); return; }
    run.exIdx = exList().length - 1; // freeze position for progress bar
    if (state.settings.restSeconds <= 0) {
      // No rest configured — roll straight into the next set.
      run.phase = "exercise";
      run.setIdx++;
      run.exIdx = 0;
      renderExercise();
      return;
    }
    run.phase = "rest";
    renderRest();
    return;
  }
  renderExercise();
}

function back() {
  if (run.paused) return;
  if (run.phase === "rest") {
    run.phase = "exercise";
    run.exIdx = exList().length - 1;
    renderExercise();
    return;
  }
  if (run.exIdx === 0 && run.setIdx === 0) return;
  run.exIdx--;
  if (run.exIdx < 0) {
    run.exIdx = exList().length - 1;
    run.setIdx--;
  }
  renderExercise();
}

function finish() {
  if (run.finished) return; // guard against re-entry (e.g. a stray advance) double-logging
  run.finished = true;
  stopTimer();
  stopRecognition();
  recordWorkout(true);
  // Avoid voice-command trigger words here ("done"/"finished") — if the mic were
  // ever still live it could otherwise hear our own cue and re-trigger advance.
  speak("Nice work. Workout complete.");
  $("progressFill").style.width = "100%";
  $("doneStreak").textContent = streakText();
  show("done");
}

function recordWorkout(completed) {
  const duration = Math.max(0, Math.round((Date.now() - run.startedAt) / 1000));
  state.log.push({
    id: uid("log"),
    routineId: run.routine.id,
    routineName: run.routine.name,
    dateISO: todayISO(),
    durationSeconds: duration,
    completed,
  });
  saveState();
}

function pauseWorkout() {
  if (run.paused) return;
  run.paused = true;
  if (run.timerId) { clearInterval(run.timerId); run.timerId = null; run.timerPaused = true; }
  stopRecognition();
  cancelSpeech();
  $("pauseOverlay").hidden = false;
}
function resumeWorkout() {
  if (!run.paused) return;
  run.paused = false;
  $("pauseOverlay").hidden = true;
  if (run.timerPaused) { run.timerPaused = false; resumeTimer(); }
  manageRecognition();
}
function endWorkout() {
  stopTimer();
  stopRecognition();
  cancelSpeech();
  recordWorkout(false);
  $("pauseOverlay").hidden = true;
  showHome();
}

// ───────── Timer (held stretches + rests) ─────────
function showTimerUI(seconds) {
  const timerEl = $("timer");
  timerEl.classList.remove("hidden");
  timerEl.querySelector(".timer-ring").classList.add("active");
  $("timerText").textContent = seconds;
}
function tickTimer() {
  run.timerId = setInterval(() => {
    run.timerRemaining--;
    $("timerText").textContent = Math.max(0, run.timerRemaining);
    if (run.timerRemaining <= 0) {
      stopTimer();
      if (run.onZero) run.onZero();
    }
  }, 1000);
}
function startTimer(seconds, onZero) {
  stopTimer();
  run.timerRemaining = seconds;
  run.onZero = onZero;
  showTimerUI(seconds);
  tickTimer();
}
function resumeTimer() {
  showTimerUI(Math.max(0, run.timerRemaining));
  tickTimer();
}
function stopTimer() {
  if (run.timerId) clearInterval(run.timerId);
  run.timerId = null;
  const timerEl = $("timer");
  timerEl.classList.add("hidden");
  timerEl.querySelector(".timer-ring").classList.remove("active");
}

// ───────── Audio cues ─────────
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

// ───────── Voice recognition ─────────
function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = false;
  rec.lang = "en-US";
  rec.onresult = (e) => {
    const text = Array.from(e.results).slice(e.resultIndex)
      .map((r) => r[0].transcript.toLowerCase()).join(" ");
    if (/\b(next|done|continue|go|finished|skip)\b/.test(text)) advance();
    else if (/\bback\b/.test(text)) back();
  };
  rec.onend = () => { if (run.voice && !run.paused) { try { rec.start(); } catch (_) {} } };
  rec.onerror = () => {};
  try { rec.start(); run.recognition = rec; $("voiceStatus").hidden = false; } catch (_) {}
}
function stopRecognition() {
  if (run.recognition) {
    const rec = run.recognition;
    run.recognition = null;
    // Drop onend first so stopping can't trigger the auto-restart below — otherwise
    // the mic comes back up and can hear our own "Done. Nice work." TTS as "done".
    rec.onend = null;
    try { rec.stop(); } catch (_) {}
  }
  $("voiceStatus").hidden = true;
}

// ───────── Wake lock ─────────
let wakeLock = null;
async function requestWakeLock() {
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); }
  catch (_) {}
}
document.addEventListener("visibilitychange", () => {
  if (wakeLock !== null && document.visibilityState === "visible") requestWakeLock();
});

// ───────── navigation helpers ─────────
function showHome() { renderHome(); show("home"); }
function showLog() { renderLog(); show("log"); }

// ───────── wire up ─────────
// Home
$("settingsBtn").addEventListener("click", openSettings);
$("logBtn").addEventListener("click", showLog);
$("newRoutineBtn").addEventListener("click", newRoutine);

// Back links
document.querySelectorAll("[data-back]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.back;
    if (target === "detail") { renderDetail(); show("detail"); }
    else showHome();
  });
});

// Detail
$("editRoutineBtn").addEventListener("click", () => openEditor(currentRoutineId));
$("startBtn").addEventListener("click", () => startWorkout(currentRoutineId));

// Editor
$("editorName").addEventListener("input", () => {
  const r = getRoutine(currentRoutineId);
  if (r) { r.name = $("editorName").value; saveState(); }
});
$("setsStepper").addEventListener("click", (e) => {
  const step = e.target.dataset.step;
  if (!step) return;
  const r = getRoutine(currentRoutineId);
  if (!r) return;
  r.sets = clampSets(r.sets + (step === "inc" ? 1 : -1));
  $("setsVal").textContent = r.sets;
  saveState();
});
$("addExerciseBtn").addEventListener("click", () => openExerciseSheet(null));
$("deleteRoutineBtn").addEventListener("click", deleteRoutine);

// Exercise sheet
$("measureSeg").addEventListener("click", (e) => {
  const t = e.target.dataset.measure;
  if (t) setMeasureType(t);
});
$("measureStepper").addEventListener("click", (e) => {
  const step = e.target.dataset.step;
  if (step) stepMeasure(step === "inc" ? 1 : -1);
});
$("exDoneBtn").addEventListener("click", commitExercise);
$("exDeleteBtn").addEventListener("click", exerciseSheetDeleteOrCancel);

// Settings sheet
$("restStepper").addEventListener("click", (e) => {
  const step = e.target.dataset.step;
  if (step) stepRest(step === "inc" ? 1 : -1);
});
$("voiceToggle").addEventListener("change", () => { state.settings.voice = $("voiceToggle").checked; saveState(); });
$("autoAdvanceToggle").addEventListener("change", () => { state.settings.autoAdvance = $("autoAdvanceToggle").checked; saveState(); });
$("exportBtn").addEventListener("click", exportData);
$("importBtn").addEventListener("click", () => $("importInput").click());
$("importInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) importData(file);
  e.target.value = "";
});

// Modals: close button + backdrop click
document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const modal = btn.closest(".modal");
    if (modal === $("exerciseModal")) { editing = null; }
    if (modal) closeModal(modal);
  });
});
document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      if (modal === $("exerciseModal")) editing = null;
      closeModal(modal);
    }
  });
});

// Workout
$("nextBtn").addEventListener("click", advance);
$("prevBtn").addEventListener("click", back);
$("pauseBtn").addEventListener("click", pauseWorkout);
$("resumeBtn").addEventListener("click", resumeWorkout);
$("endBtn").addEventListener("click", endWorkout);

// Done
$("againBtn").addEventListener("click", () => startWorkout(run.routine ? run.routine.id : currentRoutineId));
$("homeBtn").addEventListener("click", showHome);

// Log
$("clearLogBtn").addEventListener("click", clearLog);

// Keyboard (workout only, when not paused)
document.addEventListener("keydown", (e) => {
  if (!screens.workout.classList.contains("active") || run.paused) return;
  if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); advance(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
});

// ───────── initial render ─────────
// Persist immediately so the seeded/normalised shape always exists in storage
// (otherwise the seed only lives in memory until the first edit).
saveState();
showHome();

// ───────── service worker ─────────
if ("serviceWorker" in navigator) {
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
