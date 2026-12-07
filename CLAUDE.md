# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Gomu Trainer** is a password-protected PWA for personal powerlifting/strength program tracking. It is a fully static app (no backend, no Node.js/npm) that runs on GitHub Pages. The database is AES-256-GCM encrypted at build time and decrypted client-side with a coach password.

## First-time setup on a fresh clone

`scripts/database.js` is gitignored. `scripts/database.enc` (the encrypted version) IS committed. To restore the plaintext database on a new machine:

1. Create `password.txt` in the project root with the vault password (gitignored, never commit).
2. Run the decryption inline:
```python
python -c "
import os, base64
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.exceptions import InvalidTag
password = open('password.txt').read().strip()
blob = base64.b64decode(open('scripts/database.enc').read().strip())
salt, iv, ct = blob[:16], blob[16:28], blob[28:]
for iterations in (600_000, 100_000):
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iterations)
    key = kdf.derive(password.encode())
    try:
        plaintext = AESGCM(key).decrypt(iv, ct, None)
        break
    except InvalidTag:
        if iterations == 100_000:
            raise
open('scripts/database.js', 'w', encoding='utf-8').write(plaintext.decode('utf-8'))
print('Decrypted', len(plaintext), 'bytes')
"
```

## Commands

### Deploy
```bash
python tools/deploy.py "optional commit message"
```
Encrypts the database, bumps the version in `index.html`, `scripts/app.js`, and `sw.js`, commits, and pushes to GitHub. **Always run this instead of manually committing.**

### Encrypt database only
```bash
python tools/encrypt_db.py
```
Encrypts `scripts/database.js` → `scripts/database.enc` using AES-256-GCM with the password from `password.txt`.

### Build a workout program from screenshots (AI OCR)
```bash
python tools/build_database.py <FOLDER_NAME>
```
Uses Gemini-2.5-Pro vision to OCR workout screenshots into a JSON program file. Requires `api_key.txt` with a Google Gemini API key.

### Inject a program into the database

**IMPORTANT — three-step process:**

**Step 1 — Inject JSON into `database.js`.**
The correct injection format is a named entry in the `window.db` object. Never inject raw JSON — it must be wrapped:
```js
"KEY": { name: "Display Name", weeks: /* KEY_START */
{...json...}
/* KEY_END */ }
```
Use this Python snippet to inject (replace existing content between markers if re-injecting):
```python
import re
content = open('scripts/database.js', 'r', encoding='utf-8').read()
new_json = open('Programs/KEY_database.json', 'r', encoding='utf-8').read().strip()
# If re-injecting existing key:
pattern = re.compile(r'(/\* KEY_START \*/)(.*?)(/\* KEY_END \*/)', re.DOTALL)
content = pattern.sub(r'\1\n' + new_json + r'\n\3', content)
# If adding a new key (append before closing };):
# Replace the last }; with the new entry + };
open('scripts/database.js', 'w', encoding='utf-8').write(content)
```

**Step 2 — Add program card to `index.html`.**
Library screen cards are **hardcoded** — NOT auto-generated from database keys. Find the correct folder `<details>` block and add:
```html
<div class="program-card" data-program-id="KEY" onclick="startProgram('KEY')">
  <h3 class="program-title">Display Name</h3>
  <p class="program-desc">Folder / Subtitle</p>
</div>
```

**Step 3 — Deploy.**

### Create a sanitized (no data) copy
```bash
python tools/strip_db.py
```
Outputs `clean_app.html` with all plaintext database content removed.

## Architecture

The entire app lives in two files:
- **`index.html`** — All HTML structure. Contains workout program data injected as JSON comments between `/* PROGRAM_NAME_START */` / `/* PROGRAM_NAME_END */` markers.
- **`scripts/app.js`** — All application logic (~7,400 lines). No build step, no bundler.

**`styles/styles.css`** — Dark-theme CSS using CSS variables (`--accent` orange, `--teal`, `--bg`, `--card`, `--border`, `--text-main`, `--text-muted`, `--danger`).

**`sw.js`** — Service worker for offline/PWA support. Cache name is version-stamped; update the version constant when deploying. Fetch strategy is **stale-while-revalidate** (cache served instantly, refreshed in background) — do not revert to network-first; it hangs on flaky gym connections. `caches.match` falls back to `ignoreSearch: true` so the `?v=`-stamped `database.enc` request hits the install-time cache offline.

### Storage layers
| Layer | What's stored |
|---|---|
| `sessionStorage` | Vault password for the running session (`gomu_key`) |
| `localStorage` | UI state, settings, preferences, PRs, warmup routine |
| `IndexedDB` (`GomuTrainerDB`) | Workout history (primary persistent store), progress pictures, and `vaultRemember` (the password wrapped for "Stay unlocked", see Security model) |
| `scripts/database.enc` | Encrypted workout programs + exercise library |

### Key localStorage keys
- `actualBests` — `{ [exName]: { weight, reps, e1rm, date } }` — all-time heaviest lifts
- `prHistory` — `{ [exName]: [{ weight, reps, e1rm, date }, ...] }` — PR timeline (max 30 per exercise)
- `global1RMs` — manually overridden 1RMs
- `completedDays` — `{ [workoutKey]: true }` — heatmap/streak source. Key format: `${programId}_w${week}_d${day}`
- `warmupRoutine` — `["Calf Raises", "Dead Bugs…", ...]` — editable warmup list, a flat array of PLAIN STRINGS (not objects; `renderWarmupList` prints the item directly)
- `bwHistory` — `[{ d: dateStr, w: kg, ts: timestamp }, ...]` — bodyweight history (one entry per day)
- `preferredUnit` — `'kg'` or `'lbs'` (entry as well as display, see Units)
- `weekStart` — `0`–`6` (`Date.getDay()` numbering), default `6` (Saturday). The one definition of the training week, read through `weekStartDay()` / `weekStartDate()` by the Home week row and "This week"
- `gymPlateInventoryLb` / `gymBarbellWeightLb` — the pound-mode plate inventory and bar (default 45/35/25/10/5/2.5 and a 45 lb bar); the kilo ones stay `gymPlateInventory` / `gymBarbellWeight`
- `stayUnlocked` — `'false'` turns "Stay unlocked" off (default on). Device preference, not in backups
- `unsavedHistory` — newest history logs parked by `saveHistory()` when IndexedDB refused the write; merged back and cleared by `bootDatabase()`
- `seededTemplates_v1` — the old Caroline Girvan seed flag. Nothing reads it any more; it stays in `BACKUP_MIGRATIONS` only because `validateBackup` rejects unknown migration keys in older backups
- `seededTemplates_v2` — the Technique test template has been seeded once (in `BACKUP_MIGRATIONS`, so a restore does not bring a deleted template back)
- `techniqueNotes` — `{ squat, bench, deadlift }` free-text notes from the Technique guide's Notes tab (2000 characters each). In `BACKUP_PREFERENCES`
- `workoutHistory` — legacy; primary store is IndexedDB
- `activeProgram` — currently active program ID
- `userPrograms` — `{ [User_<ts>]: { name, weeks, copyOf? } }` — programs made in the program editor (see Program editor). In backups; merged on restore
- `programSwaps_${programId}` — `{ [originalExName]: newName }` — program-level exercise swaps (see Program-level propagation)
- `programModes_${programId}` — `{ [originalExName]: modeObj }` — program-level Myo-rep / Drop Set conversions (see Program-level propagation)
- `programTMs_${programId}` — `{ tms: { [refName]: { tm, seed } }, log: { [workoutKey]: { [refName]: kg } } }` — auto-progressed training maxes for percentage programs (see Training-max progression). In backups; **not** cleared on program reset or completion (it is strength progress, not block state)

