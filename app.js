// Limber — multi-routine mobility/core trainer.
// Vanilla, no build step. All persistence is localStorage under STORAGE_KEY.

const STORAGE_KEY = "limber.state.v1";

// ───────── Google Drive sync config (Beta) ─────────
// The OAuth client id is PUBLIC, not a secret — but rather than commit one, the
// user pastes their own in Settings and it's kept on this device only (localStorage).
// Empty/unset → the Drive UI shows "Not set up" and the rest of the app is unaffected.
// See README → "Google Drive sync setup" for how to create a client id.
const CLIENT_ID_KEY = "limber.clientId";
function getClientId() {
  try { return (localStorage.getItem(CLIENT_ID_KEY) || "").trim(); } catch (_) { return ""; }
}
// Non-sensitive scope: only files this app creates. No appDataFolder, no broad Drive access.
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_FILE_NAME = "limber-backup.json";
const DRIVE_META_KEY = "limber.drive.v1"; // { fileId, lastSynced, autoConnect } — never the token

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
  scheduleDriveBackup(); // best-effort; no-op unless connected & online
}

function defaultSettings() {
  return { restSeconds: 30, voice: false, autoAdvance: true, voiceId: "" };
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
    // voiceId is NOT secret (unlike the ElevenLabs API key, which is never
    // persisted) — it only locates pre-rendered audio assets at playback.
    voiceId: typeof set.voiceId === "string" ? set.voiceId.trim() : "",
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
    settings: { restSeconds: 30, voice: false, autoAdvance: !!legacyAuto, voiceId: "" },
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
  // Open the sheet first, then set up the Drive section in isolation — a Drive/GIS
  // hiccup must never be able to stop the rest of Settings from opening.
  openModal($("settingsModal"));
  try {
    $("driveClientId").value = getClientId();
    updateDriveUI();
  } catch (e) {
    const txt = $("driveStatusText");
    if (txt) txt.textContent = "Sync unavailable";
  }
}
function stepRest(delta) {
  state.settings.restSeconds = clampRest(state.settings.restSeconds + delta * 5);
  $("restVal").textContent = `${state.settings.restSeconds}s`;
  saveState();
}

