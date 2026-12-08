// Learn tab: short music-theory lessons with a piano or guitar diagram you
// can tap and hear. Everything here is worked out in the browser (no
// server calls), so it works offline.
//
// Note names can be Western (C D E) or Indian sargam (Sa Re Ga). Sargam is
// relative: Sa is the key's root. Komal (flat) Re/Ga/Dha/Ni are underlined
// and tivra (sharp) Ma is written Ma′.

const STORAGE = "tonic.learn"; // { names, inst, done: [lessonId] }

const SHARPS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
// Semitones above Sa -> swara. k = komal (flat), t = tivra (sharp).
const SARGAM = [
  { t: "Sa" },
  { t: "Re", k: true },
  { t: "Re" },
  { t: "Ga", k: true },
  { t: "Ga" },
  { t: "Ma" },
  { t: "Ma", tv: true },
  { t: "Pa" },
  { t: "Dha", k: true },
  { t: "Dha" },
  { t: "Ni", k: true },
  { t: "Ni" },
];
const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1]); // F, B♭, E♭, A♭, D♭ are written with flats
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// Scales in the Scales lesson. Adding one is just another entry here.
const SCALES = [
  {
    id: "major",
    name: "Major",
    label: "major scale",
    ivs: MAJOR,
    minor: false,
    head: "Whole, whole, half, whole, whole, whole, half",
    pattern: "W W H W W W H",
    about: "Start on any note and take these steps. The eight notes you land on (the last is the first again, an octave up) are that note's <b>major scale</b>. It sounds bright and settled.",
    western: "From C it's all the white keys. From any other note some sharps or flats are needed to keep the pattern.",
    indian: "In sargam these are the seven <b>shuddha</b> (natural) swaras, Sa Re Ga Ma Pa Dha Ni: the notes of <b>Bilawal thaat</b>.",
  },
  {
    id: "minor",
    name: "Minor",
    label: "minor scale",
    ivs: MINOR,
    minor: true,
    head: "Whole, half, whole, whole, half, whole, whole",
    pattern: "W H W W H W W",
    about: "The <b>natural minor scale</b> uses this pattern. Compared with the major scale from the same note, its 3rd, 6th and 7th are a half step lower, which gives it its darker, sadder sound.",
    western: "From A it's all the white keys: A minor shares its notes with C major (see the next lesson).",
    indian: "In sargam that's komal Ga, komal Dha and komal Ni: the notes of <b>Asavari thaat</b>.",
  },
  {
    id: "majpent",
    name: "Major pentatonic",
    label: "major pentatonic",
    ivs: [0, 2, 4, 7, 9],
    minor: false,
    head: "Five notes: the major scale without its 4th and 7th",
    pattern: "W W 1½ W 1½",
    about: "Take the major scale and leave out the 4th and 7th, the two notes a half step from their neighbours. What's left has <b>no half steps</b> at all, so almost any order of its notes sounds good. It's all over folk, country and pop melodies.",
    western: "From F♯ it's exactly the five black keys on a piano. From C it's C D E G A.",
    indian: "In sargam that's Sa Re Ga Pa Dha: the notes of <b>Raag Bhupali</b> (Bhoop).",
    use: "Over a song in this major key, these five notes are the safest ones to improvise a tune or a solo with.",
  },
  {
    id: "minpent",
    name: "Minor pentatonic",
    label: "minor pentatonic",
    ivs: [0, 3, 5, 7, 10],
    minor: true,
    head: "Five notes: the minor scale without its 2nd and 6th",
    pattern: "1½ W W 1½ W",
    about: "Take the natural minor scale and leave out the 2nd and 6th. The five notes left are the go-to scale for <b>blues and rock</b> solos, and on guitar its box shape is often the first scale people learn.",
    western: "A minor pentatonic (A C D E G) has the same notes as C major pentatonic, just starting from A: relative keys again.",
    indian: "In sargam that's Sa, komal Ga, Ma, Pa, komal Ni: the notes of <b>Raag Dhani</b>.",
    use: "Over a song in this minor key (and over a lot of blues in the major key with the same root), these notes are the classic choice for a solo.",
  },
];
const GUITAR = [64, 59, 55, 50, 45, 40]; // high E on top, as on a chord chart
const FRETS = 12;

const mod12 = (n) => ((n % 12) + 12) % 12;

// ---------- Settings ----------

const S = (() => {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE)) || {};
  } catch (e) {
    /* ignore */
  }
  return {
    names: saved.names === "indian" ? "indian" : "western",
    inst: saved.inst === "guitar" ? "guitar" : "piano",
    done: Array.isArray(saved.done) ? saved.done.filter((d) => typeof d === "string") : [],
  };
})();

function save() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(S));
  } catch (e) {
    /* ignore */
  }
}

// ---------- Names ----------

function flatsFor(root, minor) {
  return FLAT_MAJOR_KEYS.has(minor ? mod12(root + 3) : root);
}

/** A pitch's letter name, spelled for the key (B♭ in F major, A♯ in B major). */
function letter(pc, ctx = {}) {
  // ctx.spell: a major key to spell from instead of the song's key (a 7th
  // chord's notes come from the key a 5th below it: C7 has B♭, from F major).
  const flats = ctx.spell !== undefined ? flatsFor(ctx.spell, false) : flatsFor(ctx.root || 0, ctx.minor);
  return (flats ? FLATS : SHARPS)[mod12(pc)];
}

/** A key's own name, the way it's usually written (B♭ major, F♯ minor). */
function keyName(root, minor) {
  return (flatsFor(root, minor) ? FLATS : SHARPS)[root] + (minor ? " minor" : " major");
}

/** { t, k, tv } label for a pitch in the current naming. */
function label(pc, ctx = {}) {
  if (S.names === "indian") return SARGAM[mod12(pc - (ctx.root || 0))];
  return { t: letter(pc, ctx) };
}

function labelHTML(pc, ctx) {
  const l = label(pc, ctx);
  const span = document.createElement("span");
  span.className = "sg" + (l.k ? " komal" : "");
  span.textContent = l.t + (l.tv ? "′" : "");
  return span.outerHTML;
}

function namesList(pcs, ctx) {
  return pcs.map((pc) => labelHTML(pc, ctx)).join(" ");
}

// ---------- Sound ----------

const audio = { ctx: null, out: null, ks: new Map() };

function ac() {
  if (!audio.ctx) {
    audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = audio.ctx.createDynamicsCompressor();
    audio.out = audio.ctx.createGain();
    audio.out.gain.value = 0.55;
    audio.out.connect(comp).connect(audio.ctx.destination);
  }
  if (audio.ctx.state === "suspended") audio.ctx.resume();
  return audio.ctx;
}

const freqOf = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

/** A plucked string (Karplus-Strong), rendered once per note and reused. */
function pluckBuffer(midi) {
  if (audio.ks.has(midi)) return audio.ks.get(midi);
  const ctx = audio.ctx;
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * 2);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const p = Math.max(2, Math.round(sr / freqOf(midi)));
  const line = new Float32Array(p);
  for (let i = 0; i < p; i++) line[i] = Math.random() * 2 - 1;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const next = (idx + 1) % p;
    const v = line[idx];
    line[idx] = 0.497 * (v + line[next]);
    d[i] = v * 0.6;
    idx = next;
  }
  audio.ks.set(midi, buf);
  return buf;
}

function playNote(midi, when = 0, pos = null) {
  const ctx = ac();
  const t = ctx.currentTime + 0.02 + when;
  if (S.inst === "guitar") {
    const src = ctx.createBufferSource();
    src.buffer = pluckBuffer(midi);
    src.connect(audio.out);
    src.start(t);
  } else {
    // A soft electric-piano tone: a few harmonics with a quick decay.
    const g = ctx.createGain();
    const dur = midi > 72 ? 1.1 : 1.6;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(audio.out);
    [1, 0.45, 0.2, 0.08].forEach((amp, h) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.frequency.value = freqOf(midi) * (h + 1);
      og.gain.value = amp;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur);
    });
  }
  setTimeout(() => flash(midi, pos), Math.max(0, when * 1000));
}

function playSeq(midis, gap = 0.32) {
  midis.forEach((m, i) => playNote(m, i * gap));
}

function playChord(midis, strum = 0.035) {
  midis.forEach((m, i) => playNote(m, i * strum));
}

