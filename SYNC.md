# Cloud sync (Firebase)

Sync keeps your programs, set lists and chord sheets the same on every
device: phone, PC, or anywhere else Tonic runs. There is **no Tonic
server in the cloud**. Each device talks directly to a Firebase Realtime
Database over plain HTTPS, so there is no SDK and nothing to deploy. All of
the logic lives in the "Sync" section at the end of `assets/web/app.js`.

Availability:

| Build | Sync |
|---|---|
| Desktop / browser (`musichelper-server.exe`) | available |
| Android **debug** APK | available |
| Android **release** APK | hidden; only local storage is used |

Sync also only appears when `assets/web/sync-config.json` exists. That file
is gitignored, so a fresh clone has no sync until you add it.

## Setup (once per Firebase project)

1. In the Firebase console, create a project. The free Spark plan is
   enough.
2. Turn on **Authentication → Sign-in method → Anonymous**.
3. Create a **Realtime Database** (any region) and publish these rules:
   ```json
   {
     "rules": {
       ".read": false,
       ".write": false,
       "sync": {
         "$code": {
           ".read": "auth != null && $code.length >= 24",
           ".write": "auth != null && $code.length >= 24"
         }
       }
     }
   }
   ```
4. Register a **Web app** in the project settings and copy its `apiKey` and
   the database URL into `assets/web/sync-config.json`:
   ```json
   { "apiKey": "AIza...", "databaseURL": "https://<project>-default-rtdb.<region>.firebasedatabase.app" }
   ```
5. Rebuild both targets: `.\scripts\build-web.ps1` and
   `.\scripts\build-android.ps1`. The file is embedded like the rest of
   `assets/web`.

The `apiKey` is not a secret. Every Firebase web app ships it to the
browser; it only identifies the project. Your data is protected by the
rules above and by the sync code.

## Using it

- **First device:** tap the cloud icon next to the song count (or open
  **Program menu → Sync, export & backup…**), then tap **Turn on sync**.
  Tonic uploads everything and shows a 24-character code such as
  `abcd-efgh-…`.
- **Other devices:** open the same screen, type the code and tap **Join**.
  A device that still only has the empty default program simply takes the
  cloud copy. A device with its own data merges with it, and nothing is
  lost.
- **After that, there is nothing to press.** Changes upload about a second
  after you make them, other devices receive them within a second or two,
  and Tonic reconnects by itself after restarts or time offline.
- **Cloud icon colour:** green means synced, blue means saving or
  connecting, orange means offline (edits are kept and uploaded later),
  red means an error, and slashed/grey means sync is off.
- **Turn off sync on this device** stops syncing. The local data stays,
  and the cloud data is left for the other devices.

## How it works

```
 Phone (WebView)                 Firebase                     PC (browser)
 ───────────────                 ────────                     ────────────
 localStorage  ──PATCH changes──▶ /sync/<code>/…  ◀──PATCH──  localStorage
               ◀──live stream───                  ──stream──▶
```

1. **Identity.** On first use, each device signs in anonymously through
   the Identity Toolkit REST API (`accounts:signUp`) and keeps the refresh
   token. Tokens last an hour and are renewed via
   `securetoken.googleapis.com`. Anonymous sign-in only proves that the
   caller is some Tonic install. It does not grant access to anyone's data.
2. **The code is the key.** All data for one group of devices lives under
   `/sync/<code>`. The code is 24 random characters, with look-alikes such
   as 0/o and 1/l removed. Rules block listing `/sync`, so you can only
   read a code you already know. Treat the code like a password.
3. **Data layout.** Songs and programs are stored as separate records, so
   two devices editing different things never overwrite each other:
   ```
   /sync/<code>/songs/<songId> = { t, d: <song>, p: <programId>, s: <setId> }
   /sync/<code>/progs/<progId> = { t, d: { name, createdAt, sets: [{ id, name, songs: [songIds] }] } }
   deleted records become        { t, del: true }   (a "tombstone", so deletes sync too)
   ```
   `t` is the edit time in milliseconds.
4. **Upload.** Every local save (`saveSets`) compares each song and each
   program's structure against the hash from the last sync. Only the ones
   that changed are sent, in a single multi-path `PATCH`.
5. **Download.** Each device keeps an `EventSource` stream open on
   `/sync/<code>.json`. Firebase pushes `put`/`patch` events as soon as
   anything changes. A new token is fetched when Firebase sends
   `auth_revoked`, and the connection retries with backoff (up to 60s)
   when it drops.
6. **Merge.** Conflicts are resolved per record, and the newest `t` wins.
   If one device moves a song while another device edits that song's
   chords, both changes survive, because they live in different records.
   A song left without a set after a conflict is put back where it last
   was. Merges wait while you are typing in a field, so your cursor never
   jumps.
7. **Local storage stays the source of truth.** Tonic always reads and
   writes `localStorage` (`tonic.programs`) first. Sync runs alongside it
   and keeps its bookkeeping in `tonic.sync` (code and token) and
   `tonic.syncMeta` (hashes and times). With no network the app works
   normally and catches up later.

## Cost

The free plan allows 1 GB stored, 10 GB downloaded per month and 100
simultaneous connections. A large songbook is a few hundred KB, so normal
use is a tiny fraction of that. On the Spark plan Firebase blocks requests
once a limit is reached rather than billing you.

## Removing test or old data

Open the database in the Firebase console and delete `/sync/<code>`. This
removes it for every device that uses that code, so those devices keep only
their local copies.
