# v2 schematic draft (initial, for review, not final)

> **SHELVED 2026-11-25.** This is the stacked-board option (BMI270 + MLX90393). The current v2 is the XIAO + GY-BMI160 breakout;
> see `../PINOUT_V2.md`. Its pin map differs from section 2 below (battery sense on D2, INT on D1).

Written 2026-11-22. Tags: **[V]** verified in a document in this repo, **[E]** my inference or estimate, **[U]** unknown.
Sources: the Espressif ESP32-C3 datasheet v1.2 (2022) and the XIAO front/back pinout images (both no longer in the repo), the
owner's copies of `hardware/datasheets/BMI270.pdf` (rev 1.5), `hardware/datasheets/MLX90393.pdf` (rev 012), and `REFERENCE_DESIGN_NOTES.md`.

## 1. ESP32-C3 datasheet: what I verified

| Claim | Result | Where |
|---|---|---|
| Strapping pins are GPIO2, GPIO8, GPIO9 | **[V]** | datasheet p14. GPIO9 has an internal weak pull-up. GPIO8 = 0 together with GPIO9 = 0 is an invalid combination (p15) |
| ADC1 = GPIO0-4 (5 channels, factory-calibrated); ADC2 = GPIO5 only (1 channel, not factory-calibrated) | **[V]** | p12, p19 |
| ADC2 "cannot be read with Arduino core 3.3.12" | not in the datasheet; it is the owner's measurement in `docs/DEVELOPMENT.md` (Batch 2b) | - |
| RTC GPIOs can wake the chip from deep sleep; RTC GPIO = GPIO0-5 | wake source **[V]** (p27); the table rows for GPIO3, 4, 5 show the VDD3P3_RTC domain (p12). I did not see the domain column for GPIO0-2 in my extraction, so GPIO0-5 rests on the HANDOFF and that evidence | p12, p27 |
| Chip current, 3.3 V, 25 C: deep sleep (RTC timer + RTC memory) 5 uA; light sleep 130 uA; modem-sleep (CPU on, radio off) 17-28 mA depending on clock; power-off 1 uA | **[V]** | Table 17, p33 |
| BLE advertising / connected / streaming current | **[U]**. Table 16 gives only Wi-Fi TX/RX peaks (84-335 mA). No BLE figure in this datasheet | - |
| XIAO board-level sleep current (regulator, charger, LEDs) | **[U]**. These figures are the bare chip; the XIAO board adds its own circuitry and Seeed's number is not in the repo | - |
| Datasheet vintage | v1.2, April 2022. Newer revisions exist **[E]**; none of the facts above are likely to have changed | cover |

XIAO pad-to-GPIO map **[V]** (front pinout image): D0 = GPIO2 (ADC1), D1 = GPIO3 (ADC1), D2 = GPIO4 (ADC1), D3 = GPIO5 (ADC2),
D4 = GPIO6 (SDA), D5 = GPIO7 (SCL), D6 = GPIO21 (U0TXD), D7 = GPIO20 (U0RXD), D8 = GPIO8 (SCK), D9 = GPIO9 (BOOT button), D10 = GPIO10.
Right header, top to bottom: VBUS, GND, 3V3-OUT, D10, D9, D8, D7. Battery pads BAT+ / BAT- are on the underside (back pinout).

## 2. Proposed signal assignment

I2C pins are the same as v1 (`PIN_SDA 6`, `PIN_SCL 7`) **[V from firmware]**.
**Owner decision 2026-11-22: D1 and D2 swapped.** Battery sense is now on D1 / GPIO3 (ADC1_CH3) and the BMI270 INT1 on D2 / GPIO4. The current firmware reads the battery on GPIO4 (`PIN_BATTERY = 4`), so a v2 firmware needs `PIN_BATTERY = 3`; the firmware was not touched. Older docs in the repo also used GPIO3 for the battery sense.

