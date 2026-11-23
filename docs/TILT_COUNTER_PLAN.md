# Plan: tilt-based rep counting and per-machine mount type

Status: T1-T5 done 2026-11-23 (dev app only); T6-T8 open. Owner decisions are marked **[D]**.

## Why
Gym session 2026-11-23 (`data/recordings/app-sessions/23-11-2026/`): on the lat pulldown and T-bar row the sensor rotates with
the arm, so the vertical pulse counter (`analysis/pulses.js`, `analysis/live-counter.js`) found 0-1 reps in all 14 sets. The seated
row (cable stack) still works. A tilt-angle method finds one clean excursion per rep on the rotating machines (prototype:
`tools/livesets/analyze_tilt_sets.py`).

## Design
1. **Mount type per exercise**: `mount: "stack" | "rotary"` on each exercise in `app/dev/exercises.js` (seed: seated row, cable curl,
   pushdown = stack; lat pulldown, T-bar row, pec deck, leg press... = unknown, default `auto`). Custom exercises get `auto`.
2. **`auto` mode**: after the ready check, pick the method from the first moving seconds: if the motion is mainly along gravity
   (dynamic-acceleration principal axis within ~35 deg of gravity, as in the seated row: cos 1.0) use pulses; if the gravity
   direction itself swings by > 15 deg, use tilt. The chosen method is shown in the review and stored on the set.
3. **Package module `analysis/tilt.js`** (source of truth in `packages/liftiq-sensor`, vendored as usual):
   - `analyzeTiltSet(samples, options)`: 0.3 s smoothing, angle to the resting gravity direction, peak finding (prominence >= 3 deg and
     >= 0.6 x the 75th percentile, 1.2 s refractory), per-rep range of motion, peak angular speed, rise and fall time.
   - `createTiltLiveCounter()`: causal version (a peak is confirmed once the angle has fallen by 50% of its prominence).
   - Same result shape as `analyzeSet` plus `method: "tilt"`, so review, history, CSV and the openGym `vbt` object only gain fields.
4. **Units**: tilt sets report range (deg) and peak angular speed (deg/s), not m/s. The report and the openGym `vbt` object carry
   a `unit` field; load-velocity comparisons only compare like with like.
5. **CSV**: header `# analysis_method: pulse|tilt` (additive; older readers ignore it). No BLE protocol or firmware change.
6. **Compatibility**: package and app only; the protocol and firmware stay frozen. Golden vectors from this session go in
   `tests/fixtures/` (3 stack, 4 lat pulldown, 3 T-bar sets with the expected counts below).

## Decision D1 (resolved 2026-11-23)
**The pull from rest never counts as a rep.** "From rest" = the upswing starts from the resting angle (trough before the peak < half the
working level between reps; prototype `trough_before()` in `analyze_tilt_sets.py`). With this rule the 14 rotary sets match the entered
counts in 9 cases; the misses are Miguel's lat pulldown sets 1-3 (entered one more than found, probably the pull from rest was counted
by him), your lat pulldown set 1 (+1 found) and Miguel's T-bar set 3 (+1 found). Treat those entered numbers as the uncertain side;
T1 records the expected counts per set (found counts, noted where the entered one differs). The review still offers the include switch.

## Work items
| # | Item | Where | Done when |
|---|---|---|---|
| T1 DONE | Golden fixtures and expected counts | `tests/fixtures/gym-2026-11-23-rotary/` | 14 rotary sets + golden.json (made by `tools/livesets/make_tilt_golden.py`) |
| T2 DONE | `analysis/tilt.js` + `test/tilt.test.js` | package | all 14 sets: counts, rep times (<0.03 s), range and speed equal the Python prototype |
| T3 DONE | Live tilt counter `analysis/tilt-live-counter.js`, causal | package | live count equals the offline count on all 14 sets; confirmation latency 0.4-2.0 s; the count can correct by one early in a set (warm-up nudge dropped once 3 excursions are known; the first rep appears one excursion late because the pull from rest is held back) |
| T4 DONE | `mount` field (seed: stack for seated row, pushdown, cable curl; everything else `auto`), `analysis/auto.js` (`chooseMethod`, `analyzeByMount`, `createAutoLiveCounter`), review/history/summary labels and chart in deg, `analysisMethod` on saved sets, CSV `analysis_method` + `tilt_angle_deg` | package, app/dev | Train flow counts a lat pulldown set live and in review (fixture replay, `app/dev/test/rotary-flow.test.js`); stack sets unchanged. Auto rule: 95th percentile tilt >= 8 deg offline, >= 12 deg live (stack sets <= 2 deg, rotary >= 18 deg). Override: T5 |
| T5 DONE | "Counted as" control on the review screen (Auto / Cable stack / Rotating arm): re-analyses the set, remembered per exercise in `settings.mountByExercise` (localStorage, applies to the next set's live counter). The exercise report (W3) does not exist yet: it must label units with `labelsFor()` when built | app/dev | `rotary-flow.test.js`: switch, remembered, beats the seed mount, edited count kept |
| T6 | Compat gates, constants guard, docs (`REP_ANALYSIS.md`) | tests/compat, docs | `npm run test:all` green |
| T7 | Stable release 1.2.0 via `tools/release-app.mjs` | app/stable | owner go/no-go after a gym test |
| T8 | openGym fork: same module vendored, `vbt.unit` | fork | later (P2) |

Order: D1, T1, T2, T3, T4, T5, T6, then a gym test with dev (localhost on the PC is not enough: use the phone via the stable
release), then T7. Out of scope: firmware counting (W4), a signed angle, joint-angle estimation.

## Risks
- The angle is unsigned and degrades when the arm is accelerating hard; the 0.3 s smoothing helps but fast reps may under-read.
- Mount position differs per machine and per day: `auto` must not fail silently, so the review always names the method and allows switching.
- Only one session of data (two people, two rotary machines): thresholds may need retuning on more machines.
