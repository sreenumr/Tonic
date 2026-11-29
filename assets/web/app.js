// Tonic frontend: a single-screen app with two views - Live (mic) and File
// (upload) - both rendering the same result shape from the Go backend into
// a fixed layout that's built once up front and then updated in place.

// PWA service worker (network-first; see sw.js). Harmless in the Android
// WebView.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.error("Service worker registration failed:", err);
    });
  });
}

if (window.AndroidAudio && window.AndroidAudio.isDebugBuild && window.AndroidAudio.isDebugBuild()) {
  const debugBadge = document.getElementById("debug-badge");
  if (debugBadge) debugBadge.hidden = false;
}

const resultTemplate = document.getElementById("result-template");
const DEFAULT_LEVEL = "medium";
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Display toggles (dock buttons): one app-wide preference each, remembered
// per device.
const PREFS = {
  notes: { key: "tonic.showNotes", on: false, button: document.getElementById("toggle-notes") },
  chords: { key: "tonic.showChords", on: true, button: document.getElementById("toggle-chords") },
};
for (const name in PREFS) {
  try {
    const v = localStorage.getItem(PREFS[name].key);
    if (v !== null) PREFS[name].on = v === "1";
  } catch (e) {
    /* storage unavailable - keep the default */
  }
}
const panels = []; // { container, state } for both views

// ---------- Circle of fifths ----------
//
// 12 positions clockwise from C at the top, each a fifth above the last.
// Outer ring = major chords, inner ring = their relative minors. A key's
// six common chords always sit in one 3-wide wedge: the tonic's position
// plus its two neighbours, on both rings.

const COF_MAJOR = ["C", "G", "D", "A", "E", "B", "F♯", "D♭", "A♭", "E♭", "B♭", "F"];
const COF_MINOR = ["Am", "Em", "Bm", "F♯m", "C♯m", "G♯m", "D♯m", "B♭m", "Fm", "Cm", "Gm", "Dm"];
const SHARP_SPELL = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT_SPELL = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const SVG_NS = "http://www.w3.org/2000/svg";
const COF_C = 160;
const COF_RINGS = {
  major: { r0: 104, r1: 152, label: 134, roman: 113 },
  minor: { r0: 64, r1: 104, label: 89, roman: 73 },
};

const mod12 = (n) => ((n % 12) + 12) % 12;
const cofPos = (pc) => mod12(pc * 7); // pitch class -> circle position (7 is its own inverse mod 12)
const cofMajorPc = (pos) => mod12(pos * 7);

function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return [COF_C + r * Math.cos(a), COF_C + r * Math.sin(a)];
}

function sectorPath(r0, r1, a0, a1) {
  const [x0, y0] = polar(r1, a0);
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r0, a1);
  const [x3, y3] = polar(r0, a0);
  return "M" + x0 + " " + y0 + " A" + r1 + " " + r1 + " 0 0 1 " + x1 + " " + y1 +
    " L" + x2 + " " + y2 + " A" + r0 + " " + r0 + " 0 0 0 " + x3 + " " + y3 + " Z";
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function triadNotes(rootPc, minor, pos) {
  const spell = pos >= 7 ? FLAT_SPELL : SHARP_SPELL;
  return [rootPc, rootPc + (minor ? 3 : 4), rootPc + 7].map((pc) => spell[mod12(pc)]);
}

function buildCircle(fields) {
  const svg = svgEl("svg", { viewBox: "0 0 320 320", class: "fifths", role: "img", "aria-label": "Circle of fifths" });
  fields.cofSegs = { major: [], minor: [] };

  for (const ring of ["major", "minor"]) {
    const g = COF_RINGS[ring];
    for (let pos = 0; pos < 12; pos++) {
      const mid = -90 + pos * 30;
      const seg = svgEl("g", { class: "cof-seg cof-" + ring, tabindex: "0", role: "button" });
      seg.appendChild(svgEl("path", { d: sectorPath(g.r0, g.r1, mid - 15, mid + 15) }));
      const [lx, ly] = polar(g.label, mid);
      const label = svgEl("text", { x: lx, y: ly, class: "cof-label" });
      label.textContent = ring === "major" ? COF_MAJOR[pos] : COF_MINOR[pos];
      seg.appendChild(label);
      const [rx, ry] = polar(g.roman, mid);
      const roman = svgEl("text", { x: rx, y: ry, class: "cof-roman" });
      seg.appendChild(roman);

      const select = () => {
        fields.cofSelected = { ring, pos };
        updateCircleCaption(fields);
      };
      seg.addEventListener("click", select);
      seg.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      });
      svg.appendChild(seg);
      fields.cofSegs[ring].push({ seg, roman });
    }
  }

  svg.appendChild(svgEl("circle", { cx: COF_C, cy: COF_C, r: 62, class: "cof-center" }));
  fields.cofKey = svgEl("text", { x: COF_C, y: COF_C - 4, class: "cof-key" });
  fields.cofSub = svgEl("text", { x: COF_C, y: COF_C + 16, class: "cof-sub" });
  svg.appendChild(fields.cofKey);
  svg.appendChild(fields.cofSub);

  fields.fifthsWrap.appendChild(svg);
  fields.cofSelected = null;
  fields.cofKeyInfo = null;
}

/** Parses "C# Major" / "A Minor" into { pc, minor }. */
function parseKey(name) {
  if (!name) return null;
  const [root, mode] = name.split(" ");
  const pc = NOTE_NAMES.indexOf(root);
  if (pc < 0) return null;
  return { pc, minor: /minor/i.test(mode || "") };
}

function renderCircle(fields, result) {
  const key = parseKey(result.topScale);
  fields.cofKeyInfo = key;

  // Wedge centre: the position of the key's (relative) major.
  const center = key ? cofPos(key.minor ? key.pc + 3 : key.pc) : -1;
  const majorRomans = key && key.minor ? ["VI", "III", "VII"] : ["IV", "I", "V"];
  const minorRomans = key && key.minor ? ["iv", "i", "v"] : ["ii", "vi", "iii"];

  let nowRing = null;
  let nowPos = -1;
  const cc = result.currentChord;
  if (cc) {
    const rootPc = NOTE_NAMES.indexOf(cc.root);
    if (["major", "dominant7", "major7"].includes(cc.quality)) {
      nowRing = "major";
      nowPos = cofPos(rootPc);
    } else if (["minor", "minor7"].includes(cc.quality)) {
      nowRing = "minor";
      nowPos = cofPos(rootPc + 3);
    }
  }

  for (const ring of ["major", "minor"]) {
    fields.cofSegs[ring].forEach(({ seg, roman }, pos) => {
      const offset = key ? mod12(pos - center + 1) : -1; // 0,1,2 inside the wedge
      const inKey = offset >= 0 && offset <= 2;
      seg.classList.toggle("in-key", inKey);
      seg.classList.toggle("tonic", inKey && offset === 1 && (ring === "minor") === !!(key && key.minor));
      seg.classList.toggle("now", ring === nowRing && pos === nowPos);
      roman.textContent = inKey ? (ring === "major" ? majorRomans : minorRomans)[offset] : "";
    });
  }

  if (key) {
    fields.cofKey.textContent = result.topScale.replace(" Major", " major").replace(" Minor", " minor");
    const dimPc = key.minor ? key.pc + 2 : key.pc + 11;
    fields.cofSub.textContent = (key.minor ? "ii°" : "vii°") + " = " + SHARP_SPELL[mod12(dimPc)] + "dim";
  } else {
    fields.cofKey.textContent = cc ? cc.name || chordLabel(cc) : "—";
    fields.cofSub.textContent = "finding the key…";
  }
  updateCircleCaption(fields);
}

function updateCircleCaption(fields) {
  const sel = fields.cofSelected;
  for (const ring of ["major", "minor"]) {
    fields.cofSegs[ring].forEach(({ seg }, pos) => {
      seg.classList.toggle("selected", !!sel && sel.ring === ring && sel.pos === pos);
    });
  }
  if (!sel) {
    fields.fifthsCaption.textContent = fields.cofKeyInfo
      ? "Blue wedge = chords in this key · tap any chord for its notes"
      : "Neighbours on the circle sound good together · tap a chord";
    return;
  }
  const minor = sel.ring === "minor";
  const majorPc = cofMajorPc(sel.pos);
  const rootPc = minor ? mod12(majorPc + 9) : majorPc;
  const name = minor ? COF_MINOR[sel.pos] : COF_MAJOR[sel.pos];
  const roman = fields.cofSegs[sel.ring][sel.pos].roman.textContent;
  fields.fifthsCaption.textContent =
    name + " (" + (minor ? "minor" : "major") + "): " + triadNotes(rootPc, minor, sel.pos).join(" · ") +
    (roman ? "  —  " + roman + " in this key" : "");
}

function setPref(name, on) {
  PREFS[name].on = on;
  try {
    localStorage.setItem(PREFS[name].key, on ? "1" : "0");
  } catch (e) {
    /* ignore */
  }
  syncPrefButtons();
  for (const p of panels) renderResult(p.container, p.state.lastResult || {}, p.state);
  if (name === "chords") renderSets();
}

function syncPrefButtons() {
  for (const name in PREFS) PREFS[name].button.setAttribute("aria-pressed", PREFS[name].on ? "true" : "false");
}

for (const name in PREFS) {
  PREFS[name].button.addEventListener("click", () => setPref(name, !PREFS[name].on));
}
syncPrefButtons();

function createPanelState(kind) {
  return { kind, lastResult: null, level: DEFAULT_LEVEL, fileName: "", chordsSig: "" };
}

/**
 * Builds the result DOM from the <template> once per view and caches field
 * references (container._resultNodes); every later update mutates those
 * nodes in place, so nothing is torn down, re-animated or shifted.
 */
function buildResultNodes(container, state) {
  container.innerHTML = "";
  container.appendChild(resultTemplate.content.cloneNode(true));

  const q = (name) => container.querySelector('[data-field="' + name + '"]');
  const fields = {
    currentChordBlock: q("currentChordBlock"),
    nowLabel: q("nowLabel"),
    currentChordValue: q("currentChordValue"),
    currentChordTones: q("currentChordTones"),
    scaleBlock: q("scaleBlock"),
    keyLabel: q("keyLabel"),
    topScale: q("topScale"),
    confidenceFill: q("confidenceFill"),
    confidenceLabel: q("confidenceLabel"),
    notesBlock: q("notesBlock"),
    noteStrip: q("noteStrip"),
    noteCells: [],
    fifthsWrap: q("fifthsWrap"),
    fifthsCaption: q("fifthsCaption"),
    chordsBlock: q("chordsBlock"),
    chords: q("chords"),
    similarBlock: q("similarBlock"),
    similar: q("similar"),
    levelTabs: Array.from(container.querySelectorAll(".level-tab")),
  };

  fields.levelTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.level = btn.dataset.level;
      renderResult(container, state.lastResult || {}, state);
    });
  });

  for (let pc = 0; pc < 12; pc++) {
    const li = document.createElement("li");
    li.className = "note-cell" + (NOTE_NAMES[pc].length > 1 ? " sharp" : "");
    li.innerHTML = '<span class="note-bar"><span class="note-fill"></span></span><span class="note-name">' + NOTE_NAMES[pc] + "</span>";
    fields.noteStrip.appendChild(li);
    fields.noteCells.push({ li, fill: li.querySelector(".note-fill") });
  }
  buildCircle(fields);

  if (!panels.some((p) => p.container === container)) panels.push({ container, state });
  container._resultNodes = fields;
  return fields;
}

/** Triad-level label of a detected chord ("G7" -> "G", "Am7" -> "Am"). */
function triadLabel(cc) {
  if (!cc) return "";
  if (cc.quality === "minor" || cc.quality === "minor7") return cc.root + "m";
  if (cc.quality === "diminished") return cc.root + "°";
  if (["major", "dominant7", "major7"].includes(cc.quality)) return cc.root;
  return "";
}

/**
 * Renders an analysis Result (see internal/analysis.Result; {} = empty
 * placeholder state) into a view.
 */
function renderResult(container, result, state) {
  state.lastResult = result;
  const fields = container._resultNodes || buildResultNodes(container, state);
  const live = state.kind === "live";
  const cc = live ? result.currentChord : null;

  // Hero, left: the chord playing now (live) or the track (file).
  if (live) {
    fields.currentChordBlock.classList.toggle("idle", !cc);
    fields.currentChordValue.textContent = cc ? cc.name || chordLabel(cc) : "—";
    if (cc) fields.currentChordTones.textContent = (cc.notes || []).join(" · ");
  } else {
    fields.currentChordBlock.classList.add("is-file");
    fields.currentChordBlock.classList.toggle("idle", !state.fileName);
    fields.nowLabel.textContent = "Track";
    fields.currentChordValue.textContent = state.fileName || "No file yet";
    fields.currentChordTones.textContent = state.fileName ? "Whole-song analysis" : "Tap ⬆ below to pick a WAV or MP3";
  }

  // Hero, right: the key.
  const hasScale = !!result.topScale;
  fields.scaleBlock.classList.toggle("pending", !hasScale);
  const found = live && hasScale && liveKeyLock.found;
  fields.scaleBlock.classList.toggle("found", found);
  fields.keyLabel.textContent = found ? "Key found ✓" : live && hasScale && liveSession ? "Key · confirming…" : "Key";
  if (hasScale) {
    fields.topScale.textContent = result.topScale;
    const pct = Math.max(0, Math.min(1, result.confidence)) * 100;
    fields.confidenceFill.style.width = pct.toFixed(0) + "%";
    fields.confidenceLabel.textContent = pct.toFixed(0) + "%";
  } else {
    fields.topScale.textContent = live && liveSession ? "Play a few chords…" : "—";
  }

  renderNotes(fields, result.notes);
  renderCircle(fields, result);

  // Chords in key (only rebuilt when the key or level changes).
  fields.chordsBlock.hidden = !PREFS.chords.on;
  fields.levelTabs.forEach((btn) => btn.classList.toggle("active", btn.dataset.level === state.level));
  const sig = (result.topScale || "") + "|" + state.level;
  if (sig !== state.chordsSig) {
    state.chordsSig = sig;
    fields.chords.innerHTML = "";
    const chords = (hasScale && result.chords && result.chords[state.level]) || [];
    if (!chords.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "Chords appear once the key is found";
      fields.chords.appendChild(li);
    }
    for (const chord of chords) {
      const li = document.createElement("li");
      li.className = "chord-chip quality-" + chord.quality;
      li.dataset.label = chordLabel(chord);
      li.innerHTML = '<span class="roman">' + chord.roman + '</span><span class="name">' + chordLabel(chord) + "</span>";
      fields.chords.appendChild(li);
    }
  }
  const nowLabel = triadLabel(cc);
  fields.chords.querySelectorAll(".chord-chip").forEach((li) => {
    li.classList.toggle("now", !!nowLabel && li.dataset.label === nowLabel);
  });

  // Similar keys, one line.
  fields.similar.innerHTML = "";
  const similar = (hasScale && result.similar) || [];
  if (!similar.length) {
    fields.similar.textContent = "—";
  } else {
    similar.slice(0, 3).forEach((cand, i) => {
      if (i) fields.similar.appendChild(document.createTextNode("  ·  "));
      const name = document.createElement("span");
      name.textContent = cand.name.replace(" Major", " major").replace(" Minor", " minor") + " ";
      const pct = document.createElement("span");
      pct.className = "pct";
      pct.textContent = Math.round(Math.max(0, Math.min(1, cand.confidence)) * 100) + "%";
      fields.similar.append(name, pct);
    });
  }
}

function renderNotes(fields, notes) {
  fields.notesBlock.hidden = !PREFS.notes.on;
  if (!PREFS.notes.on) return;

  const active = new Set((notes && notes.active) || []);
  fields.noteCells.forEach((cell, pc) => {
    const v = notes ? notes.chroma[pc] : 0;
    cell.fill.style.height = Math.round(Math.max(0, Math.min(1, v)) * 100) + "%";
    cell.li.classList.toggle("active", active.has(NOTE_NAMES[pc]));
    cell.li.classList.toggle("bass", !!notes && notes.bass === NOTE_NAMES[pc]);
  });
}

function chordLabel(chord) {
  if (chord.quality === "minor") return chord.root + "m";
  if (chord.quality === "diminished") return chord.root + "°";
  return chord.root;
}

// ---------- Views, status line, main button ----------

const liveToggle = document.getElementById("live-toggle"); // the dock's main button
const liveResults = document.getElementById("live-results");
const fileResults = document.getElementById("file-results");
const liveStatusDot = document.getElementById("live-status-dot");
const statusEl = document.getElementById("status");
const fileInput = document.getElementById("file-input");
const livePanelState = createPanelState("live");
const filePanelState = createPanelState("file");

let liveSession = null; // browser path: { audioContext, stream, ws, workletNode }; native path: {} while listening
const KEY_LOCK_SECONDS = 8;
const liveKeyLock = { key: "", musicS: 0, lastT: 0, found: false };
let activeView = "live";
// Set up further down (Live and Tuner sections); declared here so the view code can call them.
let stopLiveAny = () => {};
let tunerActive = () => false;
let freeMetroActive = () => false;
const TOOL_STORAGE = "tonic.tool"; // which tool the Tools tab shows: "tuner" | "metro"
let activeTool = (() => {
  try {
    return localStorage.getItem(TOOL_STORAGE) === "metro" ? "metro" : "tuner";
  } catch (e) {
    return "tuner";
  }
})();
/** The status line belongs to a view, except the Tools tab, where each tool has its own. */
function statusKey(view) {
  return view === "tuner" && activeTool === "metro" ? "metro" : view;
}
const statusText = {
  live: { text: "Tap the mic and play some chords", error: false },
  file: { text: "Analyze a WAV or MP3 from your device", error: false },
  sets: { text: "Change a song's key and its chords follow", error: false },
  tuner: { text: "Tap the mic to start the tuner", error: false },
  metro: { text: "Set a tempo, then tap play", error: false },
};

function setStatus(view, text, isError) {
  statusText[view] = { text: text || "", error: !!isError };
  if (view === statusKey(activeView)) {
    statusEl.textContent = statusText[view].text;
    statusEl.classList.toggle("error", statusText[view].error);
  }
}

function syncMainButton() {
  const fileMode = activeView === "file";
  const setsMode = activeView === "sets";
  liveToggle.classList.toggle("upload", fileMode);
  const saveMode = setsMode && setsSaveMode();
  liveToggle.classList.toggle("add", setsMode && !saveMode);
  liveToggle.classList.toggle("save", saveMode);
  const metroMode = activeView === "tuner" && activeTool === "metro";
  const tunerMode = activeView === "tuner" && !metroMode;
  liveToggle.classList.toggle("play", metroMode && !freeMetroActive());
  liveToggle.classList.toggle(
    "stop",
    (activeView === "live" && !!liveSession) || (tunerMode && tunerActive()) || (metroMode && freeMetroActive())
  );
  liveToggle.setAttribute(
    "aria-label",
    metroMode
      ? freeMetroActive() ? "Stop the metronome" : "Start the metronome"
      : tunerMode
      ? tunerActive() ? "Stop the tuner" : "Start the tuner"
      : fileMode ? "Choose an audio file" : saveMode ? "Done" : setsMode ? "Add a song" : liveSession ? "Stop listening" : "Start listening"
  );
  // Notes (live detected pitches) mean nothing for a set list; neither toggle applies to the tuner.
  const toolsMode = activeView === "tuner";
  PREFS.notes.button.style.visibility = setsMode || toolsMode ? "hidden" : "";
  PREFS.chords.button.style.visibility = toolsMode ? "hidden" : "";
}

function switchView(view) {
  if (activeView === "tuner" && view !== "tuner") stopTuner();
  activeView = view;
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.view === view;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.getElementById("view-live").hidden = view !== "live";
  document.getElementById("view-file").hidden = view !== "file";
  document.getElementById("view-sets").hidden = view !== "sets";
  document.getElementById("view-tuner").hidden = view !== "tuner";
  if (view === "sets") syncActiveJump(); // positions are only real once visible
  const key = statusKey(view);
  setStatus(key, statusText[key].text, statusText[key].error);
  syncMainButton();
}

document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));

// In File view the main button picks a file, in Sets view it adds a song;
// in Live view it starts/stops.
// (Capturing listener so it runs before the live start/stop handler below.)
liveToggle.addEventListener(
  "click",
  (e) => {
    if (activeView === "file") {
      e.stopImmediatePropagation();
      fileInput.click();
    } else if (activeView === "sets") {
      e.stopImmediatePropagation();
      toggleAddSong();
    } else if (activeView === "tuner" && activeTool === "metro") {
      e.stopImmediatePropagation();
      metroToggle(FREE_METRO);
    } else if (activeView === "tuner") {
      e.stopImmediatePropagation();
      if (tunerActive()) stopTuner();
      else startTuner();
    }
  },
  true
);

