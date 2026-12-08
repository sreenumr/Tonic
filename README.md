# Tonic

Real-time key, scale, and chord detection. Point it at live audio (your
microphone) or an uploaded track, and it tells you the key, the chords in
that key at four difficulty tiers, and — independently — whatever chord is
playing right now.

One Go codebase, three ways to run it: a web app in any browser, an
installable PWA, and a fully offline native Android app — all sharing the
same detection engine and frontend.

## Features

- **Live listening**: detects the song's key/scale in real time (a rolling
  ~6s window with hysteresis, so it reads as a stable "this is in X" rather
  than flickering with every chord change) and the current chord
  independently (a fast ~1.5s window). Once the key has held for 8 seconds
  of playing, listening stops by itself and the key is marked found; tap
  the mic to start over.
- **File analysis**: drop a WAV/MP3 and get the same detection over the
  whole track.
- **Diatonic chords** for the detected key at four complexity tiers —
  Easy (I IV V) through Full (all 7 diatonic triads).
- **Similar-scale ranking**, not just a single best guess.
- **Tuner** (Tools tab): chromatic, or per instrument (guitar, drop D, bass,
  ukulele, violin) with the nearest string highlighted; tap a string to tune
  just that one. Adjustable A4 reference (415 to 466 Hz). Pitch is found in
  Go (YIN, under 1 cent of error); the needle is smoothed and ignores
  one-off glitches.
- **Learn**: nine short music-theory lessons (notes, intervals, scales
  (major, minor, major and minor pentatonic), relative keys, building
  chords, chords in a key, progressions and cadences, colour chords, rhythm
  and time) with a piano or guitar diagram you can tap to hear. Progressions
  (I–V–vi–IV, ii–V–I, 12-bar blues and more) play in any key with each chord
  lit in turn. The colour-chords lesson decodes names like Em7, Asus2 and
  Dm(add9), plays each against its plain chord, and lists the colour
  versions of each chord that stay inside a chosen key. The rhythm lesson clicks through time signatures and taals (Dadra,
  Keherwa, Rupak, Teentaal, with sam/tali/khali marks and theka bols). On guitar, scales run through one hand position from the low E
  string to the high E and back, each fret lit as it sounds. Note names switch
  between Western (C D E) and Indian sargam (Sa Re Ga, with Sa on the key's
  root, komal notes underlined and tivra Ma as Ma′). Finished lessons are
  ticked off on this device.
- **Metronome** (Tools tab): 30 to 300 BPM with the tempo's name (Andante,
  Allegro...), time signatures 2/4 to 12/8, 1 to 4 clicks per beat
  (eighths, triplets, sixteenths), tap tempo and mute. Space starts and
  stops it on a keyboard; the screen stays on while it plays. Its settings
  are remembered, separate from the songs' tempos.
- **Sets**: programs of set lists, each song with its own key, planned
  chords and a chord sheet that follows the key. Tap a chord to change it,
  tap (or use a Bluetooth page-turner pedal) to turn pages, and use Fit to
  screen.
- **Tempo and metronome per song**: set a song's BPM (buttons, slider or
  tap tempo) and time signature (2/4 to 12/8), then press play to hear it
  with an accented downbeat. Only one click plays at a time, so starting
  another song's metronome stops the last one. Mute keeps the beat on screen
  without the sound.
- **How it starts**: a one-line note at the top of each song card ("Capo 2, strum Em7
  for 4 bars"), so you know what to play to bring the song in. It's also
  printed in the PDF set list and songbook.
- **Fit set**: shrinks a set's cards just enough to see all its songs at once (on
  a phone, tap a row to open its full card). Drag a set by its header to reorder sets.
- **Select songs**: Select on a set (or long-press / Ctrl+click a song), tick
  songs, then move or copy them to any set or program, or delete them, with Undo.
- **Wide screens** (PC, tablet): chord sheets flow into columns with bigger
  text, so a whole song fits on one screen. The mouse wheel turns pages.
  **Pages** sets how many show side by side: Auto uses as few as hold the whole
  song (up to 4, shrinking the text if needed), or pick 1-4 yourself.
- **Export**: a set list or a full songbook as a PDF, plus a JSON backup
  file you can import on any device.
- **Cloud sync** (optional; desktop and Android debug builds): keeps
  programs the same on phone and PC through your own free Firebase
  project. See **`SYNC.md`**.
- **Works offline** once installed (PWA or native Android app). Audio is
  never recorded or uploaded. Only if you turn on sync are your set lists
  sent to your own Firebase database.

## Quick start

### Web (this machine, any browser)

```
go run ./cmd/server
```

Visit `http://localhost:8080`.

### PWA (installable icon on a phone/tablet, same WiFi)

Same server as above — visit the `https://<lan-ip>:8443` address it prints
at startup from another device on the same WiFi, accept the one-time
self-signed-certificate warning, then use the browser's "Install app" /
"Add to Home Screen" option.

### Native Android (fully offline, no PC needed)

```
.\scripts\build-android.ps1
adb install -r dist\musichelper-debug.apk
```

The only version that works with no PC involved at all — the server runs
embedded inside the app's own process.

See **`RUNNING.md`** for the full day-to-day run/rebuild reference,
**`SYNC.md`** for how cloud sync works and how to set it up, and
**`CUSTOMIZING.md`** for how to change the font, layout, or detection logic,
and how to produce release builds (web, desktop, Android, iOS).

## Tech stack

- **Go** for the backend and all DSP/music-theory analysis — no cgo or
  native audio dependencies on desktop.
- Plain **HTML/CSS/JS** frontend, no build step, no framework.
- **Krumhansl-Schmuckler** key-profile correlation over FFT-derived chroma
  vectors for key detection; direct chroma-vs-triad-template matching for
  the "chord playing now" estimate.
- **Android**: a thin Kotlin WebView shell + native `AudioRecord` capture,
  embedding the same Go server via `gomobile`.

## Project layout

See `Instructions.md` for the full architecture and design rationale, and
`CUSTOMIZING.md` for a practical "where do I change X" map.

## License

No license has been chosen yet — all rights reserved by default until one
is added.