/** Lights the diagram's matching keys/frets (or one exact fret) for a moment. */
function flash(midi, pos) {
  const sel = pos ? '.learn [data-pos="' + pos + '"]' : '.learn [data-midi="' + midi + '"]';
  for (const el of document.querySelectorAll(sel)) {
    el.classList.remove("hit");
    void el.getBoundingClientRect();
    el.classList.add("hit");
    setTimeout(() => el.classList.remove("hit"), 320);
  }
}

// ---------- Diagrams ----------

const SVG = "http://www.w3.org/2000/svg";
function svgEl(name, attrs, parent) {
  const e = document.createElementNS(SVG, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

function markLabel(g, l, x, y, size) {
  const t = svgEl("text", { x, y: y + size * 0.36, class: "mk-t" + (l.k ? " komal" : ""), "font-size": size }, g);
  t.textContent = l.t + (l.tv ? "′" : "");
}

/**
 * The instrument diagram. opts.marks(midi, pc) returns null or
 * { kind: "root" | "on", label }; opts.ctx is the key for naming.
 */
function diagram(opts) {
  const wrap = document.createElement("div");
  wrap.className = "learn-diagram " + S.inst;
  wrap.appendChild(S.inst === "guitar" ? fretboard(opts) : keyboard(opts));
  return wrap;
}

function keyboard({ marks, ctx, startMidi = 48 }) {
  const W = 20;
  const H = 96;
  const whites = [0, 2, 4, 5, 7, 9, 11];
  const count = 15; // two octaves and the top C
  const svg = svgEl("svg", { viewBox: `0 0 ${count * W + 2} ${H + 2}`, class: "kb", role: "img", "aria-label": "Piano keyboard" });
  const blacks = svgEl("g", {});
  for (let i = 0; i < count; i++) {
    const midi = startMidi + 12 * Math.floor(i / 7) + whites[i % 7];
    const g = svgEl("g", { class: "key white", "data-midi": midi }, svg);
    svgEl("rect", { x: 1 + i * W, y: 1, width: W, height: H, rx: 3 }, g);
    const m = marks(midi, mod12(midi));
    if (m) {
      g.classList.add(m.kind);
      svgEl("circle", { cx: 1 + i * W + W / 2, cy: H - 13, r: 8.4, class: "mk" }, g);
      markLabel(g, m.label || label(midi, ctx), 1 + i * W + W / 2, H - 13, m.label && m.label.t.length > 2 ? 6 : 7);
    }
    g.addEventListener("pointerdown", () => playNote(midi));
    if ([0, 2, 5, 7, 9].includes(whites[i % 7]) && i < count - 1) {
      const bm = midi + 1;
      const bg = svgEl("g", { class: "key black", "data-midi": bm }, blacks);
      const x = 1 + (i + 1) * W - 6.5;
      svgEl("rect", { x, y: 1, width: 13, height: 58, rx: 2 }, bg);
      const bmk = marks(bm, mod12(bm));
      if (bmk) {
        bg.classList.add(bmk.kind);
        svgEl("circle", { cx: x + 6.5, cy: 47, r: 6.4, class: "mk" }, bg);
        markLabel(bg, bmk.label || label(bm, ctx), x + 6.5, 47, 5.2);
      }
      bg.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        playNote(bm);
      });
    }
  }
  svg.appendChild(blacks);
  return svg;
}

function fretboard({ marks, ctx }) {
  const nutX = 22;
  const fw = 26;
  const top = 12;
  const gap = 19;
  const width = nutX + FRETS * fw + 4;
  const height = top + gap * 5 + 22;
  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, class: "fb", role: "img", "aria-label": "Guitar fretboard" });
  for (const f of [3, 5, 7, 9]) svgEl("circle", { cx: nutX + (f - 0.5) * fw, cy: top + gap * 2.5, r: 3.2, class: "inlay" }, svg);
  svgEl("circle", { cx: nutX + 11.5 * fw, cy: top + gap * 1.5, r: 3.2, class: "inlay" }, svg);
  svgEl("circle", { cx: nutX + 11.5 * fw, cy: top + gap * 3.5, r: 3.2, class: "inlay" }, svg);
  svgEl("rect", { x: nutX - 3, y: top - 1, width: 3.5, height: gap * 5 + 2, class: "nut" }, svg);
  for (let f = 1; f <= FRETS; f++) {
    svgEl("line", { x1: nutX + f * fw, y1: top, x2: nutX + f * fw, y2: top + gap * 5, class: "fret" }, svg);
    if ([3, 5, 7, 9, 12].includes(f)) {
      const t = svgEl("text", { x: nutX + (f - 0.5) * fw, y: height - 3, class: "fret-n" }, svg);
      t.textContent = f;
    }
  }
  GUITAR.forEach((open, s) => {
    svgEl("line", { x1: nutX, y1: top + s * gap, x2: nutX + FRETS * fw, y2: top + s * gap, class: "string", "stroke-width": 0.7 + s * 0.28 }, svg);
  });
  GUITAR.forEach((open, s) => {
    for (let f = 0; f <= FRETS; f++) {
      const midi = open + f;
      const cx = f === 0 ? nutX - 11 : nutX + (f - 0.5) * fw;
      const cy = top + s * gap;
      const g = svgEl("g", { class: "pos", "data-midi": midi, "data-pos": s + "-" + f }, svg);
      svgEl("rect", { x: cx - fw / 2, y: cy - gap / 2, width: fw, height: gap, class: "hitbox" }, g);
      const m = marks(midi, mod12(midi));
      if (m) {
        g.classList.add(m.kind);
        svgEl("circle", { cx, cy, r: 8.6, class: "mk" }, g);
        const l = m.label || label(midi, ctx);
        markLabel(g, l, cx, cy, l.t.length > 2 ? 6.4 : 7.6);
      }
      g.addEventListener("pointerdown", () => playNote(midi));
    }
  });
  return svg;
}

// ---------- Small UI helpers ----------

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

function chips(options, value, onPick, cls = "") {
  const row = el("div", "learn-chips " + cls);
  for (const o of options) {
    const b = el("button", "pill-btn small");
    b.type = "button";
    b.innerHTML = o.html || "";
    if (!o.html) b.textContent = o.label;
    b.setAttribute("aria-pressed", o.value === value ? "true" : "false");
    b.addEventListener("click", () => onPick(o.value));
    row.appendChild(b);
  }
  return row;
}

/** Root picker: "Key" in Western names, "Sa =" in sargam. */
function rootPicker(st, rerender, minor) {
  const box = el("div", "learn-pick");
  box.appendChild(el("span", "learn-pick-label", S.names === "indian" ? "Sa =" : "Key"));
  box.appendChild(
    chips(
      SHARPS.map((_, pc) => ({ value: pc, label: (flatsFor(pc, minor) ? FLATS : SHARPS)[pc] })),
      st.root,
      (v) => {
        st.root = v;
        rerender();
      },
      "roots"
    )
  );
  return box;
}

// Play buttons are greyed out while anything is playing (fn returns how
// many seconds it plays for), so taps don't pile sounds on top of each other.
let busyUntil = 0;
function syncBusy() {
  const busy = performance.now() < busyUntil;
  for (const b of document.querySelectorAll(".learn-play")) b.disabled = busy;
}

function playBtn(text, fn) {
  const b = el("button", "pill-btn learn-play");
  b.type = "button";
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5Z" fill="currentColor"/></svg>';
  b.appendChild(document.createTextNode(text));
  b.disabled = performance.now() < busyUntil;
  b.addEventListener("click", () => {
    if (performance.now() < busyUntil) return;
    const secs = fn() || 1;
    busyUntil = performance.now() + secs * 1000;
    syncBusy();
    setTimeout(syncBusy, secs * 1000 + 30);
  });
  return b;
}

const indian = () => S.names === "indian";

/** Midi of a pitch class near the middle of the instrument (for playback). */
function baseMidi(root) {
  return 48 + mod12(root);
}

// ---------- Lessons ----------
//
// Each lesson draws into a box; st keeps its widget state while the lesson
// is open (so switching names or instrument redraws without resetting it).

const INTERVALS = [
  [0, "Unison", "1"],
  [1, "Minor 2nd", "♭2"],
  [2, "Major 2nd", "2"],
  [3, "Minor 3rd", "♭3"],
  [4, "Major 3rd", "3"],
  [5, "Perfect 4th", "4"],
  [6, "Tritone", "♭5"],
  [7, "Perfect 5th", "5"],
  [8, "Minor 6th", "♭6"],
  [9, "Major 6th", "6"],
  [10, "Minor 7th", "♭7"],
  [11, "Major 7th", "7"],
  [12, "Octave", "8"],
];