// Build both views in their empty state up front: the layout is final from
// the first frame and results only fill it in.
renderResult(liveResults, {}, livePanelState);
renderResult(fileResults, {}, filePanelState);
switchView("live");

// ---------- File view ----------

fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) analyzeFile(fileInput.files[0]);
  fileInput.value = "";
});

const fileView = document.getElementById("view-file");
["dragenter", "dragover"].forEach((evt) => fileView.addEventListener(evt, (e) => e.preventDefault()));
fileView.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) analyzeFile(file);
});

async function analyzeFile(file) {
  setStatus("file", "Analyzing " + file.name + "…");
  liveToggle.disabled = true;

  const form = new FormData();
  form.append("audio", file);

  try {
    const res = await fetch("/api/analyze", { method: "POST", body: form });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "analysis failed");
    filePanelState.fileName = file.name;
    renderResult(fileResults, body, filePanelState);
    setStatus("file", "Done — tap ⬆ to analyze another file");
  } catch (err) {
    setStatus("file", "Could not analyze file: " + err.message, true);
  } finally {
    liveToggle.disabled = false;
  }
}

// ---------- Live view ----------

function resetLivePanel() {
  livePanelState.lastResult = null;
  liveKeyLock.key = "";
  liveKeyLock.musicS = 0;
  liveKeyLock.lastT = 0;
  liveKeyLock.found = false;
  renderResult(liveResults, {}, livePanelState);
}

/**
 * Live listening stops by itself once the key has held for KEY_LOCK_SECONDS
 * of actual playing (silence doesn't count, and a change of key starts the
 * count again). The key and its chords stay on screen; the mic starts over.
 */
function liveResult(result) {
  const L = liveKeyLock;
  const now = performance.now();
  const dt = L.lastT ? Math.min(0.5, (now - L.lastT) / 1000) : 0;
  L.lastT = now;
  if (!result.topScale || result.topScale !== L.key) {
    L.key = result.topScale || "";
    L.musicS = 0;
  } else if (result.currentChord) {
    L.musicS += dt;
  }
  renderResult(liveResults, result, livePanelState);
  if (L.key && L.musicS >= KEY_LOCK_SECONDS && liveSession) {
    L.found = true;
    stopLiveAny();
    setStatus("live", "Key found: " + L.key.replace(" Major", " major").replace(" Minor", " minor") + ". Tap the mic to listen again.");
  }
}

function setLiveUIListening() {
  liveToggle.disabled = false;
  liveStatusDot.classList.add("live");
  syncMainButton();
  setStatus("live", "Listening… the chord updates fast, the key settles in after a few chords.");
  renderResult(liveResults, livePanelState.lastResult || {}, livePanelState);
}

function setLiveUIIdle(message) {
  liveToggle.disabled = false;
  liveStatusDot.classList.remove("live");
  syncMainButton();
  setStatus("live", message || "Stopped — tap the mic to listen again", !!message);
  // Keep the last key/chords on screen, but nothing is "playing now".
  const last = livePanelState.lastResult || {};
  renderResult(liveResults, Object.assign({}, last, { currentChord: null, notes: null }), livePanelState);
}

if (window.AndroidAudio) {
  // Running inside the MusicHelper Android app. The WebView's own
  // getUserMedia is broken by a known Android/Chromium bug (mic capture
  // fails with NotReadableError due to an audio-permission-attribution
  // issue), so mic capture happens natively in Kotlin (AudioRecord)
  // instead, with results pushed back in here via these two callbacks.
  window.__nativeAudioResult = function (jsonStr) {
    const result = JSON.parse(jsonStr);
    if (result.mode === "tuner") return tunerResult(result);
    if (result.error) {
      setStatus("live", result.error, true);
      return;
    }
    liveResult(result);
  };

  window.__nativeAudioError = function (message) {
    if (tunerActive()) return stopTuner(message);
    liveSession = null;
    setLiveUIIdle(message);
  };

  stopLiveAny = () => {
    if (!liveSession) return;
    window.AndroidAudio.stopListening();
    liveSession = null;
    setLiveUIIdle();
  };
  liveToggle.addEventListener("click", () => {
    if (liveSession) {
      stopLiveAny();
    } else {
      liveToggle.disabled = true;
      setStatus("live", "Requesting microphone access…");
      resetLivePanel();
      liveSession = {};
      window.AndroidAudio.startListening();
      setLiveUIListening();
    }
  });
} else {
  stopLiveAny = () => stopLive();
  liveToggle.addEventListener("click", () => {
    if (liveSession) {
      stopLive();
    } else {
      startLive();
    }
  });

  async function startLive() {
    liveToggle.disabled = true;
    setStatus("live", "Requesting microphone access…");
    resetLivePanel();

    // Isolate the actual mic-permission step from everything after it, so a
    // failure elsewhere (audio pipeline setup, worklet loading, websocket)
    // doesn't get misreported as a microphone problem.
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      liveToggle.disabled = false;
      setStatus("live", "Microphone access failed (" + err.name + "): " + err.message, true);
      return;
    }

    try {
      const audioContext = new AudioContext();
      await audioContext.audioWorklet.addModule("/worklet.js");

      const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(wsProtocol + "//" + location.host + "/ws");
      ws.binaryType = "arraybuffer";

      const session = { audioContext, stream, ws, workletNode: null };
      liveSession = session;

      ws.onopen = () => {
        ws.send(JSON.stringify({ sampleRate: audioContext.sampleRate }));

        const source = audioContext.createMediaStreamSource(stream);
        const workletNode = new AudioWorkletNode(audioContext, "pcm-capture-processor");
        session.workletNode = workletNode;

        workletNode.port.onmessage = (event) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(event.data.buffer);
          }
        };
        source.connect(workletNode);

        setLiveUIListening();
      };

      ws.onmessage = (event) => {
        const result = JSON.parse(event.data);
        if (result.error) {
          setStatus("live", result.error, true);
          return;
        }
        liveResult(result);
      };

      ws.onerror = () => {
        setStatus("live", "Connection error.", true);
      };

      ws.onclose = () => {
        if (liveSession === session) stopLive();
      };
    } catch (err) {
      liveToggle.disabled = false;
      setStatus("live", "Could not start audio processing (" + err.name + "): " + err.message, true);
      stream.getTracks().forEach((t) => t.stop());
    }
  }

  function stopLive() {
    const session = liveSession;
    liveSession = null;
    if (!session) return;

    if (session.workletNode) session.workletNode.disconnect();
    session.stream.getTracks().forEach((t) => t.stop());
    if (session.ws.readyState === WebSocket.OPEN || session.ws.readyState === WebSocket.CONNECTING) {
      session.ws.close();
    }
    session.audioContext.close();

    setLiveUIIdle();
  }
}

// ---------- Tuner view ----------
//
// Same mic path as Live (browser worklet or Android's native capture ->
// /ws), but the setup message asks for mode "tuner" and the Go server
// answers ~16 times a second with { mode: "tuner", freq, clarity, level }.
// Note names and cents are worked out here against the chosen A4.

const TUNER_STORAGE = "tonic.tuner";
const TUNER_NOTES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
// Open strings as MIDI note numbers, lowest string first.
const TUNER_INSTRUMENTS = [
  { id: "chromatic", label: "Chromatic", strings: [] },
  { id: "guitar", label: "Guitar", strings: [40, 45, 50, 55, 59, 64] },
  { id: "dropd", label: "Drop D", strings: [38, 45, 50, 55, 59, 64] },
  { id: "bass", label: "Bass", strings: [28, 33, 38, 43] },
  { id: "ukulele", label: "Ukulele", strings: [67, 60, 64, 69] },
  { id: "violin", label: "Violin", strings: [55, 62, 69, 76] },
];
const TUNER_IN_TUNE = 5; // cents either side that count as in tune
const TUNER_IN_TUNE_EXIT = 7; // once in tune, stay green until this far off (stops flicker at the edge)
const TUNER_HOLD_MS = 1500; // keep the last note on screen this long after the sound stops
// Smoothing. Readings arrive ~16 a second, each a little different (a plucked
// string wavers, and its first moments ring sharp). A median of the last few
// drops one-off glitches; an average in the log domain then steadies it.
const TUNER_MEDIAN = 5;
const TUNER_SMOOTH = 0.3; // share of each new reading in the running estimate
const TUNER_NEW_NOTE_FRAMES = 3; // readings in a row needed to switch to a different note
const TUNER_NEEDLE_MS = 110; // needle glide time constant
const TUNER_TEXT_MS = 250; // shortest gap between updates of the cents/Hz text

const tunerEls = {
  root: document.getElementById("tuner"),
  insts: document.getElementById("tuner-insts"),
  ticks: document.getElementById("tuner-ticks"),
  needle: document.getElementById("tuner-needle"),
  note: document.getElementById("tuner-note"),
  oct: document.getElementById("tuner-oct"),
  cents: document.getElementById("tuner-cents"),
  freq: document.getElementById("tuner-freq"),
  strings: document.getElementById("tuner-strings"),
  ref: document.getElementById("tuner-ref"),
};

const tunerUI = (() => {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(TUNER_STORAGE)) || {};
  } catch (e) {
    /* ignore */
  }
  return {
    inst: TUNER_INSTRUMENTS.some((i) => i.id === saved.inst) ? saved.inst : "guitar",
    ref: Number.isFinite(saved.ref) && saved.ref >= 415 && saved.ref <= 466 ? saved.ref : 440,
    lock: null, // index of a string tapped to tune just that one
    session: null, // browser: { audioContext, stream, ws, workletNode }; Android: {}
    recent: [], // last few frequencies, for a median
    est: 0, // smoothed frequency on screen (0 = nothing heard)
    pending: null, // { freq, count }: a different note, waiting to be confirmed
    inTune: false,
    stringIdx: null, // string the reading was matched to
    stringsShown: "", // what the string row was last drawn with
    needle: 0, // needle angle now (cents) ...
    needleTarget: 0, // ... and where it's gliding to
    needleFrame: 0,
    needleT: 0,
    textKind: "", // note + state the text last showed
    textAt: 0,
    holdTimer: null,
  };
})();

function saveTunerPrefs() {
  try {
    localStorage.setItem(TUNER_STORAGE, JSON.stringify({ inst: tunerUI.inst, ref: tunerUI.ref }));
  } catch (e) {
    /* ignore */
  }
}

function tunerInstrument() {
  return TUNER_INSTRUMENTS.find((i) => i.id === tunerUI.inst);
}

function midiName(midi) {
  return { name: TUNER_NOTES[mod12(midi)], octave: Math.floor(midi / 12) - 1 };
}

// Gauge: ±50 cents across the half circle.
const GAUGE = { cx: 120, cy: 120, r: 98, degPerCent: 90 / 50 };

function gaugePoint(cents, r) {
  const a = ((cents * GAUGE.degPerCent) * Math.PI) / 180;
  return [GAUGE.cx + r * Math.sin(a), GAUGE.cy - r * Math.cos(a)];
}

(function buildGauge() {
  const ns = "http://www.w3.org/2000/svg";
  const [zx1, zy1] = gaugePoint(-TUNER_IN_TUNE, GAUGE.r);
  const [zx2, zy2] = gaugePoint(TUNER_IN_TUNE, GAUGE.r);
  const zone = document.querySelector(".tuner-zone");
  zone.setAttribute("d", `M ${zx1.toFixed(1)} ${zy1.toFixed(1)} A ${GAUGE.r} ${GAUGE.r} 0 0 1 ${zx2.toFixed(1)} ${zy2.toFixed(1)}`);
  for (let c = -50; c <= 50; c += 10) {
    const [x1, y1] = gaugePoint(c, GAUGE.r - (c === 0 ? 14 : 9));
    const [x2, y2] = gaugePoint(c, GAUGE.r - 2);
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", x1.toFixed(1));
    line.setAttribute("y1", y1.toFixed(1));
    line.setAttribute("x2", x2.toFixed(1));
    line.setAttribute("y2", y2.toFixed(1));
    line.setAttribute("class", "tuner-tick" + (c === 0 ? " center" : ""));
    tunerEls.ticks.appendChild(line);
  }
  for (const [c, text] of [
    [-50, "−50"],
    [50, "+50"],
  ]) {
    const [x, y] = gaugePoint(c * 0.9, GAUGE.r - 24);
    const t = document.createElementNS(ns, "text");
    t.setAttribute("x", x.toFixed(1));
    t.setAttribute("y", (y + 4).toFixed(1));
    t.setAttribute("class", "tuner-scale");
    t.textContent = text;
    tunerEls.ticks.appendChild(t);
  }
})();

function renderTunerInstruments() {
  tunerEls.insts.innerHTML = "";
  for (const inst of TUNER_INSTRUMENTS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill-btn small";
    b.textContent = inst.label;
    b.setAttribute("aria-pressed", inst.id === tunerUI.inst ? "true" : "false");
    b.addEventListener("click", () => {
      tunerUI.inst = inst.id;
      tunerUI.lock = null;
      tunerUI.stringIdx = null;
      saveTunerPrefs();
      renderTunerInstruments();
      renderTunerStrings();
      if (tunerUI.est) showTunerReading(tunerUI.est);
    });
    tunerEls.insts.appendChild(b);
  }
}

function renderTunerStrings(active, inTune) {
  const inst = tunerInstrument();
  const key = [inst.id, active, inTune, tunerUI.lock].join();
  if (key === tunerUI.stringsShown) return;
  tunerUI.stringsShown = key;
  tunerEls.strings.hidden = !inst.strings.length;
  tunerEls.strings.innerHTML = "";
  inst.strings.forEach((midi, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tuner-string" + (i === active ? (inTune ? " active in-tune" : " active") : "") + (i === tunerUI.lock ? " locked" : "");
    const n = midiName(midi);
    b.innerHTML = "";
    const name = document.createElement("span");
    name.textContent = n.name;
    const sub = document.createElement("sub");
    sub.textContent = n.octave;
    b.append(name, sub);
    b.setAttribute("aria-pressed", i === tunerUI.lock ? "true" : "false");
    b.setAttribute("aria-label", "String " + (inst.strings.length - i) + ", " + n.name + n.octave + (i === tunerUI.lock ? " (tuning only this string)" : ""));
    b.addEventListener("click", () => {
      tunerUI.lock = tunerUI.lock === i ? null : i;
      tunerUI.stringIdx = null;
      renderTunerStrings(active, inTune);
      if (tunerUI.est) showTunerReading(tunerUI.est);
    });
    li.appendChild(b);
    tunerEls.strings.appendChild(li);
  });
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function renderTunerRef() {
  tunerEls.ref.textContent = tunerUI.ref;
}

function bumpTunerRef(d) {
  tunerUI.ref = Math.min(466, Math.max(415, tunerUI.ref + d));
  saveTunerPrefs();
  renderTunerRef();
  if (tunerUI.est) showTunerReading(tunerUI.est);
}
document.getElementById("tuner-ref-down").addEventListener("click", () => bumpTunerRef(-1));
document.getElementById("tuner-ref-up").addEventListener("click", () => bumpTunerRef(1));

/** Puts a frequency on screen: the note (or the instrument's nearest string) and how far off it is. */
function showTunerReading(freq) {
  const ref = tunerUI.ref;
  const midiF = 69 + 12 * Math.log2(freq / ref);
  const inst = tunerInstrument();
  let target;
  let stringIdx = null;
  if (inst.strings.length) {
    if (tunerUI.lock !== null) stringIdx = tunerUI.lock;
    else {
      stringIdx = 0;
      inst.strings.forEach((m, i) => {
        if (Math.abs(m - midiF) < Math.abs(inst.strings[stringIdx] - midiF)) stringIdx = i;
      });
      // Between two strings, stay on the current one until the other is clearly closer.
      const cur = tunerUI.stringIdx;
      if (cur !== null && cur < inst.strings.length && cur !== stringIdx && Math.abs(inst.strings[cur] - midiF) - Math.abs(inst.strings[stringIdx] - midiF) < 0.5) stringIdx = cur;
      tunerUI.stringIdx = stringIdx;
    }
    target = inst.strings[stringIdx];
  } else {
    target = Math.round(midiF);
  }
  const cents = (midiF - target) * 100;
  const inTune = Math.abs(cents) <= (tunerUI.inTune ? TUNER_IN_TUNE_EXIT : TUNER_IN_TUNE);
  tunerUI.inTune = inTune;
  const n = midiName(target);
  tunerEls.note.textContent = n.name;
  tunerEls.oct.textContent = n.octave;
  const off = Math.round(cents);
  const text = inTune
    ? "In tune"
    : Math.abs(off) >= 100
      ? (off < 0 ? "Way flat · tune up" : "Way sharp · tune down")
      : (off < 0 ? "♭ " + Math.abs(off) + " cents · tune up" : "♯ " + off + " cents · tune down");
  // The numbers change a few times a second at most, so they can be read;
  // a change of note or of in-tune shows at once.
  const now = performance.now();
  const kind = n.name + n.octave + inTune + (cents < 0);
  if (kind !== tunerUI.textKind || now - tunerUI.textAt >= TUNER_TEXT_MS) {
    tunerEls.cents.textContent = text;
    tunerEls.freq.textContent = freq.toFixed(1) + " Hz";
    tunerUI.textKind = kind;
    tunerUI.textAt = now;
  }
  moveNeedle(Math.max(-50, Math.min(50, cents)));
  tunerEls.root.classList.toggle("in-tune", inTune);
  tunerEls.root.classList.toggle("flat", !inTune && cents < 0);
  tunerEls.root.classList.toggle("sharp", !inTune && cents > 0);
  tunerEls.root.classList.add("heard");
  tunerEls.root.classList.remove("idle");
  renderTunerStrings(stringIdx, inTune);
}

/** Glides the needle toward a new angle instead of snapping to each reading. */
function moveNeedle(cents) {
  tunerUI.needleTarget = cents;
  if (tunerUI.needleFrame) return;
  tunerUI.needleT = performance.now();
  const step = (now) => {
    const dt = Math.max(0, Math.min(100, now - tunerUI.needleT));
    tunerUI.needleT = now;
    const d = tunerUI.needleTarget - tunerUI.needle;
    tunerUI.needle = Math.abs(d) < 0.05 ? tunerUI.needleTarget : tunerUI.needle + d * (1 - Math.exp(-dt / TUNER_NEEDLE_MS));
    tunerEls.needle.style.transform = "rotate(" + (tunerUI.needle * GAUGE.degPerCent).toFixed(2) + "deg)";
    tunerUI.needleFrame = tunerUI.needle === tunerUI.needleTarget ? 0 : requestAnimationFrame(step);
  };
  tunerUI.needleFrame = requestAnimationFrame(step);
}

function clearTunerReading(message) {
  tunerUI.recent = [];
  tunerUI.est = 0;
  tunerUI.pending = null;
  tunerUI.inTune = false;
  tunerUI.stringIdx = null;
  tunerUI.textKind = "";
  tunerEls.root.classList.remove("heard", "in-tune", "flat", "sharp");
  tunerEls.root.classList.add("idle");
  moveNeedle(0);
  tunerEls.note.textContent = "–";
  tunerEls.oct.textContent = "";
  tunerEls.freq.textContent = "";
  tunerEls.cents.textContent = message || "";
  renderTunerStrings();
}

/** One reading from the server. Unclear frames are ignored; the last note stays a moment. */
function tunerResult(r) {
  if (!tunerUI.session) return;
  if (r.freq > 0 && r.clarity >= 0.85) {
    const semis = (a, b) => Math.abs(12 * Math.log2(a / b));
    if (tunerUI.est && semis(r.freq, tunerUI.est) > 0.7) {
      // Far from the note on screen: a glitch (often an octave slip) or a
      // new note. Switch only once several readings in a row agree.
      const p = tunerUI.pending;
      tunerUI.pending = p && semis(r.freq, p.freq) <= 0.5 ? { freq: r.freq, count: p.count + 1 } : { freq: r.freq, count: 1 };
      if (tunerUI.pending.count < TUNER_NEW_NOTE_FRAMES) return;
      tunerUI.recent = [];
      tunerUI.est = 0;
    }
    tunerUI.pending = null;
    tunerUI.recent.push(r.freq);
    if (tunerUI.recent.length > TUNER_MEDIAN) tunerUI.recent.shift();
    const m = median(tunerUI.recent);
    tunerUI.est = tunerUI.est ? tunerUI.est * Math.pow(m / tunerUI.est, TUNER_SMOOTH) : m;
    showTunerReading(tunerUI.est);
    clearTimeout(tunerUI.holdTimer);
    tunerUI.holdTimer = setTimeout(() => {
      if (tunerUI.session) clearTunerReading("Play one string at a time");
    }, TUNER_HOLD_MS);
  } else if (!tunerUI.est) {
    tunerEls.cents.textContent = r.level > 0.002 ? "Play one string at a time" : "Listening…";
  }
}

function startTuner() {
  if (tunerUI.session) return;
  stopLiveAny(); // one mic user at a time
  metroStop(); // the mic would hear the clicks
  clearTunerReading("Listening…");
  if (window.AndroidAudio && typeof window.AndroidAudio.startTuner === "function") {
    tunerUI.session = {};
    window.AndroidAudio.startTuner();
    tunerStarted();
    return;
  }
  startTunerBrowser();
}

async function startTunerBrowser() {
  const session = { audioContext: null, stream: null, ws: null, workletNode: null };
  tunerUI.session = session;
  liveToggle.disabled = true;
  try {
    session.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (err) {
    tunerUI.session = null;
    liveToggle.disabled = false;
    clearTunerReading();
    setStatus("tuner", "Microphone access failed (" + err.name + "): " + err.message, true);
    return;
  }
  if (tunerUI.session !== session) return stopTunerSession(session); // stopped while asking
  try {
    session.audioContext = new AudioContext();
    await session.audioContext.audioWorklet.addModule("/worklet.js");
    const ws = new WebSocket((location.protocol === "https:" ? "wss:" : "ws:") + "//" + location.host + "/ws");
    session.ws = ws;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws.send(JSON.stringify({ sampleRate: session.audioContext.sampleRate, mode: "tuner" }));
      const source = session.audioContext.createMediaStreamSource(session.stream);
      session.workletNode = new AudioWorkletNode(session.audioContext, "pcm-capture-processor");
      session.workletNode.port.onmessage = (e) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(e.data.buffer);
      };
      source.connect(session.workletNode);
      tunerStarted();
    };
    ws.onmessage = (e) => tunerResult(JSON.parse(e.data));
    ws.onerror = () => setStatus("tuner", "Connection error.", true);
    ws.onclose = () => {
      if (tunerUI.session === session) stopTuner();
    };
  } catch (err) {
    setStatus("tuner", "Could not start the tuner (" + err.name + "): " + err.message, true);
    stopTuner();
  }
}