// ───────── ElevenLabs assets sheet (Beta) ─────────
// elBatch is the live generation handle ({ cancel }) — non-null only while a
// batch runs, so close/cancel can stop it and the UI can lock the Generate button.
let elBatch = null;
function openElAssets() {
  if (!getRoutine(currentRoutineId)) return;
  $("elApiKey").value = "";                            // never pre-fill the key
  $("elVoiceId").value = state.settings.voiceId || ""; // voiceId is not secret
  const prog = $("elProgress");
  prog.hidden = true;
  prog.textContent = "";
  $("elGenerateBtn").disabled = false;
  elBatch = null;
  openModal($("elAssetsModal"));
}
async function runElGeneration() {
  const r = getRoutine(currentRoutineId);
  if (!r || elBatch) return;
  // Key lives ONLY in this local for the duration of the batch — never persisted.
  let apiKey = $("elApiKey").value.trim();
  const voiceId = $("elVoiceId").value.trim();
  if (!apiKey || !voiceId) { showToast("Enter your API key and voice ID"); return; }
  // voiceId is not secret and must persist so playback can locate the assets.
  if (state.settings.voiceId !== voiceId) { state.settings.voiceId = voiceId; saveState(); }

  elBatch = { cancel: false };
  $("elGenerateBtn").disabled = true;
  const prog = $("elProgress");
  prog.hidden = false;
  prog.textContent = "Starting…";

  let result;
  try {
    result = await elGenerate(
      r, apiKey, voiceId,
      (p) => { prog.textContent = `${p.i} / ${p.total} — ${p.cached} cached, ${p.failed} failed`; },
      () => elBatch.cancel,
    );
  } finally {
    apiKey = null;                  // drop the key reference once the batch is done
    $("elApiKey").value = "";       // and clear it from the input
    elBatch = null;
    $("elGenerateBtn").disabled = false;
  }

  if (result.cancelled) {
    prog.textContent = `Cancelled — ${result.generated} generated, ${result.cached} already cached`;
  } else if (result.networkBlocked && result.generated === 0) {
    prog.textContent = "Blocked — your browser couldn't reach ElevenLabs directly (CORS or network). Assets weren't generated.";
  } else {
    prog.textContent = `Done — ${result.generated} generated, ${result.cached} already cached, ${result.failed} failed`;
  }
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
// Single serialization shape, shared by file export and Drive backup. The
// lastModified stamp lets Drive sync decide which side is newer.
function backupPayload() {
  return {
    app: "limber",
    version: 1,
    lastModified: new Date().toISOString(),
    routines: state.routines,
    log: state.log,
    settings: state.settings,
  };
}
function exportData() {
  const blob = new Blob([JSON.stringify(backupPayload(), null, 2)], { type: "application/json" });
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

// Replace local state wholesale with a backup (file or Drive). Unlike importData's
// merge, restore is a "make this device match the backup" operation — required for
// a clean round-trip. Reuses the same validateState coercion path.
function restoreFromBackup(data) {
  const incoming = validateState({
    routines: data && data.routines,
    log: data && data.log,
    settings: (data && data.settings) || state.settings,
  });
  state = incoming;
  currentRoutineId = null;
  saveState();
  renderHome();
}

// ═════════ GOOGLE DRIVE SYNC ═════════
// Single writer, last-write-wins. Token lives in memory only; only a public
// client id, the backup fileId, and a lastSynced stamp ever touch localStorage.
const drive = {
  tokenClient: null,
  tokenClientId: null, // the client id the current tokenClient was built with
  accessToken: null, // in-memory only — never persisted
  connected: false,
  autoConnect: false,
  fileId: null,
  lastSynced: null,
  syncing: false,
  pushTimer: null,
};

function isDriveConfigured() {
  return getClientId().includes("apps.googleusercontent.com");
}

function loadDriveMeta() {
  try {
    const raw = localStorage.getItem(DRIVE_META_KEY);
    if (!raw) return;
    const m = JSON.parse(raw);
    drive.fileId = typeof m.fileId === "string" ? m.fileId : null;
    drive.lastSynced = typeof m.lastSynced === "string" ? m.lastSynced : null;
    drive.autoConnect = !!m.autoConnect;
  } catch (_) {}
}
function saveDriveMeta() {
  try {
    localStorage.setItem(DRIVE_META_KEY, JSON.stringify({
      fileId: drive.fileId,
      lastSynced: drive.lastSynced,
      autoConnect: drive.connected, // re-attempt silent reconnect next load if connected now
    }));
  } catch (_) {}
}

// Lazily build the GIS token client (script loads async/defer). Rebuilds if the
// user pastes a different client id.
function ensureTokenClient() {
  const id = getClientId();
  if (!isDriveConfigured()) return null;
  if (drive.tokenClient && drive.tokenClientId === id) return drive.tokenClient;
  if (!(window.google && google.accounts && google.accounts.oauth2)) return null;
  drive.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: id,
    scope: DRIVE_SCOPE,
    callback: () => {}, // set per-request in getToken()
  });
  drive.tokenClientId = id;
  return drive.tokenClient;
}

// Request an access token. prompt "" = silent (uses existing grant); "consent"
// forces the dialog. Rejects with Error("auth") on any failure.
function getToken(prompt) {
  return new Promise((resolve, reject) => {
    const client = ensureTokenClient();
    if (!client) { reject(new Error("auth")); return; }
    client.callback = (resp) => {
      if (resp && resp.access_token) { drive.accessToken = resp.access_token; resolve(resp.access_token); }
      else reject(new Error("auth"));
    };
    client.error_callback = () => reject(new Error("auth"));
    try { client.requestAccessToken({ prompt: prompt || "" }); }
    catch (_) { reject(new Error("auth")); }
  });
}

// fetch() with Authorization. On 401, silently re-request the token once and retry.
async function driveFetch(url, options, retried) {
  if (!drive.accessToken) await getToken("");
  const opts = Object.assign({}, options);
  opts.headers = Object.assign({}, options && options.headers, { Authorization: "Bearer " + drive.accessToken });
  const res = await fetch(url, opts);
  if (res.status === 401) {
    if (retried) throw new Error("auth");
    drive.accessToken = null;
    await getToken(""); // silent re-request, prompt: ''
    return driveFetch(url, options, true);
  }
  return res;
}