const CHORD_TYPES = [
  { id: "maj", name: "Major", sym: "", iv: [0, 4, 7], deg: ["1", "3", "5"] },
  { id: "min", name: "Minor", sym: "m", iv: [0, 3, 7], deg: ["1", "♭3", "5"] },
  { id: "dim", name: "Diminished", sym: "°", iv: [0, 3, 6], deg: ["1", "♭3", "♭5"] },
  { id: "7", name: "7th", sym: "7", iv: [0, 4, 7, 10], deg: ["1", "3", "5", "♭7"] },
  { id: "maj7", name: "Major 7th", sym: "maj7", iv: [0, 4, 7, 11], deg: ["1", "3", "5", "7"] },
  { id: "m7", name: "Minor 7th", sym: "m7", iv: [0, 3, 7, 10], deg: ["1", "♭3", "5", "♭7"] },
];

// Colour chords: a plain triad with a note added or swapped. base = the
// triad it colours ("sus" fits a major or a minor chord: it has no 3rd);
// spell = semitones from the root to the major key its notes are spelled
// from; rn = what it adds to a Roman numeral.
const COLOURS = [
  {
    id: "m7", sym: "m7", say: " minor seven", base: "min", spell: 3, rn: "7",
    iv: [0, 3, 7, 10], deg: ["1", "♭3", "5", "♭7"],
    why: "A minor chord plus the 7th. A bare <b>7</b> always means the <b>♭7</b>, a whole step below the root.",
    sound: "Softer and smoother than plain minor, less sad.",
    when: "Almost any minor chord can become m7 and stay in the key. <b>ii7 – V7 – I</b> is the backbone of jazz, R&amp;B and many film songs.",
  },
  {
    id: "7", sym: "7", say: " seven", base: "maj", spell: 5, rn: "7",
    iv: [0, 4, 7, 10], deg: ["1", "3", "5", "♭7"],
    why: "A major chord plus the ♭7. It's called the <b>dominant 7th</b> because it occurs naturally on V, the dominant.",
    sound: "Bluesy and restless. It leans hard toward the chord a 5th below it.",
    when: "On <b>V</b>, just before going home (G7 → C). The blues uses it on every chord. If a sheet has a 7 chord that isn't in the key (A7 in G major), it's pushing toward the chord a 5th below (D).",
  },
  {
    id: "maj7", sym: "maj7", say: " major seven", base: "maj", spell: 0, rn: "maj7",
    iv: [0, 4, 7, 11], deg: ["1", "3", "5", "7"],
    why: "<b>maj</b> says the 7th is the natural one, only a half step below the root, not the ♭7 a bare 7 would mean.",
    sound: "Dreamy, soft, a little wistful.",
    when: "On <b>I</b> or <b>IV</b> in slow songs, ballads, bossa nova and neo-soul. It doesn't fit on V: the 7th fights the pull home.",
  },
  {
    id: "sus2", sym: "sus2", say: " sus two", base: "sus", spell: 0, rn: "sus2",
    iv: [0, 2, 7], deg: ["1", "2", "5"],
    why: "<b>sus</b> = suspended: the 3rd, the note that makes a chord major or minor, is taken out and the 2nd is played instead.",
    sound: "Open and airy: neither happy nor sad.",
    when: "In place of a major <i>or</i> minor chord, since it has no 3rd. Great for intros and ringing guitar parts. It often settles back to the plain chord (Asus2 → A).",
  },
  {
    id: "sus4", sym: "sus4", say: " sus four", base: "sus", spell: 0, rn: "sus4",
    iv: [0, 5, 7], deg: ["1", "4", "5"],
    why: "Suspended again: the 3rd is swapped for the 4th.",
    sound: "Tension: the 4th wants to fall a half step to the 3rd.",
    when: "Just before the plain chord: Dsus4 → D. Very common on V at the end of a phrase: Gsus4 → G → C.",
  },
  {
    id: "add9", sym: "add9", say: " add nine", base: "maj", spell: 0, rn: "add9",
    iv: [0, 4, 7, 14], deg: ["1", "3", "5", "9"],
    why: "The <b>9</b> is the 2nd note of the scale, an octave up. <b>add</b> means add just that note, no 7th. Unlike sus2, the 3rd stays, so it is still clearly major.",
    sound: "Bright and shimmering.",
    when: "In place of a major chord on I, IV or V. Acoustic pop and worship songs use Cadd9 and Gadd9 all the time.",
  },
  {
    id: "madd9", sym: "m(add9)", say: " minor add nine", base: "min", spell: 3, rn: "(add9)",
    iv: [0, 3, 7, 14], deg: ["1", "♭3", "5", "9"],
    why: "A minor chord with the 9 added. Written Dm(add9) or Dmadd9.",
    sound: "Sad but beautiful: the 9 rubs gently against the minor 3rd.",
    when: "In place of a minor chord in a slow, emotional passage. In a major key it fits <b>ii</b> and <b>vi</b>; on iii the 9 is outside the key.",
  },
  {
    id: "6", sym: "6", say: " six", base: "maj", spell: 0, rn: "6",
    iv: [0, 4, 7, 9], deg: ["1", "3", "5", "6"],
    why: "A major chord plus the 6th note of the scale.",
    sound: "Sweet, settled, a bit vintage.",
    when: "As a final chord, or on I when maj7 sounds too dreamy. Common in older pop, swing and jazz.",
  },
  {
    id: "9", sym: "9", say: " nine", base: "maj", spell: 5, rn: "9",
    iv: [0, 4, 7, 10, 14], deg: ["1", "3", "5", "♭7", "9"],
    why: "A bare 9 (or 11, 13) means keep stacking: it <i>includes</i> the ♭7. So G9 has an F; Gadd9 doesn't.",
    sound: "Rich and funky: a fuller dominant 7th.",
    when: "Where a 7 chord would go: on V, or in funk and blues grooves.",
  },
  {
    id: "m7b5", sym: "m7♭5", say: " minor seven flat five", base: "dim", spell: 1, rn: "ø7",
    iv: [0, 3, 6, 10], deg: ["1", "♭3", "♭5", "♭7"],
    why: "A diminished triad plus the ♭7, also called <b>half-diminished</b> (ø). It's the vii chord of a major key with a 7th added.",
    sound: "Dark and unsettled, but softer than plain diminished.",
    when: "On vii in a major key, or on ii in a minor key, leading to V: Bm7♭5 → E7 → Am.",
  },
];

function scalePcs(root, minor) {
  return (minor ? MINOR : MAJOR).map((iv) => mod12(root + iv));
}

/** The triad on each degree of a major (or natural minor) scale. */
function diatonic(root, minor) {
  const sc = scalePcs(root, minor);
  return sc.map((pc, i) => {
    const third = mod12(sc[(i + 2) % 7] - pc);
    const fifth = mod12(sc[(i + 4) % 7] - pc);
    const q = third === 4 ? "maj" : fifth === 6 ? "dim" : "min";
    const roman = ["I", "II", "III", "IV", "V", "VI", "VII"][i];
    return {
      pc,
      q,
      pcs: [pc, sc[(i + 2) % 7], sc[(i + 4) % 7]],
      roman: q === "maj" ? roman : roman.toLowerCase() + (q === "dim" ? "°" : ""),
    };
  });
}

function chordName(pc, q, ctx) {
  return letter(pc, ctx) + (q === "maj" ? "" : q === "min" ? "m" : q === "dim" ? "°" : q);
}