function tunerStarted() {
  liveToggle.disabled = false;
  syncMainButton();
  setStatus("tuner", "Play one string at a time. Tap a string to tune only that one.");
}

function stopTunerSession(session) {
  if (session.workletNode) session.workletNode.disconnect();
  if (session.stream) session.stream.getTracks().forEach((t) => t.stop());
  if (session.ws && session.ws.readyState <= WebSocket.OPEN) session.ws.close();
  if (session.audioContext) session.audioContext.close();
}

function stopTuner(message) {
  const session = tunerUI.session;
  if (!session) return;
  tunerUI.session = null;
  clearTimeout(tunerUI.holdTimer);
  if (window.AndroidAudio && typeof window.AndroidAudio.startTuner === "function") window.AndroidAudio.stopListening();
  else stopTunerSession(session);
  liveToggle.disabled = false;
  clearTunerReading();
  syncMainButton();
  setStatus("tuner", message || "Tap the mic to start the tuner", !!message);
}

// The tuner only listens while its tab is open (and the app is on screen).
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopTuner();
});

renderTunerInstruments();
renderTunerRef();
clearTunerReading();

tunerActive = () => !!tunerUI.session;

// ---------- Sets view (programs > sets > songs) ----------
//
// A program is one live show (e.g. "Baithak Nov 29"); it holds several
// sets, each a list of songs with the key they'll be played in. The key can
// be changed (picker or ±1 semitone) and the playable chords update right
// away. Pure music theory, so it's computed here - no server round trip -
// and it all lives in localStorage on this device (the Android app always
// loads from the same 127.0.0.1:8080 origin, so it persists there too).

const PROGRAMS_STORAGE = "tonic.programs";
const LEGACY_SETS_STORAGE = "tonic.setlists"; // v1: flat set lists, migrated once
const SETS_LEVEL_STORAGE = "tonic.setsLevel";
const MAJOR_TONICS = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const MINOR_TONICS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"];
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PCS = [0, 2, 4, 5, 7, 9, 11];
const SCALES = {
  major: { steps: [0, 2, 4, 5, 7, 9, 11], qual: ["major", "minor", "minor", "major", "major", "minor", "diminished"], roman: ["I", "ii", "iii", "IV", "V", "vi", "vii°"] },
  minor: { steps: [0, 2, 3, 5, 7, 8, 10], qual: ["minor", "diminished", "major", "minor", "minor", "major", "major"], roman: ["i", "ii°", "III", "iv", "v", "VI", "VII"] },
};
// Same tiers as the server (internal/theory levelDegrees).
const LEVEL_LABELS = { easy: "Easy", medium: "Med", hard: "Hard", full: "All" };
const LEVEL_DEGREES = { easy: [1, 4, 5], medium: [1, 4, 5, 6], hard: [1, 2, 4, 5, 6], full: [1, 2, 3, 4, 5, 6, 7] };
// Spelled-correctly-but-unfriendly names a player would just call by their
// everyday name (e.g. the VI of E♭ minor is C♭ on paper, B on the fretboard).
const FRIENDLY = { "C♭": "B", "F♭": "E", "E♯": "F", "B♯": "C" };

function keyName(key) {
  return (key.minor ? MINOR_TONICS : MAJOR_TONICS)[mod12(key.pc)] + (key.minor ? " minor" : " major");
}

/** The 7 diatonic triads of a key, spelled from the key's own letters. */
function keyChords(key) {
  const scale = SCALES[key.minor ? "minor" : "major"];
  const tonic = (key.minor ? MINOR_TONICS : MAJOR_TONICS)[mod12(key.pc)];
  const li = LETTERS.indexOf(tonic[0]);
  return scale.steps.map((step, d) => {
    const letterIdx = (li + d) % 7;
    const diff = mod12(key.pc + step - LETTER_PCS[letterIdx]);
    let root = LETTERS[letterIdx] + (diff === 1 ? "♯" : diff === 11 ? "♭" : "");
    root = FRIENDLY[root] || root;
    const q = scale.qual[d];
    return { degree: d + 1, roman: scale.roman[d], quality: q, label: root + (q === "minor" ? "m" : q === "diminished" ? "°" : "") };
  });
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function newSet(n) {
  return { id: newId(), name: "Set " + n, songs: [] };
}

function newProgram(name) {
  return { id: newId(), name, createdAt: Date.now(), sets: [newSet(1)] };
}

/**
 * Programs saved before dates were tracked: newId() starts with a base-36
 * timestamp, so the creation time can be read back out of the id.
 */
function backfillCreatedAt(data) {
  let changed = false;
  for (const p of data.programs) {
    if (typeof p.createdAt === "number") continue;
    const t = parseInt(String(p.id).slice(0, -5), 36);
    const plausible = t > Date.UTC(2024, 0, 1) && t < Date.now() + 864e5;
    p.createdAt = plausible ? t : Date.now();
    changed = true;
  }
  return changed;
}

function loadPrograms() {
  try {
    const data = JSON.parse(localStorage.getItem(PROGRAMS_STORAGE));
    if (data && Array.isArray(data.programs) && data.programs.length) return data;
  } catch (e) {
    /* missing or unreadable - fall through */
  }
  // v1 data: each old set list was really named for a show, so it becomes a
  // program of that name with its songs in "Set 1".
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_SETS_STORAGE));
    if (old && Array.isArray(old.sets) && old.sets.length) {
      const programs = old.sets.map((s) => ({
        id: s.id,
        name: s.name || "Untitled program",
        sets: [{ id: newId(), name: "Set 1", songs: Array.isArray(s.songs) ? s.songs : [] }],
      }));
      return { activeId: old.activeId, programs };
    }
  } catch (e) {
    /* ignore */
  }
  const p = newProgram("My program");
  return { activeId: p.id, programs: [p] };
}

const progData = loadPrograms();
if (backfillCreatedAt(progData)) {
  try {
    localStorage.setItem(PROGRAMS_STORAGE, JSON.stringify(progData));
  } catch (e) {
    /* ignore */
  }
}
const setsUI = {
  editing: false,
  armed: null, // id of the program/set waiting for a second "delete" tap
  addingTo: null, // id of the set whose add-song form is open
  level: (() => {
    try {
      return localStorage.getItem(SETS_LEVEL_STORAGE) || "full";
    } catch (e) {
      return "full";
    }
  })(),
  lastKey: { pc: 7, minor: false },
  picking: null, // id of the song whose planned chords are being picked
};
const setEls = {
  picker: document.getElementById("program-picker"),
  nameInput: document.getElementById("program-name-input"),
  editBtn: document.getElementById("program-edit"),
  newBtn: document.getElementById("program-new"),
  deleteBtn: document.getElementById("program-delete"),
  count: document.getElementById("program-count"),
  levelBtn: document.getElementById("set-level"),
  addForm: document.getElementById("song-add"),
  addTitle: document.getElementById("song-add-title"),
  addKey: document.getElementById("song-add-key"),
  sections: document.getElementById("set-sections"),
};

const setJumps = document.getElementById("set-jumps");

function saveSets() {
  try {
    localStorage.setItem(PROGRAMS_STORAGE, JSON.stringify(progData));
  } catch (e) {
    setStatus("sets", "Couldn't save on this device", true);
  }
  syncAfterSave(); // no-op unless sync is on (see the end of this file)
}

/**
 * A set can't be empty: drop empty sets (except the one being filled right
 * now, and a program's only set) and keep default "Set N" names in order.
 */
function normalizeProgram(prog) {
  let changed = false;
  const kept = prog.sets.filter((s) => s.songs.length || s.id === setsUI.addingTo);
  if (!kept.length) kept.push(prog.sets[0] || newSet(1));
  if (kept.length !== prog.sets.length) changed = true;
  prog.sets = kept;
  prog.sets.forEach((s, i) => {
    if (/^Set \d+$/.test(s.name) && s.name !== "Set " + (i + 1)) {
      s.name = "Set " + (i + 1);
      changed = true;
    }
  });
  if (changed) saveSets();
}

function activeProgram() {
  return progData.programs.find((p) => p.id === progData.activeId) || progData.programs[0];
}

function fillKeySelect(select, key) {
  if (!select.options.length) {
    for (const minor of [false, true]) {
      const group = document.createElement("optgroup");
      group.label = minor ? "Minor" : "Major";
      for (let pc = 0; pc < 12; pc++) {
        const opt = document.createElement("option");
        opt.value = pc + ":" + (minor ? 1 : 0);
        opt.textContent = keyName({ pc, minor }).replace(" major", "").replace(" minor", "m");
        group.appendChild(opt);
      }
      select.appendChild(group);
    }
  }
  select.value = key.pc + ":" + (key.minor ? 1 : 0);
}

function readKeySelect(select) {
  const [pc, m] = select.value.split(":");
  return { pc: Number(pc), minor: m === "1" };
}

function iconButton(cls, label, text, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "icon-btn" + (cls ? " " + cls : "");
  b.setAttribute("aria-label", label);
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

function renderSets() {
  const prog = activeProgram();
  progData.activeId = prog.id;
  if (setsUI.editing || !prog.sets.some((s) => s.id === setsUI.addingTo)) setsUI.addingTo = null;
  normalizeProgram(prog);
  const songTotal = prog.sets.reduce((n, s) => n + s.songs.length, 0);

  // Header: program picker, or the name field while editing.
  setEls.picker.textContent = prog.name || "Untitled program";
  setEls.picker.hidden = setsUI.editing;
  if (setsUI.editing) closeProgramMenu();
  setEls.nameInput.hidden = !setsUI.editing;
  if (setsUI.editing && document.activeElement !== setEls.nameInput) setEls.nameInput.value = prog.name;
  setEls.editBtn.textContent = setsUI.editing ? "Done" : "Edit";
  setEls.editBtn.setAttribute("aria-pressed", setsUI.editing ? "true" : "false");
  setEls.newBtn.hidden = setsUI.editing;
  setEls.deleteBtn.hidden = !setsUI.editing;
  const progArmed = setsUI.armed === prog.id;
  setEls.deleteBtn.textContent = progArmed ? "Tap again to delete" : "Delete program";
  setEls.deleteBtn.classList.toggle("armed", progArmed);
  setEls.count.textContent = plural(prog.sets.length, "set") + " · " + plural(songTotal, "song");
  setEls.levelBtn.textContent = LEVEL_LABELS[setsUI.level] || LEVEL_LABELS.full;
  setEls.levelBtn.hidden = !PREFS.chords.on || setsUI.editing;
  setJumps.hidden = setsUI.editing;
  document.getElementById("set-add-top").hidden = setsUI.editing;

  const scrollTop = setEls.sections.scrollTop;
  setEls.addForm.remove();
  setEls.sections.innerHTML = "";
  prog.sets.forEach((set, si) => setEls.sections.appendChild(setSection(prog, set, si)));

  const addSet = document.createElement("button");
  addSet.type = "button";
  addSet.className = "add-set-btn";
  addSet.textContent = "+ Add set";
  addSet.addEventListener("click", addNewSet);
  setEls.sections.appendChild(addSet);
  setEls.sections.scrollTop = scrollTop;
  renderSetJumps(prog);
  syncMainButton();
}

function setSection(prog, set, si) {
  const sec = document.createElement("section");
  sec.className = "set-block";
  sec.dataset.setId = set.id;

  const head = document.createElement("div");
  head.className = "set-block-head";
  if (setsUI.editing) {
    const name = document.createElement("input");
    name.className = "set-name-input";
    name.type = "text";
    name.maxLength = 40;
    name.value = set.name;
    name.setAttribute("aria-label", "Set name");
    name.addEventListener("input", () => {
      set.name = name.value.trim() || "Set " + (si + 1);
      saveSets();
    });
    head.appendChild(name);
    const armed = setsUI.armed === set.id;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "pill-btn danger" + (armed ? " armed" : "");
    del.textContent = armed ? "Tap again" : "Delete set";
    del.addEventListener("click", () => {
      if (!armed && set.songs.length) {
        setsUI.armed = set.id;
        renderSets();
        return;
      }
      prog.sets.splice(si, 1);
      if (!prog.sets.length) prog.sets.push(newSet(1));
      setsUI.armed = null;
      saveSets();
      renderSets();
    });
    head.appendChild(del);
  } else {
    const name = document.createElement("span");
    name.className = "set-block-name";
    name.textContent = set.name;
    const count = document.createElement("span");
    count.className = "set-block-count";
    count.textContent = plural(set.songs.length, "song");
    const add = document.createElement("button");
    add.type = "button";
    add.className = "pill-btn";
    add.textContent = setsUI.addingTo === set.id ? "Close" : "+ Song";
    add.addEventListener("click", () => openAddSong(setsUI.addingTo === set.id ? null : set.id));
    head.append(name, count, add);
  }
  sec.appendChild(head);

  const list = document.createElement("ol");
  list.className = "song-list";
  set.songs.forEach((song, i) => list.appendChild(songRow(prog, si, song, i)));
  if (!set.songs.length && setsUI.addingTo !== set.id) {
    const li = document.createElement("li");
    li.className = "song-empty";
    li.textContent = setsUI.editing ? "No songs in this set" : "No songs yet — tap + Song";
    list.appendChild(li);
  }
  sec.appendChild(list);

  if (setsUI.addingTo === set.id) {
    fillKeySelect(setEls.addKey, setsUI.lastKey);
    sec.appendChild(setEls.addForm);
  }
  return sec;
}

/** Moves a song one step up/down, crossing into the neighbouring set at the ends. */
function moveSong(prog, si, i, delta) {
  const songs = prog.sets[si].songs;
  const j = i + delta;
  if (j >= 0 && j < songs.length) {
    [songs[i], songs[j]] = [songs[j], songs[i]];
  } else {
    const target = prog.sets[si + delta];
    if (!target) return;
    const [song] = songs.splice(i, 1);
    if (delta < 0) target.songs.push(song);
    else target.songs.unshift(song);
  }
  saveSets();
  renderSets();
}

// ---------- Metronome (one per app: starting a song's click stops the last) ----------

const TEMPO_MIN = 30;
const TEMPO_MAX = 300;
const TEMPO_SIGS = ["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8"];
const DEFAULT_TEMPO = { bpm: 100, sig: "4/4" };
const METRO_MUTE_STORAGE = "tonic.metroMute";
const METRO_FREE_STORAGE = "tonic.metronome"; // the Tools tab metronome's own { bpm, sig, sub }
const METRO_SUBS = [1, 2, 3, 4]; // clicks per beat: beats, eighths, triplets, sixteenths

// The Tools tab metronome plays through the same engine as a song's, as a
// stand-in "song" that is never saved in a set (so only one click ever plays).
const FREE_METRO = {
  id: "__metronome",
  title: "Metronome",
  tempo: (() => {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(METRO_FREE_STORAGE));
    } catch (e) {
      /* ignore */
    }
    const t = saved && Number.isFinite(saved.bpm) ? saved : DEFAULT_TEMPO;
    return { bpm: clampBpm(t.bpm), sig: TEMPO_SIGS.includes(t.sig) ? t.sig : "4/4", sub: METRO_SUBS.includes(t.sub) ? t.sub : 1 };
  })(),
};

/** A song's tempo, or null. Stored as { bpm, sig } on the song, so it syncs/exports with it. */
function songTempo(song) {
  const t = song && song.tempo;
  if (!t || !Number.isFinite(t.bpm)) return null;
  return { bpm: clampBpm(t.bpm), sig: TEMPO_SIGS.includes(t.sig) ? t.sig : "4/4", sub: METRO_SUBS.includes(t.sub) ? t.sub : 1 };
}

function clampBpm(n) {
  return Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(n)));
}

function sigBeats(sig) {
  return Number(sig.split("/")[0]) || 4;
}

/** 0 = downbeat, 1 = group start (6/8 -> 1 and 4; 7/8 -> 2+2+3), 2 = ordinary click. */
function beatAccent(sig, i) {
  if (i === 0) return 0;
  const groups = { "6/8": [3], "9/8": [3, 6], "12/8": [3, 6, 9], "7/8": [2, 4], "5/4": [3] }[sig];
  return groups && groups.includes(i) ? 1 : 2;
}

function findSongById(id) {
  if (id === FREE_METRO.id) return FREE_METRO;
  for (const p of progData.programs) for (const s of p.sets) for (const song of s.songs) if (song.id === id) return song;
  return null;
}

const METRO = {
  ctx: null,
  songId: null,
  beat: 0, // next beat index within the bar
  part: 0, // next click within the beat (when a beat is split into several clicks)
  wakeLock: null,
  nextTime: 0, // AudioContext time of the next click
  timer: null,
  shown: -1, // beat currently lit
  out: null, // master gain: 0 when muted
  muted: (() => {
    try {
      return localStorage.getItem(METRO_MUTE_STORAGE) === "1";
    } catch (e) {
      return false;
    }
  })(),
};

/** Mute keeps the beat going (dots, flashing button) without the sound. Remembered on this device. */
function metroSetMuted(muted) {
  METRO.muted = muted;
  try {
    localStorage.setItem(METRO_MUTE_STORAGE, muted ? "1" : "0");
  } catch (e) {
    /* ignore */
  }
  if (METRO.out) METRO.out.gain.setValueAtTime(muted ? 0 : 1, METRO.ctx.currentTime);
  renderTempoControls();
}

function metroPlaying(song) {
  return !!song && METRO.songId === song.id;
}

function metroToggle(song) {
  if (metroPlaying(song)) metroStop();
  else metroStart(song);
}

function metroStart(song) {
  metroStop();
  if (!songTempo(song)) {
    song.tempo = { ...DEFAULT_TEMPO };
    saveSets();
  }
  try {
    if (!METRO.ctx) {
      METRO.ctx = new (window.AudioContext || window.webkitAudioContext)();
      METRO.out = METRO.ctx.createGain();
      METRO.out.gain.value = METRO.muted ? 0 : 1;
      METRO.out.connect(METRO.ctx.destination);
    }
    if (METRO.ctx.state === "suspended") METRO.ctx.resume();
  } catch (e) {
    return; // no audio output available
  }
  METRO.songId = song.id;
  METRO.beat = 0;
  METRO.part = 0;
  METRO.nextTime = METRO.ctx.currentTime + 0.06;
  METRO.timer = setInterval(metroSchedule, 25);
  metroSchedule();
  metroKeepAwake(true);
  renderTempoControls();
}

function metroStop() {
  if (!METRO.songId) return;
  clearInterval(METRO.timer);
  METRO.timer = null;
  METRO.songId = null;
  METRO.shown = -1;
  metroKeepAwake(false);
  renderTempoControls();
}

/** Keeps the screen on while clicking: Android stops the click when the screen goes off. */
function metroKeepAwake(on) {
  if (!on) {
    if (METRO.wakeLock) METRO.wakeLock.release().catch(() => {});
    METRO.wakeLock = null;
    return;
  }
  if (!navigator.wakeLock || METRO.wakeLock) return;
  navigator.wakeLock
    .request("screen")
    .then((lock) => {
      if (METRO.songId) METRO.wakeLock = lock;
      else lock.release().catch(() => {});
    })
    .catch(() => {}); // not allowed here; the click still plays
}

