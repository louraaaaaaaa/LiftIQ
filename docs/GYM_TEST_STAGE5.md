# Stage 5 gym test: station sessions with two people

Status: prepared 2026-12-02, not run yet
Purpose: first real-sensor test of the hands-off session flow (`docs/SESSION_RECORDING_DESIGN.md`): one sensor, two people taking
turns, several sets, phone put away, sets split and assigned afterwards.

## Before the gym (at the desk)

1. **Flash firmware s0.5** (`firmware/LiftIQ_BLE`, board XIAO ESP32C3 or XIAO ESP32S3, default partition scheme: the session log
   needs its `spiffs` data partition). Serial monitor at boot should show `liftiq-fw s0.5`.
2. **Publish the fork**: push branch `liftiq` of `louraaaaaaaa/openGym` (never `main`); the `pages-liftiq.yml` workflow deploys it
   to https://louraaaaaaaa.github.io/openGym/. Open it on the phone in Chrome (Android, Web Bluetooth) once to load it.
3. **Desk check, 5 min**: shake the sensor to wake it, connect from the app within 15 s, open an exercise -> menu -> Today ->
   Sensor session. The sheet must show Placement and Start (not "This sensor cannot record sessions yet"). Start, move the sensor
   by hand for 2 x 20 s with a 15 s still rest between, Stop: the download should reach 100 % and the review show 2 sets.
   Use "Raw recording" once to check the CSV download works on the phone.
4. Battery charged; magnet mount; a second phone or a notebook for the ground truth below.

## In the gym

Two stations, one of each mount type, so both counting methods are exercised:

| Station | Placement in the app | Plan |
|---|---|---|
| A: cable/stack machine (seated row or cable pulldown) | Weight stack | 2 people x 3 sets, alternating |
| B: plate-loaded lever (T-bar row or lever lat pulldown) | On the machine -> the arm spot actually used | 2 people x 3 sets, alternating |

Per station:

1. Put the sensor on, wake it, connect, open the exercise's Sensor session. Pick the placement, enter both names (you first).
2. **Start session**, then put the phone away. Do not touch the app until everyone is done.
3. Take turns as you normally would. Load and unload plates between sets as usual (those bursts should show up as "ignored").
4. Write down the ground truth per set: who, reps, weight, roughly when. One line per set is enough.
5. When everyone is done, before taking the sensor off: open the app, **Stop session**, wait for the download.
6. In the review: compare sets found and reps against the notes, fix people and reps with the chips and Edit, set the weights,
   **Save my sets**. Download **Everyone's sets (CSV)** and **Raw recording**.
7. Take the sensor off.

Optional extra, if there is time: one person does two sets in a row (to test the rotation re-flow), and one disconnect test
(walk away from the sensor mid-session, come back, the sheet should pick up the running session).

## Bring back

- The two CSV files per station (`liftiq-session-<date>.csv`, `liftiq-session-raw-<date>.csv`), into
  `tests/fixtures/gym-<date>-sessions/` with the ground-truth notes as `README.md`.
- Anything odd: the time it happened and a screenshot.

## What counts as a pass

- Every real set found, none merged (two people's sets separated by a normal handover rest).
- Reps within +/- 1 of the notes on at least 10 of 12 sets.
- Plate loading not counted as a set (or listed under "ignored").
- The download completes (resends allowed); saved sets appear in the workout with the right reps and weight.
- The sensor did not fall asleep during the session.

## Known limits going in

- Handover rests shorter than 8 s merge two sets (the split's rest threshold).
- A lever placed on a pec deck (horizontal swing) cannot be counted by tilt; use the stack.
- Firmware s0.5 had only been compiled, never run on a board, before this test.
