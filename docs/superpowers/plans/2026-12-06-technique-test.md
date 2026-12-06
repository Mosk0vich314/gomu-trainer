# Technique Test Workout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seed a "Technique test" custom workout (squat, bench, deadlift, ABBA triples at 85%), add a per-lift Notes tab to the Technique guide, and remove the Caroline Girvan template.

**Architecture:** The template is seeded in the `initApp` wrapper in `scripts/app.js`, the same way the Caroline template was. Notes live in `scripts/technique-guide.js` under a new localStorage key that is backed up through `BACKUP_PREFERENCES`.

**Tech Stack:** Vanilla JS, no build step. Browser tests with Playwright (`NODE_PATH="$(npm root -g)"`).

**Spec:** `docs/superpowers/specs/2026-12-06-technique-test-design.md`

## Global Constraints
- UI copy is English, uses the meet vocabulary, and escapes user text with `escapeHtml` before `innerHTML`.
- Colours come from theme vars only (`--accent-fill`, `--surface-sunken`, `rgba(var(--tint-rgb), a)`). No hardcoded surfaces.
- No commits by hand. Ship with `py tools/deploy.py "message"` **only after the user confirms**.
- Tests: `node --test --test-concurrency=1 tools/*.cjs`. A Playwright test that prints `SKIPPED` has not passed.

## Review Focus
1. A restored old backup that contains Caroline: the template must not come back (boot deletes it every time).
2. A restored backup carrying `seededTemplates_v1` must still validate (the key stays in `BACKUP_MIGRATIONS`).
3. Logging RPE 6 on a test triple must **not** add a target set (blocks have no `targetRpe`).
4. The lifter deletes the Technique test template: it must not be re-seeded (flag `seededTemplates_v2`).
5. Notes with `<script>` or quotes render as text, and survive closing and reopening the guide.

---

### Task 1: Seed the Technique test template, remove Caroline

**Files:**
- Modify: `scripts/app.js` (initApp wrapper, about lines 7934-7958; `BACKUP_MIGRATIONS` line 1151)
- Test: `tools/review_editor_test.cjs` (it already boots the app and calls `initApp()` in a browser)

**Interfaces:**
- Produces: `customPrograms.Custom_technique_test` and the localStorage flag `seededTemplates_v2`.

- [ ] **Step 1: Write the failing test** in `review_editor_test.cjs`, as its own block, following the file's existing `initApp` pattern:
  - Set `customPrograms = { Custom_caroline_girvan_fb: {...any valid program...} }` and remove `seededTemplates_v2`. Run `await initApp()`.
  - Assert `db.Custom_caroline_girvan_fb === undefined` and `'Custom_caroline_girvan_fb' in JSON.parse(localStorage.customPrograms) === false`.
  - Assert that `db.Custom_technique_test.weeks[1][1].map(e => e.name)` deep-equals `['Squat', 'Bench Press', 'Deadlift']`, every exercise has `type: 'main'`, and no block has `targetRpe`.
  - Assert the sets of the second block are `[4, 4, 3]`, all with `reps: 3, pct: 0.85, restSec: 210`. First blocks: `sets 1, reps 3, pct 0.80, restSec 150`.
  - Delete `Custom_technique_test` from `customPrograms`, run `initApp()` again, and assert it is **not** re-seeded.
  - Assert `BACKUP_MIGRATIONS` includes both `seededTemplates_v1` and `seededTemplates_v2`.

- [ ] **Step 2: Run** `NODE_PATH="$(npm root -g)" node --test tools/review_editor_test.cjs`. Expected: FAIL, because Caroline is still there and the template is missing.