/** Look-ahead scheduler: queues clicks ~0.12s ahead so timer jitter never shows in the audio. */
function metroSchedule() {
  const song = findSongById(METRO.songId);
  const t = songTempo(song);
  if (!t) return metroStop(); // song deleted (here or on another device)
  const ctx = METRO.ctx;
  const beats = sigBeats(t.sig);
  if (METRO.nextTime < ctx.currentTime - 0.2) METRO.nextTime = ctx.currentTime + 0.05; // woke from a stall
  while (METRO.nextTime < ctx.currentTime + 0.12) {
    if (METRO.part >= t.sub) {
      METRO.part = 0; // clicks per beat lowered mid-beat
      METRO.beat++;
    }
    const beat = METRO.beat % beats;
    if (METRO.part === 0) {
      metroClick(METRO.nextTime, beatAccent(t.sig, beat));
      const delay = Math.max(0, (METRO.nextTime - ctx.currentTime) * 1000);
      setTimeout(() => metroShowBeat(beat), delay);
    } else {
      metroClick(METRO.nextTime, 3);
    }
    METRO.nextTime += 60 / t.bpm / t.sub;
    METRO.part++;
    if (METRO.part >= t.sub) {
      METRO.part = 0;
      METRO.beat = beat + 1;
    } else {
      METRO.beat = beat;
    }
  }
}

function metroClick(time, accent) {
  const ctx = METRO.ctx;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  // 0 downbeat, 1 group start, 2 beat, 3 a click between beats (softer, lower).
  osc.frequency.value = accent === 0 ? 1760 : accent === 1 ? 1320 : accent === 2 ? 990 : 740;
  const peak = accent === 0 ? 0.9 : accent === 1 ? 0.6 : accent === 2 ? 0.45 : 0.2;
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(peak, time + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
  osc.connect(gain).connect(METRO.out);
  osc.start(time);
  osc.stop(time + 0.06);
}

function metroShowBeat(beat) {
  if (!METRO.songId) return;
  METRO.shown = beat;
  for (const box of document.querySelectorAll('[data-metro-song="' + METRO.songId + '"]')) {
    const dots = box.querySelectorAll(".beat-dot");
    dots.forEach((d, i) => d.classList.toggle("lit", i === beat));
    box.classList.remove("tick");
    void box.offsetWidth; // restart the flash
    box.classList.add("tick");
  }
}

// Android pauses timers in the background; a stuttering click is worse than none.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) metroStop();
});

/** Beat dots for a time signature (lit one follows the click). */
function beatDots(t, songId) {
  const dots = document.createElement("span");
  dots.className = "beat-dots";
  const beats = sigBeats(t.sig);
  for (let i = 0; i < beats; i++) {
    const d = document.createElement("span");
    d.className = "beat-dot" + (beatAccent(t.sig, i) < 2 ? " accent" : "") + (METRO.songId === songId && METRO.shown === i ? " lit" : "");
    dots.appendChild(d);
  }
  return dots;
}

const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5Z" fill="currentColor"/></svg>';
const STOP_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/></svg>';

/**
 * Play/stop + "92 · 4/4" (tap to set the tempo). Used on song cards and in the
 * chord sheet; redrawn in place by renderTempoControls().
 */
function tempoControl(song) {
  const box = document.createElement("div");
  box.className = "tempo-ctl";
  box.dataset.tempoSong = song.id;
  fillTempoControl(box, song);
  return box;
}

function fillTempoControl(box, song) {
  box.innerHTML = "";
  const t = songTempo(song);
  const playing = metroPlaying(song);
  box.classList.toggle("playing", playing);
  if (playing) box.dataset.metroSong = song.id;
  else delete box.dataset.metroSong;
  if (!t) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "tempo-add";
    add.textContent = "+ Tempo";
    add.addEventListener("click", () => openTempo(song));
    box.appendChild(add);
    return;
  }
  const play = document.createElement("button");
  play.type = "button";
  play.className = "tempo-play";
  play.setAttribute("aria-label", playing ? "Stop metronome" : "Play metronome at " + t.bpm + " BPM, " + t.sig);
  play.innerHTML = playing ? STOP_SVG : PLAY_SVG;
  play.addEventListener("click", () => metroToggle(song));
  const label = document.createElement("button");
  label.type = "button";
  label.className = "tempo-label";
  label.setAttribute("aria-label", "Tempo " + t.bpm + " BPM, " + t.sig + " - tap to change");
  const bpm = document.createElement("b");
  bpm.textContent = t.bpm;
  const unit = document.createElement("span");
  unit.className = "tempo-unit";
  unit.textContent = " BPM";
  label.append(bpm, unit, document.createTextNode(" · " + t.sig));
  label.addEventListener("click", () => openTempo(song));
  box.append(play, label);
  if (playing) box.appendChild(muteButton("tempo-mute"));
  box.appendChild(beatDots(t, song.id));
}

const SOUND_SVG =
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const MUTED_SVG =
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" fill="currentColor"/><path d="m15.5 9.5 5 5m0-5-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function muteButton(cls) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls + (METRO.muted ? " muted" : "");
  b.setAttribute("aria-pressed", METRO.muted ? "true" : "false");
  b.setAttribute("aria-label", METRO.muted ? "Unmute metronome" : "Mute metronome");
  b.innerHTML = METRO.muted ? MUTED_SVG : SOUND_SVG;
  b.addEventListener("click", () => metroSetMuted(!METRO.muted));
  return b;
}

function renderTempoControls() {
  for (const box of document.querySelectorAll(".tempo-ctl")) {
    const song = findSongById(box.dataset.tempoSong);
    if (song) fillTempoControl(box, song);
  }
  if (tempoUI.song) renderTempoPanel();
  renderMetroView();
  syncMainButton();
}

// ---------- Tempo panel (set BPM, tap tempo, time signature) ----------

const tempoEls = {
  root: document.getElementById("tempo"),
  title: document.getElementById("tempo-title"),
  close: document.getElementById("tempo-close"),
  bpm: document.getElementById("tempo-bpm"),
  down: document.getElementById("tempo-down"),
  up: document.getElementById("tempo-up"),
  range: document.getElementById("tempo-range"),
  tap: document.getElementById("tempo-tap"),
  sigs: document.getElementById("tempo-sigs"),
  dots: document.getElementById("tempo-dots"),
  play: document.getElementById("tempo-play"),
  mute: document.getElementById("tempo-mute"),
  clear: document.getElementById("tempo-clear"),
};
const tempoUI = { song: null, taps: [] };

function openTempo(song) {
  tempoUI.song = song;
  tempoUI.taps.length = 0; // nothing is saved until a value is changed or Play is pressed
  tempoEls.title.textContent = song.title;
  tempoEls.root.hidden = false;
  renderTempoPanel();
}

function closeTempo() {
  if (tempoEls.root.hidden) return;
  tempoEls.root.hidden = true;
  tempoUI.song = null;
}

function renderTempoPanel() {
  const song = tempoUI.song;
  const t = songTempo(song) || DEFAULT_TEMPO;
  tempoEls.bpm.textContent = t.bpm;
  tempoEls.range.value = t.bpm;
  tempoEls.dots.innerHTML = "";
  tempoEls.dots.dataset.tempoPanel = "1";
  const playing = metroPlaying(song);
  if (playing) tempoEls.dots.dataset.metroSong = song.id;
  else delete tempoEls.dots.dataset.metroSong;
  tempoEls.dots.appendChild(beatDots(t, song.id));
  tempoEls.play.textContent = playing ? "Stop" : "Play";
  tempoEls.mute.replaceWith((tempoEls.mute = muteButton("pill-btn tempo-mute-pill")));
  tempoEls.mute.id = "tempo-mute";
  tempoEls.play.classList.toggle("playing", playing);
  for (const b of tempoEls.sigs.children) b.setAttribute("aria-pressed", b.dataset.sig === t.sig ? "true" : "false");
}

function setTempo(patch) {
  const song = tempoUI.song;
  if (!song) return;
  const t = { ...(songTempo(song) || DEFAULT_TEMPO), ...patch };
  t.bpm = clampBpm(t.bpm);
  song.tempo = t;
  saveSets();
  renderTempoControls(); // a playing click picks the new tempo up on its next beat
}

for (const sig of TEMPO_SIGS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pill-btn tempo-sig";
  b.dataset.sig = sig;
  b.textContent = sig;
  b.addEventListener("click", () => setTempo({ sig }));
  tempoEls.sigs.appendChild(b);
}

// Hold − / + to keep changing. bpmNow() reads the tempo, set() changes it.
function holdRepeat(btn, step, bpmNow = () => (songTempo(tempoUI.song) || DEFAULT_TEMPO).bpm, set = setTempo) {
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const bump = (wait) => {
      set({ bpm: bpmNow() + step });
      timer = setTimeout(() => bump(Math.max(40, wait * 0.8)), wait);
    };
    bump(400);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, stop);
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      set({ bpm: bpmNow() + step });
    }
  });
}
holdRepeat(tempoEls.down, -1);
holdRepeat(tempoEls.up, 1);

tempoEls.range.addEventListener("input", () => setTempo({ bpm: Number(tempoEls.range.value) }));

// Tap tempo: the average of the last few taps; a pause of 2s starts over.
function tapTempo(btn, taps, set) {
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0;
    taps.push(now);
    if (taps.length > 6) taps.shift();
    btn.classList.remove("tick");
    void btn.offsetWidth;
    btn.classList.add("tick");
    if (taps.length < 2) return;
    const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
    set({ bpm: 60000 / avg });
  });
}
tapTempo(tempoEls.tap, tempoUI.taps, setTempo);

tempoEls.play.addEventListener("click", () => metroToggle(tempoUI.song));
tempoEls.clear.addEventListener("click", () => {
  const song = tempoUI.song;
  if (metroPlaying(song)) metroStop();
  delete song.tempo;
  saveSets();
  closeTempo();
  renderTempoControls();
});
tempoEls.close.addEventListener("click", closeTempo);
tempoEls.root.addEventListener("click", (e) => {
  if (e.target === tempoEls.root) closeTempo(); // tap outside the panel
});
window.addEventListener("popstate", closeTempo);

// ---------- Tools tab: metronome ----------

const metroEls = {
  root: document.getElementById("metro"),
  dots: document.getElementById("metro-dots"),
  bpm: document.getElementById("metro-bpm"),
  marking: document.getElementById("metro-marking"),
  down: document.getElementById("metro-down"),
  up: document.getElementById("metro-up"),
  range: document.getElementById("metro-range"),
  sigs: document.getElementById("metro-sigs"),
  subs: document.getElementById("metro-subs"),
  tap: document.getElementById("metro-tap"),
  mute: document.getElementById("metro-mute"),
};
const metroTaps = [];
freeMetroActive = () => metroPlaying(FREE_METRO);

/** The usual Italian name for a tempo, as a hint. */
function tempoMarking(bpm) {
  const names = [
    [45, "Grave"],
    [60, "Largo"],
    [66, "Larghetto"],
    [76, "Adagio"],
    [108, "Andante"],
    [120, "Moderato"],
    [156, "Allegro"],
    [176, "Vivace"],
    [200, "Presto"],
  ];
  for (const [below, name] of names) if (bpm < below) return name;
  return "Prestissimo";
}

function setFreeTempo(patch) {
  const t = { ...FREE_METRO.tempo, ...patch };
  t.bpm = clampBpm(t.bpm);
  FREE_METRO.tempo = t;
  try {
    localStorage.setItem(METRO_FREE_STORAGE, JSON.stringify(t));
  } catch (e) {
    /* ignore */
  }
  renderMetroView(); // a playing click picks the change up on its next click
}

function renderMetroView() {
  const t = FREE_METRO.tempo;
  const playing = metroPlaying(FREE_METRO);
  metroEls.bpm.textContent = t.bpm;
  metroEls.marking.textContent = tempoMarking(t.bpm);
  if (Number(metroEls.range.value) !== t.bpm) metroEls.range.value = t.bpm;
  const dotsKey = t.sig + playing;
  if (metroEls.dots.dataset.key !== dotsKey) {
    metroEls.dots.dataset.key = dotsKey;
    metroEls.dots.innerHTML = "";
    metroEls.dots.appendChild(beatDots(t, FREE_METRO.id));
  }
  if (playing) metroEls.dots.dataset.metroSong = FREE_METRO.id;
  else delete metroEls.dots.dataset.metroSong;
  metroEls.root.classList.toggle("playing", playing);
  for (const b of metroEls.sigs.children) b.setAttribute("aria-pressed", b.dataset.sig === t.sig ? "true" : "false");
  for (const b of metroEls.subs.children) b.setAttribute("aria-pressed", Number(b.dataset.sub) === t.sub ? "true" : "false");
  metroEls.mute.replaceWith((metroEls.mute = muteButton("pill-btn tempo-mute-pill")));
  metroEls.mute.id = "metro-mute";
}

for (const sig of TEMPO_SIGS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pill-btn tempo-sig";
  b.dataset.sig = sig;
  b.textContent = sig;
  b.addEventListener("click", () => setFreeTempo({ sig }));
  metroEls.sigs.appendChild(b);
}
for (const [sub, label, name] of [
  [1, "1", "One click per beat"],
  [2, "2", "Two clicks per beat (eighths)"],
  [3, "3", "Three clicks per beat (triplets)"],
  [4, "4", "Four clicks per beat (sixteenths)"],
]) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pill-btn tempo-sig metro-sub";
  b.dataset.sub = sub;
  b.textContent = label;
  b.setAttribute("aria-label", name);
  b.addEventListener("click", () => setFreeTempo({ sub }));
  metroEls.subs.appendChild(b);
}
holdRepeat(metroEls.down, -1, () => FREE_METRO.tempo.bpm, setFreeTempo);
holdRepeat(metroEls.up, 1, () => FREE_METRO.tempo.bpm, setFreeTempo);
metroEls.range.addEventListener("input", () => setFreeTempo({ bpm: Number(metroEls.range.value) }));
tapTempo(metroEls.tap, metroTaps, setFreeTempo);

// Space starts/stops it on a keyboard (even with one of its buttons focused,
// whose own Space-click is cancelled on keyup).
const metroSpace = (e) =>
  e.key === " " && activeView === "tuner" && activeTool === "metro" && !(e.target.closest && e.target.closest("input, textarea, select, [contenteditable]"));
document.addEventListener("keydown", (e) => {
  if (!metroSpace(e)) return;
  e.preventDefault();
  if (!e.repeat) metroToggle(FREE_METRO);
});
document.addEventListener("keyup", (e) => {
  if (metroSpace(e)) e.preventDefault();
});

// Tuner | Metronome switch at the top of the Tools tab.
function showTool(tool) {
  if (tool === "metro") stopTuner();
  activeTool = tool;
  try {
    localStorage.setItem(TOOL_STORAGE, tool);
  } catch (e) {
    /* ignore */
  }
  for (const b of document.querySelectorAll(".tools-btn")) b.setAttribute("aria-pressed", b.dataset.tool === tool ? "true" : "false");
  document.getElementById("tuner").hidden = tool !== "tuner";
  metroEls.root.hidden = tool !== "metro";
  if (activeView === "tuner") switchView("tuner"); // status line and main button follow the tool
}
for (const b of document.querySelectorAll(".tools-btn")) b.addEventListener("click", () => showTool(b.dataset.tool));
showTool(activeTool);
renderMetroView();

function songRow(prog, si, song, i) {
  const set = prog.sets[si];
  const li = document.createElement("li");
  li.className = "song";
  if (!song.id) song.id = newId();
  li.dataset.songId = song.id;

  const top = document.createElement("div");
  top.className = "song-top";
  const grip = document.createElement("span");
  grip.className = "drag-handle";
  grip.title = "Drag to reorder";
  grip.setAttribute("aria-hidden", "true");
  grip.addEventListener("pointerdown", (e) => startSongDrag(e, li));
  const num = document.createElement("span");
  num.className = "song-num";
  num.textContent = i + 1;
  top.append(grip, num);

  if (setsUI.editing) {
    const title = document.createElement("input");
    title.className = "song-title-input";
    title.type = "text";
    title.maxLength = 80;
    title.value = song.title;
    title.setAttribute("aria-label", "Song title");
    title.addEventListener("change", () => {
      song.title = title.value.trim() || song.title;
      saveSets();
    });
    top.appendChild(title);
    const up = iconButton("", "Move up", "↑", () => moveSong(prog, si, i, -1));
    up.disabled = si === 0 && i === 0;
    const down = iconButton("", "Move down", "↓", () => moveSong(prog, si, i, 1));
    down.disabled = si === prog.sets.length - 1 && i === set.songs.length - 1;
    const del = iconButton("danger", "Remove song", "✕", () => {
      set.songs.splice(i, 1);
      saveSets();
      renderSets();
    });
    top.append(up, down, del);
    li.appendChild(top);
    return li;
  }

  const title = document.createElement("span");
  title.className = "song-title";
  title.textContent = song.title;
  const hasSheet = !!(song.sheet && song.sheet.text && song.sheet.text.trim());
  const sheetBtn = iconButton("sheet-btn" + (hasSheet ? " has-sheet" : ""), hasSheet ? "Open chord sheet" : "Add a chord sheet", "", () =>
    openSheet(song, set, i),
  );
  sheetBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M10 11h5M10 14.5h5M10 18h3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  top.append(title, sheetBtn);

  const chordRow = document.createElement("ol");
  chordRow.className = "chord-row compact";
  chordRow.hidden = !PREFS.chords.on;

  const keyBox = document.createElement("div");
  keyBox.className = "song-key";
  const select = document.createElement("select");
  select.className = "key-select";
  select.setAttribute("aria-label", "Key for " + song.title);
  fillKeySelect(select, song.key);
  const setKey = (key) => {
    song.key = key;
    setsUI.lastKey = key;
    saveSets();
    select.value = key.pc + ":" + (key.minor ? 1 : 0);
    renderSongChords(chordRow, song);
  };
  select.addEventListener("change", () => setKey(readKeySelect(select)));
  const down = iconButton("", "Key down a semitone", "−", () => setKey({ pc: mod12(song.key.pc - 1), minor: song.key.minor }));
  const up = iconButton("", "Key up a semitone", "+", () => setKey({ pc: mod12(song.key.pc + 1), minor: song.key.minor }));
  keyBox.append(down, select, up);
  top.appendChild(keyBox);
  li.appendChild(top);

  renderSongChords(chordRow, song);
  li.appendChild(chordRow);
  li.appendChild(tempoControl(song));
  li.prepend(introField(song)); // how the song starts: first thing on the card
  return li;
}

/** One-line note on how the song starts ("Capo 2, strum G for 2 bars"). Saved as song.intro. */
function introField(song) {
  const input = document.createElement("input");
  input.className = "song-intro";
  input.type = "text";
  input.maxLength = 120;
  input.value = song.intro || "";
  input.placeholder = "How it starts, e.g. strum G for 2 bars";
  input.setAttribute("aria-label", "How " + song.title + " starts");
  input.autocomplete = "off";
  input.enterKeyHint = "done";
  input.addEventListener("change", () => {
    const v = input.value.trim();
    if (v === (song.intro || "")) return;
    if (v) song.intro = v;
    else delete song.intro;
    saveSets();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
  });
  return input;
}

/**
 * A song's planned chords are stored as scale degrees (1-7), not names, so
 * they follow the song when its key changes.
 */
function songPlan(song) {
  if (!Array.isArray(song.plan)) song.plan = [];
  return song.plan;
}

/** Plan view by default once a song has planned chords; the toggle overrides. */
function showsPlan(song) {
  return typeof song.showPlan === "boolean" ? song.showPlan : songPlan(song).length > 0;
}

function chordChip(chord, tag) {
  const li = document.createElement(tag || "li");
  li.className = "chord-chip quality-" + chord.quality;
  const roman = document.createElement("span");
  roman.className = "roman";
  roman.textContent = chord.roman;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = chord.label;
  li.append(roman, name);
  return li;
}

/** Small button at the start/end of a chord row. */
function rowButton(cls, label, html, onClick) {
  const li = document.createElement("li");
  li.className = "row-btn-wrap";
  const b = document.createElement("button");
  b.type = "button";
  b.className = "row-btn " + cls;
  b.setAttribute("aria-label", label);
  b.innerHTML = html;
  b.addEventListener("click", onClick);
  li.appendChild(b);
  return li;
}

/**
 * The chord row under a song: either the key's scale chords (filtered by the
 * Easy/Medium/... level) or the chords planned for this song - one toggle,
 * same single row, so the card doesn't grow.
 */
/**
 * Drag a planned chord sideways to change the playing order. A short press
 * without movement stays a tap (remove the chord).
 */