// Progressions are scale degrees (0 = I). A string "d7" is that degree as a
// dominant 7th chord, as the blues uses them.
const PROGS = [
  {
    id: "1451",
    name: "I – IV – V – I",
    steps: [0, 3, 4, 0],
    about: "The most basic progression there is: home, a step away, the most tension, home again. Folk songs, hymns and early rock and roll are built on it.",
  },
  {
    id: "1564",
    name: "I – V – vi – IV",
    steps: [0, 4, 5, 3],
    about: "The four chords behind a huge share of modern pop. It loops endlessly without ever feeling stuck.",
  },
  {
    id: "6415",
    name: "vi – IV – I – V",
    steps: [5, 3, 0, 4],
    about: "The same four chords, starting on vi. The song is still in the major key, but starting on the minor chord makes it sound more wistful.",
  },
  {
    id: "1645",
    name: "I – vi – IV – V",
    steps: [0, 5, 3, 4],
    about: "The \"50s progression\" of doo-wop and old ballads. The V at the end leads straight back to I, so it repeats naturally.",
  },
  {
    id: "251",
    name: "ii – V – I",
    steps: [1, 4, 0, 0],
    about: "The core move of jazz, and common everywhere else too: each chord's root is a 5th above the next, so it pulls strongly home. Jazz players usually add 7ths (ii7 – V7 – Imaj7).",
  },
  {
    id: "blues",
    name: "12-bar blues",
    steps: ["0 7", "0 7", "0 7", "0 7", "3 7", "3 7", "0 7", "0 7", "4 7", "3 7", "0 7", "4 7"],
    about: "Twelve bars using just I, IV and V, all played as 7th chords: four bars of I, two of IV, two of I, then V, IV, I and a V that turns it around to the top. Blues, rock and roll and a lot of jazz use this shape.",
  },
];

// Each cadence is a short phrase; the last two chords are the cadence.
const CADENCES = [
  {
    id: "auth",
    name: "Authentic",
    steps: [0, 3, 4, 0],
    about: "<b>V to I.</b> The strongest ending: the tension of V resolves home. Most songs end this way.",
  },
  {
    id: "plagal",
    name: "Plagal",
    steps: [0, 4, 3, 0],
    about: "<b>IV to I.</b> The \"Amen\" at the end of hymns. Gentler and more settled than V to I.",
  },
  {
    id: "half",
    name: "Half",
    steps: [0, 3, 0, 4],
    about: "<b>Ending on V.</b> It sounds like a comma or a question: unfinished, waiting for the answer. Verses often end this way so the chorus can resolve it.",
  },
  {
    id: "deceptive",
    name: "Deceptive",
    steps: [0, 3, 4, 5],
    about: "<b>V to vi.</b> You expect home and get the minor chord instead. A surprise that keeps the song going.",
  },
];

/** A progression's chords in a key: { pc, pcs, roman, name }. */
function progChords(root, steps, ctx) {
  const dia = diatonic(root, false);
  return steps.map((s) => {
    const seventh = typeof s === "string";
    const d = dia[seventh ? parseInt(s, 10) : s];
    if (!seventh) return { pc: d.pc, pcs: d.pcs, roman: d.roman, name: chordName(d.pc, d.q, ctx) };
    return {
      pc: d.pc,
      pcs: [0, 4, 7, 10].map((iv) => mod12(d.pc + iv)),
      roman: d.roman.toUpperCase() + "7",
      name: letter(d.pc, ctx) + "7",
      ctx: { ...ctx, spell: mod12(d.pc + 5) },
    };
  });
}

/** A chord with its root an octave below in the bass. */
function playChordFull(c, when = 0) {
  const r = baseMidi(c.pc);
  playNote(r - 12, when);
  c.pcs.forEach((pc, i) => playNote(r + mod12(pc - c.pc), when + 0.02 + i * 0.03));
}

/** A row of chord boxes; tap one to hear it (and pick it, if onPick). */
function progRow(chords, cls, pick, onPick, cadence) {
  const row = el("div", "learn-prog " + cls + (chords.length > 4 ? " long" : ""));
  chords.forEach((c, i) => {
    const b = el(
      "button",
      "learn-degree" + (i === pick ? " on" : "") + (cadence && i >= chords.length - 2 ? " cad" : "")
    );
    b.type = "button";
    b.dataset.i = i;
    b.innerHTML = "<span>" + c.roman + "</span><b>" + c.name + "</b>";
    b.addEventListener("click", () => {
      playChordFull(c);
      if (onPick) onPick(i);
    });
    row.appendChild(b);
  });
  return row;
}

/** Plays chords one per beat, lighting each box in turn. */
function playProg(chords, cls, gap) {
  const light = (i) => {
    for (const b of document.querySelectorAll(".learn-prog." + cls + " .learn-degree")) {
      b.classList.toggle("now", Number(b.dataset.i) === i);
    }
  };
  chords.forEach((c, i) => {
    playChordFull(c, i * gap);
    setTimeout(() => light(i), i * gap * 1000);
  });
  setTimeout(() => light(-1), chords.length * gap * 1000 + 300);
  return chords.length * gap + 0.9;
}

// ---------- Rhythm ----------

// groups: beats per group; the first beat of each group is stressed.
const METERS = [
  { id: "44", name: "4/4", groups: [4], count: "1 2 3 4", about: "Four beats in a bar, the strongest on 1. Most pop, rock and film songs are in 4/4." },
  { id: "34", name: "3/4", groups: [3], count: "1 2 3", about: "Three beats in a bar: <b>ONE</b> two three. The waltz feel." },
  {
    id: "68",
    name: "6/8",
    groups: [3, 3],
    fast: true,
    count: "1 2 3 4 5 6",
    about: "Six quick beats in two groups of three: <b>ONE</b> two three <b>FOUR</b> five six. It sways, like a lullaby; you'd tap your foot twice a bar, on 1 and 4.",
  },
  { id: "24", name: "2/4", groups: [2], count: "1 2", about: "Two beats: <b>ONE</b> two. A march." },
];

// marks: one per vibhag. "X" sam, a number for a tali (clap), "0" khali (wave).
const TAALS = [
  {
    id: "dadra",
    name: "Dadra",
    groups: [3, 3],
    marks: ["X", "0"],
    bols: ["Dha", "Dhi", "Na", "Dha", "Ti", "Na"],
    about: "6 matras in two vibhags of 3. Light and lilting, common in light classical songs, ghazals and bhajans; it feels much like 6/8.",
  },
  {
    id: "keherwa",
    name: "Keherwa",
    groups: [4, 4],
    marks: ["X", "0"],
    bols: ["Dha", "Ge", "Na", "Ti", "Na", "Ka", "Dhi", "Na"],
    about: "8 matras in two vibhags of 4. The everyday taal of film songs, bhajans and folk music; it lines up with 4/4.",
  },
  {
    id: "rupak",
    name: "Rupak",
    groups: [3, 2, 2],
    marks: ["0", "1", "2"],
    bols: ["Tin", "Tin", "Na", "Dhi", "Na", "Dhi", "Na"],
    about: "7 matras split 3 + 2 + 2. Unusually, its sam falls on a khali (a wave, not a clap), so the cycle starts softly.",
  },
  {
    id: "teentaal",
    name: "Teentaal",
    groups: [4, 4, 4, 4],
    marks: ["X", "2", "0", "3"],
    bols: ["Dha", "Dhin", "Dhin", "Dha", "Dha", "Dhin", "Dhin", "Dha", "Dha", "Tin", "Tin", "Ta", "Ta", "Dhin", "Dhin", "Dha"],
    about: "16 matras in four vibhags of 4: clap, clap, wave, clap. The most common taal of Hindustani classical music. Notice the bols: the khali section swaps the deep Dhin for the plain Tin.",
  },
];

/** One click: level 3 = first beat, 2 = stressed, 1 = plain, 0 = khali (wave). */
function click(when, level) {
  const ctx = ac();
  const t = ctx.currentTime + 0.03 + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = [520, 800, 1100, 1550][level];
  o.type = level === 0 ? "triangle" : "sine";
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime([0.5, 0.35, 0.6, 0.9][level], t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + (level === 0 ? 0.14 : 0.07));
  o.connect(g).connect(audio.out);
  o.start(t);
  o.stop(t + 0.2);
}

/** The beats of a bar or cycle, grouped, with marks above and bols below. */
function beatRow(cls, groups, marks, bols) {
  const row = el("div", "learn-beats " + cls);
  let n = 0;
  groups.forEach((size, gi) => {
    const grp = el("div", "learn-beat-group");
    for (let i = 0; i < size; i++, n++) {
      const b = el("div", "learn-beat" + (n === 0 ? " one" : i === 0 ? " stress" : ""));
      b.dataset.beat = n;
      const mark = i === 0 && marks ? marks[gi] : "";
      b.innerHTML =
        '<span class="learn-beat-mark">' +
        mark +
        "</span><span class=\"learn-beat-dot" +
        (mark === "0" ? " khali" : "") +
        '">' +
        (n + 1) +
        "</span>" +
        (bols ? "<span class=\"learn-beat-bol\">" + bols[n] + "</span>" : "");
      grp.appendChild(b);
    }
    row.appendChild(grp);
  });
  return row;
}