// drive.file only ever lists files this app created, so this is auto-scoped to us.
async function resolveFileId() {
  if (drive.fileId) return drive.fileId;
  const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id)`);
  if (!res.ok) return null;
  const data = await res.json();
  if (data.files && data.files.length) {
    drive.fileId = data.files[0].id;
    saveDriveMeta();
    return drive.fileId;
  }
  return null;
}

async function createBackupFile(jsonStr) {
  const boundary = "limber" + Date.now().toString(36);
  const metadata = { name: DRIVE_FILE_NAME, mimeType: "application/json" };
  const body =
    `--${boundary}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify(metadata) + `\r\n` +
    `--${boundary}\r\n` +
    "Content-Type: application/json\r\n\r\n" +
    jsonStr + `\r\n` +
    `--${boundary}--`;
  const res = await driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }
  );
  if (!res.ok) throw new Error("create-failed");
  const data = await res.json();
  drive.fileId = data.id;
  saveDriveMeta();
}

async function updateBackupFile(fileId, jsonStr) {
  const res = await driveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: jsonStr }
  );
  if (res.status === 404) { drive.fileId = null; saveDriveMeta(); throw new Error("not-found"); }
  if (!res.ok) throw new Error("update-failed");
}

async function fetchRemoteBackup() {
  const fileId = await resolveFileId();
  if (!fileId) return null;
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  if (res.status === 404) { drive.fileId = null; saveDriveMeta(); return null; }
  if (!res.ok) return null;
  try { return await res.json(); } catch (_) { return null; }
}

// Push local state up. Best-effort: returns true on success, never throws into the UI.
async function pushBackup() {
  if (!drive.connected || drive.syncing || !navigator.onLine) return false;
  drive.syncing = true;
  updateDriveUI();
  try {
    const jsonStr = JSON.stringify(backupPayload());
    const fileId = await resolveFileId();
    if (fileId) {
      try { await updateBackupFile(fileId, jsonStr); }
      catch (e) { if (e.message === "not-found") await createBackupFile(jsonStr); else throw e; }
    } else {
      await createBackupFile(jsonStr);
    }
    drive.lastSynced = new Date().toISOString();
    saveDriveMeta();
    return true;
  } catch (e) {
    if (e && e.message === "auth") markReconnect();
    return false;
  } finally {
    drive.syncing = false;
    updateDriveUI();
  }
}

// Remote is "newer" than us when it changed after our last successful sync. If we
// never synced locally but a remote backup exists, treat it as newer (another device).
function isRemoteNewer(remoteISO) {
  if (!remoteISO) return false;
  if (!drive.lastSynced) return true;
  return remoteISO > drive.lastSynced;
}

function markReconnect() {
  drive.connected = false;
  drive.accessToken = null;
  saveDriveMeta();
  updateDriveUI();
}

// Connect via a user-gesture popup, then reconcile local vs remote.
function connectDrive() {
  if (!isDriveConfigured()) { showToast("Drive isn't set up — see README"); return; }
  if (!ensureTokenClient()) { showToast("Google sign-in still loading — try again"); return; }
  drive.syncing = true;
  updateDriveUI();
  getToken("").then(async () => {
    drive.connected = true;
    drive.syncing = false; // release so syncOnConnect's pushBackup isn't blocked by the guard
    saveDriveMeta();
    await syncOnConnect();
  }).catch(() => {
    drive.connected = false;
    showToast("Couldn't connect to Drive");
  }).finally(() => {
    drive.syncing = false;
    updateDriveUI();
  });
}

// On connect: if the remote backup is newer, offer to restore; otherwise push up.
async function syncOnConnect() {
  try {
    const remote = await fetchRemoteBackup();
    if (remote && isRemoteNewer(remote.lastModified)) {
      drive.syncing = false; updateDriveUI();
      if (window.confirm(`Drive has a newer backup (${formatSyncTime(remote.lastModified)}). Restore it? This replaces your local routines, log and settings.`)) {
        restoreFromBackup(remote);
        drive.lastSynced = new Date().toISOString();
        saveDriveMeta();
        showToast("Restored from Drive");
        return;
      }
    }
    if (await pushBackup()) showToast("Backed up to Drive");
  } catch (e) {
    if (e && e.message === "auth") markReconnect();
  }
}

function disconnectDrive() {
  drive.connected = false;
  drive.accessToken = null;
  if (drive.pushTimer) { clearTimeout(drive.pushTimer); drive.pushTimer = null; }
  saveDriveMeta(); // keeps fileId so a later reconnect reuses the same backup
  updateDriveUI();
  showToast("Disconnected from Drive");
}

async function manualBackup() {
  if (!drive.connected) return;
  if (!navigator.onLine) { showToast("Offline — will back up when you're back online"); return; }
  showToast(await pushBackup() ? "Backed up to Drive" : "Backup failed");
}