function startChordDrag(e, li, row, song) {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let offset = 0;
  const picked = () => [...row.querySelectorAll("li.draggable")];

  const move = (ev) => {
    const dx = ev.clientX - startX;
    if (!dragging) {
      if (Math.abs(ev.clientY - startY) > 10) return end(); // vertical: let the list scroll
      if (Math.abs(dx) < 8) return;
      dragging = true;
      li.dataset.dragged = "1";
      li.classList.add("dragging");
      try {
        li.setPointerCapture(ev.pointerId);
      } catch (err) {
        /* ignore */
      }
    }
    ev.preventDefault();
    // Swap with a neighbour once the dragged chip passes its middle.
    const x = ev.clientX;
    const others = picked();
    const idx = others.indexOf(li);
    const prev = others[idx - 1];
    const next = others[idx + 1];
    if (prev && x < prev.getBoundingClientRect().left + prev.offsetWidth / 2) {
      const before = li.getBoundingClientRect().left;
      row.insertBefore(li, prev);
      offset += before - li.getBoundingClientRect().left;
    } else if (next && x > next.getBoundingClientRect().left + next.offsetWidth / 2) {
      const before = li.getBoundingClientRect().left;
      row.insertBefore(li, next.nextSibling);
      offset += before - li.getBoundingClientRect().left;
    }
    li.style.transform = "translateX(" + (dx + offset) + "px)";
  };

  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!dragging) return;
    song.plan = picked().map((el) => Number(el.dataset.degree));
    saveSets();
    // Let the click that follows pointerup see the drag flag, then redraw.
    setTimeout(() => renderSongChords(row, song), 0);
  };

  window.addEventListener("pointermove", move, { passive: false });
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

function renderSongChords(row, song) {
  row.innerHTML = "";
  const all = keyChords(song.key);
  const plan = songPlan(song);
  const rerender = () => renderSongChords(row, song);

  // Picking: the planned chords first, in playing order (drag sideways to
  // reorder), then the key's other chords dimmed; tap to add/remove.
  if (setsUI.picking === song.id) {
    row.classList.add("picking");
    const ordered = [...plan.filter((d) => all[d - 1]).map((d) => all[d - 1]), ...all.filter((c) => !plan.includes(c.degree))];
    for (const chord of ordered) {
      const at = plan.indexOf(chord.degree);
      const chip = chordChip(chord, "button");
      chip.type = "button";
      chip.classList.toggle("picked", at >= 0);
      chip.setAttribute("aria-pressed", at >= 0 ? "true" : "false");
      if (at >= 0) chip.querySelector(".roman").textContent = String(at + 1);
      const li = document.createElement("li");
      li.className = "chip-wrap";
      li.dataset.degree = chord.degree;
      chip.addEventListener("click", () => {
        if (li.dataset.dragged) return; // the tap ended a drag
        const i = plan.indexOf(chord.degree);
        if (i >= 0) plan.splice(i, 1);
        else plan.push(chord.degree);
        saveSets();
        rerender();
      });
      if (at >= 0) {
        li.classList.add("draggable");
        li.addEventListener("pointerdown", (e) => startChordDrag(e, li, row, song));
      }
      li.appendChild(chip);
      row.appendChild(li);
    }
    row.appendChild(
      rowButton("done", "Done picking chords", "✓", () => {
        setsUI.picking = null;
        song.showPlan = true;
        saveSets();
        rerender();
      }),
    );
    return;
  }
  row.classList.remove("picking");

  const planView = showsPlan(song);
  row.appendChild(
    rowButton(
      "view" + (planView ? " plan" : ""),
      planView ? "Showing planned chords - show scale chords" : "Showing scale chords - show planned chords",
      '<span class="' + (planView ? "" : "on") + '">Scale</span><span class="' + (planView ? "on" : "") + '">Plan</span>',
      () => {
        song.showPlan = !planView;
        saveSets();
        rerender();
      },
    ),
  );

  if (!planView) {
    for (const d of LEVEL_DEGREES[setsUI.level] || LEVEL_DEGREES.full) row.appendChild(chordChip(all[d - 1]));
    return;
  }

  const pick = () => {
    setsUI.picking = song.id;
    rerender();
  };
  if (!plan.length) {
    const li = document.createElement("li");
    li.className = "plan-empty-wrap";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "plan-empty";
    b.textContent = "+ Pick the chords you'll play";
    b.addEventListener("click", pick);
    li.appendChild(b);
    row.appendChild(li);
    return;
  }
  for (const d of plan) if (all[d - 1]) row.appendChild(chordChip(all[d - 1]));
  row.appendChild(rowButton("edit", "Edit planned chords", "✎", pick));
}

// ---------- Set shortcuts (jump buttons next to "+ Set") ----------


function renderSetJumps(prog) {
  setJumps.innerHTML = "";
  prog.sets.forEach((set) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "jump-chip";
    b.dataset.setId = set.id;
    b.textContent = set.name;
    b.addEventListener("click", () => scrollToSet(set.id));
    setJumps.appendChild(b);
  });
  syncActiveJump();
}

function scrollToSet(setId) {
  const block = setEls.sections.querySelector('.set-block[data-set-id="' + setId + '"]');
  if (!block) return;
  const top = block.getBoundingClientRect().top - setEls.sections.getBoundingClientRect().top + setEls.sections.scrollTop;
  setEls.sections.scrollTo({ top: Math.max(0, top - 2), behavior: "smooth" });
}

/** Highlights the shortcut of the set at the top of the list (scroll spy). */
function syncActiveJump() {
  if (!setEls.sections.clientHeight) return; // Sets view hidden: nothing laid out
  const top = setEls.sections.getBoundingClientRect().top + 48;
  let current = null;
  for (const block of setEls.sections.querySelectorAll(".set-block")) {
    if (!current || block.getBoundingClientRect().top <= top) current = block;
  }
  // Scrolled to the very bottom: the last set is the one being looked at.
  const s = setEls.sections;
  if (s.scrollTop > 0 && s.scrollTop + s.clientHeight >= s.scrollHeight - 2) {
    const blocks = s.querySelectorAll(".set-block");
    current = blocks[blocks.length - 1] || current;
  }
  const id = current && current.dataset.setId;
  for (const chip of setJumps.children) {
    const on = chip.dataset.setId === id;
    if (on && !chip.classList.contains("active")) {
      // Keep the active shortcut visible in the strip (no page scroll).
      const cr = chip.getBoundingClientRect();
      const sr = setJumps.getBoundingClientRect();
      if (cr.left < sr.left || cr.right > sr.right) {
        setJumps.scrollBy({ left: cr.left - sr.left - (sr.width - cr.width) / 2, behavior: "smooth" });
      }
    }
    chip.classList.toggle("active", on);
  }
}

let jumpSpyQueued = false;
setEls.sections.addEventListener("scroll", () => {
  if (jumpSpyQueued) return;
  jumpSpyQueued = true;
  requestAnimationFrame(() => {
    jumpSpyQueued = false;
    syncActiveJump();
  });
});

/** Appends a new set to the program and opens its add-song form. */
function addNewSet() {
  const prog = activeProgram();
  const set = newSet(prog.sets.length + 1);
  prog.sets.push(set);
  saveSets();
  setsUI.editing = false;
  setsUI.armed = null;
  setsUI.addingTo = set.id;
  renderSets();
  setEls.addForm.scrollIntoView({ block: "nearest" });
  setEls.addTitle.focus();
}

document.getElementById("set-add-top").addEventListener("click", addNewSet);

/** Opens the add-song form under a set (null closes it). */
function openAddSong(setId) {
  setsUI.editing = false;
  setsUI.armed = null;
  setsUI.addingTo = setId;
  renderSets();
  if (setId) {
    setEls.addForm.scrollIntoView({ block: "nearest" });
    setEls.addTitle.focus();
  }
}

// ---------- Program menu (search + sort) ----------

const PROGRAM_SORT_STORAGE = "tonic.programSort";
const PROGRAM_SORTS = {
  newest: { label: "Newest", cmp: (a, b) => b.createdAt - a.createdAt },
  oldest: { label: "Oldest", cmp: (a, b) => a.createdAt - b.createdAt },
  name: { label: "A–Z", cmp: (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base", numeric: true }) },
};
const menuEls = {
  menu: document.getElementById("program-menu"),
  search: document.getElementById("program-search"),
  sort: document.getElementById("program-sort"),
  list: document.getElementById("program-list"),
};
let programSort = "newest";
try {
  const v = localStorage.getItem(PROGRAM_SORT_STORAGE);
  if (v && PROGRAM_SORTS[v]) programSort = v;
} catch (e) {
  /* ignore */
}

function formatDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function renderProgramMenu() {
  menuEls.sort.textContent = "Sort: " + PROGRAM_SORTS[programSort].label;
  const q = menuEls.search.value.trim().toLowerCase();
  const items = progData.programs
    .filter((p) => !q || (p.name || "").toLowerCase().includes(q))
    .sort(PROGRAM_SORTS[programSort].cmp);
  menuEls.list.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "program-empty";
    li.textContent = "No programs match “" + menuEls.search.value.trim() + "”";
    menuEls.list.appendChild(li);
    return;
  }
  for (const p of items) {
    const li = document.createElement("li");
    li.className = "program-item" + (p.id === progData.activeId ? " current" : "");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", p.id === progData.activeId ? "true" : "false");
    li.tabIndex = 0;
    const name = document.createElement("span");
    name.className = "program-item-name";
    name.textContent = p.name || "Untitled program";
    const songs = p.sets.reduce((n, s) => n + s.songs.length, 0);
    const meta = document.createElement("span");
    meta.className = "program-item-meta";
    meta.textContent = formatDate(p.createdAt) + " · " + plural(p.sets.length, "set") + " · " + plural(songs, "song");
    li.append(name, meta);
    const choose = () => {
      progData.activeId = p.id;
      setsUI.addingTo = null;
      saveSets();
      closeProgramMenu();
      setEls.sections.scrollTop = 0;
      renderSets();
    };
    li.addEventListener("click", choose);
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        choose();
      }
    });
    menuEls.list.appendChild(li);
  }
}

function openProgramMenu() {
  menuEls.search.value = "";
  renderProgramMenu();
  menuEls.menu.hidden = false;
  setEls.picker.setAttribute("aria-expanded", "true");
  // Only jump to the search box when there's enough to search through - on
  // a phone, focusing it pops the keyboard over the list.
  if (progData.programs.length > 6) menuEls.search.focus();
}

function closeProgramMenu() {
  if (menuEls.menu.hidden) return;
  menuEls.menu.hidden = true;
  setEls.picker.setAttribute("aria-expanded", "false");
}

setEls.picker.addEventListener("click", () => {
  if (menuEls.menu.hidden) openProgramMenu();
  else closeProgramMenu();
});
menuEls.search.addEventListener("input", renderProgramMenu);
menuEls.search.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const first = menuEls.list.querySelector(".program-item");
    if (first) first.click();
  }
});
menuEls.sort.addEventListener("click", () => {
  const order = Object.keys(PROGRAM_SORTS);
  programSort = order[(order.indexOf(programSort) + 1) % order.length];
  try {
    localStorage.setItem(PROGRAM_SORT_STORAGE, programSort);
  } catch (e) {
    /* ignore */
  }
  renderProgramMenu();
});
document.addEventListener("pointerdown", (e) => {
  if (!menuEls.menu.hidden && !menuEls.menu.contains(e.target) && !setEls.picker.contains(e.target)) closeProgramMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeProgramMenu();
});

setEls.newBtn.addEventListener("click", () => {
  const p = newProgram("Program " + (progData.programs.length + 1));
  progData.programs.push(p);
  progData.activeId = p.id;
  saveSets();
  setsUI.editing = true; // straight into naming it
  setEls.sections.scrollTop = 0;
  renderSets();
  setEls.nameInput.focus();
  setEls.nameInput.select();
});

setEls.editBtn.addEventListener("click", () => {
  setsUI.editing = !setsUI.editing;
  setsUI.armed = null;
  renderSets();
});

setEls.nameInput.addEventListener("input", () => {
  activeProgram().name = setEls.nameInput.value.trim() || "Untitled program";
  saveSets();
});
setEls.nameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") setEls.nameInput.blur();
});

setEls.deleteBtn.addEventListener("click", () => {
  const prog = activeProgram();
  if (setsUI.armed !== prog.id) {
    setsUI.armed = prog.id;
    renderSets();
    return;
  }
  progData.programs = progData.programs.filter((p) => p.id !== prog.id);
  if (!progData.programs.length) progData.programs.push(newProgram("My program"));
  progData.activeId = progData.programs[0].id;
  setsUI.armed = null;
  setsUI.editing = false;
  saveSets();
  renderSets();
});

// One compact button instead of four tabs (keeps the row free for the set
// shortcuts): each tap steps Easy -> Med -> Hard -> All -> Easy.
setEls.levelBtn.addEventListener("click", () => {
  const order = Object.keys(LEVEL_LABELS);
  setsUI.level = order[(order.indexOf(setsUI.level) + 1) % order.length];
  try {
    localStorage.setItem(SETS_LEVEL_STORAGE, setsUI.level);
  } catch (e) {
    /* ignore */
  }
  renderSets();
});

setEls.addForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = setEls.addTitle.value.trim();
  if (!title) {
    setEls.addTitle.focus();
    return;
  }
  const set = activeProgram().sets.find((s) => s.id === setsUI.addingTo);
  if (!set) return;
  const key = readKeySelect(setEls.addKey);
  setsUI.lastKey = key;
  set.songs.push({ id: newId(), title, key });
  saveSets();
  setEls.addTitle.value = "";
  renderSets(); // form stays open under the same set for the next song
  setEls.addForm.scrollIntoView({ block: "nearest" });
  setEls.addTitle.focus();
});

/** True while the dock's floating button acts as "Done" (adding or editing). */
function setsSaveMode() {
  return setsUI.editing || !!setsUI.addingTo;
}

/**
 * Dock main button in Sets view: "+" opens the add form on the last set;
 * while adding/editing it's "Done" - keeps any title typed so far, then
 * closes the form / leaves edit mode.
 */
function toggleAddSong() {
  if (setsUI.editing) {
    setsUI.editing = false;
    setsUI.armed = null;
    renderSets();
    return;
  }
  if (setsUI.addingTo) {
    const title = setEls.addTitle.value.trim();
    const set = activeProgram().sets.find((s) => s.id === setsUI.addingTo);
    if (title && set) {
      const key = readKeySelect(setEls.addKey);
      setsUI.lastKey = key;
      set.songs.push({ id: newId(), title, key });
      saveSets();
    }
    setEls.addTitle.value = "";
    setEls.addTitle.blur();
    openAddSong(null);
    return;
  }
  const sets = activeProgram().sets;
  openAddSong(sets[sets.length - 1].id);
}

// ---------- Drag to reorder songs ----------
//
// Grab a song by its grip and drag: it follows the finger, the list reflows
// live, and dropping it in another set moves it there. Pointer events on a
// touch-action:none grip, so it works with touch (HTML5 drag-and-drop
// doesn't on mobile) without fighting the list's own scrolling.

let songDrag = null;

function startSongDrag(e, li) {
  if (songDrag || (e.pointerType === "mouse" && e.button !== 0)) return;
  e.preventDefault();
  const r = li.getBoundingClientRect();
  songDrag = { li, pointerId: e.pointerId, grabY: e.clientY - r.top, y: e.clientY, raf: 0 };
  li.classList.add("dragging");
  setEls.sections.classList.add("drag-active");
  window.addEventListener("pointermove", onSongDragMove, { passive: false });
  window.addEventListener("pointerup", endSongDrag);
  window.addEventListener("pointercancel", endSongDrag);
  songDrag.raf = requestAnimationFrame(songDragFrame);
}

function onSongDragMove(e) {
  if (!songDrag || e.pointerId !== songDrag.pointerId) return;
  e.preventDefault();
  songDrag.y = e.clientY;
}

function songDragFrame() {
  if (!songDrag) return;
  const { li, y } = songDrag;
  const box = setEls.sections.getBoundingClientRect();

  // Auto-scroll near the edges of the list.
  const edge = 56;
  if (y < box.top + edge) setEls.sections.scrollTop -= Math.ceil((box.top + edge - y) / 6);
  else if (y > box.bottom - edge) setEls.sections.scrollTop += Math.ceil((y - (box.bottom - edge)) / 6);

  // Which set is under the finger (the one above, if between sets)?
  const blocks = Array.from(setEls.sections.querySelectorAll(".set-block"));
  let block = blocks[0];
  for (const b of blocks) {
    if (b.getBoundingClientRect().top <= y) block = b;
  }
  const list = block.querySelector(".song-list");
  const others = Array.from(list.querySelectorAll(".song")).filter((x) => x !== li);
  const before = others.find((x) => {
    const r = x.getBoundingClientRect();
    return y < r.top + r.height / 2;
  });
  const empty = list.querySelector(".song-empty");
  if (empty) empty.remove();
  if (before) {
    if (li.nextElementSibling !== before) list.insertBefore(li, before);
  } else if (li.parentNode !== list || li.nextElementSibling) {
    list.appendChild(li);
  }

  // Keep the card under the finger wherever it now sits in the flow.
  li.style.transform = "";
  const natural = li.getBoundingClientRect().top;
  li.style.transform = "translateY(" + (y - songDrag.grabY - natural) + "px)";
  songDrag.raf = requestAnimationFrame(songDragFrame);
}

function endSongDrag(e) {
  if (!songDrag || (e && e.pointerId !== songDrag.pointerId)) return;
  cancelAnimationFrame(songDrag.raf);
  window.removeEventListener("pointermove", onSongDragMove);
  window.removeEventListener("pointerup", endSongDrag);
  window.removeEventListener("pointercancel", endSongDrag);
  songDrag.li.classList.remove("dragging");
  songDrag.li.style.transform = "";
  setEls.sections.classList.remove("drag-active");
  songDrag = null;

  // Read the new order back from the DOM.
  const prog = activeProgram();
  const byId = new Map();
  for (const set of prog.sets) for (const song of set.songs) byId.set(song.id, song);
  for (const block of setEls.sections.querySelectorAll(".set-block")) {
    const set = prog.sets.find((x) => x.id === block.dataset.setId);
    if (!set) continue;
    set.songs = Array.from(block.querySelectorAll(".song"))
      .map((el) => byId.get(el.dataset.songId))
      .filter(Boolean);
  }
  saveSets();
  renderSets();
}

renderSets();

// ---------- Chord sheets (lyrics + chords, transposed to the song's key) ----------
//
// The pasted text is stored as-is with the key its chords were written in
// (song.sheet = { text, key }). It's parsed every time it's shown, and each
// chord is moved by (song key - written key), so changing the song's key
// changes the sheet too.

const NOTE_PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
// Out-of-key chords in C major / A minor: the names players actually use.
const NEUTRAL_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const CHORD_RE = /^([A-G])([#b♯♭]?)([^\s/]*)(?:\/([A-G])([#b♯♭]?))?$/;
const SUFFIX_RE = /^(?:maj|min|m|M|dim|aug|sus|add|no|°|ø|\+|-|\d|\(|\)|b|#|♭|♯|,)*$/;
const BAR_TOKENS = /^(\|+|-+|\/|%|x\d+|\(?x\d+\)?|N\.?C\.?|\(|\))$/i;
const SECTION_RE = /^\s*(?:\[\s*([^\]]+?)\s*\]|((?:intro|verse|pre-?chorus|chorus|bridge|interlude|outro|hook|solo|antara|mukhda|refrain|tag|coda)\b[^:]*):?)\s*$/i;

function accidental(a) {
  return a === "#" || a === "♯" ? 1 : a === "b" || a === "♭" ? -1 : 0;
}

/** "F#m7/C#" -> { pc, quality, suffix, bass } or null if it isn't a chord. */
function parseChord(token) {
  const m = CHORD_RE.exec(token.replace(/^\(|\)$/g, ""));
  if (!m || !SUFFIX_RE.test(m[3])) return null;
  const s = m[3];
  const quality = /^(dim|°|ø|m7b5|m7♭5)/.test(s) ? "diminished" : /^(m(?!aj)|min|-)/.test(s) ? "minor" : "major";
  return {
    pc: mod12(NOTE_PCS[m[1]] + accidental(m[2])),
    quality,
    suffix: s,
    bass: m[4] ? mod12(NOTE_PCS[m[4]] + accidental(m[5])) : null,
  };
}

function isChordLine(line) {
  const tokens = line.trim().split(/\s+/).filter((t) => t && !BAR_TOKENS.test(t));
  return tokens.length > 0 && tokens.every((t) => parseChord(t));
}

/**
 * Text -> lines of segments. Handles both "chords on the line above the
 * lyrics" (what chord sites show) and inline "[G]lyrics".
 */
function parseSheet(text) {
  const raw = text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i].replace(/\s+$/, "");
    if (!line.trim()) {
      lines.push({ type: "blank" });
      continue;
    }
    const sec = SECTION_RE.exec(line);
    if (sec && !parseChord((sec[1] || "").trim())) {
      lines.push({ type: "label", text: (sec[1] || sec[2]).trim() });
      continue;
    }
    if (isChordLine(line)) {
      // Chord positions within the line.
      const chords = [];
      const re = /\S+/g;
      let m;
      while ((m = re.exec(line))) chords.push({ at: m.index, token: m[0], chord: parseChord(m[0]) });
      const next = raw[i + 1] !== undefined ? raw[i + 1].replace(/\s+$/, "") : "";
      const lyricBelow = next.trim() && !isChordLine(next) && !SECTION_RE.test(next) && !/\[[^\]]+\]/.test(next);
      if (lyricBelow) {
        // Cut the lyric line at each chord's column.
        const lyric = next.padEnd(line.length);
        const real = chords.filter((c) => c.chord);
        const segs = [];
        if (real.length && real[0].at > 0) segs.push({ chord: null, text: lyric.slice(0, real[0].at) });
        real.forEach((c, k) => {
          const end = k + 1 < real.length ? real[k + 1].at : lyric.length;
          segs.push({ chord: c.chord, text: lyric.slice(c.at, end), src: { line: i, at: c.at, len: c.token.length, inline: false } });
        });
        lines.push({ type: "lyric", segs });
        i++;
      } else {
        lines.push({
          type: "chords",
          segs: chords.map((c) =>
            c.chord ? { chord: c.chord, text: "", src: { line: i, at: c.at, len: c.token.length, inline: false } } : { chord: null, text: c.token },
          ),
        });
      }
      continue;
    }
    // Inline [G] chords (or plain lyrics).
    const segs = [];
    const parts = line.split(/\[([^\]]*)\]/);
    let pending = null; // { chord, src } of a [chord] waiting for its text
    let col = 0; // column of `part` in the line (for editing a chord in place)
    const push = (text) => {
      segs.push(pending ? { chord: pending.chord, src: pending.src, text } : { chord: null, text });
      pending = null;
    };
    parts.forEach((part, k) => {
      if (k % 2 === 1) {
        const chord = parseChord(part.trim());
        if (chord) {
          if (pending) push("");
          pending = { chord, src: { line: i, at: col, len: part.length + 2, inline: true } };
        } else {
          push("[" + part + "]");
        }
        col += part.length + 2;
      } else {
        if (part || pending) push(part);
        col += part.length;
      }
    });
    if (pending) push("");
    const onlyChords = segs.every((s) => !s.text.trim());
    lines.push({ type: onlyChords ? "chords" : "lyric", segs });
  }
  return lines;
}