/** Clicks through `cycles` bars and lands back on beat 1; lights each beat. */
function playBeats(cls, groups, levels, secs, cycles) {
  const n = groups.reduce((a, b) => a + b, 0);
  const total = n * cycles + 1;
  const light = (k) => {
    for (const b of document.querySelectorAll(".learn-beats." + cls + " .learn-beat")) {
      b.classList.toggle("now", Number(b.dataset.beat) === k);
    }
  };
  for (let i = 0; i < total; i++) {
    click(i * secs, levels[i % n]);
    setTimeout(() => light(i % n), i * secs * 1000 + 30);
  }
  setTimeout(() => light(-1), total * secs * 1000 + 250);
  return total * secs + 0.4;
}

/** Click level per beat: first beat 3, start of each group 2, the rest 1. */
function beatLevels(groups, marks) {
  const levels = [];
  groups.forEach((size, gi) => {
    for (let i = 0; i < size; i++) {
      if (i > 0) levels.push(1);
      else if (marks && marks[gi] === "0") levels.push(0);
      else levels.push(levels.length === 0 ? 3 : 2);
    }
  });
  return levels;
}

/** Midis for a chord in close position from a root near the middle. */
function chordMidis(rootPc, intervals) {
  const r = baseMidi(rootPc);
  return intervals.map((iv) => r + iv);
}