### Security model
- `scripts/database.js` (plaintext) is gitignored — never commit it.
- `password.txt` is gitignored — never commit it.
- Decryption uses Web Crypto API (PBKDF2 → AES-GCM) entirely client-side.
- **PBKDF2 iterations: 600,000** (`tools/encrypt_db.py` `ITERATIONS`, matched by `PBKDF2_ITERATION_CANDIDATES` in app.js). `database.enc` is committed to a public repo and is therefore offline-crackable at GPU speeds, so the old 100k was well under the OWASP floor. app.js tries 600k then falls back to 100k so a pre-bump blob still opens — **drop the legacy `100000` entry once you have deployed at least once** after re-running `encrypt_db.py`.
- `tools/encrypt_db.py` must be run before any deploy to keep `database.enc` current.
- **Stay unlocked** (Settings, default on). `sessionStorage` dies with the tab, so Android asked for the password on every cold start. After a manual login `rememberPassword()` wraps the password with a random AES-GCM key created `extractable: false` and stores `{ key, iv, ct }` in IndexedDB as `vaultRemember`; the boot code at the bottom of app.js tries the session key, then `recallPassword()`, and shows "Unlocking" on the login card meanwhile (`#login-screen.unlocking`). Script on the origin can use the key but cannot read it out, and it is never in a backup. `lockApp()` (Settings ▸ Lock app) and a failed silent decrypt (the vault password changed) both call `forgetPassword()`. Do not store the password itself in `localStorage`.

### App screens (by DOM ID)
`login-screen` → `home-screen` → `library-screen` → `workout-screen` → `summary-screen` → `history-screen` → `stats-screen`

**Every** screen change goes through `switchTab(tabId)`, including the workout and summary screens (`startProgram`, `resumeWorkout`, the Home hero and `presentSummary` used to toggle `.active` by hand, which left the nav plate standing on Home during a workout). Screens switch **instantly** (no slide or fade), a new screen opens scrolled to the top, and the nav's plate rides to the tab. The old directional `left` slide plus the nav's blur/indicator/pill transitions made the fixed nav flicker on Android, so don't reintroduce screen animations. **Never put CSS `transform` on `.app-screen`** — it breaks `position: fixed` children (FAB timer button).

### Bottom nav (the bar)
Deliberately minimal: the nav's top edge is a plain 2px bar (`.nav-bar`), and one plate seen edge-on (`.nav-plate`, accent, in `.nav-plate-track`, a one-third-width track moved by `transform: translateX(calc(var(--nav-i) * 100%))`) stands on it above the active tab — the nav's **only** motion. No knurling, collars, pills or glows. `switchTab` sets `--nav-i` from `TAB_ORDER` (library 0, home 1, history 2) and adds `.no-plate` on screens that aren't tabs (workout, Iron Vault, summary). The nav has a solid `--nav-bg`, no `backdrop-filter` or shadow: anything that re-composites under a fixed bar while screens change is what glitched. Nav height stays ~77px; banners above it are positioned against that.