function sheetChords(text) {
  const out = [];
  for (const line of parseSheet(text)) for (const s of line.segs || []) if (s.chord) out.push(s.chord);
  return out;
}

/** Scale degree (1-7) of a chord in a key, or 0 if it's outside the key. */
function chordDegree(chord, key) {
  const scale = SCALES[key.minor ? "minor" : "major"];
  for (let d = 0; d < 7; d++) {
    if (mod12(key.pc + scale.steps[d]) === chord.pc && scale.qual[d] === chord.quality) return d + 1;
  }
  return 0;
}

/** Best-fitting key for a list of chords: most chords in the key, first/last chord on the tonic. */
function guessKey(chords, prefer) {
  if (!chords.length) return prefer;
  let best = prefer;
  let bestScore = -1;
  const candidates = [prefer];
  for (const minor of [false, true]) for (let pc = 0; pc < 12; pc++) candidates.push({ pc, minor });
  for (const key of candidates) {
    let score = 0;
    for (const c of chords) if (chordDegree(c, key)) score += 2;
    if (chordDegree(chords[0], key) === 1) score += 3;
    if (chordDegree(chords[chords.length - 1], key) === 1) score += 2;
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}

/** How a pitch is spelled in a key: its scale letter if it's in the key, otherwise by key signature. */
function spellPc(pc, key) {
  const scale = SCALES[key.minor ? "minor" : "major"];
  const d = scale.steps.findIndex((st) => mod12(key.pc + st) === pc);
  if (d >= 0) return keyChords(key)[d].label.replace(/(m|°)$/, "");
  // Out of key: name it by its place from the tonic the way players do -
  // ♭2, ♭3, ♯4, ♭6, ♭7 (B♭ in G, not A♯) - e.g. B♭ = the ♭7 of C.
  const tonic = (key.minor ? MINOR_TONICS : MAJOR_TONICS)[mod12(key.pc)];
  const interval = mod12(pc - key.pc);
  const letterStep = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6][interval];
  const letterIdx = (LETTERS.indexOf(tonic[0]) + letterStep) % 7;
  const diff = mod12(pc - LETTER_PCS[letterIdx]);
  if (diff === 0 || diff === 1 || diff === 11) {
    const name = LETTERS[letterIdx] + (diff === 1 ? "♯" : diff === 11 ? "♭" : "");
    return FRIENDLY[name] || name;
  }
  const major = key.minor ? mod12(key.pc + 3) : key.pc;
  if (major === 0) return NEUTRAL_NAMES[pc];
  return [5, 10, 3, 8, 1].includes(major) ? FLAT_NAMES[pc] : SHARP_NAMES[pc];
}

function transposeChord(chord, shift) {
  return { ...chord, pc: mod12(chord.pc + shift), bass: chord.bass === null ? null : mod12(chord.bass + shift) };
}

function chordText(chord, key) {
  const suffix = chord.suffix.replace(/#/g, "♯").replace(/(\d)b/g, "$1♭");
  return spellPc(chord.pc, key) + suffix + (chord.bass === null ? "" : "/" + spellPc(chord.bass, key));
}

const sheetEls = {
  root: document.getElementById("sheet"),
  back: document.getElementById("sheet-back"),
  title: document.getElementById("sheet-title"),
  sub: document.getElementById("sheet-sub"),
  key: document.getElementById("sheet-key"),
  body: document.getElementById("sheet-body"),
  foot: document.getElementById("sheet-foot"),
  edit: document.getElementById("sheet-edit"),
  editor: document.getElementById("sheet-editor"),
  text: document.getElementById("sheet-text"),
  written: document.getElementById("sheet-written"),
  cancel: document.getElementById("sheet-cancel"),
};
const sheetUI = { song: null, set: null, index: 0, editing: false, writtenTouched: false };

function chordBadge(chord, key, plan) {
  const span = document.createElement("span");
  const deg = chordDegree(chord, key);
  span.className = "sc quality-" + chord.quality + (deg ? "" : " outside");
  span.textContent = chordText(chord, key);
  const at = deg ? plan.indexOf(deg) : -1;
  if (at >= 0) {
    span.classList.add("planned");
    const n = document.createElement("sup");
    n.textContent = at + 1;
    span.appendChild(n);
  }
  if (!deg) span.title = "Not in " + keyName(key);
  return span;
}

/**
 * Builds a song's chord sheet (in the song's current key) into `container`.
 * Lines are grouped into blocks - a stanza, or a [Section] label with the
 * stanza under it - so the wide multi-column layout and printing never split
 * one. `interactive` makes chords tappable (edit in place).
 */
function buildSheet(container, song, interactive) {
  const key = song.key;
  const shift = mod12(key.pc - song.sheet.key.pc);
  const plan = songPlan(song);
  let block = null;
  let afterLabel = false;
  const newBlock = () => {
    block = document.createElement("div");
    block.className = "sheet-block";
    container.appendChild(block);
  };
  for (const line of parseSheet(song.sheet.text)) {
    const div = document.createElement("div");
    if (line.type === "blank") {
      div.className = "sheet-blank";
      if (block) block.appendChild(div);
      if (!afterLabel) block = null; // the next stanza starts a new block (a label keeps its stanza)
      continue;
    }
    if (line.type === "label") {
      newBlock();
      div.className = "sheet-label";
      div.textContent = line.text;
      block.appendChild(div);
      afterLabel = true;
      continue;
    }
    if (!block) newBlock();
    afterLabel = false;
    div.className = "sheet-line" + (line.type === "chords" ? " chords-only" : "") + (line.segs.some((s) => s.chord) ? " has-chords" : "");
    for (const seg of line.segs) {
      if (!seg.chord) {
        div.appendChild(document.createTextNode(seg.text));
        continue;
      }
      // The chord sits above the first word after it; the rest of the
      // text flows (and wraps) normally.
      const m = /^(\S*)([\s\S]*)$/.exec(seg.text);
      const anchor = document.createElement("span");
      anchor.className = "sheet-seg";
      const shown = transposeChord(seg.chord, shift);
      const badge = chordBadge(shown, key, plan);
      if (interactive) {
        badge.setAttribute("role", "button");
        badge.tabIndex = 0;
        badge.addEventListener("click", () => openChordEdit(seg.src, shown));
      }
      anchor.appendChild(badge);
      const word = document.createElement("span");
      word.className = "sheet-word";
      word.textContent = m[1] || " ";
      anchor.appendChild(word);
      div.appendChild(anchor);
      if (m[2]) div.appendChild(document.createTextNode(m[2]));
    }
    block.appendChild(div);
  }
}

function renderSheetBody() {
  const song = sheetUI.song;
  const shift = mod12(song.key.pc - song.sheet.key.pc);
  sheetEls.sub.textContent =
    (shift ? "Written in " + keyName(song.sheet.key).replace(" major", "").replace(" minor", "m") + " · " : "") + sheetUI.set.name + " · #" + (sheetUI.index + 1);
  sheetEls.body.innerHTML = "";
  buildSheet(sheetEls.body, song, true);
  applySheetFit();
}

function renderSheetKey() {
  const song = sheetUI.song;
  sheetEls.key.innerHTML = "";
  const select = document.createElement("select");
  select.className = "key-select";
  select.setAttribute("aria-label", "Key for " + song.title);
  fillKeySelect(select, song.key);
  const setKey = (key) => {
    song.key = key;
    setsUI.lastKey = key;
    saveSets();
    select.value = key.pc + ":" + (key.minor ? 1 : 0);
    if (!sheetUI.editing) renderSheetBody();
  };
  select.addEventListener("change", () => setKey(readKeySelect(select)));
  sheetEls.key.append(
    iconButton("", "Key down a semitone", "−", () => setKey({ pc: mod12(song.key.pc - 1), minor: song.key.minor })),
    select,
    iconButton("", "Key up a semitone", "+", () => setKey({ pc: mod12(song.key.pc + 1), minor: song.key.minor })),
  );
}

function showSheetMode(editing) {
  closeChordEdit();
  sheetUI.editing = editing;
  sheetEls.editor.hidden = !editing;
  sheetEls.body.hidden = editing;
  sheetEls.foot.hidden = editing;
  sheetEls.key.hidden = editing;
  if (editing) {
    const sheet = sheetUI.song.sheet;
    sheetEls.text.value = sheet ? sheet.text : "";
    sheetUI.writtenTouched = !!sheet;
    fillKeySelect(sheetEls.written, sheet ? sheet.key : sheetUI.song.key);
  } else {
    renderSheetBody();
  }
}

function openSheet(song, set, index, opts = {}) {
  sheetUI.song = song;
  sheetUI.set = set;
  sheetUI.index = index;
  sheetEls.title.textContent = song.title;
  sheetEls.sub.textContent = set.name + " · #" + (index + 1);
  renderSheetKey();
  document.getElementById("sheet-tempo").replaceChildren(tempoControl(song));
  sheetEls.root.hidden = false;
  sheetEls.body.scrollTop = 0;
  sheetEls.body.scrollLeft = 0;
  showSheetMode(typeof opts.text === "string" || !(song.sheet && song.sheet.text && song.sheet.text.trim()));
  if (typeof opts.text === "string") {
    // Shared in: prefill, and let "written in" follow the shared chords.
    sheetEls.text.value = opts.text;
    sheetUI.writtenTouched = false;
    fillKeySelect(sheetEls.written, guessKey(sheetChords(opts.text), song.key));
    sheetEls.text.scrollTop = 0;
  }
  // So the phone's back button closes the sheet instead of leaving the app.
  try {
    if (opts.replace) history.replaceState({ sheet: true }, "");
    else history.pushState({ sheet: true }, "");
  } catch (e) {
    /* ignore */
  }
}

function closeSheet(fromHistory) {
  if (sheetEls.root.hidden) return;
  closeChordEdit();
  sheetEls.root.hidden = true;
  sheetUI.song = null;
  if (!fromHistory && history.state && history.state.sheet) history.back();
  renderSets(); // key may have changed; sheet icon may have appeared
}

sheetEls.back.addEventListener("click", () => closeSheet(false));
window.addEventListener("popstate", () => closeSheet(true));
sheetEls.edit.addEventListener("click", () => showSheetMode(true));
sheetEls.cancel.addEventListener("click", () => {
  if (sheetUI.song.sheet && sheetUI.song.sheet.text.trim()) showSheetMode(false);
  else closeSheet(false);
});
sheetEls.written.addEventListener("change", () => (sheetUI.writtenTouched = true));
// Until you pick it yourself, "written in" follows the chords you paste.
sheetEls.text.addEventListener("input", () => {
  if (sheetUI.writtenTouched) return;
  fillKeySelect(sheetEls.written, guessKey(sheetChords(sheetEls.text.value), sheetUI.song.key));
});
sheetEls.editor.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = sheetEls.text.value.replace(/\s+$/, "");
  const song = sheetUI.song;
  if (!text.trim()) {
    delete song.sheet;
    saveSets();
    closeSheet(false);
    return;
  }
  song.sheet = { text, key: readKeySelect(sheetEls.written), fit: !!(song.sheet && song.sheet.fit) };
  saveSets();
  showSheetMode(false);
});

// ---------- Find chords + Share -> Tonic ----------

/** Opens a page in the phone's browser (Android) or a new tab (desktop). */
function openExternal(url) {
  if (window.AndroidAudio && typeof window.AndroidAudio.openUrl === "function") window.AndroidAudio.openUrl(url);
  else window.open(url, "_blank", "noopener");
}

document.getElementById("sheet-find").addEventListener("click", () => {
  if (!sheetUI.song) return;
  openExternal("https://www.google.com/search?q=" + encodeURIComponent(sheetUI.song.title + " chords"));
});

const shareEls = {
  root: document.getElementById("share-pick"),
  back: document.getElementById("share-back"),
  sub: document.getElementById("share-sub"),
  preview: document.getElementById("share-preview"),
  program: document.getElementById("share-program"),
  list: document.getElementById("share-list"),
  form: document.getElementById("share-new"),
  title: document.getElementById("share-new-title"),
};
let sharedText = "";

const URL_LINE = /^\s*https?:\/\/\S+\s*$/i;

/**
 * Browsers share a selection as `"the text"` plus a link to it on the next
 * line - keep just the text.
 */
function cleanShared(raw) {
  let lines = raw.replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && (URL_LINE.test(lines[lines.length - 1]) || !lines[lines.length - 1].trim())) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  let text = lines.join("\n");
  const q = /^\s*["“]([\s\S]*)["”]\s*$/.exec(text);
  if (q) text = q[1];
  return text;
}

function receiveShare(raw) {
  if (!raw) return;
  const text = cleanShared(raw);
  switchView("sets");
  if (!text.trim()) {
    setStatus("sets", "That was just a link — select the chords and lyrics on the page, then share the selection", true);
    return;
  }
  sharedText = text;
  openSharePicker();
}

function renderSharePicker() {
  const prog = activeProgram();
  shareEls.program.innerHTML = "";
  for (const p of [...progData.programs].sort((a, b) => b.createdAt - a.createdAt)) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name || "Untitled program";
    shareEls.program.appendChild(opt);
  }
  shareEls.program.value = prog.id;

  const chords = sheetChords(sharedText);
  shareEls.sub.textContent = chords.length
    ? plural(chords.length, "chord") + " · looks like " + keyName(guessKey(chords, setsUI.lastKey))
    : "No chords found — you can still save it";

  shareEls.list.innerHTML = "";
  for (const set of prog.sets) {
    if (!set.songs.length) continue;
    const head = document.createElement("p");
    head.className = "share-set";
    head.textContent = set.name;
    shareEls.list.appendChild(head);
    set.songs.forEach((song, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "share-song";
      const t = document.createElement("span");
      t.className = "share-song-title";
      t.textContent = i + 1 + ". " + song.title;
      const meta = document.createElement("span");
      meta.className = "share-song-meta";
      const has = song.sheet && song.sheet.text && song.sheet.text.trim();
      meta.textContent = keyName(song.key).replace(" major", "").replace(" minor", "m") + (has ? " · replaces its sheet" : "");
      b.append(t, meta);
      b.addEventListener("click", () => useSharedFor(song, set, i));
      shareEls.list.appendChild(b);
    });
  }
  if (!shareEls.list.children.length) {
    const p = document.createElement("p");
    p.className = "program-empty";
    p.textContent = "No songs in this program yet — add one below";
    shareEls.list.appendChild(p);
  }
}

function openSharePicker() {
  closeSheet(true);
  shareEls.preview.textContent = sharedText.split("\n").slice(0, 6).join("\n");
  shareEls.title.value = "";
  renderSharePicker();
  shareEls.root.hidden = false;
  shareEls.list.scrollTop = 0;
  try {
    history.pushState({ share: true }, "");
  } catch (e) {
    /* ignore */
  }
}

function closeSharePicker(fromHistory) {
  if (shareEls.root.hidden) return;
  shareEls.root.hidden = true;
  if (!fromHistory && history.state && history.state.share) history.back();
}

/** Opens the song's sheet editor with the shared text in it (Save to keep). */
function useSharedFor(song, set, index) {
  shareEls.root.hidden = true;
  const text = sharedText;
  sharedText = "";
  openSheet(song, set, index, { text, replace: true });
}

shareEls.program.addEventListener("change", () => {
  progData.activeId = shareEls.program.value;
  saveSets();
  renderSharePicker();
  renderSets();
});
shareEls.back.addEventListener("click", () => closeSharePicker(false));
shareEls.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = shareEls.title.value.trim();
  if (!title) {
    shareEls.title.focus();
    return;
  }
  const prog = activeProgram();
  const set = prog.sets[prog.sets.length - 1];
  // A new song starts in the key its chords are written in.
  const key = guessKey(sheetChords(sharedText), setsUI.lastKey);
  const song = { id: newId(), title, key };
  set.songs.push(song);
  saveSets();
  renderSets();
  useSharedFor(song, set, set.songs.length - 1);
});
window.addEventListener("popstate", () => closeSharePicker(true));

window.__onShare = () => {
  if (window.AndroidAudio && typeof window.AndroidAudio.takeSharedText === "function") receiveShare(window.AndroidAudio.takeSharedText());
};
window.__onShare(); // shared while the app was closed

// ---------- Change a chord by tapping it on the sheet ----------

const chordEditEls = {
  root: document.getElementById("chord-edit"),
  title: document.getElementById("chord-edit-title"),
  close: document.getElementById("chord-edit-close"),
  chips: document.getElementById("chord-edit-chips"),
  form: document.getElementById("chord-edit-form"),
  input: document.getElementById("chord-edit-input"),
  remove: document.getElementById("chord-edit-remove"),
};
let chordEditSrc = null;

function normalizeSheetText(text) {
  return text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
}

/**
 * Writes a chord back into the sheet text at `src` (its place in the text).
 * `chord` is in the key shown on screen; the text keeps its written-in key,
 * so it's moved back before being written. null removes the chord.
 */
function writeChord(src, chord) {
  const song = sheetUI.song;
  const sheet = song.sheet;
  const lines = normalizeSheetText(sheet.text).split("\n");
  let line = lines[src.line];
  if (line === undefined) return;
  const token = chord ? chordText(transposeChord(chord, -mod12(song.key.pc - sheet.key.pc)), sheet.key) : "";
  if (src.inline) {
    line = line.slice(0, src.at) + (token ? "[" + token + "]" : "") + line.slice(src.at + src.len);
  } else {
    // Chord line above lyrics: keep the other chords in their columns.
    let end = src.at + src.len;
    let repl = token.padEnd(src.len);
    if (token.length > src.len) {
      let spaces = 0;
      while (line[end + spaces] === " ") spaces++;
      const atEnd = end + spaces >= line.length;
      const extra = token.length - src.len;
      end += atEnd ? Math.min(extra, spaces) : Math.min(extra, Math.max(0, spaces - 1));
      repl = token;
    }
    line = line.slice(0, src.at) + repl + line.slice(end);
  }
  if (!line.trim() && !src.inline) lines.splice(src.line, 1); // last chord on a chord line
  else lines[src.line] = line.replace(/\s+$/, "");
  sheet.text = lines.join("\n");
  saveSets();
  renderSheetBody();
}