const LESSONS = [
  {
    id: "notes",
    title: "Notes",
    blurb: "The 12 notes, sharps and flats, octaves",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 0;
      const ctx = { root: st.root };
      box.append(
        el("h3", "", "Twelve notes, then they repeat"),
        el(
          "p",
          "",
          indian()
            ? "Indian music names the seven main notes <b>Sa Re Ga Ma Pa Dha Ni</b>. Sa is the home note and can be any pitch you choose: here it is " +
                letter(st.root) +
                ". Re, Ga, Dha and Ni each have a lower, <b>komal</b> form (underlined: " +
                labelHTML(st.root + 1, ctx) +
                ") and Ma has a higher, <b>tivra</b> form (Ma′). That makes 12 notes."
            : "Western music names seven notes after letters, <b>A B C D E F G</b>, the white keys on a piano. The five black keys in between are <b>sharps (♯)</b> or <b>flats (♭)</b>: C♯ and D♭ are the same note, just named from either side. That makes 12 notes."
        ),
        rootPickerIf(st, redraw),
        diagram({ ctx, marks: (m, pc) => ({ kind: indian() && pc === st.root ? "root" : "on" }) }),
        el("p", "learn-hint", "Tap any " + (S.inst === "guitar" ? "fret" : "key") + " to hear it."),
        el("h3", "", "Octaves"),
        el(
          "p",
          "",
          "After the 12th note the names start again, one <b>octave</b> higher: the same note, twice the pitch. " +
            (S.inst === "guitar"
              ? "On a guitar, the 12th fret is the open string one octave up. That's why the fretboard repeats there."
              : "On a piano, the pattern of 2 and 3 black keys repeats every octave.")
        ),
        playBtn(indian() ? " Sa to upper Sa" : " " + letter(st.root) + " to the next " + letter(st.root), () =>
          (playSeq([baseMidi(st.root), baseMidi(st.root) + 12], 0.5), 1.6)
        )
      );
    },
  },
  {
    id: "intervals",
    title: "Steps and intervals",
    blurb: "Half and whole steps, and how far apart two notes are",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 0;
      if (st.iv === undefined) st.iv = 7;
      const ctx = { root: st.root };
      const target = mod12(st.root + st.iv);
      const [semis, name, num] = INTERVALS.find((x) => x[0] === st.iv);
      box.append(
        el("h3", "", "Half steps and whole steps"),
        el(
          "p",
          "",
          "A <b>half step</b> (semitone) is the smallest move: the very next " +
            (S.inst === "guitar" ? "fret" : "key, black or white") +
            ". A <b>whole step</b> is two half steps. Every scale and chord is built from these."
        ),
        el("h3", "", "Intervals"),
        el(
          "p",
          "",
          "An <b>interval</b> is the distance between two notes, counted in half steps. Each one has a name and its own sound. Pick one:"
        ),
        chips(
          INTERVALS.map(([s, n]) => ({ value: s, label: s + " · " + n })),
          st.iv,
          (v) => {
            st.iv = v;
            redraw();
          },
          "intervals"
        ),
        el(
          "p",
          "learn-callout",
          "<b>" +
            name +
            "</b>: " +
            semis +
            " half step" +
            (semis === 1 ? "" : "s") +
            ", from " +
            labelHTML(st.root, ctx) +
            " to " +
            labelHTML(target, ctx) +
            (indian() ? "" : " (scale degree " + num + ")") +
            "."
        ),
        rootPicker(st, redraw),
        diagram({
          ctx,
          marks: (m, pc) => {
            const r = baseMidi(st.root);
            if (S.inst === "piano") return m === r ? { kind: "root" } : m === r + st.iv ? { kind: "on" } : null;
            return pc === st.root ? { kind: "root" } : pc === target ? { kind: "on" } : null;
          },
        }),
        playBtn(" Hear it", () => {
          // One after the other, then together.
          const r = baseMidi(st.root);
          playNote(r);
          playNote(r + st.iv, 0.55);
          playNote(r, 1.25);
          playNote(r + st.iv, 1.25);
          return 2.6;
        }),
        el(
          "p",
          "",
          "Two to know first: the <b>major 3rd</b> (4 half steps) and <b>minor 3rd</b> (3) decide whether a chord sounds happy or sad, and the <b>perfect 5th</b> (7" +
            (indian() ? ", Sa to Pa" : "") +
            ") is the strongest, most stable partner of a note."
        )
      );
    },
  },
  {
    id: "major", // kept as the id so earlier progress still counts
    title: "Scales",
    blurb: "Major, minor and pentatonic: step patterns that work from any note",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 0;
      if (st.scale === undefined) st.scale = "major";
      const sc = SCALES.find((x) => x.id === st.scale);
      const ctx = { root: st.root, minor: sc.minor };
      const pcs = sc.ivs.map((iv) => mod12(st.root + iv));
      const steps = sc.ivs.map((iv, i) => (i < sc.ivs.length - 1 ? sc.ivs[i + 1] : 12) - iv);
      box.append(
        chips(
          SCALES.map((x) => ({ value: x.id, label: x.name })),
          st.scale,
          (v) => {
            st.scale = v;
            redraw();
          },
          "scale-types"
        ),
        el("h3", "", sc.head),
        el("p", "", sc.about.replace("these steps", "these steps: <b>" + sc.pattern + "</b>")),
        stepStrip(pcs, steps, ctx),
        el("p", "", indian() ? sc.indian : sc.western),
        rootPicker(st, redraw, sc.minor),
        diagram({ ctx, marks: scaleMarks(st.root, pcs) }),
        playBtn(" Play " + letter(st.root, ctx) + " " + sc.label, () => playScale(st.root, sc.ivs)),
        el(
          "p",
          "learn-hint",
          S.inst === "guitar"
            ? "On guitar it plays every note of one hand position, from the low E string up to the high E and back, each fret lighting up as it sounds."
            : ""
        ),
        el("h3", "", sc.use ? "When to use it" : "What \"in a key\" means"),
        el(
          "p",
          "",
          sc.use ||
            "A song <b>in " +
              keyName(st.root, sc.minor) +
              "</b> mostly uses the notes of this scale, and feels at rest on " +
              labelHTML(st.root, ctx) +
              ". That's what Tonic's Live view is listening for when it finds the key."
        )
      );
    },
  },
  {
    id: "minor",
    title: "Relative keys",
    blurb: "Why C major and A minor share every note",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 9;
      const ctx = { root: st.root, minor: true };
      const pcs = scalePcs(st.root, true);
      const rel = mod12(st.root + 3);
      box.append(
        el("h3", "", "Same notes, different home"),
        el(
          "p",
          "",
          "Count up a minor 3rd from a minor key's root and you reach its <b>relative major</b>: " +
            keyName(st.root, true) +
            " and <b>" +
            keyName(rel, false) +
            "</b> use exactly the same notes. Only the home note differs. Pick a minor key:"
        ),
        rootPicker(st, redraw, true),
        stepStrip(pcs, [2, 1, 2, 2, 1, 2, 2], ctx),
        diagram({ ctx, marks: scaleMarks(st.root, pcs) }),
        playBtn(" Play " + keyName(st.root, true), () => playScale(st.root, MINOR)),
        el(
          "p",
          "learn-callout",
          "This is why Live can hesitate between, say, C major and A minor: the notes are identical. The chord the song keeps coming back to decides it, which is why the key settles after a few chords."
        ),
        playBtn(" Play " + keyName(rel, false), () => playScale(rel, MAJOR))
      );
    },
  },
  {
    id: "chords",
    title: "Building chords",
    blurb: "Major, minor and diminished triads, and 7th chords",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 0;
      if (st.type === undefined) st.type = "maj";
      const type = CHORD_TYPES.find((c) => c.id === st.type);
      const ctx = { root: st.root, minor: type.id === "min" || type.id === "m7" };
      const pcs = type.iv.map((iv) => mod12(st.root + iv));
      const midis = chordMidis(st.root, type.iv);
      box.append(
        el("h3", "", "Three notes, stacked in 3rds"),
        el(
          "p",
          "",
          "A <b>chord</b> is several notes played together. The basic one, a <b>triad</b>, takes a root, the note a 3rd above it, and the note a 3rd above that (the 5th)."
        ),
        el(
          "ul",
          "learn-list",
          "<li><b>Major</b>: root, up 4, up 3 (1 3 5)" +
            (indian() ? ": Sa Ga Pa" : "") +
            ". Bright.</li><li><b>Minor</b>: root, up 3, up 4 (1 ♭3 5)" +
            (indian() ? ": Sa <span class='sg komal'>Ga</span> Pa" : "") +
            ". Darker.</li><li><b>Diminished</b>: root, up 3, up 3 (1 ♭3 ♭5). Tense.</li><li><b>7th chords</b> add a fourth note on top: G7 is G B D F.</li>"
        ),
        chips(
          CHORD_TYPES.map((c) => ({ value: c.id, label: c.name })),
          st.type,
          (v) => {
            st.type = v;
            redraw();
          }
        ),
        rootPicker(st, redraw),
        el(
          "p",
          "learn-callout chord-callout",
          "<span class='learn-chord'>" +
            letter(st.root, ctx) +
            type.sym +
            "</span> " +
            pcs.map((pc, i) => labelHTML(pc, ctx) + "<small>" + type.deg[i] + "</small>").join(" ")
        ),
        diagram({
          ctx,
          marks: (m, pc) => {
            if (S.inst === "piano") return midis.includes(m) ? { kind: m === midis[0] ? "root" : "on" } : null;
            return pcs.includes(pc) ? { kind: pc === st.root ? "root" : "on" } : null;
          },
        }),
        playBtn(" Hear the chord", () => {
          // Strummed, then one note at a time.
          playChord(midis);
          midis.forEach((m, i) => playNote(m, 1.3 + i * 0.3));
          return 1.3 + midis.length * 0.3 + 0.8;
        }),
        el(
          "p",
          "",
          S.inst === "guitar"
            ? "On a guitar, every chord shape is just these notes picked from different strings, often with some doubled."
            : "On a piano, the notes can be spread out or doubled in any octave and it's still the same chord."
        )
      );
    },
  },
  {
    id: "diatonic",
    title: "Chords in a key",
    blurb: "I, IV, V and friends: why some chords go together",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 7;
      if (st.pick === undefined) st.pick = 0;
      const ctx = { root: st.root };
      const chords = diatonic(st.root, false);
      const pick = chords[st.pick];
      const playDeg = (i) => {
        const c = chords[i];
        const r = baseMidi(c.pc);
        playChord(c.pcs.map((pc) => r + mod12(pc - c.pc)));
      };
      box.append(
        el("h3", "", "A chord on every note of the scale"),
        el(
          "p",
          "",
          "Build a triad on each note of a major scale, using only notes from that scale. You always get the same pattern: <b>major, minor, minor, major, major, minor, diminished</b>."
        ),
        el(
          "p",
          "",
          "Musicians number them with <b>Roman numerals</b>: capitals for major, lower case for minor. Tap one:"
        ),
        rootPicker(st, redraw)
      );
      const row = el("div", "learn-degrees");
      chords.forEach((c, i) => {
        const b = el("button", "learn-degree q-" + c.q + (i === st.pick ? " on" : ""));
        b.type = "button";
        b.innerHTML = "<span>" + c.roman + "</span><b>" + chordName(c.pc, c.q, ctx) + "</b>";
        b.addEventListener("click", () => {
          st.pick = i;
          redraw();
          playDeg(i);
        });
        row.appendChild(b);
      });
      box.append(
        row,
        el(
          "p",
          "learn-callout",
          "<b>" + pick.roman + " · " + chordName(pick.pc, pick.q, ctx) + "</b>: " + namesList(pick.pcs, ctx)
        ),
        diagram({
          ctx,
          marks: (m, pc) => (pick.pcs.includes(pc) ? { kind: pc === pick.pc ? "root" : "on" } : null),
        }),
        el("h3", "", "Same numbers in every key"),
        el(
          "p",
          "",
          "In " +
            keyName(st.root, false) +
            " the chords are " +
            chords.map((c) => chordName(c.pc, c.q, ctx)).join(", ") +
            ". Change the key above and the names change, but the numbers don't. A huge number of songs use just <b>I, IV, V and vi</b>."
        ),
        playBtn(" Play I – V – vi – IV", () => {
          [0, 4, 5, 3].forEach((d, i) => setTimeout(() => playDeg(d), i * 900));
          return 4.2;
        }),
        el(
          "p",
          "learn-callout",
          "This is how Tonic's Sets work: a song's chord plan is stored as numbers, so when you change its key, every chord follows."
        )
      );
    },
  },
  {
    id: "progressions",
    title: "Progressions and cadences",
    blurb: "The chord patterns songs are built on, and how phrases end",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 7;
      if (st.prog === undefined) st.prog = "1564";
      if (st.pick === undefined) st.pick = 0;
      if (st.cad === undefined) st.cad = "auth";
      const ctx = { root: st.root };
      const prog = PROGS.find((p) => p.id === st.prog);
      const chords = progChords(st.root, prog.steps, ctx);
      const pick = chords[Math.min(st.pick, chords.length - 1)];
      const cad = CADENCES.find((c) => c.id === st.cad);
      const cadChords = progChords(st.root, cad.steps, ctx);
      box.append(
        el("h3", "", "Chords that go somewhere"),
        el(
          "p",
          "",
          "A <b>progression</b> is the order a song moves through its chords. Each chord has a job: <b>I</b> is home, <b>V</b> is tension that wants to go home, and <b>IV</b> moves away without that pull. A handful of patterns turn up in thousands of songs. Pick one:"
        ),
        chips(
          PROGS.map((p) => ({ value: p.id, label: p.name })),
          st.prog,
          (v) => {
            st.prog = v;
            st.pick = 0;
            redraw();
          },
          "progs"
        ),
        rootPicker(st, redraw),
        progRow(chords, "prog-main", st.pick, (i) => {
          st.pick = i;
          redraw();
        }),
        playBtn(" Play it", () => playProg(chords, "prog-main", prog.id === "blues" ? 0.75 : 1)),
        el("p", "", prog.about),
        el("p", "learn-callout chord-callout", "<span class='learn-chord'>" + pick.name + "</span> " + namesList(pick.pcs, pick.ctx || ctx)),
        diagram({
          ctx: pick.ctx || ctx,
          marks: (m, pc) => (pick.pcs.includes(pc) ? { kind: pc === pick.pc ? "root" : "on" } : null),
        }),
        el("p", "learn-hint", "Tap a chord to hear it and see its notes."),
        el("h3", "", "Cadences: how a phrase ends"),
        el(
          "p",
          "",
          "A <b>cadence</b> is the last two chords of a phrase. Like punctuation, they tell the listener whether it's a full stop, a comma or a surprise."
        ),
        chips(
          CADENCES.map((c) => ({ value: c.id, label: c.name })),
          st.cad,
          (v) => {
            st.cad = v;
            redraw();
          }
        ),
        progRow(cadChords, "prog-cad", -1, null, true),
        playBtn(" Hear the " + cad.name.toLowerCase() + " cadence", () => playProg(cadChords, "prog-cad", 1)),
        el("p", "learn-callout", cad.about),
        el(
          "p",
          "",
          "Tonic's Live view uses the same idea to name the key: the chord a song keeps resolving to is usually I."
        )
      );
    },
  },
  {
    id: "colour",
    title: "Colour chords",
    blurb: "Em7, Asus2, Dm(add9): what the names mean and when to play them",
    render(box, st, redraw) {
      if (st.root === undefined) st.root = 4;
      if (st.type === undefined) st.type = "m7";
      if (st.key === undefined) st.key = 0;
      if (st.deg === undefined) st.deg = 1;
      const type = COLOURS.find((c) => c.id === st.type);
      const ctx = { root: st.root, spell: mod12(st.root + type.spell) };
      const name = letter(st.root, ctx) + type.sym;
      const pcs = type.iv.map((iv) => mod12(st.root + iv));
      const midis = chordMidis(st.root, type.iv);
      const plainIv = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], sus: [0, 4, 7] }[type.base];
      const plainName = letter(st.root, ctx) + { maj: "", min: "m", dim: "°", sus: "" }[type.base];

      box.append(
        el("h3", "", "Plain chords with a little extra"),
        el(
          "p",
          "",
          "Triads (major, minor, diminished) are the plain version of every chord. Colour chords keep the same root and the same job in the song, but add or swap one note for a different flavour. The name is just the recipe."
        ),
        el("h3", "", "Reading a chord name"),
        el(
          "ul",
          "learn-list",
          "<li>The letter is the <b>root</b>. Nothing after it = major; <b>m</b> = minor.</li>" +
            "<li>Numbers count up the major scale from the root: 2, 4, 6, 7. Past the octave they repeat: <b>9 = 2</b>, <b>11 = 4</b>, <b>13 = 6</b>, just higher.</li>" +
            "<li>A bare <b>7</b> is the ♭7. <b>maj7</b> is the natural 7th.</li>" +
            "<li>A bare <b>9</b>, 11 or 13 includes the 7th too. <b>add</b> adds only that one note.</li>" +
            "<li><b>sus</b> takes the 3rd out and puts the 2nd or 4th in its place.</li>" +
            "<li>A slash names the bass note: <b>C/G</b> is a C chord with G as the lowest note.</li>"
        ),
        el("h3", "", "Hear the difference"),
        chips(
          COLOURS.map((c) => ({ value: c.id, label: letter(st.root, { root: st.root, spell: mod12(st.root + c.spell) }) + c.sym })),
          st.type,
          (v) => {
            st.type = v;
            redraw();
          }
        ),
        rootPicker(st, redraw),
        el(
          "p",
          "learn-callout chord-callout",
          "<span class='learn-chord'>" +
            name +
            "</span> " +
            pcs.map((pc, i) => labelHTML(pc, ctx) + "<small>" + type.deg[i] + "</small>").join(" ")
        ),
        diagram({
          ctx,
          marks: (m, pc) => {
            if (S.inst === "piano") {
              // The 9 can land past the top of the keyboard: show it an octave down.
              const on = midis.includes(m) || midis.some((x) => x > 72 && x - 12 === m);
              return on ? { kind: m === midis[0] ? "root" : "on" } : null;
            }
            return pcs.includes(pc) ? { kind: pc === st.root ? "root" : "on" } : null;
          },
        }),
        playBtn(" " + plainName + ", then " + name, () => {
          playNote(baseMidi(st.root) - 12, 0);
          playChord(chordMidis(st.root, plainIv));
          setTimeout(() => {
            playNote(baseMidi(st.root) - 12, 0);
            playChord(midis);
          }, 1400);
          return 3;
        }),
        el(
          "ul",
          "learn-list",
          "<li><b>Say it:</b> “" + letter(st.root, ctx) + type.say + "”</li>" +
            "<li><b>Why the name:</b> " + type.why + "</li>" +
            "<li><b>Sound:</b> " + type.sound + "</li>" +
            "<li><b>When:</b> " + type.when + "</li>"
        )
      );

      // Which colour versions of each chord stay inside the key.
      const kctx = { root: st.key };
      const scale = scalePcs(st.key, false);
      const chords = diatonic(st.key, false);
      const d = chords[st.deg];
      const fits = COLOURS.filter(
        (c) => (c.base === d.q || c.base === "sus") && c.iv.every((iv) => scale.includes(mod12(d.pc + iv)))
      );
      const keyPick = {
        get root() {
          return st.key;
        },
        set root(v) {
          st.key = v;
        },
      };
      box.append(
        el("h3", "", "Which colours fit this song"),
        el(
          "p",
          "",
          "A safe swap uses only notes of the song's key. Pick the key, then a chord, to see its colour versions that stay in the key:"
        ),
        rootPicker(keyPick, redraw)
      );
      const row = el("div", "learn-degrees");
      chords.forEach((c, i) => {
        const b = el("button", "learn-degree q-" + c.q + (i === st.deg ? " on" : ""));
        b.type = "button";
        b.innerHTML = "<span>" + c.roman + "</span><b>" + chordName(c.pc, c.q, kctx) + "</b>";
        b.addEventListener("click", () => {
          st.deg = i;
          redraw();
          playChordFull(c);
        });
        row.appendChild(b);
      });
      const swaps = el("div", "learn-prog colour-swaps" + (fits.length > 4 ? " long" : ""));
      fits.forEach((c) => {
        const b = el("button", "learn-degree");
        b.type = "button";
        const roman = d.roman.replace("°", "") + c.rn;
        b.innerHTML = "<span>" + roman + "</span><b>" + letter(d.pc, kctx) + c.sym + "</b>";
        b.addEventListener("click", () => {
          playNote(baseMidi(d.pc) - 12, 0);
          playChord(chordMidis(d.pc, c.iv));
        });
        swaps.appendChild(b);
      });
      box.append(
        row,
        fits.length
          ? swaps
          : el("p", "learn-hint", "No colour chord from this list stays inside the key here."),
        el(
          "p",
          "learn-callout",
          "Each of these can stand in for <b>" +
            chordName(d.pc, d.q, kctx) +
            "</b> wherever the song plays it, because every note is in " +
            keyName(st.key, false) +
            ". Tap one to hear it."
        ),
        el("h3", "", "When to reach for colour"),
        el(
          "ul",
          "learn-list",
          "<li><b>Long, held chords and slow songs.</b> Colour needs time to be heard.</li>" +
            "<li><b>Intros and endings.</b> sus2 or add9 to open; 6 or maj7 for a soft last chord.</li>" +
            "<li><b>Just before home.</b> V7, or Vsus4 → V, then I.</li>" +
            "<li><b>Keep it plain</b> for fast changes, hard strumming, or when singers need a clear chord to find their note.</li>" +
            "<li><b>Don't overdo it.</b> One or two colour chords in a section is usually plenty.</li>"
        ),
        el(
          "p",
          "learn-callout",
          "Can't play a chord on a song sheet? Play the plain chord with the same root, keeping the <b>m</b> if there is one: Em7 → Em, Asus2 → A (or Am, whichever the song uses), Dm(add9) → Dm, G9 → G. You lose the colour, never the right harmony."
        )
      );
    },
  },
  {
    id: "rhythm",
    title: "Rhythm and time",
    blurb: "Beats, tempo, time signatures and taals",
    render(box, st, redraw) {
      if (st.bpm === undefined) st.bpm = 90;
      if (st.meter === undefined) st.meter = "44";
      if (st.taal === undefined) st.taal = "keherwa";
      const meter = METERS.find((m) => m.id === st.meter);
      const taal = TAALS.find((t) => t.id === st.taal);
      const beat = 60 / st.bpm;
      const tempo = el("div", "learn-pick");
      tempo.append(
        el("span", "learn-pick-label", "Tempo"),
        chips(
          [
            { value: 60, label: "60 · slow" },
            { value: 90, label: "90 · medium" },
            { value: 120, label: "120 · fast" },
          ],
          st.bpm,
          (v) => {
            st.bpm = v;
            redraw();
          }
        )
      );
      const western = [
        el("h3", "", "Time signatures"),
        el(
          "p",
          "",
          "Beats fall into repeating groups called <b>bars</b>, with the first beat of each bar the strongest. The <b>time signature</b> says how many beats a bar has: the top number counts them."
        ),
        chips(
          METERS.map((m) => ({ value: m.id, label: m.name })),
          st.meter,
          (v) => {
            st.meter = v;
            redraw();
          }
        ),
        beatRow("meter", meter.groups, null, null),
        playBtn(" Play two bars of " + meter.name, () =>
          playBeats("meter", meter.groups, beatLevels(meter.groups), meter.fast ? beat / 2 : beat, 2)
        ),
        el("p", "learn-callout", meter.about + " Count along: " + meter.count + "."),
      ];
      const taals = [
        el("h3", "", "Taals"),
        el(
          "p",
          "",
          "Indian music counts in <b>taals</b>: a cycle of beats (<b>matras</b>) split into sections (<b>vibhags</b>). The first beat, <b>sam</b> (X), is where phrases land, and every cycle comes back to it. Each vibhag starts with a clap (<b>tali</b>, numbered) or a wave of the hand (<b>khali</b>, 0). The syllables underneath are the <b>bols</b> a tabla plays, the taal's basic <b>theka</b>."
        ),
        chips(
          TAALS.map((t) => ({ value: t.id, label: t.name + " · " + t.bols.length })),
          st.taal,
          (v) => {
            st.taal = v;
            redraw();
          }
        ),
        beatRow("taal", taal.groups, taal.marks, taal.bols),
        playBtn(" Play one cycle of " + taal.name, () =>
          playBeats("taal", taal.groups, beatLevels(taal.groups, taal.marks), beat, 1)
        ),
        el("p", "learn-callout", taal.about),
      ];
      box.append(
        el("h3", "", "The beat and the tempo"),
        el(
          "p",
          "",
          "The <b>beat</b> is the steady pulse you tap your foot to. <b>Tempo</b> is how fast it goes, in beats per minute (BPM): 60 is one a second, a slow ballad; 120 is a brisk walk."
        ),
        tempo,
        // Sargam users see taals first.
        ...(indian() ? taals.concat(western) : western.concat(taals)),
        el(
          "p",
          "",
          "To practise, each song in Sets can keep its own tempo, and the Tools tab has a metronome."
        )
      );
    },
  },
];

