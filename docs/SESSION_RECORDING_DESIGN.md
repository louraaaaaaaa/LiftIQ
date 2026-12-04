# Session recording: hands-off, multi-set, multi-person (redesign)

Status: accepted 2026-12-02 (S1 fork, S2 on-sensor logging, S3 rotation + review, S4 three.js); stages 1-4 done (2026-12-02; stage 2 compile-only, stages 3-4 with the simulator); 2026-12-03 also built into the LiftIQ dev app
(stage 3b below); stage 5 (gym test) next
Last reviewed: 2026-12-03
Purpose: redesign of the sensor workflow on top of the openGym layout. Replaces the per-set "Record with sensor" flow (P1 spike,
`docs/OPENGYM_INTEGRATION_DESIGN.md`) and the dev app's Train flow (`docs/UX_TRAIN_FLOW.md`).

## Why
Today every set needs the phone: pick machine, ready check, Start, Stop, review. In the gym the owner wants to clip the sensor
on, do all sets (alone or with X people, Y sets each, taking turns) and only take it off at the end. The phone should be needed
twice: when the sensor goes on, and afterwards to review.

## The new model: one *station session* per machine visit
```
Put sensor on  ->  [phone] Machine + where the sensor sits + who trains (order)  ->  Start   (phone back in pocket)
   ... set, rest, set, rest ... (any number of people, taking turns)
Take sensor off -> [phone] Stop -> automatic split into sets -> review: who / reps / weight per set -> save to the log
```
- **Recording** covers the whole visit, not one set. No ready check per set; the still periods between sets are the gravity
  reference.
- **Set detection (post-processing):** activity segments separated by rests (still for >= ~8 s; tunable) are sets. Inside a set,
  reps use the method of the mount (pulse for stacks, tilt for rotating arms; `packages/liftiq-sensor`, already validated on the
  2026-11-23 session). The pull from rest is dropped (decision D1). Very short segments (adjusting the pin, re-racking) are
  proposed as "not a set" and can be restored.
- **People:** the person list and order are given at Start (default: just me). Sets are assigned round-robin in that order
  (A, B, A, B, ...). Review shows one row per detected set with a person chip; one tap changes it, and later rows follow the
  rotation from that row on. No signal-based identification in v1 (tempo/ROM clustering could suggest it later).
- **Weight:** per person, prefilled from their last set of the machine; editable per set in review.
- **Saving:** each person's sets become sets of that machine in the openGym log (the owner's own sets go to the active workout;
  other people's sets are kept as a session record and CSV, since openGym holds one profile). Per-set CSVs and the raw session
  file are kept for analysis.

## Sensor placement: machine models with spots
- **Stack machines** (seated row, pushdown, cable curl, lat pulldown on a cable): one spot, the top plate of the stack. No 3D.
- **Non-stack machines** (lever / plate-loaded / sled: chest press, shoulder press, leg extension, leg curl, pec deck, T-bar row,
  leg press, hack squat, smith): a small interactive 3D model per *machine type* (not per brand), orbit by drag, 2-4 highlighted
  spots (e.g. "end of the lever arm", "near the pivot", "on the sled"). The chosen spot sets:
  - the mount (`rotary` / `sled` / `stack`), which picks the rep method;
  - for rotary spots, the approximate distance to the pivot (r), so angular speed can also be shown as an estimated linear
    speed v = omega x r (labelled as an estimate);
  - the expected motion axis, which tightens set detection.
- The choice is remembered per machine and offered first next time.

## How the data gets from the sensor to the phone (decision S2)
| Option | Phone during the sets | Work | Risk |
|---|---|---|---|
| **A. Sensor logs on board** (recommended) | not needed; pocket, locker, flight mode | firmware: record accel at 50 Hz to flash (~1.1 MB/h; 4 MB on the XIAO), new additive characteristic for start/stop/download; motion wake stays off while logging | firmware + protocol additions (v1 stays frozen and working) |
| B. Phone streams the whole time | must stay awake, page open, within ~10 m | app only | Android stops a hidden page's Bluetooth; screen-on for 30-60 min drains the phone; one drop loses data |

A live rep count on the phone is still possible in A while the page is open (streaming in parallel), but nothing depends on it.

## Where it is built (decision S1)
The openGym fork (`github.com/louraaaaaaaa/openGym`, branch `liftiq`, React): a "Sensor session" entry on the workout screen,
a session sheet (setup, recording, review) in openGym's sheet style, and the review writing normal openGym sets (with the `vbt`
fields already used by P1). The LiftIQ dev app becomes a test bench only.