| Signal | XIAO pad | GPIO | Why |
|---|---|---|---|
| I2C SDA | D4 | 6 | unchanged from v1 |
| I2C SCL | D5 | 7 | unchanged from v1 |
| BMI270 INT1 | D2 | 4 | RTC-capable (GPIO4 is in the VDD3P3_RTC domain **[V, datasheet p12]**): can wake the chip from deep sleep. Not a strapping pin |
| MLX90393 INT (pin 1) | D3 | 5 | RTC-capable, digital use only (ADC2 is irrelevant). Optional, MLX is do-not-populate |
| Battery sense (divider midpoint) | D1 | 3 | ADC1_CH3 **[V, datasheet p12]**. The v1 jumper wire goes away. The v1 firmware reads GPIO4, so `PIN_BATTERY` must become 3 |
| Status LED (WS2812B data) | D10 | 10 | free pin, not a strapping pin |
| Not used | D0 (GPIO2), D8 (GPIO8), D9 (GPIO9) | 2, 8, 9 | strapping pins; keep them free of external drivers. D9 is also the BOOT button |
| Spare | D6 (GPIO21), D7 (GPIO20) | 21, 20 | UART pins; keep for a debug header if wanted |

## 3. Netlist (what to draw in EasyEDA)

Rails: `VBAT` = cell voltage (3.0-4.2 V), `3V3` = XIAO "3V3-OUT" pad, `GND`.

### U1 XIAO ESP32-C3 (two 1x7 headers)
| Pin | Net |
|---|---|
| D1 | `VBAT_SENSE` |
| D2 | `INT_IMU` |
| D3 | `INT_MAG` |
| D4 | `SDA` |
| D5 | `SCL` |
| D10 | `LED_DATA` |
| 3V3-OUT | `3V3` |
| GND | `GND` |
| BAT+ / BAT- (underside pads) | `VBAT` / `GND` via the power switch and battery connector (see open items) |

### U2 BMI270 (LGA-14, pin numbers from datasheet Table 22)
| Pin | Name | Net |
|---|---|---|
| 1 | SDO | `GND` (address 0x68) |
| 2, 3 | ASDx, ASCx | not connected (datasheet: VDDIO or open, never GND) |
| 4 | INT1 | `INT_IMU` |
| 5 | VDDIO | `3V3`, with C1 100 nF to `GND` |
| 6 | GNDIO | `GND` |
| 7 | GND | `GND` |
| 8 | VDD | `3V3`, with C2 100 nF to `GND` |
| 9 | INT2 | not connected |
| 10, 11 | OCSB, OSDO | not connected |
| 12 | CSB | `3V3` (selects I2C) |
| 13 | SCx | `SCL` |
| 14 | SDx | `SDA` |

### U3 MLX90393 (QFN-16, pin numbers from Table 3) - optional, do not populate on the first batch
| Pin | Name | Net |
|---|---|---|
| 1 | INT | `INT_MAG` |
| 2 | MS/CS | `3V3` |
| 3 | SCL/SCLK | `SCL` |
| 5 | SDA/MOSI | `SDA` |
| 6 | MISO | not connected |
| 7 | INT/TRG | not connected (optional 100 kohm to `GND`, my suggestion **[E]**) |
| 8 | VDD_IO | `3V3`, with C4 100 nF to `GND` |
| 11, 12 | A1, A0 | `GND` (address 0x0C for ordering code ABA-011) |
| 13 | VSS | `GND` |
| 15 | VDD | `3V3`, with C3 100 nF to `GND` |
| 4, 9, 10, 14, 16 | N/C | `GND` (datasheet recommendation, p7) |
| exposed pad | - | `GND` (datasheet: floating or GND) |

### Bus pull-ups (one pair for the whole bus)
| Part | Value | Between |
|---|---|---|
| R1 | **4.7 kohm, decided 2026-11-22.** Basis: MLX90393 datasheet Table 15 (p27) limits SDA/SCL rise time to 300 ns in fast mode (400 kHz) **[V]**; the firmware runs I2C at 400 kHz **[V]**. With the usual rise-time estimate 0.85 x R x C **[E, I2C spec formula, not in these datasheets]**, 10 kohm only meets 300 ns up to about 35 pF of bus capacitance and 4.7 kohm up to about 75 pF; a short two-device board is probably 10-30 pF **[E]**. Neither BMI270 nor MLX90393 datasheet gives a required pull-up value **[V]** | `3V3` and `SDA` |
| R2 | 4.7 kohm | `3V3` and `SCL` |

