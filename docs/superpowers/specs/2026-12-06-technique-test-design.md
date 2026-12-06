# Technique test workout and technique notes: design

Date: 2026-12-06. Small change, approved in conversation.

## Why
The lifter wants a session for a rest day that tests technique variants (bench grip width, squat/deadlift foot position) on squat, bench and deadlift. It must be light enough for a rest day, but heavy enough that a better or worse variant changes how hard the lift feels. The winning variant should be remembered somewhere in the app.

## Goals
- A custom workout template "Technique test" with all three lifts. The lifter decides on the day whether to do all of it or only one lift.
- A place in the Technique guide to write down which variant won, per lift.
- Remove the seeded "Caroline Girvan Full Body" template, including from the phone that already has it.

## Non-goals
- No automatic "winner" calculation. The lifter compares the RPEs.
- No velocity tracking.

## Protocol (from the conversation and the literature check)
- Per lift: one feeler triple at 80% of the reference 1RM, then triples at **85%** (RTS 3 @ RPE 7.5) at the **same absolute load** for every variant.
- Order **A B B A** (squat, bench: 4 sets). Deadlift **A B A** (3 sets): it costs more.
- Rest 210 s between test triples, 150 s after the feeler.
- The lifter logs RPE per set and notes the variant in the per-set note. Same load, lower RPE wins. Repeat the test once before changing technique.
- Why: RIR/RPE estimates are more accurate closer to failure, in low-rep sets and in experienced lifters (Zourdos et al.; Casanova et al. 2025), so not lower than RPE ~7.5. Grip-width studies warn against scaling load to each variant's 1RM. ABBA puts one early and one late set on each variant, so fatigue does not favour either.

## Approaches
1. **Seeded custom template (chosen).** Same mechanism as the old Caroline template: `Custom_*` in `customPrograms`, seeded once behind a flag. No change to the encrypted database or the Library HTML.
2. A built-in program in `database.js` with a hardcoded card. Rejected: needs the encrypted database and the program progress machinery (weeks, completed days), which a one-off test does not need.
3. One template per lift. Rejected by the lifter: one template with all three.

## Decisions
- Blocks use `pct` (0.80, 0.85), **not** `targetRpe`. A `targetRpe` block triggers the target-set engine (`checkAndAddTargetRpeSet`), which adds a heavier set whenever the logged RPE is below target. That would break the "same load" rule. RPE 7.5 is stated in the exercise notes.
- Exercise names are the canonical "Squat", "Bench Press" and "Deadlift", so the 1RM, plate strip and technique guide link work. Accepted side effect: these sets appear in history, "Last time" and PR tracking like any other session.
- Notes: a fifth guide tab "Notes", one free-text field per lift, stored in `techniqueNotes` (`{ squat, bench, deadlift }`, strings, 2000 characters max), in `BACKUP_PREFERENCES`. The existing Width sliders already persist a chosen grip and stance.
- Caroline removal: the seed code goes, and boot deletes `Custom_caroline_girvan_fb` whenever it is present (that also covers restoring an old backup). `seededTemplates_v1` stays in `BACKUP_MIGRATIONS` because `validateBackup` rejects unknown migration keys.