function openChordEdit(src, shown) {
  if (!src) return;
  chordEditSrc = src;
  const key = sheetUI.song.key;
  chordEditEls.title.textContent = "Change " + chordText(shown, key);
  chordEditEls.chips.innerHTML = "";
  const scale = SCALES[key.minor ? "minor" : "major"];
  for (const c of keyChords(key)) {
    const chord = {
      pc: mod12(key.pc + scale.steps[c.degree - 1]),
      quality: c.quality,
      suffix: c.quality === "minor" ? "m" : c.quality === "diminished" ? "dim" : "",
      bass: null,
    };
    const chip = chordChip(c, "button");
    chip.type = "button";
    const current = chord.pc === shown.pc && chord.quality === shown.quality;
    chip.classList.toggle("picked", current);
    chip.addEventListener("click", () => {
      closeChordEdit();
      writeChord(src, chord);
    });
    const li = document.createElement("li");
    li.className = "chip-wrap";
    li.appendChild(chip);
    chordEditEls.chips.appendChild(li);
  }
  chordEditEls.input.value = "";
  chordEditEls.input.placeholder = "Other chord, e.g. " + chordText(shown, key) + "7 or " + spellPc(key.pc, key) + "sus4";
  chordEditEls.input.classList.remove("invalid");
  chordEditEls.root.hidden = false;
}

function closeChordEdit() {
  chordEditEls.root.hidden = true;
  chordEditSrc = null;
}

chordEditEls.close.addEventListener("click", closeChordEdit);
chordEditEls.root.addEventListener("click", (e) => {
  if (e.target === chordEditEls.root) closeChordEdit(); // tap outside the panel
});
chordEditEls.remove.addEventListener("click", () => {
  const src = chordEditSrc;
  closeChordEdit();
  writeChord(src, null);
});
chordEditEls.input.addEventListener("input", () => chordEditEls.input.classList.remove("invalid"));
chordEditEls.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const chord = parseChord(chordEditEls.input.value.trim());
  if (!chord) {
    chordEditEls.input.classList.add("invalid");
    return;
  }
  const src = chordEditSrc;
  closeChordEdit();
  writeChord(src, chord);
});

// ---------- Less scrolling: tap to turn pages, fit to screen ----------

const sheetPageEl = document.getElementById("sheet-page");
const sheetFitBtn = document.getElementById("sheet-fit");
const SHEET_FONT_MIN = 12; // never shrink below this - it has to stay readable on a stand
const SHEET_FONT_GROW = 1.5; // wide screens: Fit may also enlarge a short song, up to this x the normal size
// Wide screens (desktop, tablet landscape) lay the sheet out in columns
// that flow left to right, like a songbook; pages turn sideways. Phones
// (even in landscape - too short) keep the single scrolling column.
const WIDE_SHEET = window.matchMedia("(min-width: 900px) and (min-height: 500px)");

function sheetWide() {
  return WIDE_SHEET.matches;
}

/** Lines kept from the previous screen when turning a page, so you don't lose your place. */
function sheetOverlap() {
  return Math.round(parseFloat(getComputedStyle(sheetEls.body).fontSize) * 1.45 * 2);
}

/** Wide layout: one column's width including its gap, and how many are on screen. */
function sheetColumns() {
  const b = sheetEls.body;
  const cs = getComputedStyle(b);
  const gap = parseFloat(cs.columnGap) || 0;
  const inner = b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const first = b.querySelector(".sheet-block");
  const col = (first ? first.getBoundingClientRect().width : inner) + gap;
  return { col, cols: Math.max(1, Math.round((inner + gap) / col)) };
}

function sheetOverflows() {
  const b = sheetEls.body;
  return sheetWide() ? b.scrollWidth > b.clientWidth + 2 : b.scrollHeight > b.clientHeight + 2;
}

/** How far one page turn moves: a screen less two lines, or (wide) all but the last column. */
function sheetStep() {
  if (!sheetWide()) return Math.max(1, sheetEls.body.clientHeight - sheetOverlap());
  const { col, cols } = sheetColumns();
  return col * Math.max(1, cols - 1);
}

function updateSheetPage() {
  const b = sheetEls.body;
  const wide = sheetWide();
  const pos = wide ? b.scrollLeft : b.scrollTop;
  const view = wide ? b.clientWidth : b.clientHeight;
  const total = wide ? b.scrollWidth : b.scrollHeight;
  const step = sheetStep();
  const pages = total <= view + 2 ? 1 : 1 + Math.ceil((total - view - 2) / step);
  const page = pos + view >= total - 2 ? pages : 1 + Math.round(pos / step);
  sheetPageEl.textContent = pages > 1 ? page + " / " + pages : "";
}

/**
 * Sizes the text so the whole sheet fits without turning: shrinks it (down
 * to SHEET_FONT_MIN), and on wide screens also grows a short song to fill
 * the screen.
 */
function applySheetFit() {
  const song = sheetUI.song;
  const b = sheetEls.body;
  const fit = !!(song && song.sheet && song.sheet.fit);
  sheetFitBtn.setAttribute("aria-pressed", fit ? "true" : "false");
  sheetFitBtn.classList.toggle("on", fit);
  b.style.fontSize = "";
  if (fit && b.clientHeight) {
    const base = parseFloat(getComputedStyle(b).fontSize);
    const max = sheetWide() ? base * SHEET_FONT_GROW : base;
    b.style.fontSize = max + "px";
    if (sheetOverflows()) {
      let lo = SHEET_FONT_MIN;
      let hi = max;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) / 2;
        b.style.fontSize = mid + "px";
        if (sheetOverflows()) hi = mid;
        else lo = mid;
      }
      b.style.fontSize = lo + "px";
    }
  }
  if (sheetWide()) {
    // Keep the view on a column boundary after the layout changed.
    const { col } = sheetColumns();
    b.scrollLeft = Math.round(b.scrollLeft / col) * col;
  }
  updateSheetPage();
}

function turnSheetPage(dir) {
  const b = sheetEls.body;
  if (!sheetOverflows()) return;
  if (sheetWide()) {
    const { col } = sheetColumns();
    const target = Math.round((b.scrollLeft + dir * sheetStep()) / col) * col;
    b.scrollTo({ left: Math.max(0, Math.min(target, b.scrollWidth - b.clientWidth)), behavior: "smooth" });
  } else {
    b.scrollBy({ top: dir * sheetStep(), behavior: "smooth" });
  }
  // A brief glow on the edge you're moving toward, so the tap visibly registered.
  sheetEls.root.classList.remove("turn-next", "turn-prev");
  void sheetEls.root.offsetWidth;
  sheetEls.root.classList.add(dir > 0 ? "turn-next" : "turn-prev");
}

sheetEls.body.addEventListener("click", (e) => {
  if (e.target.closest(".sc")) return; // tapping a chord edits it
  const r = sheetEls.body.getBoundingClientRect();
  if (sheetWide()) turnSheetPage(e.clientX > r.left + r.width / 2 ? 1 : -1);
  else turnSheetPage(e.clientY > r.top + r.height / 2 ? 1 : -1);
});
sheetEls.body.addEventListener("scroll", () => requestAnimationFrame(updateSheetPage), { passive: true });
sheetEls.root.addEventListener("animationend", () => sheetEls.root.classList.remove("turn-next", "turn-prev"));

// Wide layout scrolls sideways: a mouse wheel turns the page instead.
let wheelTurnAt = 0;
sheetEls.body.addEventListener(
  "wheel",
  (e) => {
    if (!sheetWide() || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelTurnAt < 400) return;
    wheelTurnAt = now;
    turnSheetPage(e.deltaY > 0 ? 1 : -1);
  },
  { passive: false },
);

// Bluetooth page-turner pedals act as keyboards (PageDown / arrows / space).
document.addEventListener("keydown", (e) => {
  if (sheetEls.root.hidden || sheetUI.editing || !chordEditEls.root.hidden) return;
  if (e.target.closest && e.target.closest("input, textarea, select, button")) return;
  const next = ["PageDown", "ArrowDown", "ArrowRight", " "];
  const prev = ["PageUp", "ArrowUp", "ArrowLeft"];
  if (next.includes(e.key)) turnSheetPage(1);
  else if (prev.includes(e.key)) turnSheetPage(-1);
  else return;
  e.preventDefault();
});

sheetFitBtn.addEventListener("click", () => {
  const sheet = sheetUI.song && sheetUI.song.sheet;
  if (!sheet) return;
  sheet.fit = !sheet.fit;
  saveSets();
  applySheetFit();
});
window.addEventListener("resize", () => {
  if (!sheetEls.root.hidden && !sheetUI.editing) applySheetFit();
});

// ---------- Export: set list / songbook PDF, backup file, import ----------

const exportEls = {
  root: document.getElementById("export"),
  back: document.getElementById("export-back"),
  sub: document.getElementById("export-sub"),
  oneDesc: document.getElementById("export-backup-one-desc"),
  allDesc: document.getElementById("export-backup-all-desc"),
  input: document.getElementById("import-input"),
  preview: document.getElementById("import-preview"),
  status: document.getElementById("export-status"),
};
const printDoc = document.getElementById("print-doc");
const BACKUP_KIND = "tonic-backup";

function songCount(prog) {
  return prog.sets.reduce((n, s) => n + s.songs.length, 0);
}

function hasSheet(song) {
  return !!(song.sheet && song.sheet.text && song.sheet.text.trim());
}

function exportStatus(text, isError) {
  exportEls.status.textContent = text || "";
  exportEls.status.classList.toggle("error", !!isError);
}

function openExport() {
  closeProgramMenu();
  const prog = activeProgram();
  const all = progData.programs;
  exportEls.sub.textContent = prog.name || "Untitled program";
  exportEls.oneDesc.textContent =
    "“" + (prog.name || "Untitled program") + "” (" + plural(songCount(prog), "song") + ") as a file you can import on another device.";
  exportEls.allDesc.textContent =
    "Everything on this device: " + plural(all.length, "program") + ", " + plural(all.reduce((n, p) => n + songCount(p), 0), "song") + ".";
  exportEls.preview.hidden = true;
  exportStatus("");
  exportEls.root.hidden = false;
  // So the phone's back button closes this instead of leaving the app.
  try {
    history.pushState({ exportOpen: true }, "");
  } catch (e) {
    /* ignore */
  }
}

function closeExport(fromHistory) {
  if (exportEls.root.hidden) return;
  exportEls.root.hidden = true;
  if (!fromHistory && history.state && history.state.exportOpen) history.back();
}

document.getElementById("program-export").addEventListener("click", openExport);
exportEls.back.addEventListener("click", () => closeExport(false));
window.addEventListener("popstate", () => closeExport(true));

function fileSafe(name) {
  return (name || "Untitled").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled";
}

function todayStamp() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

/** Saves a text file: the share sheet on Android, a download on desktop. */
function saveTextFile(name, mime, text) {
  if (window.AndroidAudio && typeof window.AndroidAudio.saveFile === "function") {
    window.AndroidAudio.saveFile(name, mime, text);
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportBackup(programs, name) {
  const data = { kind: BACKUP_KIND, version: 1, exportedAt: Date.now(), programs };
  saveTextFile(name, "application/json", JSON.stringify(data, null, 2));
  exportStatus("Saved " + name);
}

document.getElementById("export-backup-one").addEventListener("click", () => {
  const prog = activeProgram();
  exportBackup([prog], "Tonic - " + fileSafe(prog.name) + " - " + todayStamp() + ".json");
});
document.getElementById("export-backup-all").addEventListener("click", () => {
  exportBackup(progData.programs, "Tonic backup - " + todayStamp() + ".json");
});

// --- Import ---

function validKey(k) {
  return k && Number.isInteger(k.pc) && k.pc >= 0 && k.pc < 12 ? { pc: k.pc, minor: !!k.minor } : null;
}

/** Checks and tidies programs read from a backup file; null if it isn't one. */
function cleanImported(data) {
  if (!data || data.kind !== BACKUP_KIND || !Array.isArray(data.programs)) return null;
  const programs = [];
  for (const p of data.programs) {
    if (!p || typeof p.id !== "string" || !Array.isArray(p.sets)) continue;
    const sets = [];
    for (const s of p.sets) {
      if (!s || !Array.isArray(s.songs)) continue;
      const songs = [];
      for (const song of s.songs) {
        const key = song && validKey(song.key);
        if (!key || typeof song.title !== "string") continue;
        const clean = { ...song, id: typeof song.id === "string" ? song.id : newId(), key };
        delete clean.tempo;
        if (song.tempo && Number.isFinite(song.tempo.bpm)) clean.tempo = { bpm: clampBpm(song.tempo.bpm), sig: TEMPO_SIGS.includes(song.tempo.sig) ? song.tempo.sig : "4/4" };
        if (Array.isArray(song.plan)) clean.plan = song.plan.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
        delete clean.intro;
        if (typeof song.intro === "string" && song.intro.trim()) clean.intro = song.intro.trim().slice(0, 120);
        delete clean.sheet;
        if (song.sheet) {
          const sk = validKey(song.sheet.key);
          if (typeof song.sheet.text === "string" && sk) clean.sheet = { text: song.sheet.text, key: sk, fit: !!song.sheet.fit };
        }
        songs.push(clean);
      }
      sets.push({ id: typeof s.id === "string" ? s.id : newId(), name: typeof s.name === "string" ? s.name : "Set " + (sets.length + 1), songs });
    }
    if (!sets.length) sets.push(newSet(1));
    programs.push({
      id: p.id,
      name: typeof p.name === "string" ? p.name : "Imported program",
      createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
      sets,
    });
  }
  return programs.length ? programs : null;
}

function showImportPreview(programs, fileName) {
  const box = exportEls.preview;
  box.innerHTML = "";
  const from = el("p", "import-item-meta", "From " + fileName + ":");
  from.style.margin = "0 0 10px";
  const list = el("ul");
  for (const p of programs) {
    const existing = progData.programs.find((q) => q.id === p.id);
    const li = el("li");
    li.append(
      el("span", "import-item-name", p.name || "Untitled program"),
      el(
        "span",
        "import-item-meta" + (existing ? " replace" : ""),
        plural(p.sets.length, "set") + " · " + plural(songCount(p), "song") +
          (existing ? " · replaces the copy on this device (" + plural(songCount(existing), "song") + ")" : " · new"),
      ),
    );
    list.appendChild(li);
  }
  const actions = el("div", "import-actions");
  const cancel = el("button", "pill-btn", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => {
    box.hidden = true;
    exportStatus("");
  });
  const go = el("button", "pill-btn primary", programs.length === 1 ? "Import" : "Import " + programs.length);
  go.type = "button";
  go.addEventListener("click", () => {
    let added = 0;
    let replaced = 0;
    for (const p of programs) {
      const i = progData.programs.findIndex((q) => q.id === p.id);
      if (i >= 0) {
        progData.programs[i] = p;
        replaced++;
      } else {
        progData.programs.push(p);
        added++;
      }
    }
    progData.activeId = programs[0].id;
    saveSets();
    renderSets();
    box.hidden = true;
    exportEls.sub.textContent = activeProgram().name || "Untitled program";
    exportStatus("Imported: " + [added && added + " new", replaced && replaced + " replaced"].filter(Boolean).join(", ") + ".");
  });
  actions.append(cancel, go);
  box.append(from, list, actions);
  box.hidden = false;
}

document.getElementById("export-import").addEventListener("click", () => {
  exportEls.input.value = "";
  exportEls.input.click();
});
exportEls.input.addEventListener("change", async () => {
  const file = exportEls.input.files && exportEls.input.files[0];
  if (!file) return;
  let programs = null;
  try {
    programs = cleanImported(JSON.parse(await file.text()));
  } catch (e) {
    programs = null;
  }
  if (!programs) {
    exportEls.preview.hidden = true;
    exportStatus("“" + file.name + "” isn’t a Tonic backup file.", true);
    return;
  }
  exportStatus("");
  showImportPreview(programs, file.name);
});

// --- Set list / songbook, printed to PDF ---

/** The chords to list for a song: its planned chords, or else the chords its sheet uses. */
function songChordList(song) {
  const plan = songPlan(song);
  if (plan.length) {
    const chords = keyChords(song.key);
    return plan.map((d) => chords[d - 1].label);
  }
  if (!hasSheet(song)) return [];
  const shift = mod12(song.key.pc - song.sheet.key.pc);
  const seen = [];
  for (const c of sheetChords(song.sheet.text)) {
    const name = chordText(transposeChord(c, shift), song.key);
    if (!seen.includes(name)) seen.push(name);
  }
  return seen.slice(0, 10);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function buildSetList(prog, into) {
  const head = el("header", "pd-head");
  head.append(
    el("h1", "", prog.name || "Untitled program"),
    el("p", "", plural(prog.sets.length, "set") + " · " + plural(songCount(prog), "song") + " · " + formatDate(Date.now())),
  );
  into.appendChild(head);
  for (const set of prog.sets) {
    if (!set.songs.length) continue;
    const sec = el("section", "pd-set");
    const h = el("h2", "", set.name);
    h.appendChild(el("span", "", plural(set.songs.length, "song")));
    const ol = el("ol", "pd-songs");
    set.songs.forEach((song, i) => {
      const li = el("li");
      li.append(el("span", "pd-n", String(i + 1)), el("span", "pd-title", song.title), el("span", "pd-key", keyName(song.key)));
      const tempo = songTempo(song);
      if (tempo) li.appendChild(el("span", "pd-tempo", tempo.bpm + " BPM · " + tempo.sig));
      if (song.intro) li.appendChild(el("span", "pd-intro", "Starts: " + song.intro));
      const chords = songChordList(song);
      if (chords.length) li.appendChild(el("span", "pd-chords", chords.join("  ·  ")));
      ol.appendChild(li);
    });
    sec.append(h, ol);
    into.appendChild(sec);
  }
}

function buildSongbook(prog, into) {
  buildSetList(prog, into);
  for (const set of prog.sets) {
    set.songs.forEach((song, i) => {
      if (!hasSheet(song)) return;
      const art = el("article", "pd-song");
      const head = el("header", "pd-song-head");
      const meta = el("div", "pd-song-meta");
      const tempo = songTempo(song);
      meta.append(el("b", "", keyName(song.key)), document.createTextNode((tempo ? " · " + tempo.bpm + " BPM " + tempo.sig : "") + " · " + set.name + " · #" + (i + 1)));
      head.append(el("h2", "", song.title), meta);
      if (song.intro) head.appendChild(el("div", "pd-song-meta", "Starts: " + song.intro));
      const body = el("div", "pd-sheet");
      buildSheet(body, song, false);
      art.append(head, body);
      into.appendChild(art);
    });
  }
}

/** Prints #print-doc: Android's print dialog (Save as PDF), or the browser's. */
function printDocument(title) {
  if (window.AndroidAudio && typeof window.AndroidAudio.printPage === "function") {
    window.AndroidAudio.printPage(title);
    return;
  }
  const old = document.title;
  document.title = title; // the PDF's suggested file name
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = old;
  };
  window.addEventListener("afterprint", restore, { once: true });
  window.print();
  setTimeout(restore, 1500);
}

const SAVE_AS_PDF_HINT = "Pick “Save as PDF” as the printer to get a file.";

document.getElementById("export-setlist").addEventListener("click", () => {
  const prog = activeProgram();
  if (!songCount(prog)) return exportStatus("This program has no songs yet.", true);
  printDoc.innerHTML = "";
  buildSetList(prog, printDoc);
  printDocument(fileSafe(prog.name) + " - set list");
  exportStatus(SAVE_AS_PDF_HINT);
});
document.getElementById("export-songbook").addEventListener("click", () => {
  const prog = activeProgram();
  if (!songCount(prog)) return exportStatus("This program has no songs yet.", true);
  printDoc.innerHTML = "";
  buildSongbook(prog, printDoc);
  printDocument(fileSafe(prog.name) + " - songbook");
  const missing = prog.sets.reduce((n, s) => n + s.songs.filter((x) => !hasSheet(x)).length, 0);
  exportStatus(SAVE_AS_PDF_HINT + (missing ? " " + plural(missing, "song") + " without a chord sheet " + (missing === 1 ? "is" : "are") + " in the set list only." : ""));
});

// ---------- Sync between devices (Firebase Realtime Database) ----------
//
// Every device keeps its own full copy in localStorage (so Tonic works
// offline); the cloud copy just keeps devices in step. The cloud holds one
// record per song and one per program (its name + sets + song order), each
// with the time it was last changed: the newer one wins, so edits to
// different songs never overwrite each other. Deletions leave a small
// "deleted" marker so they don't come back from another device.
//
//   /sync/<code>/songs/<songId> = { t, d: song, p: programId, s: setId } | { t, del: true }
//   /sync/<code>/progs/<progId> = { t, d: { name, createdAt, sets: [{ id, name, songs: [songId] }] } } | { t, del: true }
//
// Talks to Firebase over plain REST + a live EventSource stream (no SDK).
// The project's API key / database URL come from sync-config.json, which is
// kept out of git. Debug builds and the desktop version only, for now.

var SYNC = null; // set once sync-config.json has loaded (saveSets() may run before that)

const SYNC_STORAGE = "tonic.sync"; // { code, refreshToken }
const SYNC_META_STORAGE = "tonic.syncMeta"; // what this device last saved: { songs: { id: { h, t, p, s } | { t, del } }, progs: ... }
const SYNC_CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i

const syncEls = {
  box: document.getElementById("sync-box"),
  head: document.getElementById("sync-h"),
  ind: document.getElementById("sync-ind"),
};

function syncAllowed() {
  const a = window.AndroidAudio;
  return !(a && typeof a.isDebugBuild === "function" && !a.isDebugBuild());
}

function syncRead(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch (e) {
    return fallback;
  }
}

function syncWrite(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* ignore */
  }
}

function newSyncCode() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => SYNC_CODE_CHARS[b % SYNC_CODE_CHARS.length]).join("");
  return chars.match(/.{4}/g).join("-");
}