- [ ] **Step 3: Implement.**
  - Delete the Caroline seed block. After reading `customProgs`, always `delete customProgs.Custom_caroline_girvan_fb` and save if it was present.
  - Seed `Custom_technique_test`, named `"Technique test"`, when `!localStorage.getItem('seededTemplates_v2')`, then set the flag.
  - Keep the `seededTemplates_v1` line. Add `'seededTemplates_v2'` to `BACKUP_MIGRATIONS`.
  - Block `type: 'top'`. Notes, verbatim:
    - Squat / Bench Press: "Technique test. Change one thing only (grip width, stance, foot angle...). Set 1 is a feeler at 80%. Then four triples at the same load, 85% (about RPE 7.5): sets 1 and 4 are variant A, sets 2 and 3 variant B. Log RPE on every set and tap the set number to note the variant. Same load, lower RPE wins. Repeat the test once before you switch, then write the winner in the technique guide's Notes."
    - Deadlift: the same text, but "three triples" and "sets 1 and 3 are variant A, set 2 variant B".

- [ ] **Step 4: Run** the same command. Expected: PASS, no `SKIPPED`.

### Task 2: Notes tab in the Technique guide

**Files:**
- Modify: `scripts/technique-guide.js` (header comment, tabs list about line 538, click/input listeners about lines 548-570, `renderPanel`)
- Modify: `styles/technique-guide.css` (`.tg-notes` textarea)
- Modify: `scripts/app.js:1150` (`BACKUP_PREFERENCES` += `'techniqueNotes'`)
- Test: `tools/review_technique_test.cjs`

**Interfaces:**
- Produces: localStorage `techniqueNotes` = JSON `{ squat?: string, bench?: string, deadlift?: string }`, each string at most 2000 characters.

- [ ] **Step 1: Write the failing test** in `review_technique_test.cjs`, after the guide is open on Bench:
  - Click `[data-tab="notes"]` and fill `.tg-notes` with `'Grip: ring finger on the ring, 7.0 vs 7.5 <b>x</b>'`.
  - Assert `JSON.parse(localStorage.techniqueNotes).bench` equals that string.
  - Switch to the Squat lift and assert its `.tg-notes` value is `''`. Switch back to Bench and assert the value is restored.
  - Close and reopen the guide, assert the note is still there, and assert that no `b` element exists inside `.tg-panel`.
  - Assert `BACKUP_PREFERENCES.includes('techniqueNotes')`.
  - Make sure the existing tab-count assertions still hold.

- [ ] **Step 2: Run** `NODE_PATH="$(npm root -g)" node --test tools/review_technique_test.cjs`. Expected: FAIL, no Notes tab.

- [ ] **Step 3: Implement.**
  - Add `['notes', 'Notes']` as the fifth tab. The `renderPanel` branch renders a `<label>` with "What worked for you on the <lift>: grip, stance, cues. Saved on this phone and in backups." and a `<textarea class="tg-notes" maxlength="2000" rows="8">`.
  - Set the textarea's value via `.value`, not by interpolation.
  - The `input` listener saves `techniqueNotes[view.lift]` on every input, with no re-render, so focus is kept.
  - CSS: full width, `var(--surface-sunken)` background, `var(--text-main)`, 1px `var(--border)`, 12px radius, 16px font (no iOS zoom).
  - Check that five tabs fit at 390 px width. If not, tighten the tab padding in CSS. No horizontal scroll.

- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 3: Docs, full test run, deploy on confirmation

- [ ] **Step 1:** Update `CLAUDE.md`:
  - In Key localStorage keys, add `techniqueNotes` and `seededTemplates_v2`. In the existing `seededTemplates_v1` line, note that it is now kept only for backup validation.
  - In the Technique guide section, add one line on the Notes tab.
  - In the custom-workouts convention, add a line on the Technique test template: pct blocks on purpose, not targetRpe.
- [ ] **Step 2: Run** `NODE_PATH="$(npm root -g)" node --test --test-concurrency=1 tools/*.cjs`. Expected: all pass, no `SKIPPED`. Rerun the video test alone if it times out.
- [ ] **Step 3:** Ask the user. On yes, check that `scripts/database.js` is current (see memory: deploy DB sync pitfall), then run `py tools/deploy.py "Technique test workout (ABBA triples at 85%), Notes tab in the technique guide; Caroline Girvan template removed"`.