async function manualRestore() {
  if (!drive.connected) return;
  if (!navigator.onLine) { showToast("Offline — can't reach Drive"); return; }
  drive.syncing = true; updateDriveUI();
  try {
    const remote = await fetchRemoteBackup();
    if (!remote) { showToast("No backup found on Drive"); return; }
    if (window.confirm("Restore from Drive? This replaces your local routines, log and settings.")) {
      restoreFromBackup(remote);
      drive.lastSynced = new Date().toISOString();
      saveDriveMeta();
      showToast("Restored from Drive");
    }
  } catch (e) {
    if (e && e.message === "auth") markReconnect();
    else showToast("Couldn't restore from Drive");
  } finally {
    drive.syncing = false; updateDriveUI();
  }
}

// Debounced auto-backup, fired from saveState(). Best-effort, only when connected & online.
function scheduleDriveBackup() {
  if (!drive.connected || !navigator.onLine) return;
  if (drive.pushTimer) clearTimeout(drive.pushTimer);
  drive.pushTimer = setTimeout(() => { drive.pushTimer = null; pushBackup(); }, 4000);
}

// On load, if we were connected before, try to re-establish the token silently.
function maybeAutoConnect() {
  if (!drive.autoConnect || !isDriveConfigured()) return;
  if (!ensureTokenClient()) return;
  getToken("").then(() => { drive.connected = true; updateDriveUI(); }).catch(() => {});
}

function formatSyncTime(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  } catch (_) { return iso; }
}