/** Accepts a code typed with or without dashes/spaces, any case. */
function normalizeSyncCode(raw) {
  const chars = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (chars.length !== 24) return null;
  return chars.match(/.{4}/g).join("-");
}

// --- What counts as a change ---

function songHash(song) {
  // songPlan() adds an empty plan while rendering; that isn't an edit.
  const copy = { ...song };
  if (Array.isArray(copy.plan) && !copy.plan.length) delete copy.plan;
  return JSON.stringify(copy);
}

function progStruct(prog) {
  return { name: prog.name, createdAt: prog.createdAt, sets: prog.sets.map((s) => ({ id: s.id, name: s.name, songs: s.songs.map((x) => x.id) })) };
}

/** Called from saveSets(): stamps whatever changed since the last save, then pushes it. */
function syncAfterSave() {
  if (!SYNC || !SYNC.code) return;
  if (syncStamp()) syncSchedulePush();
}

function syncStamp() {
  const meta = SYNC.meta;
  const now = Date.now();
  const seenSongs = new Set();
  const seenProgs = new Set();
  let changed = false;
  for (const prog of progData.programs) {
    seenProgs.add(prog.id);
    const h = JSON.stringify(progStruct(prog));
    const m = meta.progs[prog.id];
    if (!m || m.del || m.h !== h) {
      meta.progs[prog.id] = { h, t: now };
      changed = true;
    }
    for (const set of prog.sets) {
      for (const song of set.songs) {
        seenSongs.add(song.id);
        const hs = songHash(song);
        const ms = meta.songs[song.id];
        if (!ms || ms.del || ms.h !== hs) {
          meta.songs[song.id] = { h: hs, t: now, p: prog.id, s: set.id };
          changed = true;
        } else {
          ms.p = prog.id; // where it lives now (only used to rescue it after a conflict)
          ms.s = set.id;
        }
      }
    }
  }
  for (const [id, m] of Object.entries(meta.progs)) {
    if (!seenProgs.has(id) && !m.del) {
      meta.progs[id] = { t: now, del: true };
      changed = true;
    }
  }
  for (const [id, m] of Object.entries(meta.songs)) {
    if (!seenSongs.has(id) && !m.del) {
      meta.songs[id] = { t: now, del: true };
      changed = true;
    }
  }
  if (changed) syncWrite(SYNC_META_STORAGE, meta);
  return changed;
}

// --- Firebase auth (anonymous) ---

async function syncToken(force) {
  const S = SYNC;
  if (!force && S.idToken && Date.now() < S.idTokenExp - 60000) return S.idToken;
  const key = encodeURIComponent(S.cfg.apiKey);
  let res = null;
  if (S.refreshToken) {
    const r = await fetch("https://securetoken.googleapis.com/v1/token?key=" + key, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(S.refreshToken),
    });
    if (r.ok) {
      const j = await r.json();
      res = { idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in };
    }
  }
  if (!res) {
    const r = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + key, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const msg = (j.error && j.error.message) || "HTTP " + r.status;
      throw new Error(/ADMIN_ONLY_OPERATION|OPERATION_NOT_ALLOWED/.test(msg) ? "Anonymous sign-in is off in Firebase (Authentication → Sign-in method)." : "Sign-in failed: " + msg);
    }
    res = await r.json();
  }
  S.idToken = res.idToken;
  S.idTokenExp = Date.now() + Number(res.expiresIn || 3600) * 1000;
  S.refreshToken = res.refreshToken;
  syncWrite(SYNC_STORAGE, { code: S.code, refreshToken: S.refreshToken });
  return S.idToken;
}

function syncUrl(token) {
  return SYNC.cfg.databaseURL.replace(/\/+$/, "") + "/sync/" + SYNC.code + ".json?auth=" + encodeURIComponent(token);
}

// --- Status ---

function syncSetStatus(status, text) {
  SYNC.status = status;
  SYNC.statusText = text || "";
  if (status === "synced") SYNC.syncedAt = Date.now();
  renderSyncIndicator();
  if (!exportEls.root.hidden) renderSyncBox();
}

function syncStatusLine() {
  const S = SYNC;
  if (S.status === "synced") return "Synced";
  if (S.status === "connecting") return "Connecting…";
  if (S.status === "saving") return "Saving…";
  if (S.status === "offline") return "Offline: changes are kept on this device and sync when it's back online";
  if (S.status === "error") return S.statusText || "Can't reach the sync service";
  return "";
}

/** The cloud next to the song count: always there when sync is available, so it's easy to find. */
function renderSyncIndicator() {
  syncEls.ind.hidden = !SYNC;
  if (!SYNC) return;
  const on = !!SYNC.code;
  syncEls.ind.className = "sync-ind " + (on ? SYNC.status : "off");
  syncEls.ind.title = on ? "Sync: " + syncStatusLine() : "Sync is off - tap to set it up";
  syncEls.ind.setAttribute("aria-label", syncEls.ind.title);
}

// --- Live connection ---

function syncDisconnect() {
  const S = SYNC;
  clearTimeout(S.retryTimer);
  clearTimeout(S.pushTimer);
  clearTimeout(S.mergeTimer);
  if (S.source) S.source.close();
  S.source = null;
  S.loaded = false;
}

function syncRetry() {
  const S = SYNC;
  if (S.source) S.source.close();
  S.source = null;
  S.loaded = false;
  clearTimeout(S.retryTimer);
  S.retryDelay = Math.min((S.retryDelay || 2500) * 2, 60000);
  S.retryTimer = setTimeout(syncConnect, S.retryDelay);
}

async function syncConnect() {
  const S = SYNC;
  if (!S || !S.code) return;
  syncDisconnect();
  syncSetStatus(navigator.onLine === false ? "offline" : "connecting");
  let token;
  try {
    token = await syncToken();
  } catch (e) {
    if (/Anonymous sign-in/.test(e.message)) syncSetStatus("error", e.message);
    else syncSetStatus(navigator.onLine === false ? "offline" : "error", e.message);
    syncRetry();
    return;
  }
  if (!SYNC.code) return; // turned off meanwhile
  S.cloud = { songs: {}, progs: {} };
  const es = new EventSource(syncUrl(token));
  S.source = es;
  const onData = (e, patch) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch (err) {
      return;
    }
    syncApplyEvent(msg.path, msg.data, patch);
    if (!S.loaded) {
      S.loaded = true;
      S.retryDelay = 0;
    }
    syncScheduleMerge();
  };
  es.addEventListener("put", (e) => onData(e, false));
  es.addEventListener("patch", (e) => onData(e, true));
  es.addEventListener("auth_revoked", () => {
    S.idToken = null; // expired after an hour: reconnect with a fresh one
    syncConnect();
  });
  es.addEventListener("cancel", () => {
    syncSetStatus("error", "The database refused access - check its Rules (step 4).");
    syncRetry();
  });
  es.onerror = () => {
    if (es !== S.source) return;
    syncSetStatus(navigator.onLine === false ? "offline" : "connecting");
    S.idToken = null;
    syncRetry();
  };
}

/** Mirrors one stream event into SYNC.cloud. */
function syncApplyEvent(path, data, patch) {
  const S = SYNC;
  const parts = String(path || "/").split("/").filter(Boolean);
  const setAt = (segs, value) => {
    if (!segs.length) {
      S.cloud = { songs: (value && value.songs) || {}, progs: (value && value.progs) || {} };
      return;
    }
    let node = S.cloud;
    for (let i = 0; i < segs.length - 1; i++) {
      if (!node[segs[i]] || typeof node[segs[i]] !== "object") node[segs[i]] = {};
      node = node[segs[i]];
    }
    const last = segs[segs.length - 1];
    if (value === null) delete node[last];
    else node[last] = value;
  };
  if (patch && data && typeof data === "object") {
    for (const [k, v] of Object.entries(data)) setAt(parts.concat(k.split("/").filter(Boolean)), v);
  } else {
    setAt(parts, data);
  }
}

// --- Merge (cloud -> this device) ---

function syncScheduleMerge() {
  clearTimeout(SYNC.mergeTimer);
  SYNC.mergeTimer = setTimeout(syncMerge, 250);
}

/** Don't swap the data out from under someone typing; try again shortly. */
function syncBusy() {
  const a = document.activeElement;
  return !!(a && a.matches && a.matches("input[type=text], input:not([type]), textarea") && a.closest(".sets, #sheet, #share-pick"));
}

function syncArr(v) {
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined);
  if (v && typeof v === "object") return Object.keys(v).sort((a, b) => a - b).map((k) => v[k]);
  return [];
}

function syncMerge() {
  const S = SYNC;
  if (!S || !S.code || !S.loaded) return;
  if (syncBusy()) {
    S.mergeTimer = setTimeout(syncMerge, 1500);
    return;
  }
  syncStamp(); // anything changed here but not yet stamped
  const meta = S.meta;
  const cloud = S.cloud;
  let adopted = false;

  // Where each song lives now (this device).
  const local = {};
  for (const prog of progData.programs) for (const set of prog.sets) for (const song of set.songs) local[song.id] = { song, p: prog.id, s: set.id };

  // Winning songs: the newer of this device's and the cloud's.
  const songs = {}; // id -> { song, p, s }
  for (const id of new Set([...Object.keys(meta.songs), ...Object.keys(cloud.songs)])) {
    const m = meta.songs[id];
    const c = cloud.songs[id];
    if (c && (!m || (c.t || 0) > (m.t || 0))) {
      adopted = true;
      if (c.del || !c.d || !c.d.key) {
        meta.songs[id] = { t: c.t, del: true };
        continue;
      }
      const song = { ...c.d, id };
      if (song.plan !== undefined) song.plan = syncArr(song.plan);
      songs[id] = { song, p: c.p, s: c.s };
      meta.songs[id] = { h: songHash(song), t: c.t, p: c.p, s: c.s };
    } else if (local[id]) {
      songs[id] = local[id];
    }
  }

  // Winning program structures.
  const structs = {}; // id -> struct
  for (const id of new Set([...Object.keys(meta.progs), ...Object.keys(cloud.progs)])) {
    const m = meta.progs[id];
    const c = cloud.progs[id];
    if (c && (!m || (c.t || 0) > (m.t || 0))) {
      adopted = true;
      if (c.del || !c.d) {
        meta.progs[id] = { t: c.t, del: true };
        continue;
      }
      structs[id] = { name: c.d.name, createdAt: c.d.createdAt, sets: syncArr(c.d.sets).map((s) => ({ id: s.id, name: s.name, songs: syncArr(s.songs) })), cloudT: c.t };
    } else {
      const prog = progData.programs.find((p) => p.id === id);
      if (prog) structs[id] = progStruct(prog);
    }
  }
  if (!adopted) {
    syncPush();
    return;
  }

  // Rebuild: programs in this device's order, new ones after (oldest first).
  const order = progData.programs.map((p) => p.id).filter((id) => structs[id]);
  const extra = Object.keys(structs).filter((id) => !order.includes(id)).sort((a, b) => (structs[a].createdAt || 0) - (structs[b].createdAt || 0));
  const used = new Set();
  const programs = [...order, ...extra].map((id) => {
    const st = structs[id];
    const prog = {
      id,
      name: st.name || "Untitled program",
      createdAt: st.createdAt || Date.now(),
      sets: st.sets.map((s) => ({
        id: s.id,
        name: s.name || "Set",
        songs: s.songs.filter((sid) => songs[sid] && !used.has(sid) && used.add(sid)).map((sid) => songs[sid].song),
      })),
    };
    if (!prog.sets.length) prog.sets.push(newSet(1));
    if (st.cloudT) meta.progs[id] = { h: JSON.stringify(progStruct(prog)), t: st.cloudT };
    return prog;
  });
  // A song whose program lost a conflict (e.g. added here while the other
  // device renamed the program) would vanish - put it back where it was.
  for (const [sid, w] of Object.entries(songs)) {
    if (used.has(sid)) continue;
    const prog = programs.find((p) => p.id === w.p);
    if (!prog) continue; // its program was deleted
    const set = prog.sets.find((s) => s.id === w.s) || prog.sets[prog.sets.length - 1];
    set.songs.push(w.song);
    used.add(sid);
  }
  if (!programs.length) programs.push(newProgram("My program"));
  progData.programs = programs;
  if (!programs.some((p) => p.id === progData.activeId)) progData.activeId = programs[0].id;
  try {
    localStorage.setItem(PROGRAMS_STORAGE, JSON.stringify(progData));
  } catch (e) {
    /* ignore */
  }
  syncWrite(SYNC_META_STORAGE, meta);
  syncStamp(); // e.g. a rescued song changed a program: that's ours to push
  syncRefreshUI();
  syncPush();
}

/** Points open screens at the freshly merged data. */
function syncRefreshUI() {
  if (!sheetEls.root.hidden && sheetUI.song) {
    let found = null;
    for (const prog of progData.programs) {
      for (const set of prog.sets) {
        const i = set.songs.findIndex((x) => x.id === sheetUI.song.id);
        if (i >= 0) found = { song: set.songs[i], set, index: i };
      }
    }
    if (!found) {
      closeSheet(false); // deleted on the other device
    } else {
      sheetUI.song = found.song;
      sheetUI.set = found.set;
      sheetUI.index = found.index;
      sheetEls.title.textContent = found.song.title;
      if (!sheetUI.editing && found.song.sheet) {
        renderSheetKey();
        renderSheetBody();
      }
    }
  }
  renderSets();
}

// --- Push (this device -> cloud) ---

function syncSchedulePush() {
  clearTimeout(SYNC.pushTimer);
  SYNC.pushTimer = setTimeout(syncPush, 600);
}

async function syncPush() {
  const S = SYNC;
  if (!S || !S.code || !S.loaded || S.pushing) return;
  const local = {};
  for (const prog of progData.programs) for (const set of prog.sets) for (const song of set.songs) local[song.id] = { song, p: prog.id, s: set.id };
  const updates = {};
  for (const [id, m] of Object.entries(S.meta.songs)) {
    const c = S.cloud.songs[id];
    if (c && (c.t || 0) >= m.t) continue;
    if (m.del) updates["songs/" + id] = { t: m.t, del: true };
    else if (local[id]) updates["songs/" + id] = { t: m.t, d: local[id].song, p: local[id].p, s: local[id].s };
  }
  for (const [id, m] of Object.entries(S.meta.progs)) {
    const c = S.cloud.progs[id];
    if (c && (c.t || 0) >= m.t) continue;
    const prog = progData.programs.find((p) => p.id === id);
    if (m.del) updates["progs/" + id] = { t: m.t, del: true };
    else if (prog) updates["progs/" + id] = { t: m.t, d: progStruct(prog) };
  }
  if (!Object.keys(updates).length) {
    if (S.status !== "synced") syncSetStatus("synced");
    return;
  }
  S.pushing = true;
  syncSetStatus("saving");
  try {
    let r = await fetch(syncUrl(await syncToken()), { method: "PATCH", body: JSON.stringify(updates) });
    if (r.status === 401) r = await fetch(syncUrl(await syncToken(true)), { method: "PATCH", body: JSON.stringify(updates) });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "The database refused access - check its Rules (step 4)." : "Saving failed (HTTP " + r.status + ")");
    syncApplyEvent("/", updates, true); // the stream will echo these too
    S.pushing = false;
    syncSetStatus("synced");
  } catch (e) {
    S.pushing = false;
    syncSetStatus(navigator.onLine === false ? "offline" : "error", e.message);
    // The next (re)connection merges and pushes whatever is still newer here.
    syncRetry();
  }
}

// --- Turning it on / off (Export & backup screen) ---

function syncStart(code, joining) {
  const S = SYNC;
  S.code = code;
  S.meta = { songs: {}, progs: {} };
  S.idToken = null;
  S.retryDelay = 0;
  // Joining from a device with nothing on it yet: don't send its empty
  // "My program" over to the other device.
  const untouched = progData.programs.length === 1 && !songCount(progData.programs[0]) && progData.programs[0].name === "My program";
  if (joining && untouched) {
    progData.programs = [];
    syncWrite(SYNC_META_STORAGE, S.meta);
  } else {
    syncStamp();
  }
  syncWrite(SYNC_STORAGE, { code, refreshToken: S.refreshToken || null });
  renderSyncBox();
  syncConnect();
}

function syncStop() {
  syncDisconnect();
  SYNC.code = null;
  SYNC.meta = { songs: {}, progs: {} };
  SYNC.status = "off";
  syncWrite(SYNC_STORAGE, null);
  syncWrite(SYNC_META_STORAGE, null);
  renderSyncIndicator();
  renderSyncBox();
}

function renderSyncBox() {
  const box = syncEls.box;
  const available = !!SYNC;
  syncEls.head.hidden = !available;
  box.hidden = !available;
  if (!available) return;
  box.innerHTML = "";
  const S = SYNC;
  if (!S.code) {
    box.append(
      el("p", "export-opt-desc", "Keep your programs the same on all your devices (phone, PC). Each device keeps its own copy, so Tonic still works offline."),
    );
    const on = el("button", "pill-btn primary", "Turn on sync");
    on.type = "button";
    on.addEventListener("click", () => syncStart(newSyncCode(), false));
    const form = el("form", "sync-join");
    const input = el("input", "song-add-title");
    input.type = "text";
    input.placeholder = "Or enter a code from another device";
    input.setAttribute("aria-label", "Sync code from another device");
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    const join = el("button", "pill-btn", "Join");
    join.type = "submit";
    form.append(input, join);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const code = normalizeSyncCode(input.value);
      if (!code) {
        input.classList.add("invalid");
        exportStatus("A sync code is 24 letters and numbers - copy it from the other device's Export & backup screen.", true);
        return;
      }
      exportStatus("");
      syncStart(code, true);
    });
    input.addEventListener("input", () => input.classList.remove("invalid"));
    const row = el("div", "sync-actions");
    row.append(on);
    box.append(row, form);
    return;
  }
  const status = el("p", "sync-status " + S.status);
  status.append(el("span", "sync-dot"), document.createTextNode(syncStatusLine()));
  const codeRow = el("div", "sync-code-row");
  const code = el("code", "sync-code", S.code);
  const copy = el("button", "pill-btn small", "Copy");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(S.code);
      copy.textContent = "Copied";
    } catch (e) {
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      copy.textContent = "Selected";
    }
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
  codeRow.append(code, copy);
  const hint = el("p", "export-opt-desc", "Your sync code. Enter it on your other device (tap the cloud next to the song count) to sync it. Keep it private: anyone with it can see and change your programs.");
  const off = el("button", "pill-btn danger" + (S.armOff ? " armed" : ""), S.armOff ? "Tap again to turn off" : "Turn off sync on this device");
  off.type = "button";
  off.addEventListener("click", () => {
    if (!S.armOff) {
      S.armOff = true;
      renderSyncBox();
      setTimeout(() => {
        S.armOff = false;
        if (!exportEls.root.hidden) renderSyncBox();
      }, 4000);
      return;
    }
    S.armOff = false;
    syncStop();
    exportStatus("Sync is off on this device. Your programs are still here.");
  });
  const row = el("div", "sync-actions");
  row.append(off);
  box.append(status, codeRow, hint, row);
}

syncEls.ind.addEventListener("click", openExport);
document.getElementById("program-export").addEventListener("click", renderSyncBox);
window.addEventListener("online", () => {
  if (SYNC && SYNC.code && !SYNC.loaded) syncConnect();
});

(async () => {
  renderSyncBox();
  if (!syncAllowed()) return;
  let cfg = null;
  try {
    const r = await fetch("/sync-config.json", { cache: "no-store" });
    if (r.ok) cfg = await r.json();
  } catch (e) {
    /* not configured */
  }
  if (!cfg || !cfg.apiKey || !/^https:\/\//.test(cfg.databaseURL || "")) return;
  const saved = syncRead(SYNC_STORAGE, {});
  SYNC = {
    cfg,
    code: saved.code || null,
    refreshToken: saved.refreshToken || null,
    idToken: null,
    idTokenExp: 0,
    meta: syncRead(SYNC_META_STORAGE, { songs: {}, progs: {} }),
    cloud: { songs: {}, progs: {} },
    status: "off",
    statusText: "",
    loaded: false,
  };
  if (!SYNC.meta.songs) SYNC.meta = { songs: {}, progs: {} };
  renderSyncBox();
  renderSyncIndicator();
  if (SYNC.code) {
    syncStamp();
    syncConnect();
  }
})();
