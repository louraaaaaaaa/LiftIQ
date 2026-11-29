# PCB v1 (prototype board)

> **WARNING - not yet verified.** The exported Gerber/drill files in `gerbers/` have **not** been
> checked against the XIAO ESP32C3 footprint and the battery-sense net. In particular the battery
> divider midpoint is routed to the D3 pad (GPIO5 = ADC2), which the ESP32-C3 cannot read in software;
> the working prototype needs a jumper wire from the D3 pad to the D2 pad (GPIO4 = ADC1), see
> [`../BOM.md`](../BOM.md). Review the footprint, the battery net and the power path with a multimeter
> before ordering more boards or assembling anything, and never connect a LiPo cell directly to a GPIO.

## Contents

| Path | What |
|---|---|
| `Schematic LiftIQ V1.png` | v1 schematic image (not reviewed by the hardware advisor) |
| `gerbers/liftiq-pcb-unversioned-export/` | Gerber + drill export (`Gerber_*.G*`, `Drill_*.DRL`) and `How-to-order-PCB.txt`. The export was never version-tagged ("unversioned") |
| `flatcam/LiftIQ.FlatPrj` | FlatCAM project for milling the board |