function updateDriveUI() {
  const dot = $("driveDot");
  if (!dot) return;
  const txt = $("driveStatusText");
  const disc = $("driveDisconnected"), conn = $("driveConnected");
  const discBtn = $("driveDisconnectBtn"), hint = $("driveSyncedHint");
  dot.className = "drive-dot";
  if (!isDriveConfigured()) {
    txt.textContent = "Not set up";
    disc.hidden = false; conn.hidden = true; discBtn.hidden = true;
    $("driveConnectBtn").disabled = true;
    hint.hidden = true; // the static "paste your client ID" note above already explains
    return;
  }
  $("driveConnectBtn").disabled = false;
  if (drive.connected) {
    dot.classList.add(drive.syncing ? "syncing" : "connected");
    txt.textContent = drive.syncing ? "Syncing…" : "Connected";
    disc.hidden = true; conn.hidden = false; discBtn.hidden = false;
    hint.hidden = !drive.lastSynced;
    if (drive.lastSynced) hint.textContent = "Last synced " + formatSyncTime(drive.lastSynced);
  } else {
    dot.classList.add(drive.syncing ? "syncing" : "");
    txt.textContent = drive.syncing ? "Connecting…" : "Not connected";
    disc.hidden = false; conn.hidden = true; discBtn.hidden = true;
    hint.hidden = true;
  }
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

// ═════════ SPOKEN PHRASES — single source of truth ═════════
// Every cue the workout speaks is built HERE and nowhere else. Both the live
// player (speak) and the ElevenLabs asset generator derive their strings from
// phraseFor(), so the text sent to ElevenLabs is byte-identical to the text
// looked up at playback — otherwise the hashed cache keys wouldn't match.
function phraseFor(event) {
  switch (event.kind) {
    case "exercise": return `${event.ex.name}. ${measureSpoken(event.ex.measure)}.`;
    case "rest":     return `Rest. ${event.seconds} seconds.`;
    case "complete": return "Nice work. Workout complete.";
    default:         return "";
  }
}

// Enumerate every distinct phrase a routine can produce in one session, for
// pre-rendering and for playback hydration. Rest is only spoken when there's
// more than one set and a rest is configured (mirrors advance()).
function routinePhrases(routine) {
  const set = new Set();
  routine.exercises.forEach((ex) => set.add(phraseFor({ kind: "exercise", ex })));
  if (routine.sets > 1 && state.settings.restSeconds > 0) {
    set.add(phraseFor({ kind: "rest", seconds: state.settings.restSeconds }));
  }
  set.add(phraseFor({ kind: "complete" }));
  return [...set];
}

// ═════════ ELEVENLABS ASSETS (Beta) — local-only, opt-in ═════════
// Pre-rendered cue audio lives in its OWN IndexedDB database, keyed by a hash of
// (text|voiceId|modelId). It is deliberately separate from the localStorage state
// and is NEVER part of the JSON export or Google Drive backup. The API key is held
// in a local variable for one batch only and never persisted anywhere.
const EL_MODEL_ID = "eleven_flash_v2_5"; // cheap, low-latency; fine for short cues
const EL_DB_NAME = "limber-assets";
const EL_STORE = "audio";

function elOpenDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(EL_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(EL_STORE)) db.createObjectStore(EL_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// key = sha256(text + "|" + voiceId + "|" + modelId), hex.
async function elKey(text, voiceId, modelId) {
  const bytes = new TextEncoder().encode(`${text}|${voiceId}|${modelId}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function elGet(key) {
  const db = await elOpenDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(EL_STORE, "readonly").objectStore(EL_STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
// Presence of a blob at the key IS the success record — no separate ledger.
async function elHas(key) {
  const db = await elOpenDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(EL_STORE, "readonly").objectStore(EL_STORE).getKey(key);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}
async function elPut(key, blob) {
  const db = await elOpenDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(EL_STORE, "readwrite");
    tx.objectStore(EL_STORE).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Generate missing assets for `routine` with `apiKey` + `voiceId`. Idempotent:
// keys already present are skipped (never re-billed). A blob is stored ONLY on a
// genuine success (200 + non-empty audio body); any failure stores nothing so it
// can be retried later. `apiKey` stays a local — never persisted or logged.
async function elGenerate(routine, apiKey, voiceId, onProgress, isCancelled) {
  const phrases = routinePhrases(routine);
  const total = phrases.length;
  let generated = 0, cached = 0, failed = 0, networkBlocked = false, i = 0;
  for (const text of phrases) {
    if (isCancelled()) break;
    i++;
    const key = await elKey(text, voiceId, EL_MODEL_ID);
    if (await elHas(key)) {
      cached++;
      onProgress({ i, total, generated, cached, failed });
      continue;
    }
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ text, model_id: EL_MODEL_ID }),
      });
      if (!res.ok) { failed++; onProgress({ i, total, generated, cached, failed }); continue; }
      const blob = await res.blob();
      const ok = blob && blob.size > 0 && (blob.type.startsWith("audio") || blob.type === "");
      if (!ok) { failed++; onProgress({ i, total, generated, cached, failed }); continue; }
      await elPut(key, blob); // store NOTHING unless we got here on a real success
      generated++;
    } catch (_) {
      // A direct browser fetch blocked by CORS (or offline) rejects as TypeError.
      // We can't tell them apart, so flag it and surface a clear message after.
      failed++;
      networkBlocked = true;
    }
    onProgress({ i, total, generated, cached, failed });
  }
  return { generated, cached, failed, networkBlocked, cancelled: isCancelled() };
}

// Build the session's in-memory phrase→objectURL map from cached assets matching
// the active voiceId. Keeps speak() synchronous (no per-utterance IDB read).
async function hydrateAssets(routine) {
  releaseAssets();
  const voiceId = (state.settings.voiceId || "").trim();
  if (!voiceId) return; // no voice configured → pure Web Speech, unchanged
  const map = new Map();
  for (const text of routinePhrases(routine)) {
    try {
      const blob = await elGet(await elKey(text, voiceId, EL_MODEL_ID));
      if (blob) map.set(text, URL.createObjectURL(blob));
    } catch (_) {}
  }
  run.assets = map;
}
function releaseAssets() {
  if (!run.assets) return;
  run.assets.forEach((url) => { try { URL.revokeObjectURL(url); } catch (_) {} });
  run.assets = null;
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
  assets: null,    // Map<phrase, objectURL> — cached ElevenLabs audio for this session
  cueAudio: null,  // currently-playing cue <audio>, so it can be stopped/replaced
  cuePlaying: false, // a cue asset is sounding now → keep the mic off so it isn't heard
};
const exList = () => run.routine.exercises;
const setCount = () => run.routine.sets;

async function startWorkout(id) {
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
  speak(" "); // prime TTS on the user gesture (synchronous, before any await)
  requestWakeLock();
  await hydrateAssets(r); // load any cached ElevenLabs audio for the active voice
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
  speak(phraseFor({ kind: "exercise", ex }));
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
  speak(phraseFor({ kind: "rest", seconds: rest }));
  manageRecognition();
}

// Mic on only when voice control is useful — i.e. screens that don't auto-advance.
function manageRecognition() {
  if (!run.voice || run.paused) { stopRecognition(); return; }
  // While one of our own cached cues is playing aloud, keep the mic off — otherwise
  // it hears the cue and the recogniser fights it (mis-triggers / device contention).
  if (run.cuePlaying) { stopRecognition(); return; }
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
  speak(phraseFor({ kind: "complete" }));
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
  releaseAssets();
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
// speak() upgrades to a cached ElevenLabs asset when one exists for this exact
// phrase; otherwise it falls back, byte-for-byte unchanged, to Web Speech. With
// no voiceId / no assets, run.assets is null and this is the original behaviour.
function speak(text) {
  if (run.assets && run.assets.has(text)) {
    cancelSpeech();
    try {
      const audio = new Audio(run.assets.get(text));
      run.cueAudio = audio;
      run.cuePlaying = true; // mic stays off until the cue finishes (see manageRecognition)
      const finishCue = (fallback) => {
        if (run.cueAudio !== audio) return; // a newer cue already took over
        run.cueAudio = null;
        run.cuePlaying = false;
        if (fallback) speakTTS(text); // autoplay blocked (rare on the target PWA) → TTS
        if (!run.paused && !run.finished) manageRecognition(); // bring the mic back if wanted
      };
      audio.onended = () => finishCue(false);
      audio.play().catch(() => finishCue(true));
      return;
    } catch (_) { /* fall through to Web Speech */ }
  }
  speakTTS(text);
}
function speakTTS(text) {
  if (!("speechSynthesis" in window)) return;
  cancelSpeech();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.0;
  speechSynthesis.speak(u);
}
function cancelSpeech() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (run.cueAudio) { run.cueAudio.onended = null; try { run.cueAudio.pause(); } catch (_) {} run.cueAudio = null; }
  run.cuePlaying = false;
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
$("elAssetsBtn").addEventListener("click", openElAssets);
$("deleteRoutineBtn").addEventListener("click", deleteRoutine);

// ElevenLabs assets sheet
$("elGenerateBtn").addEventListener("click", runElGeneration);
$("elCancelBtn").addEventListener("click", () => {
  if (elBatch) elBatch.cancel = true;          // stop the running batch
  else closeModal($("elAssetsModal"));
});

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
// Persist the pasted client id on this device only. Changing it drops any live
// connection/token so the next connect uses the new id.
$("driveClientId").addEventListener("change", () => {
  const id = $("driveClientId").value.trim();
  try { id ? localStorage.setItem(CLIENT_ID_KEY, id) : localStorage.removeItem(CLIENT_ID_KEY); } catch (_) {}
  drive.tokenClient = null;
  drive.tokenClientId = null;
  drive.accessToken = null;
  if (drive.connected) { drive.connected = false; saveDriveMeta(); }
  updateDriveUI();
});
$("driveConnectBtn").addEventListener("click", connectDrive);
$("driveDisconnectBtn").addEventListener("click", disconnectDrive);
$("driveBackupBtn").addEventListener("click", manualBackup);
$("driveRestoreBtn").addEventListener("click", manualRestore);
// Flush a pending backup as soon as we're back online.
window.addEventListener("online", () => { if (drive.connected) scheduleDriveBackup(); });

// Modals: close button + backdrop click
function onModalDismiss(modal) {
  if (modal === $("exerciseModal")) editing = null;
  // Stop any in-flight ElevenLabs batch and never leave the key sitting in the DOM.
  if (modal === $("elAssetsModal")) { if (elBatch) elBatch.cancel = true; $("elApiKey").value = ""; }
}
document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const modal = btn.closest(".modal");
    if (modal) { onModalDismiss(modal); closeModal(modal); }
  });
});
document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) { onModalDismiss(modal); closeModal(modal); }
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
$("homeBtn").addEventListener("click", () => { releaseAssets(); showHome(); });

// Log
$("clearLogBtn").addEventListener("click", clearLog);

// Keyboard (workout only, when not paused)
document.addEventListener("keydown", (e) => {
  if (!screens.workout.classList.contains("active") || run.paused) return;
  if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); advance(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
});

// ───────── initial render ─────────
loadDriveMeta(); // before saveState() so the debounced backup sees prior connection state
// Persist immediately so the seeded/normalised shape always exists in storage
// (otherwise the seed only lives in memory until the first edit).
saveState();
showHome();

// GIS loads async/defer — try a silent reconnect once it's ready, then again on load.
if (drive.autoConnect) {
  if (window.google && google.accounts) maybeAutoConnect();
  else window.addEventListener("load", () => setTimeout(maybeAutoConnect, 300));
}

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