function rootPickerIf(st, redraw) {
  return indian() ? rootPicker(st, redraw) : el("span");
}

function scaleMarks(root, pcs) {
  return (m, pc) => {
    if (S.inst === "piano") {
      const r = baseMidi(root);
      if (m < r || m > r + 12) return null;
    }
    return pcs.includes(pc) ? { kind: pc === root ? "root" : "on" } : null;
  };
}

/** Plays a scale up and back down; returns how long that takes. */
function playScale(root, ivs) {
  const gap = S.inst === "guitar" ? 0.24 : 0.3;
  if (S.inst === "guitar") {
    const path = guitarScalePath(root, ivs);
    const all = path.concat(path.slice(0, -1).reverse());
    all.forEach((n, i) => playNote(n.midi, i * gap, n.pos));
    return all.length * gap + 0.6;
  }
  const r = baseMidi(root);
  const up = ivs.map((iv) => r + iv).concat([r + 12]);
  const all = up.concat(up.slice(0, -1).reverse());
  playSeq(all, gap);
  return all.length * gap + 0.6;
}

/**
 * Every note of the scale in one hand position, low E string to high E, as
 * a guitarist would run it. The position is set by the root on the low E
 * string (or on the A string when that's further up the neck, keeping it
 * within the first 12 frets); it starts on that root when the root is on the
 * low E string, otherwise on the lowest scale note there.
 */
