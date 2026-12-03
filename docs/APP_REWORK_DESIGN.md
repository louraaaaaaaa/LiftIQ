# LiftIQ app rework: openGym look and catalogue, live per-set reps

Status: accepted 2026-12-02 (owner: live per-set recording, keep the vanilla JS app); R1-R4 done in `app/dev` (uncommitted), R5 (phone check with the sensor, stable release) open
Last reviewed: 2026-12-02
Replaces as the main direction: the openGym fork (`docs/SESSION_RECORDING_DESIGN.md`, stages 1-4). The owner tried the fork with
the real sensor and missed the live rep count; the hands-off session flow only shows reps after Stop.

## Decisions

- **App:** the LiftIQ dev app (`app/dev`, no build step, plain ES modules) stays the product. The stable app changes only through
  `tools/release-app.mjs`, as before.
- **Recording:** live, set by set. Start a set from its row, the phone shows the reps as they happen, Stop fills the row. The
  existing capture, live counter and analysis (`WorkoutMachine`, `analysis/auto.js`) are kept.
- **Look:** openGym's layout and visual language, rebuilt in plain HTML/CSS/JS: dark theme, rounded cards, bottom tab bar with a
  raised centre Start button, the workout screen with one card per exercise and a set table (weight and reps steppers, a done
  circle), bottom sheets for pickers. openGym is AGPL-3.0 like LiftIQ, so taking its design and small pieces of code is allowed
  with attribution (`NOTICE` entry in `app/README.md`).
- **Exercises:** openGym's catalogue text (5,632 exercises; names, body part, equipment, muscles, description, steps). Ids are
  the same four-digit ids LiftIQ already stores as `ds-<id>` for the 1,324 ExerciseDB entries, so saved workouts keep working.
  Text licences: ExerciseDB entries MIT, everything else openGym's AGPL.
- **Media:** openGym's pictures and animations are licensed to openGym only and are **not** used. The existing optional runtime
  links to the open dataset's media (1,324 entries, Settings switch) stay as they are; the new entries show LiftIQ's pictograms.
- **Not taken from openGym:** plans/routines, stats, body weight, sync, accounts, coach, translations (English only for now).

## Screens

| Tab | Content |
|---|---|
| Home | Sensor card (connect, battery), Start workout, last workouts |
| History | Past workouts (as now), set details and CSV export |
| Start (centre) | The workout screen |
| Exercises | The catalogue: search, body part / type / equipment chips, sensor-support badge, exercise detail sheet |
| Sensor | Connection, settings, about (as now) |

Workout screen: header (close, title, elapsed time and sets done, Finish), one card per exercise (name, tags, set table). A set
row has weight, reps and a done circle like openGym, plus a sensor button when a sensor is connected and the equipment is
supported or experimental. The sensor button opens the live set view (big live rep count, Stop); after Stop the review (detected
reps, speed, setup pull) confirms into the row, marks it done and starts the rest timer. Rows can also be ticked by hand.

## Data

- Workouts keep the current IndexedDB shape (`workouts` with `blocks`, `sets`, `setSamples`). Planned rows that are not done yet
  are stored on the block as an additive `plan: [{ kg, reps }]`; History reads only done sets, so old workouts are unchanged.
- The catalogue is built by `tools/exercise-db/build-opengym-index.mjs` from a pinned commit of openGym's `catalogue/exercises`
  into `app/dev/assets/exercise-db/` (same compact format, plus `d` description and `src`).

## Stages

1. R1 catalogue: build script, generated index, loader and library tests on the new data.
2. R2 shell: design tokens, tab bar, cards, sheets, Home and Exercises screens.
3. R3 workout screen: exercise cards with set tables, add exercise sheet, live set from a row, review into the row, rest timer.
4. R4 History and Sensor screens restyled; remove the old Train step pages.
5. R5 check on a phone with the sensor; then a stable release through `tools/release-app.mjs` on the owner's go.
