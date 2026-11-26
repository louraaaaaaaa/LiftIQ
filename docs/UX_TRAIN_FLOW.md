# Train flow: UX contract (app/dev, W2b)

Status: reference
Last reviewed: 2026-11-26
Purpose: UX contract of the dev app's Train flow (W2b). Reference implementation, superseded by the openGym integration; kept for the analysis/BLE/session logic it exercises (ready check, session machine, set review).

Gym use: one hand, sweaty fingers. Targets are at least 44 px (primary actions 64-88 px), high contrast, no pop-ups, modals or `confirm()` anywhere in the flow (destructive actions show an inline "<question> [Yes] [No]" row, focus on No). The Lab and debug panel are not part of the flow. Copy is sentence case, without all-caps labels; monospace is only used for numbers and raw data.

## Navigation
- Bottom nav: **Train | History | Sensor**. It is hidden while a set is recording (Stop set is the only primary control then).
- Header button (top right): "Connect sensor" while not connected (one tap connects); once connected it shows the sensor name and battery, and a tap opens a small panel with Disconnect. It is the only connect control outside the ready check and the Sensor page.
- Persistent **workout header** (from the weight stage on): Back, machine name, `Set N · kg` (kg only when known), sensor chip. (The six-step stage stepper was removed on 2026-11-26.)
- Back (button, browser/Android back): one stage back via History API (`pushState` per stage, `popstate` = step back). Rules: Ready -> Weight -> Machine; Set -> inline "Cancel this set? The recording is discarded."; Review -> inline "Discard this set? Its data is deleted."; Rest/Summary: back does nothing (sets are saved, use the buttons). At the Machine stage the browser leaves the app as usual. Nothing is ever discarded without the inline confirmation; state is persisted in IndexedDB for reload recovery.

## Stages
1. **Machine** (W2d, `docs/EXERCISE_DATA.md`): **Finish workout** (once a set is saved) and **Quick set** at the top -> Recent (up to 4) -> one search field (name, muscle, equipment); when the typed name is not in the library, an **Add "<name>" as a new machine** button appears under it (saved as a custom machine) -> chips **Stack machines** (default: supported equipment + own machines) / **All** -> collapsible Filters (body part, target muscle, equipment) -> list of 1,324+ exercises in pages of 40 with infinite scroll (one column cards: thumbnail, name, target muscle, equipment, attribution line for dataset pictures). Recently used exercises come first. Each card shows the user's photo, else the default example photo, else the pictogram.
2. **Weight** (optional, prefilled from the last set of that machine; empty = unknown): machine photo (own photo, else Wikimedia example, else pictogram) + name + last set, attribution line under the image, a note only when rep counting is experimental or not made for the equipment, target/secondary muscles and equipment for dataset exercises, collapsible **Show movement** (the animated GIF is requested only when opened, 180 px, with the Gym visual caption) and **How to do it** (English steps), big stepper (step from Sensor > Settings), **Continue** (Back returns to the machine list). Under "Photo, note, name": take photo / gallery / remove photo (own photos only, downscaled to 800 px JPEG, local), note, rename machine, remove custom machine.
3. **Ready check** (replaces the 5 s firmware calibration; no firmware command is sent): sensor card (Connect inline when offline; battery chip; the live acceleration panel only with developer tools on), live stillness ring from the stream (`ready-check.js`: all axes vary < 0.3 m/s^2 over 0.75 s and |a| looks like gravity, ready after 1.5 s still). **Start set** is enabled when connected; if pressed before the machine is still it arms: the button shows "Hold still... 1.2 s (tap to cancel)" and recording starts by itself. After 5 s without stillness a hint says the machine seems to be moving (never blocks). Gravity for the analysis comes from the recorded data (`estimateGravity`).
4. **Set**: giant live rep count with one line on what it counts, elapsed time, **Stop set**, **Cancel set** with inline confirm. A lost connection shows an amber banner; captured data is kept and Stop set leads to review.
5. **Review** (fits 375x812 without scrolling for the main controls): count, **Count the setup pull / pull from rest** switch, **Counted as** (Auto / Cable stack / Rotating arm), **Save N reps** / **Edit count** (stepper), editable weight, chart with a caption that names what it plots (vertical velocity or tilt angle), metrics, per-rep bars, Discard set (inline confirm).
6. **Rest**: set summary line, giant countdown (timestamp based; vibration, beep, flash at zero), -15 s / Skip / +15 s, **Next set**, **Change machine** (keeps the workout and earlier sets, starts a new block), **Finish exercise** -> summary table -> Next machine / Finish workout.

## Accessibility
Focus moves to the stage heading on every stage change (the set stage focuses its container, never Stop set); `aria-live` regions for the stage announcement, rep count, ready-check text and review messages; `prefers-reduced-motion` disables animations and transitions; inputs have labels.

## Developer tools
Behind the Sensor > About > "Developer tools" switch (stored locally, default off): Open Lab (raw capture), Calibrate firmware (the old calibrate path, `SessionMachine.startSet`), the debug panel, the live acceleration panel on the ready screen, and the firmware rep-detector thresholds in Settings (the app counts reps itself; the thresholds only drive the firmware's own count).

## Exercise data and previews (W2d)
All dataset previews are optional (Sensor > Settings > "Exercise pictures"; off = no network request) and always carry "© Gym visual — https://gymvisual.com/". The review screen shows a warning for exercises whose equipment is experimental or not supported by the rep analysis; starting is never blocked. Details and the licence status: `docs/EXERCISE_DATA.md`.

## Machine images
Default example photos (Wikimedia Commons, see `docs/IMAGE_CREDITS.md`, `app/dev/assets/machines/credits.json`) are applied through each exercise's `image` field `{url, credit, license, licenseUrl, sourceUrl, label, generic}`; the user's own photo always overrides it; the pictogram is the fallback. The attribution line "Photo: <author>, <license> - Wikimedia Commons" (linked to the source) is shown under the image on the weight screen and all images are listed under Sensor > About. The seed exercise `cable-fly` is now "Pec deck (machine fly)" (id kept, "cable fly" is still searchable).
