# v2 pinout: XIAO ESP32-C3 + GY-BMI160 breakout (I2C)

Recorded 2026-11-25 from the owner's EasyEDA schematic (`schematic_v2_easyeda.png`, same folder). This is the **current v2
direction**: no custom stacked board, only the existing XIAO and the BMI160 breakout, plus the battery switch and divider.
The earlier stacked-board work (BMI270 + MLX90393) is kept as a shelved option in `shelved-stacked-board/`. The owner's PCB exports for this build are in `gerbers/` and `gcode/`
(not checked against this pinout).

Tags: **[V]** verified in a datasheet in this repo (BMI160 `BST-BMI160-DS000-09` rev 1.0; Espressif ESP32-C3 datasheet v2.5,
read from a copy kept outside the repo), **[E]** my inference, **[U]** unknown.

## Connections (as drawn)

| Signal | XIAO pad | GPIO | BMI160 module pin | Notes |
|---|---|---|---|---|
| SDA | D4 | GPIO6 | SDA | I2C data |
| SCL | D5 | GPIO7 | SCL | I2C clock |
| `INT` | **D1** | **GPIO3** | **INT1** | Interrupt output of the chip. RTC IO pin of the ESP32-C3 [V] |
| `VBAT` (sense) | **D2** | **GPIO4** | n/a | Divider midpoint. ADC1_CH4 [V]. Same pin as the current firmware (`PIN_BATTERY = 4`) |
| 3V3 | 3V3 | n/a | 3V3 | Module powered at 3.3 V |
| GND | GND | n/a | GND | |
| n/a | n/a | n/a | CS | Tied to 3V3: selects I2C (datasheet recommends hard-wiring CSB to VDDIO) [V] |
| n/a | n/a | n/a | SAO | Tied to GND: I2C address **0x68** [V] |
| n/a | n/a | n/a | VIN | Not connected (feeds the module's regulator) [E] |
| n/a | n/a | n/a | INT2, OCS, SCX, SDX | Not connected. Unused INT pins: "do not connect"; unused secondary-interface pins are high-impedance [V] |

Unused XIAO pads (drawn with a no-connect mark): D0, D3, D6, D7, D8, D9, D10, 5V.

## Power path (as drawn)

`BAT+` -> `SW1` pin 1; `SW1` pin 2 (common) -> XIAO `BAT+` pad (`ESP` connector pin 1) and the divider top.
`BAT-` and XIAO `BAT-` (pin 2) -> GND. Divider: `R1` 22 k (top) + `R2` 22 k (bottom) to GND, midpoint = `VBAT` (D2), `C1` 100 nF from
the midpoint to GND. The switch is in series with the cell, so with it off the cell neither powers nor charges the board.

## Checks against the datasheets

- D1 (GPIO3) is in the VDD3P3_RTC domain (RTC IO), ADC1_CH3, no pin restrictions [V, ESP32-C3 datasheet v2.5 pin tables].
- D2 (GPIO4) is ADC1_CH4, so the battery reading works [V]. It is JTAG-shared (MTMS); that matters only if JTAG is used [V].
- D4/D5 = GPIO6/GPIO7 are JTAG-shared too (MTCK/MTDO) and already work for I2C in v1 [V for the sharing, owner's tests for the working].
- The datasheet text I could read does **not** list which GPIOs can wake the chip from deep sleep; it shows only that Deep-sleep
  keeps the RTC domain on [V]. "GPIO0-5 can wake from deep sleep" is therefore **[E]** until the test script confirms it.
- BMI160 INT1 is disabled after reset and has no effect until the firmware enables it (`INT_OUT_CTRL`, `INT_MAP`, `INT_EN`) [V].
- Pull-ups: none drawn. The breakout carries three resistors marked `392` (3.9 kohm by the standard marking) that are probably the
  I2C pull-ups [E]. Confirm with a multimeter (power off, SDA or SCL to 3V3).

## Open items

1. **Divider drain.** 22 k + 22 k from a full cell (4.2 V) draws about 4.2 V / 44 kohm = **95 uA all the time the switch is on**.
   That is far above the ESP32-C3's 5 uA deep sleep [V] and defeats the point of waking on motion. 100 k + 100 k would be
   about 21 uA; 220 k + 220 k about 10 uA. A bigger divider means a higher source impedance at the ADC: the 100 nF capacitor helps, but
   this needs a measurement on the real board [E]. Not changed in the schematic.
2. The XIAO's own deep-sleep consumption (Seeed lists 44 uA for the module) and the breakout's regulator quiescent current add to this [E, not measured].
3. Firmware: a wake test sketch was requested in `docs/HANDOFF_FIRMWARE_INT_WAKE_TEST.md`. Later commits add the sketch and
   motion wake / deep sleep firmware (`8f92b34`, `2abd732`, `25231c3`). The hardware advisor has not reviewed that code or its
   bench results, so the wake claim above keeps its [E] tag here.
4. The v1 firmware comment says the battery pin was jumpered from the "D3 divider midpoint"; the new schematic puts the midpoint
   straight on D2, so the jumper goes away.