## Stages
1. DONE 2026-12-02. Post-processing: `packages/liftiq-sensor/src/analysis/session-split.js` (`splitSession`, `findSegments`,
   `activitySeries`, `assignPeople`), tests `test/session-split.test.js` with sessions rebuilt from the real gym sets
   (`test/session-fixtures.js`: still rests with sensor noise, a pin-change bump). Result: lat pulldown 8/8, T-bar 6/6 (with plate
   loading between sets), seated row 5/5 sets found, each with exactly the rep count of the set analysed on its own; the bumps and
   plate handling come out as "not a set". Defaults: activity = 1 s rolling std (max axis) > 0.1 m/s^2, rest >= 8 s ends a set,
   active >= 4 s and >= 2 reps make a set, 2 s padding. Found on the way: the pulse analysis flips its setup-pull decision on
   1e-14 s time errors (a window bound compares exact times); the splitter rounds its re-based times to 1 us.
2. DONE 2026-12-02 (compile-only, not on hardware). Firmware `liftiq-fw s0.5`: SESSION characteristic (protocol 1.2,
   `docs/PROTOCOL.md` section 6b), 50 Hz accelerometer log to the flash data partition (no file system; ~77 min on the XIAO
   default partition), START/STOP/DOWNLOAD/RESEND/ERASE/STATUS, recovery after power loss, no deep sleep while logging or
   uploading. App side `packages/liftiq-sensor/src/session-log-protocol.js` (commands, status, stream decoder and encoder,
   chunking; download reassembly shared with the Lab). Tests: protocol round trip, and a full path (gym session -> 16-bit
   flash format -> download with lost chunks and resend -> set split) that reproduces the per-set rep counts. The simulator
   transport for the fork moves to stage 3 (it is UI-side).
3. DONE 2026-12-02 (simulator only). Fork (`louraaaaaaaa/openGym`, branch `liftiq`, uncommitted): exercise menu > "Sensor
   session" sheet (connect, mount choice, people in order, Start; recording screen; download progress; review with person chips,
   rep edits, per-person weight, ignored movements that can be counted; "Save my N sets" into the exercise; everyone's CSV and the
   raw recording). Package: `BleClient` session characteristic (`onSessionChunk`, `writeSession`, `readSessionStatus`). Fork
   `vbt.unit: 'deg/s'` for tilt sets. Checked in the browser pane with the simulator: start, 4 sets, stop, lossy download,
   review (4 x 5 reps, Me/Miguel alternating), save fills the planned rows. The mount picker is a 3-way choice until stage 4.
4. DONE 2026-12-02 (simulator). Fork `machines.js` + `Machine3D.jsx` (three.js 0.170.0, lazy chunk): six machine types (cable stack,
   lever lat pulldown, T-bar row, leg extension, lever chest/shoulder press, leg press sled) with 1-3 spots each; a spot gives the
   mount and, on a lever, the distance from the pivot axis, used for an estimated linear speed (v = omega x r). Checked in the
   browser with a rotating-arm simulator recording (lat pulldown, 4 x 8 reps by tilt). To refine: the leg press model; more machine
   types (pec deck: arms swing about a vertical axis, which the tilt method cannot see, so only its stack spot should be offered).
3b. DONE 2026-12-03 (simulator only), after the move back to the LiftIQ app (`docs/APP_REWORK_DESIGN.md`). Dev app: the card's
   **Record this machine** opens a sheet (people 1-4 taking turns, your place in the turn, Start). While the page is open, the
   stream goes through a live set detector (`packages/liftiq-sensor/src/analysis/live-sets.js`, `createLiveSetDetector`: the
   `splitSession` rules applied causally on a trailing window; a set closes after 8 s still and gets the full offline analysis at
   once). The live screen shows the current set (whose turn, rep estimate, velocity graph) or the rest (whose turn next, your own
   rest = from the end of your last set, the average, per-person sets and rest), and the sets so far (tap a name to change who
   did it; later sets follow the turn from it). The phone can be put away: the sensor keeps logging, sets missed live are marked
   "not seen live" and come back from the download. **Finish machine** stops, downloads (lost chunks re-sent), splits, and opens
   the review (person chips, rep steppers, weight per person with yours from the card, "not counted" movements that can be
   counted, everyone's CSV); **Save my N sets** fills the card's planned rows (own rest stored as the set's rest). Older firmware:
   the phone keeps the stream in memory (page must stay open). Files: `app/dev/station.js` (state machine, persists across a
   reload), `station-review.js` (rotation, rows, summary, CSV; ported from the fork), `station-view.js`, `workout.addStationSets`,
   tests `app/dev/test/station.test.js` (a fake sensor speaking the real session protocol). Dev-only simulator `app/dev/sim/`
   (`?sim=1`, `&simRest=S`), left out of stable by the release tool.
5. Gym test with two people.

## Decisions
- **S1** where: openGym fork (recommended) or the LiftIQ app restyled like openGym.
- **S2** data path: A (on-sensor logging, recommended) or B (phone streams).
- **S3** people: rotation order at Start + one-tap correction in review (recommended), or tag every set by hand.
- **S4** 3D: three.js low-poly models (recommended; adds the `three` library, about 150 kB gzipped, loaded only on the placement
  screen) or flat 2D side views (no dependency, less clear).