### Workout screen layout
- **Last time.** Each block header carries `.block-last` ("Last time 95 kg × 5 @ 7"): `lastSessionSets(name)` takes the most recent logged session with that lift (canonical name, engine-added target sets left out) and `renderWorkout` walks its sets in step with the blocks (`lastFlat`), `formatLastTime` compacting them. Own line under the prescription, inline on a ladder; hidden on a completed day.
- **RPE chips.** RPE inputs carry `inputmode="none"`; focusing one opens the single `#rpe-picker` (6 to 10 in halves, Clear, Type) instead of the keyboard. A chip writes the value and dispatches `input`, so saving, the e1RM cell and `colorizeRpe` run as if it were typed. "Type" hands the field to the keyboard until it blurs.
- **Typed loads are the lifter's.** A load typed by hand sets `${rowId}_typed` in the session (trusted `input` events only). Checking a set cascades its load only into later sets of the block that are not typed, so a planned ramp survives. The target-set engine and the e1RM cell still overwrite.
- **Compact set tables.** The Set/Reps/RPE/Load/e1RM column header prints once per run of same-shaped blocks (`lastColKind` in `renderWorkout`), not once per block. An exercise with three or more blocks is a ladder (`.block-container.ladder`) and gets slim prescription lines. "Add set" appears only under the exercise's last visible block and adds to that block. Before this, an nSuns day was about 7,300 px tall.
- **Finished exercises fold.** During a live session, `syncDoneExercises()` (end of `renderWorkout`, and 450 ms after any check tap, since `toggleCheck` does not re-render) adds `.done-folded` to a card whose every set is checked and inserts `.ex-done-line` ("9 sets done, top set 155 kg"). Tapping the line reopens it; reopened cards are remembered in `reopenedDone`.
- **Live-session chrome.** `renderWorkout` toggles `.session-live` on `#workout-screen`. While live, the week strip, day tabs and Program Management are hidden; the `#workout-where` line under the title ("Week 1, day 2") brings them back (`toggleWorkoutNav`, `.show-nav`). The warm-up card also hides once a set is checked (`.sets-started`).
- **Start workout** is a solid `--accent-fill` block (the screen's primary action). The bench video lab opens from a "Video" chip in `.ex-chip-row` (the `.bench-video-entry` wrapper is `display: contents` there), not a full-width button.
- Cards are flat: 14px radius, no drop shadows, chevron SVGs instead of ▼/◀ glyphs.

### Finishing a workout
`finishWorkout(key, durationMs)` is the ONE way a session ends, for database programs and custom workouts alike (`toggleWorkoutState('finish')` and the custom-workout `executeFinish` both call it; the custom path used to be a thinner copy without the cloud backup or the new-best snapshot). Order matters:
1. `buildWorkoutLog(key, durationMs)` builds the history entry. It only reads, and it runs with `applyTrainingMaxProgression` inside a `try`: if either throws, a toast says so and the session is **still running** with nothing committed.
2. Only then are `completedDays`, `activeWorkout` and the timers committed.
3. `presentSummary(built)` fills the summary, pushes the log and calls `saveHistory()`.

`generateSummary(key, ms)` is just `presentSummary(buildWorkoutLog(...))`. **Write history with `saveHistory()`, never a bare `setDB('workoutHistory', …)`**: it reports a failed write and parks the newest logs in `unsavedHistory` for the next launch. `setDB` rejects on `tx.onabort` (a full disk aborts the transaction without an error event, which used to leave the promise pending forever).

### Summary scoresheet and "This week"
`renderSummarySheet(details)` fills `#sum-lifts` with one line per lift: top set, change against the last logged session containing that lift, and three small lights when `actualBests` rose above the workout-start snapshot (`window._summaryBestsBefore`, captured in the finish branch before `activeWorkout` is cleared). It must run before the new log is pushed to `workoutHistoryCache`. Home's old "Lifetime" card is now "This week" (`updateAnalytics`): sessions against the active program's days per week, sets and volume since the start of the training week (`weekStartDate()`, the same start the week row uses; Settings ▸ Week starts on), with last week's totals underneath.

### Resume banner
`#floating-banner` (shown on Library and History while a session is open, filled by `updateBanners()`) follows the nav's rules: a solid `--nav-bg` slab, no `backdrop-filter` or glow. Left to right: three edge-on plates on a stub of bar (`.fb-plates`), "On the platform" in the display face with week/day and program under it, and a full-height accent `.fb-action` block ("Resume"). It sits at `bottom: 180px` to clear the rest timer.

### Workout program JSON format
```json
{
  "WEEK_NUM": {
    "DAY_NUM": [
      {
        "name": "Squat",
        "type": "main",
        "notes": "Coach cues",
        "blocks": [
          { "sets": 3, "reps": 5, "type": "top", "targetRpe": 8.0, "pct": 0.80 }
        ]
      }
    ]
  }
}
```

Block types: `"top"` (working/peak sets), `"backoff"` (lighter volume after peak), `"acc"` (accessory, `pct: null`). Both `targetRpe` and `pct` can coexist on the same block — `pct` acts as a reference/fallback.

Optional `"bodyweightOnly": true` on an **exercise** marks reps-only bodyweight work (nSuns Nordic curls): the set row shows one "Bodyweight" cell across the Load and e1RM columns (no load input, so no PR/e1RM/target-set/plate logic runs), and the 1RM line and BB/MYO/DROP chips are hidden. Pull-ups are *not* flagged — they take added weight via `isBodyweightExercise`.

Optional `"restSec"` on a block is the program's prescribed rest after each of its sets. It overrides both the render-time default and the RPE-scaled rest applied when a set is checked (`data-restfixed`); superset/Myo/drop hijacks still apply. Without it, rest is derived from `targetRpe` as before (a pct-only block falls back to 120 s).

**AMRAP is a per-SET property, not per-block.** Add `"amrap": true` to a block to mark its **last set** as AMRAP, or `"amrap": <n>` to mark a specific 1-based set index within the block (e.g. a `sets:2` block where only set 2 is AMRAP — see Compact Force W5 D4 Bench). The flagged set is always rendered at **RPE 10** with its reps input **empty** (placeholder `max`: "AMRAP" clipped in the narrow reps well at phone width; the block header says AMRAP) for the lifter to log achieved reps. The RTS rep-based weight preload is skipped for that set (no known rep count) so its load falls back to `pct` → last-used. An AMRAP set logged without reps counts as 0 reps in the summary. If the whole block is a single AMRAP set (`sets:1`), the block header reads `1 × AMRAP @ … RPE 10.0`; otherwise the header keeps its normal rep count and appends `set N AMRAP`. Resolved via `amrapSetIndex(block)` (returns the 1-based AMRAP set index or null); `isAmrapSet(block, s)` / `blockIsAllAmrap(block)` are what `renderWorkout`, the hero and the summary tally call. **Every** set is AMRAP when the block has `"amrap": "all"`, or has no rep count (`reps: 0`/missing, not time-based) — the OCR'd programs store "Pullups … notes: AMRAP" that way, and it used to render as `3 × 0` with a 0 in each reps box.

**Bodyweight lifts (`bw` equipment mode).** `isBodyweightExercise` names (pull-ups, chin-ups, dips) default to the `BW` chip (`getEquipmentMode` → `'bw'`; the cycle is BW → BB → 1DB → 2DB → Cable for them). In BW mode the column reads "± BW" and the load field is the weight relative to bodyweight: **positive = added (belt), negative = assisted (band / assisted machine), blank = bodyweight alone** (`±kg` placeholder, 0 shows blank, a blank checked set logs +0). The `±` corner button (`flipLoadSign`) flips the sign, because Android's decimal keypad often has no minus key. e1RM, PRs and volume use bodyweight + load from `userBodyweight`; summary volume clamps a set at 0 when bodyweight is unknown. RPE-based suggestions may go below bodyweight down to `-bodyweight` (`bwLoadFloor`), only in BW mode. Read-outs ("Last time", the History sheet) print any non-zero load, so an assisted set reads "-20 kg × 8". No plate strip.

### Parent-lift 1RM resolution
`getResolved1RM(exName)` resolves in this order: an exact entry in `global1RMs` → an exact SBD name → a **trailing parenthetical** naming an SBD parent (`"Larsen Press (bench)"` → Bench Press). It deliberately does **not** substring-match: that used to give "Dumbbell Bench" the full barbell bench 1RM and "Single Leg RDL (deadlift)" the full deadlift, and the app then preloaded those numbers into the load field. Variations that inherit a parent still default to 100% of it — use the variation-% modal (tap the parenthetical) to scale.

### Training-max progression (percentage programs)
Exercises with `percentageReference` + `trainingMaxFactor` read their TM via `getProgramTrainingMax(programId, ref, factor)`: the stored `programTMs_` entry if its `seed` still equals the global 1RM, else `global1RM * factor`. Changing the reference 1RM in Stats (`updateManual1RM`) is therefore a manual override that restarts the TM. Progression **never writes `global1RMs`**, so other programs are unaffected.

The e1RM cell on the workout screen also writes the reference 1RM, but through `setReference1RM(exName, kg)`, which re-seeds every live `programTMs_*` entry for that lift so the progressed TM survives (one tap used to throw the progress away). The tap shows an undo toast; undo calls `restoreReference1RM` and puts back the loads it rewrote. A training-max exercise keeps its "Training max" header line after the tap.

An exercise carrying `tmProgression: { block, steps: [[minReps, kg], ...], also: { otherRef: share } }` moves its reference TM when the workout is finished (`applyTrainingMaxProgression`, called in the `finish` branch before `generateSummary`), from the reps logged on set 1 of that 1-based block; changes are listed in `#sum-tm` on the summary. `also` moves another reference by a share of the increase, rounded to 1.25 kg (nSuns OHP follows bench at 0.5). Each day's deltas are logged by workout key and reverted before re-applying, so re-finishing a day never stacks. Rules live in `tools/import_nsuns.py`; tests in `tools/review_nsuns_test.cjs` (`node --test`).

### Weight suggestion priority (buildSetRow)
Order: **RPE-first → pct fallback → last-used weight memory**
1. If `block.targetRpe` is set and a 1RM exists → use RTS table to calculate load
2. Else if `block.pct` is set and a 1RM exists → use `resolved1RM * block.pct`
3. Else → use `lastUsedWeights[ex.name]` from session memory: the value for that exact block/set position, else `fallback`, the most recently **checked** load for the lift (so an added set or a new block opens with a number, not blank)

This was intentionally changed from pct-first to RPE-first to support Panash programs (Meta 5/3/1, etc.) which mix RPE and percentage prescriptions — RPE takes priority when available.

## Key helpers (app.js)

- `safeParse(key, fallback)` — localStorage get with JSON parse + fallback
- `localDateKey()` — timezone-safe YYYY-MM-DD string for today
- `getUnit()` / `unitSuffix()` / `kgDisp(kg, dec)` — unit conversion (kg ↔ lbs)
- `fmtDuration(ms)` — formats milliseconds to `"1h 23m"` or `"45m"`
- `fmtShortDate(ts)` — formats timestamp to `"Mar 17, '26"`
- `dotsLevel(score)` — returns `{ label, color }` for DOTS strength classification
- `showUndoToast(label, onCommit, onUndo)` — shows a 4-second dismissible toast; calls `onCommit` on timeout, `onUndo` if tapped. Used by all swipe-delete flows. Opening a second toast **commits the first immediately** (`flushPendingUndo`) — it used to silently drop it, so two quick swipe-deletes only ever deleted the second.
- `rtsPct(rpe, reps)` / `rtsE1RM(weight, reps, rpe)` — the only RTS table lookups (see RTS table).
- `escapeHtml(str)` / `escapeJsAttr(str)` — HTML text/attribute escaping, and JS-string-in-attribute escaping.
- `showNotice(title, message, okText)` — the app's alert(): the confirm modal with one button (resolves when tapped). `askValue({ title, context, value, suffix, placeholder, saveText, clearText })` — the app's prompt(): a bottom sheet with one number field, resolving the text, `''` for Clear, or `null` when dismissed. **Never call the browser's `alert()`, `prompt()` or `confirm()`**: they open a browser-styled window on Android.
- `saveSessionState(key, value)` / `flushSessionState()` — session writes **coalesce** into a cached object and flush on a 150 ms timer (plus on `pagehide` and on tab hide). `safeParse()` flushes first whenever the active session key is read, so no path sees stale data. Passing `undefined` as the value deletes the key.

## UI patterns

### Swipe-to-delete
Four separate implementations for different card types — all follow the same pattern: `.swipe-wrapper` (red bg) + `.swipable-element` (the card) + `.swipe-delete-bg` (trash icon). Implementations:
- Exercise blocks: `setupSwipeToDelete()` → `.exercise-container.swipable`
- Stats PR rows (non-SBD): `setupStatsSwipe()` → `.stat-swipable` — calls `deleteTopPR(exName)`
- Stats SBD cards: also use `.stat-swipable` inside `.swipe-wrapper.sbd-swipe`
- History cards: `setupHistorySwipe()` → `.hist-swipable` (blocks details toggle on swipe via `el.dataset.swipeMoved`)

**All swipe deletes use `showUndoToast` — there are no `showConfirm` dialogs on swipe.** The underlying delete functions (`deleteTopPR`, `deleteCustomExercise`, `deleteSetFromBlock`, `deleteHistoryLog`) perform the deletion directly without any confirmation prompt.

**SBD swipe layout note:** SBD cards are in a flex row (`.pr-sbd-row`). Each card is wrapped in `.swipe-wrapper.sbd-swipe` which has `display: flex` so the inner `.pr-sbd-card` stretches to full height. Without `display: flex` on the wrapper the red background bleeds out at the bottom.

### Themes
Seven palettes — **Flame, Seal, Coral, Expedition, Kyuri, Kite, Mirage** — each in a dark and a light cut, so the `THEMES` array at the top of `app.js` has fourteen entries:
```js
{ name: 'Flame Dark', palette: 'Flame', mode: 'dark',   // name = `${palette} ${Mode}`, stored in localStorage.appTheme
  accent: '#hex', teal: '#hex', bg: '#hex', card: '#hex', inputBg: '#hex', border: '#hex',
  textMain: '#hex', textMuted: '#hex',                  // all required
  accentFill: '#hex', tealFill: '#hex' }                // optional: brighter FILL colour (light cuts)
```
The settings sheet shows one swatch per palette plus a **Light mode** chip (`toggleThemeMode()` swaps to the same palette's other mode). An unknown stored name (the old Ember/Inferno list) falls back to `THEMES[0]`; the `:root` defaults in `styles.css` mirror `THEMES[0]`. The pure-black (OLED) toggle only applies to, and is only shown for, dark themes.

`applyTheme()` sets `--accent`, `--teal`, `--accent-rgb`, `--teal-rgb`, `--text-main`, `--text-muted`, `--bg`, `--card`, `--input-bg`, `--border`, plus three that exist because of the light themes:
- `--accent-fill` / `--teal-fill` — the colour for FILLS (buttons, the nav plate, progress dots, ticked boxes). Defaults to the accent; a light cut sets `accentFill` so text reads in the deep colour while fills keep the palette's bright orange/yellow. **A filled background is `var(--accent-fill)`, never `var(--accent)`**; inside an exercise card use `--theme-fill` / `--on-theme`.
- `--on-accent` / `--on-teal` — the ink for text ON those fills, picked by luminance. **Never write `color: #000` on an accent fill.**
- `--tint-rgb` — what hairlines and washes tint toward: white on dark themes, the text colour on light ones. **Write `rgba(var(--tint-rgb), a)`, never `rgba(255,255,255,a)`**, and `var(--text-main)` rather than `#fff` for text. Literal white is only for things that sit on a photo or on `--danger`.

It also sets `color-scheme` and `data-theme-mode` on `<html>`; light-only fixes hang off `:root[data-theme-mode="light"]`.

**Never hardcode a surface colour.** `styles.css` derives `--surface-sunken`, `--surface-row`, `--line-strong` and `--nav-bg` from the theme vars (with a plain-hex fallback for browsers without `color-mix`). Every card, row, input, pill, check circle and nav must use a var — hardcoded zinc hexes are what previously left half the UI grey when any non-default theme or the OLED toggle was on.

**Colour-picking rules:** `accent` and `teal` are used as *text* as well as fills, so each must reach roughly 4:1 on the theme's `card`. That is why the light cuts use the palette's deep colours (or a darkened orange) instead of its pastel fills, and why a few dark-cut secondaries are lifted versions of the palette colour. `card` is the palette's dark (or light) surface colour; `bg` is a deepened (dark cuts) or shaded (light cuts) step below it, at roughly 1.25:1 or more against the card. The first version used two neighbouring palette colours for `bg` and `card` and every screen looked faded: cards, rows and inputs all sat on the same tone. Inputs (`--surface-sunken`) are mixed toward `bg`, so a deeper `bg` is also what makes them read as wells.

### Exercise database (canonical names)
The same exercise appears under different names across programs ("Dumbbell Military Press" / "Shoulder Press (Dumbbell)" / "Dumbbell Overhead Press"). Identity is resolved by `EXERCISE_ALIASES` in app.js (lowercased alias → canonical display name) via `normalizeExName(name)`. Rules:
- **Display names stay raw** — the workout view always shows the program's own name. Only name-keyed *data* (`actualBests`, `prHistory`, `global1RMs`, `lastUsedWeights`, `equipmentModes`, chart grouping) is canonicalized.
- Canonical names keep the `(bench)/(squat)/(deadlift)` suffix where one exists so the variation→parent 1RM link keeps working.
- **Never merge distinct training variations**: pause vs touch-and-go, grip widths, tempos, board heights, RDL vs stiff-leg.
- IndexedDB workout history stays raw; it is canonicalized at read time (`drawChart`, `initChartSelect`, `rebuildPRHistoryFromWorkouts`).
- `migrateExerciseDB()` (gated by localStorage flag `exerciseDB_v1`) re-keyed pre-existing data once. If the alias map gains entries that must merge *already-stored* data, bump the flag to `exerciseDB_v2` and update the gate.
- **After injecting a new program, run `python tools/check_exercise_names.py`** — it prints merge groups and fuzzy-flags likely missing aliases.

### PR system
PRs are tracked when a set's e1RM exceeds the stored best. A set checked with a **blank RPE is read as RPE 10** (the most conservative e1RM, and what the history rebuild already did), so percentage-only sets can set bests. The "No lift" toast needs an RPE the lifter entered and an e1RM below `ref1RM * NO_LIFT_MARGIN` (0.975): the prescribed load is rounded to a plate, so an on-plan top set can land a kilo under the reference and must not be called a miss. On PR:
1. `actualBests[exName]` is updated with `{ weight, reps, e1rm, date }`
2. Entry is appended to `prHistory[exName]` array (capped at 30)

PR timeline is toggled by clicking the exercise card (`window.togglePRTimeline`). Individual PR entries can be deleted via `window.deletePREntry(exName, date)` — if the deleted entry was the current best, `actualBests` is recalculated from remaining history.

`window.deleteTopPR(exName)` — swipe action for both SBD and non-SBD cards. Deletes only the current best entry, falls back to next-best.

`rebuildPRHistoryFromWorkouts()` — called at the top of `renderStats()`. Scans `workoutHistoryCache` (oldest-first), recomputes e1RM for every logged set using the RTS table, and fills in `prHistory` for any exercise that is missing it. localStorage flag `prHistoryRTS_v2` gates a one-time wipe of old prHistory built with the wrong RTS table.

### RTS table
There is **one canonical RTS table** (`RTS_TABLE`) and **one canonical lookup**: `rtsPct(rpe, reps)` → % of 1RM, and `rtsE1RM(weight, reps, rpe)` → estimated 1RM. Both sit directly under the table. **Never index `RTS_TABLE` directly and never inline a copy of the lookup** — the lookup used to be copy-pasted at eight call sites, and every copy carried the same bug.

- The table covers **1–12 reps**. Past that, `rtsPct` continues the row's own trailing slope (mean of its last three intervals), floored at `RTS_PCT_FLOOR` (0.40) so it can never invert. The old code clamped to the 12-rep column, which understated e1RM on high-rep sets and — via the render-time preload — prescribed a 12-rep load for a programmed 15-rep block.
- `rtsPct` returns **`null`** for reps < 1; callers must handle it.
- RPE below 5 is extrapolated at −2.5% per point, as before.
- **`PR_MAX_REPS` (12)**: a set above this rep count still shows an e1RM but never sets an all-time PR, because a 20-rep e1RM is not comparable to a 3-rep max. The correct first row is:
`10: [1.000, 0.960, 0.920, 0.890, 0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.690]`
Any deviation from this (e.g. `0.950, 0.925` in the RPE-10 row) is the **old wrong table** — do not use it.

### Session journal
History entries have an optional `note` field (`string`). It is saved from a textarea on the summary screen via `window.saveSessionNote(val)` (debounced 600ms). Displayed as italic text in the history card summary row (`.history-note`). Stored in IndexedDB with the rest of the workout entry.

**Coach notes are collapsed by default.** An exercise's `notes` render as one truncated line (`.coach-notes` > `.coach-notes-toggle`); tapping it expands the note (`toggleCoachNote(exIndex, btn)`) and reveals the "Edit note" button that opens `openNoteModal`. Open state lives in the in-memory `openCoachNotes` set, keyed by program/week/day/exercise, so it survives `renderWorkout()` but resets on reload. Don't go back to always-open notes: a note-heavy program (nSuns) becomes a wall of text.

**Per-set notes:** tapping a set's number during a workout opens the app's own bottom sheet (`window.openSetNote(rowId)`, `#set-note-sheet`, never a browser `prompt()`): title "Squat, set 2" with the row's load × reps, quick chips (`SET_NOTE_CHIPS`: Variant A / Variant B, which replace each other in place for technique tests, then Belt, Sleeves, Wraps, Straps, Paused) that add or remove comma-separated items, a 200-character field, **Save note** in the header (the keyboard cannot cover it) or Enter, Cancel / Escape / backdrop to leave it unchanged, and Remove note when one exists. Bottom sheets are built by `createSheet(id, labelId)` (shared with workout sharing; `[data-sheet-close]` closes). The note is stored in the session blob as `${rowId}_note`, rendered as an italic line under the set row, carried into the history log by `generateSummary` (`set.note`), and shown in expanded history cards. **Everything user-controlled that reaches `innerHTML` must be escaped.** Exercise names, coach notes, warm-up items, custom program names and history program names are all user-editable and all go through template literals. Use `escapeHtml()` for text and quoted attribute values, and `escapeJsAttr()` for a JS string inside an attribute (`onclick="fn('<value>')"`). This matters beyond self-XSS: `importData()` applies a backup file wholesale, so an unescaped field is a code-execution path into an origin holding the decrypted DB and the GitHub PAT.

### Backup system (canonical)
`collectBackup(includePictures)` is the ONE definition of what a backup contains (all localStorage stores incl. `programSwaps_*`/`programModes_*`, full IndexedDB history, optionally progress pictures). `applyBackup(data)` is the one restore path. Both local Export/Import and Gist backup/restore go through them — **never add a field to one path only**. Workout history and progress pictures are merged by `id` on restore (`mergeHistoryById`), never overwritten — a partial snapshot (a Gist too large to upload is trimmed, oldest sessions first) must not delete older data. Gist backup success/failure timestamps live in `lastGistBackup`/`lastGistError` and are surfaced in the data sheet. The Gist holds the **whole** history, written compactly (`gdriveBackup`); only past `GIST_MAX_CHARS` is it trimmed, and `lastGistSessions` (`held/total`) lets the sheet say "all 312 sessions" or "newest 250 of 312". It runs after every finished workout, custom ones included. Progress pictures are not in the Gist.

### Workout-start snapshot
`activeWorkout.backupState` snapshots `actualBests`, `global1RMs`, `lastUsedWeights` **and `prHistory`** at workout start; cancel/reset restores all four (prHistory guarded for legacy blobs without it).

### Target-set engine
`checkAndAddTargetRpeSet` resolves the exercise via `getActiveExercises` (NOT raw `db[...]` indexing) — added exercises and Myo/Drop-converted blocks have indices/structures that don't exist in the raw database.

### Switch Program
`window.openSwitchProgramModal()` — opens a modal listing all non-custom programs except the current one. Shows whether the target week/day exists in the new program or where it will clamp.

`window.switchToProgram(id)` — switches `currentProgram`, carries over `selectedWeek`/`selectedDay` (clamped to valid range), and **backfills `completedDays`** for all days before the target position in the new program. This is required so the "next workout" pointer and progress bar land correctly after a switch.

### Program-level propagation (swaps + Myo/Drop modes)
Two transformations propagate across the **whole program**, keyed by an exercise's **DB-original name** (`ex._originalName`, tagged at the top of `getActiveExercises` before any rename). Because they key by name, the same exercise on the corresponding day of *every* week is affected — this is the propagation the user expects ("swap one, swap all").

- **`programSwaps_${programId}`** = `{ [originalName]: newName }`. Applied early in `getActiveExercises` (renames `ex.name`). Set by `submitSwapExercise()`.
- **`programModes_${programId}`** = `{ [originalName]: modeObj }`. Applied **last** in `getActiveExercises` (so it defines final block structure). For each matched exercise it calls `buildModeBlocks(ex, modeObj)` and sets `ex._mode = modeObj.type`.

Both are cleared together on program reset and on program completion (`allDone`).

**Program presets.** A program's own JSON can ship an exercise already in a mode: `"mode": modeObj` on the exercise (nSuns accessories), plus `"supersetNext": true` to link it to the next exercise. The stored `programModes_` entry wins when the key exists, otherwise the preset applies; switching a preset off with the chip stores `{ type: 'off' }` (a plain delete would fall straight back to the preset). `modeObj.rpe` optionally sets the activation RPE; without it the exercise's own block RPE is used. The exercise's `blocks` stay plain straight sets, which is what "off" shows. Don't put the word "myo" in such an exercise's notes: notes containing it are treated as legacy note-based Myo (how the PPL program is stored).

`modeObj` shapes:
- Myo: `{ type:'myo', actReps, actSets, backSets, backReps }`
- Drop: `{ type:'dropset', actReps, actSets, drops, stripPct }`

`buildModeBlocks(ex, mode)` reads the **activation RPE/pct from the exercise's own prescribed block**, so each week keeps its own target (the structure is imposed, the intensity is not). Block types it emits: `'work'` (activation), `'backoff'` (Myo), `'drop'` (drop set). Drop blocks carry `dropNum` (1-based within its group), `dropPct` (per-step strip %, for the label), and `dropFactor` (cumulative `(1-strip)^i` off that group's activation load).

**Drop set structure:** one `'work'` activation block (1 set) **per activation**, each immediately followed by its own `drops` `'drop'` blocks — so every activation+drops group is independently checkable. Render detection is **block-type based** (`isDropActivation = type!=='drop'`, `isDropSet = type==='drop'`), *not* `bIndex===0`, precisely so multiple activation groups are detected.

**Setup flow:** `toggleMyoRep`/`toggleDropset` (chips in the `.eq-cycle-chip` row, accessory-only / `!isMain`) → modal (`myo-setup-modal` / `drop-setup-modal`) → `submitMyoRep`/`submitDropset` → `setProgramMode(originalName, modeObj)` (write store + `renderWorkout()`). Toggling an active mode off calls `setProgramMode(name, null)`. Legacy notes-based Myo (exercises created via "Add Exercise" with `notes='myo'`) is **not** in `programModes`; `toggleMyoRep` still tears those down the old way via `applyMyoChange`.

**Weight cascade (`toggleCheck`):** only an Activation set (`data-myotype="activation"`) triggers the cascade; it walks subsequent load inputs until the next activation. Myo back-offs receive the same load; `data-myotype="drop"` targets receive `activationLoad * dropFactor` (read from `data-dropfactor`). Checking a drop never cascades. Render-time defaults mirror this and `myoActivationLoad` is refreshed at **each** activation so multi-activation groups strip from their own base. Rest timer is hijacked to 20s when the next set is a back-off or drop.

### fireConfetti
Single unified `window.fireConfetti()` function. Always fires a body-burst (works during workout for PR detection). Also appends `.confetti-piece` elements to `.summary-card` if that element is present on screen.

### Charts
`drawChart(exName)` in `history-screen`: groups e1RM data by day (`localDateKey`), keeping the set behind each day's best (`set`, raw `name`), filters by the range pills, renders SVG with gradient fill + animated draw (`stroke-dashoffset`). A y-axis on the left carries the scale in the lifter's unit (round tick steps from 1/2/2.5/5 × 10ⁿ); only the peak point keeps a value label; date labels are spaced by pixels (months with the year past ~200 days). Tapping or dragging across the chart (`bindChartTips`) opens `.chart-tip`, a flat bubble with the date, the set (load × reps @ RPE) and its e1RM; a second tap on the same point or a tap outside closes it. The bubble is `pointer-events: none` so a tap under it still reaches the chart, and `#chart-container` is in `SWIPE_ZONES` (`touch-action: pan-y`). Empty state shows an SVG icon + italic message.

### Iron Vault (`stats-screen`) sections (in order)
1. Scoreboard (`.vault-board`) — the SBD total from reference 1RMs as the big number, GL points + level, S/B/D under it; then the bodyweight/category row and the bodyweight trend mini-chart
2. Best lifts — SBD 3-card row (swipable + clickable, expands PR timeline) + non-SBD swipable rows (clickable, expand PR timeline); bodyweight bests (weight 0) read "Bodyweight"
3. Video analysis (`renderVideoVault`)
4. Reference 1RMs — swipable rows (they are inputs, so they come after the results they drive)
5. Muscle volume radar
6. Progress photos — privacy-gated gallery

Section heads are `h2.vault-section` (+ `.vault-section-sub`), not the old all-caps `.stats-divider`. The "Lock total" button was removed: `officialSBDTotal` is written by `updateOfficialSBD` but nothing reads it.

### Library screen
Cards for the encrypted programs stay hardcoded in `index.html` (the lifter's own programs and custom workouts are rendered into `#custom-folder-content`), but `updateLibraryUI()` decorates them all on every render: `.program-meta` (weeks and days a week, from the program data), a `Running`/`Done` `.program-tag`, the `.is-running` class, the per-folder `.folder-count`, and the `#library-running` card (active program, next session, per-week progress dots like Home). Folder summaries are `folder-logo` / `folder-name` / `folder-count` / `.folder-chevron`; Path of Powerlifting is a nested `details.folder-sub`. A new program card needs only `program-title` and `program-desc` — don't hand-type week/day counts into the description.

### History cards
`renderHistory()` summaries are a date block (`.hs-day`/`.hs-mon`, from the log id timestamp) beside the program + week/day line, the session's heaviest loaded set as the title (`topSetOf`), and sets/duration/volume. `drawChart` also fills `#chart-headline` with the latest e1RM and the change over the selected range.

### Settings sheet
The History gear opens `#data-sheet` ("Settings and data"). Theme, light mode, units and the OLED background live there (`renderAppearance()`, re-run by `openDataSheet`, `toggleThemePicker`, `toggleBackgroundMode`) — not in the vault.

### Exercise type / color logic
Text rows ("Rest Day", "Information") are recognised by `isNonExerciseName()`, which matches the WHOLE name; an exercise added from the Add modal is `main` only when `isExactSBD()` says its name is exactly one of the three lifts. Both used to be substring tests.

`ex.type === 'main'` → orange (`--accent`). `ex.type === 'accessory'` or anything else → teal (`--teal`). **Always check `ex.type` first.** Do not infer type from the exercise name (e.g. "Single Leg RDL (deadlift)" is accessory despite containing the word "deadlift"). The name-based fallback is only a last resort when `ex.type` is absent, and should only match exact SBD names.

### Exercise card header layout
The title is **left-aligned** in the display face; both tools sit on the right — swap (`.ex-swap-slot`, `right: 60px`) then warm-up (`.btn-warmup-icon`, `right: 16px`) — so `.ex-title-container` pads `104px` on the right only. The type colour is the 3px left rule on `.exercise-container`, not a top border or gradient wash.

Block headers render the prescription as `<span class="block-count">3 × 5</span><span class="block-meta">@ 77%</span>` + the RPE pill.

### Home hero
`#hero-resume` is not a card: `renderHeroLift(programId, w, d, context)` writes the **top set of the day's first main lift** (first `type:'main'` exercise, else the first exercise; among its `top` blocks — or all blocks if none are tagged — the heaviest computed load) with its prescription and load (`heroPrescription`, same priority as the render-time preload: TM % → RPE via RTS → % of 1RM) and an "Also today: …" list of the rest into `#hero-lift`, over the dashboard photo. The photo's fade uses `var(--bg)` so it follows the theme. Program progress dots are grouped per week (`.p-week`, 8 weeks a row).

**Loaded bar:** for a barbell lift (`getEquipmentMode === 'bb'`) the hero also draws `loadedBarSvg(load)` in a right-hand column beside the name and prescription (`.hero-top.has-bar` grid) — the END of the bar side-on: a short fade of shaft, inner collar flange, then a sleeve only as long as the load needs (plates from `platesPerSide`; 25–5 kg all full diameter as in a powerlifting gym, only 2.5/1.25 smaller; no weight labels, the colour is the code; thickness exaggerated, a lock collar, a short bare stub and the end cap). Keep the sleeve short past the collar: an equal length either side of the plates reads as a pipe, not a bar. Plates slide on (`.loaded-bar.loading`) only when the lift/load changes, keyed by `#hero-lift[data-bar-key]`, so routine `updateDashboard()` calls don't replay it.

### Program editor (the lifter's own programs)
`scripts/program-editor.js` + `styles/program-editor.css` are the whole feature. Programs made there are stored in `userPrograms` under `User_<timestamp>` ids and merged into `db` at boot (the `initApp` wrapper), so they behave like any database program: week spine, day tabs, Program Management, Home hero, progress. They are **not** `Custom_*` (single-session templates), so every `startsWith('Custom_')` check correctly leaves them alone. No Python inject or hardcoded card is needed for them.

- **Entry points.** Library ▸ Custom ▸ "New program" and the pencil on a program's card (`userProgramsLibraryHtml()`, called by `updateLibraryUI`); Program Management ▸ "Edit Program" (`openProgramEditor(currentProgram)`). `openProgramEditor()` with no id starts a new program, with a `User_` id edits it, and with a built-in id offers an editable **copy** (`copyOf` holds the source id; built-in programs themselves are never changed).
- **The panel** is a fixed full-screen `#program-editor` (z-index 1700), not a `<dialog>`: `showConfirm()`'s modal (z-index 2000) has to sit above it. It edits a deep copy (`ed.prog`) and writes nothing until Save. Typing updates the copy in place with no re-render (`onInput`, so fields keep focus); buttons mutate and re-render (`onClick`, `data-act`). Week and day keys are renumbered 1..n after a delete.
- **Fields.** Per block: sets, reps, target RPE, percentage (entered as %, stored as a fraction) and kind (`top` / `backoff` / `acc`). Anything the editor does not show (`restSec`, `durationMin`, `amrap`, `percentageReference`, `tmProgression`, `mode` ...) rides along untouched, so a copy of a built-in keeps its machinery. `validate()` names the week, day and exercise that is wrong and jumps there.
- **Progress.** A program cannot be edited while its session is running. Saved progress is keyed by week and day number, so if the layout changed (`layoutOf`) on a program with progress, Save asks first and then resets it like "Reset Entire Program" (history is kept).
- **Backups.** `userPrograms` is in `collectBackup` and is **merged** by `applyBackup`, never replaced. The Gist leaves out copies of built-in programs (`GIST_INCLUDES_PROGRAM_COPIES = false` in app.js): a copy is the encrypted program's content in the clear, and that must not sit on a third-party server. Copies stay on the phone and in exported files.

### Technique guide (squat, bench, deadlift)
`scripts/technique-guide.js` + `styles/technique-guide.css` are the whole feature: one `<dialog id="technique-guide">` in the app's own DOM and theme vars (no shadow root, no fetched manual; the old imported "Big Three manual" reader is gone). It opens from a main lift's title or its Technique button (`getTechniqueLift(name)` decides which lifts qualify, `openTechniqueGuide(lift, trigger)` opens it).

- **Schematic.** A side-view figure drawn in centimetres from the lifter's own segments (`body()`), animated by `play()` over each lift's `timeline`. Squat solves the torso angle that keeps the bar over midfoot (`sqCalc`), deadlift finds the hip from knee and shoulder (`dlCalc`), bench is a lying figure with a J bar path (`bpCalc`). One rep plays on arrival and rests on the key position (skipped under `prefers-reduced-motion`); after that motion is only Play/scrub.
- **My body.** Five sliders: height, thigh, torso, arm, shoulders. `techniqueBody` = `{ v:2, h, f, t, a, b, low, sumo, arch, w }`; `f/t/a/b` are `null` until set and follow height until then. The pre-rework shape (`inH`, `inW`, …) is converted on load.
- **Width (grip and stance).** `widths(lift, b)` is the one source of every grip and stance number: each measure has a `start` computed from the body and the style (low/high bar, conventional/sumo), a usual band (`lo`/`hi`), and text for when to go wider or narrower and how to check. Grips are always **between the index fingers**, stances **between the heels**; `ringMark(v)` turns a grip into a finger-on-the-ring landmark. A slider overrides the start and is saved in `techniqueBody.w` (`{ bg, sgl, sgh, ssl, ssh, dgc, dsc, dgs, dss }`, missing key = follow the body); the conventional deadlift grip follows the stance until set by hand. Setup and the bench schematic (`bpCalc`) read the same values, so never compute a width anywhere else. `widthPlan()` draws the front view to scale across; `syncWidths()` patches the tab in place so a slider keeps its drag (don't re-render the panel on `input`).
- **Bench forearm.** In `bpCalc` the elbow sits under the bar for the whole rep (forearm vertical from the side) and its height is solved from the real arm lengths. Don't go back to a free 2D IK: it drew the forearm at 45° on the chest.
- **Setup / Cues / Fixes.** All copy lives in the `GUIDE` object. Setup is a numbered sequence whose `.tg-mine` numbers (grip, stance) come from the body. Cues are grouped by phase of the rep; the group for the phase on screen is highlighted, and tapping a phase holds the figure there. Keep it short: one or two cues a phase, a line of why each.
- **Pinned cues.** Up to two per lift (`techniqueCues` = `{ squat: [id], bench: [], deadlift: [] }`). `techniqueCueHtml(lift)` renders them in place of the word "Technique" on the workout card (`[data-technique-cue]`), refreshed when the dialog closes. Both keys are in `BACKUP_PREFERENCES`.
- **Notes.** The fifth tab is a free-text field per lift (`techniqueNotes`, saved on every `input` with no re-render so the field keeps focus), where the lifter writes the variant that won a technique test. Five tabs are tight at phone width: the tab gap shrinks under 600px and 350px, and under the two-column layout.

### Meet vernacular (judges' lights + calls)
Three white lights (`.judge-lights`) mark a good lift: the PR toast ("Good lift, new best") and the workout summary (`.judge-lights-lg`, lit one at a time each time `#summary-screen` becomes active). Three red lights (`.judge-lights.red`) are the below-reference-1RM toast ("No lift"). The rest timer shows "Bar is loaded" when finished (`.timer-call`, also the notification title in `app.js` and `sw.js`), and the finish slider reads "Slide to rack it". Keep this vocabulary consistent when adding copy.

### Plate strip
Barbell load cells carry `<button class="plate-btn"><span class="plate-strip" data-load="…"></span></button>` — the strip is a band along the bottom of the load field and **is** the plate-calculator button (the balloon is the only way into the gym-inventory settings, so it must stay reachable). It is painted by `paintPlateStrips()` with the per-side plates (`platesPerSide`, same greedy breakdown and inventory colours as the plate balloon) on a fixed 120 kg/side scale. Loads written by code fire no `input` event, so a delegated document `click` listener repaints on the next tick, plus once at the end of `renderWorkout`.

**Plate-loaded machines and landmines.** Two equipment modes beside `bb` (chip cycle BB → Plates → 1 side → 1DB → 2DB → Cable, BW first for bodyweight lifts): `plate` loads both sides over the exercise's own empty weight (leg press, hack squat, specialty bars), `plate1` loads ONE side (landmine). The empty weight lives in `equipmentBase` (`{ [canonicalName]: kg }`, in backups, canonicalised with `equipmentModes`) and is set from the "Empty 40 kg" / "Set empty weight" chip (`editEquipmentBase`). `plateLoading(exName)` is the one description of how a lift is plated (`{ mode, sides, base (lifter's unit), baseSet }`, null when it takes no plates); `plateBreakdown(weight, cfg)` is the one greedy breakdown, used by `platesPerSide(kg, exName)` (no name = the barbell, for the hero), the strip, the balloon and the warm-up badges. `roundForEquipment` rounds these modes to empty weight + whole steps of `sides ×` the smallest active plate, so an odd 37 kg sled gives loads that can actually be built. Keep `plateLoading`/`plateBreakdown` between `function platesPerSide(` and `function paintPlateStrips(`: `review_fixes_test.cjs` loads that slice.

The MYO and DROP toggles are **not** in the header — they live below the title in the same row as the equipment mode chip (`.eq-cycle-chip`), accessory-only. This keeps the title centered regardless of accessory vs main lift. See Program-level propagation for how they work.

### Timer
Rest timer counts down to 0, beeps, then continues counting up (overtime). The display always shows absolute value — no minus sign — so `00:30` means either "30 seconds left" or "30 seconds overtime" depending on context. The `.finished` class on the banner signals overtime.

**Background alarm (SW-scheduled):** Android freezes a backgrounded PWA, so the in-page timer can't beep until the app is reopened. `startTimer`/`adjustTimer` post `{action:'scheduleTimer', delay}` to the service worker, which holds a `setTimeout` alive via `event.waitUntil` (~5 min max) and shows the "Rest Complete" notification on time even while the page is frozen — unless a visible client exists (then the page's own beep handles it). `closeTimer`/`completeTimer` post `cancelTimer`. A rest longer than the worker can hold (`MAX_ALARM_MS`, 4.5 min) but within `EARLY_WARNING_MS` (1 min) of it still gets an alert: it fires at the limit and reads "30 seconds of rest left" (the 5-minute rest after an RPE 9+ main lift is the common case). Only longer rests are refused with `timerAlarmTooLong`. **Do not reintroduce the looping silent `<audio>` "Spotify hack"** — it held Android audio focus for the whole rest period, ducking the user's music, and didn't reliably keep the page alive anyway.

**Beep (audio focus).** The ding is **Web Audio, not an `<audio>` element** — `playBeep()` builds two oscillator pips on a single lazily-created `beepCtx`. An `HTMLAudioElement` asks Android for *media* audio focus, which ducks the user's music and, because the element stays registered as a player, frequently never un-ducks. The context is:
- unlocked once inside a real user gesture (`unlockBeep()`, wired to a capturing `pointerdown` listener and called from `startTimer`), then
- **parked** (`parkBeepCtx()` → `ctx.suspend()`) 800ms after each beep and on `closeTimer`. A suspended context holds no audio focus, so the OS restores the user's music volume.

**Do not go back to `new Audio('./assets/audio/ding.mp3')` or the muted-play priming hack.** `navigator.audioSession.type` is `'ambient'` (mix without ducking) — *not* `'transient'`, which is the spec's *duck-others* mode.

`localStorage.timerSoundEnabled === 'false'` silences the beep entirely (Settings ▸ 🔔 Timer Sound); vibration and the SW notification still fire. TTS (`ttsEnabled`) is a separate toggle and only speaks while `!document.hidden` — Android's TTS engine takes media focus, and speaking from a backgrounded page is the case where the duck reliably fails to lift.

### Screen wake lock
`requestWakeLock()`/`releaseWakeLock()`/`syncWakeLock()` (top of app.js, near the visibilitychange handler) keep the screen on **only while a workout is active**. `syncWakeLock()` is called from `updateBanners()` and `updateDashboard()` — every start/resume/finish/cancel path funnels through one of those, so no per-site release calls are needed. The OS drops the lock whenever the page is hidden; the `visibilitychange` handler re-acquires it on return if `activeWorkout` is set.

### Overflow / mobile layout rules
- All `position: fixed` banners/toasts that size to content must have `max-width: calc(100vw - Xpx)` and `box-sizing: border-box`.
- **Touch targets are 44px minimum.** Where a control must stay visually small (`.check-circle`, `.eq-cycle-chip`), keep the box size and pad the *hit area* out with a centred transparent `::before` — don't shrink the target.
- Anything that handles its own horizontal drag must be listed in `SWIPE_ZONES` (the tab-swipe handler), or swiping it also switches tabs.
- Text nodes inside flex items that could be long must have `min-width: 0` on the flex item and `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` on the text element.
- SBD swipe wrappers need `display: flex` to prevent red background bleeding below shorter cards in the same flex row.

## Key conventions
- Version format: `YYYY.MM.DD.HHMM` — generated automatically by `deploy.py`. `deploy.py` fails loudly if a version pattern doesn't match (a silent no-match ships a stale cache-buster) and exits cleanly with a clear message when there is nothing to commit.
- **Line endings: LF everywhere**, enforced by `.gitattributes` (`* text=auto eol=lf`). Without it a Windows checkout produced a whole-repo phantom diff.
- **Units.** Everything stored or calculated is **kg**. In lbs mode the load, bodyweight and 1RM *fields* show and accept pounds, and the UNIT BOUNDARY helpers at the top of app.js are the only place the two meet: `kgFromEntry(text)`, `entryFromKg(kg)`, `loadFieldKg(input)`, `setLoadField(input, kg)`, `loadFieldKgString(input)`. **Never `parseFloat()` a load field or assign its `.value` directly.** The session blob, `lastUsedWeights` and history hold kg. `roundForEquipment()` rounds the pound value in lbs mode (5 lb bar or single dumbbell, 10 lb pair, 1 lb stack) and returns kg; compare loads with a tolerance, not `===`. Plates and bar are kept per unit (`getActivePlates()` / `getBarbellWeight()` return the lifter's unit, `platesPerSide(kg)` converts, `barbellKg()` for kg maths); a pound plate's `s` is the kilo plate it is drawn like (`plateSize(p)`). Read-outs still go through `kgDisp()`/`unitSuffix()`.
- **Custom workouts** (`Custom_*`, single-session templates in `customPrograms`). "Start an empty workout" only creates the program in memory; `persistCustomProgram()` writes it once it is started or gets an exercise, and `isAbandonedEmptyWorkout()` prunes never-used empty ones at boot. One built-in template, **Technique test** (`Custom_technique_test`), is seeded once (`seededTemplates_v2`): squat, bench and deadlift, each a feeler triple at 80% and then triples at 85% (about RPE 7.5) at the same load, A B B A (A B A for deadlift), to compare technique variants on a rest day. Its blocks use `pct`, **not** `targetRpe`: a `targetRpe` block makes the target-set engine add a heavier set when the logged RPE is under target, which breaks the same-load comparison. They are `backoff`, not `top`, so a worse variant logged at RPE 8.5 does not get the "No lift" toast. The old Caroline Girvan template is deleted on every boot (`Custom_caroline_girvan_fb`). **Sharing** (the end of app.js, `openWorkoutShare(pid)` / `openWorkoutImport()`): each single-workout card has a share button that opens `#workout-share`, a bottom sheet with a preview (exercises, sets × reps) and two ways out, **Share as file** (`gomu-<name>.json`, `{ app: 'gomu-trainer', kind: 'workout', v: 1, workout: { name, weeks } }`, through the share sheet or else a download) and **Copy as text** (the same JSON in Base64). "Import a workout" takes a file or pasted text, including the old Base64 `{ pid, data }` format (`parseSharedWorkout`); it is validated with `isValidProgram()`, always lands on a free `Custom_` id with a free name (" (2)", " (3)"), is put in `db` immediately, and errors are shown in the sheet, never with `alert()`. At boot a stored program can never replace a built-in one. Single-workout cards carry no weeks/days meta.
- All programs live in `Programs/` and are listed in `Programs/programs-list.json`.
- `scripts/app.js` is not minified or bundled — edit it directly.
- Tests: `node --test --test-concurrency=1 tools/*.cjs` (no linter). `review_editor_test.cjs` is a third browser test (same Playwright rule as the two below). The video test is sensitive to load and has failed once when run straight after another browser test; rerun it alone before believing a tracking failure. The suites load slices of app.js by marker text (`section(start, end)`), so keep markers such as `// --- UNIT BOUNDARY ---`, `// --- HTML ESCAPE ---`, `function generateSummary(` and `async function bootWithPassword` where they are, and do not assign to `window` inside a slice a `window`-less context loads. `review_technique_test.cjs` and `review_video_browser_test.cjs` drive a real browser and need Playwright on `NODE_PATH` (installed globally here: `NODE_PATH="$(npm root -g)"`); without it they print `SKIPPED` and exit 0, which is **not** a pass. Run serially: with both browsers decoding video at once the video test has timed out.
- Dates and thousands separators are formatted with an explicit `'en-US'` locale. Never pass `'default'` or nothing: the UI is English and a device locale gave "lug ago set" month labels next to English copy.
- On this Windows machine `python` has no `cryptography` module; run the deploy as `py tools/deploy.py "message"`.
- Fonts: **Sofia Sans** (body, `--font-body`) and **Sofia Sans Extra Condensed** (display numbers, exercise titles, timer — `--font-display`). One superfamily, two widths, loaded from Google Fonts. Use the vars in CSS; small chips/pills stay in the body face because the condensed cut is hard to read under ~14px.
- Z-index layers: nav bar `1500`, data sheet overlay `1600`, data sheet `1601`, modals above that, undo toast `1601`.