function guitarScalePath(root, ivs) {
  const low = [...GUITAR].reverse(); // low E first
  let f0 = mod12(root - low[0]);
  let rootString = 0;
  if (f0 > 7) {
    rootString = 1;
    f0 = mod12(root - low[1]);
  }
  const lo = Math.max(0, f0 - 1);
  const hi = lo + 4;
  const pcs = ivs.map((iv) => mod12(root + iv));
  const path = [];
  let last = -1;
  low.forEach((open, str) => {
    for (let fret = lo; fret <= hi; fret++) {
      const midi = open + fret;
      if (!pcs.includes(mod12(midi)) || midi <= last) continue; // the G-B step can repeat a note
      if (rootString === 0 && str === 0 && fret < f0) continue; // start on the root
      path.push({ midi, pos: 5 - str + "-" + fret });
      last = midi;
    }
  });
  return path;
}

/** The scale's notes with W / H between them. */
function stepStrip(pcs, steps, ctx) {
  const strip = el("div", "learn-steps");
  const all = pcs.concat([pcs[0]]);
  all.forEach((pc, i) => {
    strip.appendChild(el("span", "learn-step-note", labelHTML(pc, ctx)));
    if (i < steps.length) {
      const st = steps[i];
      strip.appendChild(el("span", "learn-step " + (st === 1 ? "h" : st === 2 ? "w" : "w3"), st === 1 ? "H" : st === 2 ? "W" : "1½"));
    }
  });
  return strip;
}

// ---------- The Learn view ----------

const view = { root: null, open: null, state: {} };

function settingsBar(redraw) {
  const bar = el("div", "learn-settings");
  bar.append(
    seg(
      [
        { value: "western", label: "C D E" },
        { value: "indian", label: "Sa Re Ga" },
      ],
      S.names,
      (v) => {
        S.names = v;
        save();
        redraw();
      },
      "Note names"
    ),
    seg(
      [
        { value: "piano", label: "Piano" },
        { value: "guitar", label: "Guitar" },
      ],
      S.inst,
      (v) => {
        S.inst = v;
        save();
        redraw();
      },
      "Instrument"
    )
  );
  return bar;
}

function seg(options, value, onPick, aria) {
  const box = el("div", "tools-switch learn-seg");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", aria);
  for (const o of options) {
    const b = el("button", "tools-btn");
    b.type = "button";
    b.textContent = o.label;
    b.setAttribute("aria-pressed", o.value === value ? "true" : "false");
    b.addEventListener("click", () => onPick(o.value));
    box.appendChild(b);
  }
  return box;
}

function render() {
  const root = view.root;
  const scroll = view.open && root.querySelector(".learn-body") ? root.querySelector(".learn-body").scrollTop : 0;
  root.innerHTML = "";
  if (!view.open) return renderList(root);
  const idx = LESSONS.findIndex((l) => l.id === view.open);
  const lesson = LESSONS[idx];
  const st = (view.state[lesson.id] = view.state[lesson.id] || {});

  const head = el("div", "learn-head");
  const back = el("button", "icon-btn learn-back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "All lessons");
  back.addEventListener("click", () => history.back());
  head.append(back, el("h2", "", "<small>Lesson " + (idx + 1) + "</small>" + lesson.title));
  root.append(head, settingsBar(render));

  const body = el("article", "learn-body");
  lesson.render(body, st, render);
  const next = LESSONS[idx + 1];
  const done = el("button", "pill-btn primary learn-next", next ? "Done · next: " + next.title + " ›" : "Done · back to lessons");
  done.type = "button";
  done.addEventListener("click", () => {
    if (!S.done.includes(lesson.id)) S.done.push(lesson.id);
    save();
    if (next) {
      view.open = next.id;
      history.replaceState({ learn: next.id }, "");
      render();
      root.querySelector(".learn-body").scrollTop = 0;
    } else {
      history.back();
    }
  });
  body.appendChild(done);
  root.appendChild(body);
  body.scrollTop = scroll;
}

function renderList(root) {
  const body = el("div", "learn-body");
  body.append(
    el("h2", "learn-title", "Music theory"),
    el("p", "learn-intro", "Short lessons on the ideas behind keys and chords. Tap the notes in each diagram to hear them."),
    settingsBar(render)
  );
  const list = el("ol", "learn-lessons");
  LESSONS.forEach((l, i) => {
    const li = el("li");
    const b = el("button", "learn-lesson" + (S.done.includes(l.id) ? " done" : ""));
    b.type = "button";
    b.innerHTML =
      '<span class="learn-num">' +
      (S.done.includes(l.id) ? "✓" : i + 1) +
      '</span><span class="learn-lesson-text"><b>' +
      l.title +
      "</b><small>" +
      l.blurb +
      "</small></span>";
    b.addEventListener("click", () => openLesson(l.id));
    li.appendChild(b);
    list.appendChild(li);
  });
  body.appendChild(list);
  root.appendChild(body);
}

function openLesson(id) {
  view.open = id;
  history.pushState({ learn: id }, "");
  render();
}

window.addEventListener("popstate", (e) => {
  if (!view.root || !view.open) return;
  const id = e.state && e.state.learn;
  view.open = id && LESSONS.some((l) => l.id === id) ? id : null;
  render();
});

/** Builds the Learn view into its section; call show() whenever the tab opens. */
export function mountLearn(root) {
  view.root = root;
  render();
  return {
    show() {
      if (!root.childElementCount) render();
    },
  };
}
