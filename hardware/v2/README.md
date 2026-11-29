# Hardware v2

Current build (2026-11-25): XIAO ESP32-C3 + the existing GY-BMI160 breakout over I2C, series battery switch, 2:1 voltage
divider. Battery sense on **D2** (GPIO4), BMI160 INT1 on **D1** (GPIO3).

## Contents

| Path | What |
|---|---|
| `PINOUT_V2.md` | Connection table, power path, datasheet checks, open items. **Start here** |
| `schematic_v2_easyeda.png` | The owner's EasyEDA schematic |
| `gerbers/LiftIQ-V2/` | The owner's Gerber + drill export |
| `gcode/` | The owner's CNC tool paths (`Bottom`, `Holes`, `Outline`; G-code without file extensions) |
| `shelved-stacked-board/` | Shelved option: own board with BMI270 + MLX90393 under the XIAO (netlist draft, SVG schematic, datasheet reference notes and page renders). Not the current plan |

> **Not verified.** The hardware advisor has not checked `gerbers/` or `gcode/` against the schematic, the XIAO footprint or
> the pinout. Check them (and the battery net, with a multimeter) before ordering or milling.

Datasheets are owner-managed in `../datasheets/` (`BMI160.pdf`, `BMI270.pdf`, `MLX90393.pdf`, `XIAO ESP32-C3.pdf`, the last
one being Seeed's module datasheet). The v1 board is in `../v1/`.
