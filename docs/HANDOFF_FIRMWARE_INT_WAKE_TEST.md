# Prompt for the software agent: BMI160 INT1 deep-sleep wake test sketch

Written 2026-11-25 by the hardware advisor. Copy everything below the line into the software agent.

---

You are working on LiftIQ (BLE rep counter: XIAO ESP32-C3 + GY-BMI160 breakout, magnet-mounted on a weight-stack plate).
Read `docs/HANDOFF_HARDWARE.md` and `hardware/v2/PINOUT_V2.md` first. Task: write a **standalone test sketch** that proves the
BMI160 interrupt line can wake the ESP32-C3 from deep sleep. This is a bench test, not a product feature.

## Hard rules (from the owner)

- Do **not** edit `firmware/LiftIQ_BLE/`, `app/` or `tests/`. The BLE protocol is frozen and the released app must keep working.
  The sketch is a new, separate folder: `firmware/archive/`-style, e.g. `firmware/tests/int_wake_test/int_wake_test.ino`
  (create `firmware/tests/` if needed; no other files outside it, except a short change-log entry in `docs/DEVELOPMENT.md`).
- Do **not** commit, push, or flash anything without asking the owner first. Do not download or install libraries without asking:
  prefer plain `Wire` register access (the existing firmware already reads the BMI160 that way; `DFRobot_BMI160` is only used for init there).
- Mark every claim in your report as **verified** (checked in a datasheet or on hardware), **estimated** or **unknown**.
  Check register addresses and bit fields in `hardware/datasheets/BMI160.pdf` (BST-BMI160-DS000-09, rev 1.0); do not trust memory.

## Hardware (new pinout, as built)

| Signal | XIAO pad | GPIO | Notes |
|---|---|---|---|
| I2C SDA | D4 | GPIO6 | BMI160 at address 0x68 (SAO = GND) |
| I2C SCL | D5 | GPIO7 | |
| **BMI160 INT1** | **D1** | **GPIO3** | the wake source. Push-pull output of the chip, wired straight to the pin |
| Battery sense | D2 | GPIO4 | ADC1_CH4. Divider 22 k / 22 k (ratio 2) + 100 nF. Unchanged `PIN_BATTERY = 4` |

CS is tied to 3V3 (I2C mode), INT2, OCS, SCX, SDX are unconnected. The breakout probably has its own I2C pull-ups (3.9 kohm). No LED, no other wiring.
GPIO3 is an RTC IO pin of the ESP32-C3 (verified in the Espressif datasheet v2.5), but the datasheet text does not state which pins can wake
from deep sleep. **Whether GPIO3 wakes the chip is exactly what this test must establish**; check the ESP32-C3 Technical Reference
Manual or the Arduino-ESP32 / ESP-IDF sleep docs for the right API (on the ESP32-C3 it is expected to be the GPIO deep-sleep wakeup API, e.g.
`esp_deep_sleep_enable_gpio_wakeup(...)`, not `ext0`/`ext1`; confirm this, I have not).

## What the sketch must do

1. **Boot.** Start Serial (USB CDC, 115200). Print a banner, the reset reason and the **wake-up cause** (`esp_sleep_get_wakeup_cause()`),
   and a boot counter kept in RTC memory (`RTC_DATA_ATTR`).
2. **Init the BMI160 over I2C** (SDA 6, SCL 7, 0x68). Read CHIP_ID (expect 0xD1) and print it; stop with a clear message if it is wrong.
   Put the accelerometer in a **low-power mode** that keeps working while the ESP32 sleeps (check the PMU/ACC_CONF requirements for the
   motion interrupt in the datasheet). The gyro may stay suspended for this test.
3. **Configure INT1** for a motion event:
   - enable one motion interrupt (any-motion; or significant/no-motion if the datasheet shows it fits better) with a threshold and duration
     that can be changed by constants at the top of the file;
   - map it to **INT1**; set INT1 output enabled, **push-pull**, **active high**;
   - use **latched** interrupts so the pin stays high until the firmware clears it, and clear it after wake by reading INT_STATUS
     (state in your report which the datasheet says clears the latch).
4. **Wait for stillness, then sleep.** After boot, wait until the sensor has been still for N seconds (default 5 s, constant), print a countdown,
   confirm INT1 reads low (`digitalRead(3)`), then arm the wake source on **GPIO3, wake on HIGH**, and enter **deep sleep**.
   If INT1 is already high before sleeping, clear it, and do not sleep with the line asserted (the chip would wake immediately).
5. **After a wake**, print the wake cause, the BMI160 INT_STATUS bits that caused it, the time slept (RTC timer or `millis` is not valid
   across deep sleep, so say how you measured or that you did not), clear the latch, and run steps 2 to 4 again, so the test repeats.
6. **Battery sanity line** on each boot: read GPIO4 with `analogReadMilliVolts`, multiply by 2, print the cell voltage estimate. This is only to
   confirm the D2 wiring; do not change calibration code.
7. A short **timeout wake** (RTC timer, e.g. 60 s, constant) so a missed interrupt is visible as `wake cause = TIMER` instead of a hang.

## Acceptance (what the owner will do on the bench; report what you could and could not verify)

- Still board: sleeps and stays asleep for the full timeout; cause on wake = TIMER.
- Tap or shake the board: wakes within about a second; cause = GPIO; INT_STATUS shows the motion bit; the sketch re-arms and sleeps again.
- Repeat at least 10 sleep/wake cycles without a stuck-high INT1 or an immediate re-wake.
- Deep-sleep current is for the owner to measure (you cannot). Note in the report that the battery divider (22 k + 22 k) alone
  draws about 95 uA at 4.2 V (see `hardware/v2/PINOUT_V2.md`), so the total will be dominated by it.

## Report back

State: the file path, the exact register values written (with the datasheet page for each), the wake API used and where you verified it,
what you tested on hardware vs what is untested, any threshold/duration values that worked, and anything that looks wrong in the
wiring documentation. Ask the owner before compiling for upload if a toolchain install is needed.