### Battery sense
| Part | Value | Connection |
|---|---|---|
| R3 | 47 kohm | `VBAT` to `VBAT_SENSE` (same as v1) |
| R4 | 47 kohm | `VBAT_SENSE` to `GND` |
| C5 | 100 nF | `VBAT_SENSE` to `GND` |

Note **[E]**: R3 + R4 draw about 4.2 V / 94 kohm = 45 uA permanently, which is large next to the chip's 5 uA deep-sleep figure.
Options for later: larger resistors, or a transistor that connects the divider only while measuring.

### Status LED: addressable RGB, WS2812B-2020-V6 (LCSC C52917434) - chosen 2026-11-22 **[V from its datasheet, not measured]**
| Pin | Net |
|---|---|
| VDD | `3V3`, with C6 100 nF to `GND` (the datasheet's reference circuit uses 100 nF) |
| VSS | `GND` |
| DIN | `LED_DATA` (D10 / GPIO10, 3.3 V logic) |
| DOUT | not connected (single LED) |

Datasheet facts (page text read from a saved copy): VDD 3.3-5.3 V; "3.3 V power supply is supported"; input-high threshold VIH min **0.55 x VDD** (1.8 V at 3.3 V), VIL max 0.7 V;
static current "below 1 uA" (test condition 5 V); 12 mA per colour channel at 5 V; T0H 220-380 ns, T1H 580 ns-1 us; reset = data low longer than 280 us; 2 x 2 x 0.84 mm, 4 pads.
JLCPCB lists it as **Extended**. Forum reports of about 1 mA idle current are for older WS2812B parts, not this V6 **[E]**; measure the real idle current on the first board.
Powering it from the 3V3 rail keeps it at its 3.3 V minimum, so no level shifter is needed; keep brightness low in firmware to limit current.

## 3b. Selected passives (JLCPCB Basic, read from the jlcpcb.com part pages 2026-11-22)

All five pages label the part "Basic" and show "PCBA Type: Economic and Standard". **Stock was not shown on any page [U]** - check at order time.
The pages were read by a helper agent through a model-extracted summary, so recheck the values on the live pages before ordering.

| Refs | Value | Package | LCSC | MPN | Maker |
|---|---|---|---|---|---|
| C1-C5 (100 nF decoupling and sense filter) | 100 nF, 16 V, X7R, +/-10% | 0402 | **C1525** | CL05B104KO5NNNC | Samsung Electro-Mechanics |
| R1, R2 (I2C pull-ups) | 4.7 kohm, 1% | 0402 | **C25900** | 0402WGF4701TCE | UNI-ROYAL |
| R3, R4 (battery divider) | 47 kohm, 1% | 0402 | **C25792** | 0402WGF4702TCE | UNI-ROYAL |
| ~~R5 (LED series resistor)~~ not needed with the addressable LED | 1 kohm, 1% | 0402 | **C11702** | 0402WGF1001TCE | UNI-ROYAL |
| spare / optional pull-downs | 10 kohm, 1% | 0402 | **C25744** | 0402WGF1002TCE | UNI-ROYAL |

Note: the 100 nF part is rated 16 V, enough for the 3.3 V rail and for the sense node (about 2.1 V at full charge) **[E]**.
Not yet chosen: LED, power switch, battery connector, battery.

## 3c. Charging constraint that decides the battery (verified 2026-11-22)

Seeed's XIAO series datasheet (`files.seeedstudio.com/wiki/XIAO/Seeed-Studio-XIAO-Series-SOM-Datasheet.pdf`), XIAO ESP32C3 section 5.1.5:
**charging current 380 mA +/-30 mA, charge IC ETA4054 [V]**. It is a fixed rate: nothing in the repo shows a way to change it from software [U]
(forum posts say a resistor on the charger's program pin sets it; unverified). The same PDF's overview table also lists "BQ25101", apparently for another XIAO.
The XIAO therefore charges any cell at up to about 410 mA **[V: 380 + 30]**. In C-rate terms that is **[E, arithmetic]**:

| Cell | C-rate at 410 mA |
|---|---|
| 150 mAh | about 2.7 C |
| 190 mAh (the TOL's cell) | about 2.2 C |
| 330 mAh (the v1 cell) | about 1.2 C |
| 400 mAh | about 1.0 C |

Whether that is allowed depends on the cell's own datasheet (maximum charge current), which is not in the repo **[U]**. Typical small LiPo cells specify 0.5 C standard and
1 C maximum charging **[E, general rule, not from a specific datasheet]**.

## 3d. How the XIAO ESP32-C3 charges and powers itself (read from Seeed's schematic v1.3, 2026-01-15, 2026-11-22)

Source: `files.seeedstudio.com/wiki/XIAO_WiFi/Resources/XIAO_ESP32C3_v1.3_SCH_260116.pdf`, sheet 3/3 (read as a page image). Not stored in the repo.

| Item | What the schematic shows | Tag |
|---|---|---|
| Charger U1 | symbol labelled **PMIC-XC6802MR** (SOT-23-5, pins VIN, /CHG, SEN, VSS, BAT). The same file's change log says "1.1 Change U1 to ETA4054" (2022-05-27), and Seeed's datasheet says ETA4054. Which chip is actually fitted to a given module is **unclear [U]**; both are SOT-23-5 linear chargers | V (symbol, log), U (fitted part) |
| Charge-current resistor | **R22 = 2.7 kohm** from the charger's current-set pin (SEN) to GND | V |
| Charger input and output | input from USB_FUSED_5V (after fuse F1, 6 V / 500 mA); output to net VBAT = the BAT+ pad | V |
| Power path | Q1 (P-FET LP0404N3T5G) and D1 (Schottky MSK4005): with USB present the 3.3 V LDO (U2, TLV75733PDBVR, 700 mA) is fed from USB_FUSED_5V through D1; with USB absent the battery feeds it through Q1 (gate pulled low by R9 = 100 kohm) | V |
| Charge LED | red LED + R31 2.2 kohm to 3V3, driven by the charger's /CHG pin | V |
| 5V pad | net VUSB, upstream of fuse F1, directly on the USB connector's VBUS pin. Seeed's wiki says a diode is needed if you feed power into this pad | V (schematic), wiki statement per helper agent summary |

**ETA4054 datasheet** (read as a page image, `etasolution.com`, page 2, electrical characteristics at VIN = 5 V) **[V]**:
float voltage 4.2 V (4.158-4.242); BAT pin current **Rset = 10 kohm: 90 / 100 / 110 mA (min / typ / max); 2 kohm: 432 / 480 / 528 mA; 1 kohm: 820 / 920 / 1020 mA**;
charge ends when current falls to 1/10 of the programmed value (datasheet text). Rset = 2.7 kohm is not a table point; Seeed's stated 380 +/-30 mA agrees with it **[E]**.

Consequence for the small cell: swapping R22 from 2.7 kohm to **10 kohm gives about 100 mA (90-110 mA)** if the module has an ETA4054 **[V for the chip's table; E that the XIAO's resistor behaves the same way]**.
100 mA into a 150-165 mAh cell is about 0.6-0.7 C **[E, arithmetic]**. If the fitted chip is the XC6802, its own datasheet must be checked, which I have not read **[U]**.

## 3e. Power switch options (owner chose "EN to GND soft off" on 2026-11-22; assistant then found it costly, so this is reopened)

Facts: the XIAO schematic v1.3 shows **R4 = 10 kohm from EN to 3V3** (plus C5 100 nF and the reset button on the same net) **[V]**. Holding EN at GND therefore draws about 3.3 V / 10 kohm = **330 uA** from the cell **[E, arithmetic]**.
ESP32-C3 with CHIP_EN low: 1 uA (Table 17) **[V]**. The **BMI270 has no reset pin and stays in its last mode** when the ESP32 is held in reset: suspend is 3.5 uA, gyro-only normal mode 600 uA (datasheet p26) **[V]**, so a streaming IMU keeps drawing about 0.6 mA or more **[E]**. Battery divider about 45 uA **[E]**. XIAO LDO quiescent current **[U]** (TLV75733P datasheet not read).

| Option | Off-state drain **[E]** | Cell life at 150 mAh **[E]** | Needs |
|---|---|---|---|
| A. Switch from EN to GND (soft off) | about 1 mA (R4 + IMU left running + divider) | about 6 days | nothing; EN is a small test pad on the XIAO underside **[V, back pinout]** |
| B. Switch read by firmware on a free RTC GPIO (D3 / GPIO5, free while the MLX90393 is not fitted); firmware suspends the IMU and deep-sleeps | about 55 uA + LDO quiescent (chip 5 uA + IMU suspend 3.5 uA + divider 45 uA) | about 3 months | a small, additive firmware change; D3 no longer available for MLX INT |
| C. Switch in series with the battery | about 0 | storage-grade | a switch rated for the XIAO's 380 mA charge current; the 300 mA candidates are below it |
| D. No switch; unplug the cell connector | about 0 when unplugged | - | access to the connector |

Switch candidates found (all Extended on JLCPCB, stock not shown; ratings from the part pages, switching vs carrying not stated):
HOOYA MK-12C02G1.5-W (C20611677, 300 mA, 6.7 x 2.7 x 1.4 mm), HOOYA MS-12D17G3-B (C2939259, 300 mA, 9 x 3.5 mm), SHOU HAN MSK12C02 (C431540, 50 mA, 8 x 2.8 x 1.4 mm).
For options A and B the current through the switch is negligible, so any of them works.

### Decision (owner, 2026-11-22): option C, switch in series with the battery

The switch carries the XIAO's charge current (380 mA +/-30 mA, Seeed datasheet **[V]**) and the discharge current, so it needs a rating above about 410 mA. The 300 mA parts above are not enough. Found (JLCPCB part pages, read by a helper agent):

| Part | LCSC | Rating | Size (L x W x height) | Assembly type shown | Label |
|---|---|---|---|---|---|
| G-Switch MK-12C02-G015 | **C2911519** | SPDT, **1 A, 6 V**, -20 to +70 C, 10,000 cycles | 6.6 x 1.4 x 4.2 mm, SMD right angle | Standard only | Extended |
| G-Switch MK-12C02-G020 | **C963206** | SPDT, **1 A, 6 V**, -20 to +70 C, 10,000 cycles | 6.6 x 1.4 x 4.7 mm, SMD right angle | Economic and Standard | Extended |
| G-Switch MK-12C02-G025 | C778186 | SPDT, **300 mA, 5 V** (the page says so; a web-search snippet said 1 A, which is wrong) | 6.6 x 1.4 x 5.2 mm | Standard only | Extended |

Not verified **[U]**: the datasheet could not be read (the LCSC link returned only a title), so I do not know whether 1 A is a switching or a carrying rating, nor the contact resistance. Stock was not shown. The G015 and G020 differ only in actuator height and in the assembly types shown.

Wiring (SW1, SPDT used as a single-pole on/off switch): common pin to the battery connector `BATT+`, one throw pin to the XIAO `BAT+` pad (net `VBAT`), the other throw pin unconnected.
The battery divider (R3) taps `VBAT` on the XIAO side of the switch, so the divider draws nothing when the switch is off **[E]**.
Behaviour to document: with the switch off the cell is disconnected, so it also does **not charge** from USB; switch on to charge. With the switch off and USB plugged in, the divider sees the charger's output (about 4.2 V) with no cell attached.

## 3f. J1 battery connector (owner request 2026-11-22: "2.54 JST, flat SMD if possible"; the owner keeps the existing LiPo cell)

Genuine JST XH is **2.50 mm** pitch; "2.54" XH-style parts are the common clones that mate with it. JST PH (2.0 mm) and SH (1.0/1.25 mm) cell connectors do **not** mate with these **[E, general knowledge]**.
Candidates read from the JLCPCB part pages by a helper agent (2-position, SMD right angle = the cable lies flat along the board; all Extended; stock not shown; manufacturer datasheets and footprints not read):

| LCSC | Part | Pitch on the page | Aux. solder tabs | Footprint on board (Y x X) / height | Rating |
|---|---|---|---|---|---|
| **C3029476** | XUNPU WAFER-XH2.54-2PWB | "2.5 mm" (name says 2.54) | yes | 7.8 x 10 mm / 6.2 mm | 3 A, 250 V |
| **C22448636** | Zhongdi WAFER-XHB2.54-2PWT-W1-P | "2.54 mm" | yes | 10.5 x 9.9 mm / 6.75 mm | 3 A, 250 V |
| C2874547 | Hanbo WAFER-254W-2A | 2.54 mm attribute but package says 2.5 mm | not shown | 7.8 x 10 mm / 6.2 mm | 3 A, 250 V |
| C2905024 | DEALON XH-2PWB | (page not fetched: HTTP 429) | search snippet says yes | not read | not read |

Notes: all are about 10 mm long and 6.2-6.75 mm tall, large next to the 18 x 21 mm board and a 4 mm cell **[V from pages]**. The auxiliary solder tabs matter for pull strength on a vibrating machine **[E]**.
**Polarity is not standardised between cell vendors [E]**: check which wire of the owner's cell is + before choosing which connector pin is `BATT+`, and mark + and - on the silkscreen.
Netlist: J1 pin "+" = `BATT+` (SW1 common), J1 pin "-" = `GND`.

**SUPERSEDED 2026-11-22 (owner): no connector.** The cell is soldered directly to **two pads, `BT1`** (pad 1 = `BATT+` to SW1, pad 2 = `GND`), **SMD pads** (owner preference; through-hole would hold better, so add strain relief holes and glue or heat-shrink), no LCSC part and not in the BOM. The connector analysis below is kept for reference.
Previously chosen: J1 = XUNPU WAFER-XH2.54-2PWB, LCSC C3029476 (2-position, XH-style, SMD right angle, auxiliary solder tabs).
Still to do: read the manufacturer datasheet/footprint, confirm the plug on the owner's cell is XH-style (2.5 mm pitch), and check which wire is + before assigning the pins.

## 4. Open items before this is a real schematic

1. **Power switch: decided** (series with the battery, 1 A SPDT G-Switch MK-12C02, see 3e). **Chosen by the owner: G-Switch MK-12C02-G020, LCSC C963206** (SW1). Remaining: read the manufacturer's datasheet for the current rating type, contact resistance and the PCB footprint, and check stock.
2. **How VBAT reaches the XIAO BAT+/BAT- pads** on its underside (short wires as in the TOL, or pads on the v2 board under them), and the battery connector or solder pads.
3. **Parts chosen by the owner (LCSC numbers, 2026-11-22).** Identity read from the LCSC pages (a model-extracted summary of each page, not verbatim; recheck on the live pages):
   - U2 BMI270: LCSC **C2836813**, Bosch BMI270, LGA-14 (2.5 x 3).
   - U3 MLX90393: LCSC **C2649492**, Melexis MLX90393**S**LW-ABA-011-RE, QFN-16-EP (3 x 3), -20 to +85 C. ABA-011 = I2C addresses 0x0C-0x0F **[V, datasheet Table 14]**; the "0xx" option code = standard IMC, saturation onset 50 mT **[V, datasheet Table 1]**, which matches the +/-50 mT on the LCSC page.
   - U1 XIAO ESP32-C3: LCSC **C18212168**, Seeed 113991054, "SMD, 21 x 17.8 mm" on the page. The page does not say "XIAO ESP32-C3" in the part I fetched; the description and size match **[E]**.
   - **Still unknown: stock, price and whether JLCPCB can assemble each part (Basic / Extended / not available).** The static page fetch did not show them.
4. **Pull-up value**: depends on the bus capacitance; 4.7 kohm is a starting point.
5. **3V3 rail current capacity of the XIAO** is not stated in anything in the repo **[U]**; the two sensors are small loads **[E]**.
6. **Footprints** for every part (EasyEDA library search by the LCSC numbers above), and LCSC numbers for the passives, switch, LED and connector.
7. **Can JLCPCB place the XIAO itself?** It has an LCSC number and is described as SMD, so it may be assemblable **[U]**. If so, the board could carry it directly on its castellated pads instead of header pins, which changes the stack height and how the BAT pads are reached. Check the part's JLCPCB status and Seeed's footprint/3D model before deciding.
