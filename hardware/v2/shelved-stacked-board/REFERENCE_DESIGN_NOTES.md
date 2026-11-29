# BMI270 + MLX90393: datasheet reference design vs the TOL paper

Written 2026-11-22. Sources (all in this repo):

- `hardware/datasheets/BMI270.pdf` - Bosch BST-BMI270-DS000-**07**, rev 1.5, March 2023 (the owner's copy).
- `hardware/datasheets/MLX90393.pdf` - Melexis rev **012**, 18 Nov 2025.
- `docs/references/Tiny Open Logger, TOL ...pdf` - the TOL paper (UbiComp Companion '25).

Tags: **[V]** verified in the document named, **[E]** estimated / my inference, **[U]** unknown (not stated in any source).
Extracted figures are in `reference/` (PNG renders of the cited pages).

## 1. Typical application circuits

### BMI270, I2C, no secondary interface (datasheet section 7.2.3, p137; `reference/bmi270_p137_i2c_connection.png`)

| Pin | Name | In the reference circuit | Tag |
|---|---|---|---|
| 14 / 13 | SDx / SCx | SDA / SCL, each with a pull-up resistor "R" to VDDIO (value not given) | V |
| 12 | CSB | tied to VDDIO (selects I2C) | V (pin table p135) |
| 1 | SDO | I2C address bit 0: GND = default address, VDDIO = alternate | V (p135) |
| 5 / 8 | VDDIO / VDD | each with a 100 nF capacitor to ground ("recommended", p136) | V |
| 6 / 7 | GNDIO / GND | ground | V |
| 4 / 9 | INT1 / INT2 | outputs to the MCU; "if not used, do not connect" | V (footnote p135) |
| 2 / 3 | ASDx / ASCx | VDDIO or open, **never GND** | V (footnote p135) |
| 10 / 11 | OCSB / OSDO | open (OIS interface unused); may go to GND only if `IF_CONF.ois_en = 0` | V (footnote p135) |

Supply ranges: VDD 1.71-3.6 V, VDDIO 1.2-3.6 V [V, p135]. The datasheet does not give a pull-up value for I2C.

### MLX90393, I2C (datasheet section 17, Figure 24, p36; `reference/mlx90393_p36_application_diagram.png`)

| Item | Reference circuit | Tag |
|---|---|---|
| SDA, SCL | pull-ups R1 = R2 = **10 kohm** to VDDIO | V |
| Decoupling | C1 (VDD) and C2 (VDDIO), each **0.1 uF** | V |
| Supplies | VDD 2.2-3.6 V, VDDIO 1.71 V up to VDD | V |
| MS/CS | tied to VDDIO for I2C ("Required, To VDD_IO", Table 3, p7) | V |
| A0, A1 | **required** to VDD or GND; they set the I2C address 0x0C-0x0F (7-bit; 0001100 to 0001111) | V (p7, p36) |
| INT, INT/TRG | optional; to MCU as DRDY / trigger | V |
| MISO | floating in I2C mode | V (p7) |
| N/C pins | "recommended to connect N/C pins to ground" | V (p7) |
| Exposed pad (QFN-16) | "can be left floating or shorted to ground" | V (p7) |

## 2. PCB layout information the datasheets actually give

Neither datasheet contains a layout guide (no keep-outs, no routing advice). What exists:

| Device | Layout-relevant content | Tag |
|---|---|---|
| BMI270 | **Landing pattern, section 8.3, p145** (`reference/bmi270_p145_landing_pattern.png`): 14-pad LGA, 2.5 x 3.0 mm body, 0.5 mm pitch on pins 1-4 and 8-11, pad tolerance +/-50 um. Reflow: MSL 1, peak 260 C (p147). Handling: tolerates "several thousand g" shocks, but not a hammer blow next to the sensor (p147). Thermomechanical stress causes offset drift (p66); gyro offset is compensated in-chip by IOC, and gyro gain error "e.g. from soldering drift" can be trimmed (p66-67) | V |
| MLX90393 | **No land pattern.** Only package outlines: QFN-16 about 3.0 x 3.0 mm, 0.8-1.0 mm tall (Fig 26, p37), or UTDFN-8 about 2.0 x 2.5 mm (Fig 28, p39). The sensing spot is at the package centre and the XYZ axes are drawn on the outline. Soldering: refers to the Melexis "General Guidelines", not in this PDF | V |
| Both | Mounting orientation: BMI270 axes and MLX90393 axes must be mapped to each other and to the board in the layout (TOL Figure 2 prints x, y, z on the board) | E |

## 3. Cross-reference with the TOL paper

| Topic | Datasheet | TOL paper | Verdict for v2 |
|---|---|---|---|
| Decoupling | BMI270: 100 nF on VDDIO **and** VDD. MLX90393: 0.1 uF on VDD **and** VDDIO | "Each IC was paired with 100 nF decoupling capacitors" (section 4): one per IC as worded | Follow the datasheets: two 100 nF per IC, close to the pins. One cap per IC is probably fine if VDD and VDDIO are the same net, but that is my inference [E], not a statement in either source |
| I2C pull-ups | BMI270: "R", no value. MLX90393: 10 kohm | 4.7 kohm | **They differ.** One set per bus. 4.7 kohm gives faster edges and is within what the MLX diagram tolerates [E]; the right value depends on bus capacitance and current budget. Decide at schematic time |
| BMI270 interrupts | INT1/INT2 optional, DNC if unused | INT1 used (pin 2), INT2 not listed | Consistent. For wake-on-motion INT1 must reach an RTC GPIO (GPIO0-5) [ESP32-C3 fact from the HANDOFF; the TOL's pin 2 is probably D1/GPIO3, E] |
| MLX90393 interrupt | INT or INT/TRG optional | wired (pin 7) | Needed only for burst/wake modes. Optional for LiftIQ [E] |
| I2C addresses | BMI270 via SDO, MLX90393 via A0/A1 (must not float) | not stated | Tie all three pins, no floating [V]. MLX address range 0x0C-0x0F does not clash with the BMI270 at 0x68/0x69 [E: BMI270 address values not checked in this pass] |
| Footprints | BMI270: 2.5 x 3.0 mm LGA. MLX90393: QFN-16 or UTDFN-8 | Figure 2 shows both parts; the paper never says which MLX package or exact footprints | **Unknown which MLX package the TOL used [U]**; the repo at github.com/ThumusWasTaken/XiaoMoCap would answer it (not downloaded) |
| Pad dimensions | Landing pad 0.5 mm pitch, about 0.25 mm wide [E, read from the drawing] | Pads narrowed 0.25 -> 0.23 mm for home etching, min track 0.25 mm, min spacing 0.27 mm | The TOL changed the footprint only because of DIY etching. With JLCPCB assembly use the **datasheet landing pattern unchanged**. JLCPCB's actual minimum track/space and assembly rules still need checking [U] |
| Solder process | reflow, 260 C peak, MSL 1 | hand-etched board, hand-assembled | Not a constraint with JLCPCB reflow [V for the chip side] |
| Mounting | stress -> offset drift (BMI270 p66) | case with snap-fit lid | Keep the IMU away from board edges, screws and the header row [E, general practice, not stated in the datasheet] |
| Magnetometer range | **MLX90393 saturation onset 50 mT (standard IMC) or 25 mT (thin IMC), by ordering code** (p4) | validated at about +/-40 uT (Figure 7), no magnet nearby | A neodymium mount magnet is likely far above 25-50 mT at its surface [E; I have not looked up magnet field strengths]. Which IMC variant JLCPCB/LCSC stocks is [U] |
| Validation | not applicable | rotation vs MetaMotionR only | The TOL says nothing about accelerometer bias, drift or translation, which is what LiftIQ depends on [V, paper] |

## 4. What this changes for the v2 plan

1. Draw the BMI270 and MLX90393 sections straight from the two reference circuits; the TOL adds the interrupt choice and the XIAO pin usage but not extra circuitry.
2. Use the datasheet landing pattern as is (JLCPCB reflow). The TOL's narrowed pads are a DIY compromise.
3. Resolve the pull-up value once, for the whole bus.
4. The 25-50 mT saturation figure is a real constraint on the magnetometer idea (it supports keeping it a do-not-populate option). Settle it by measuring or calculating the magnet's field at the MLX90393 position before populating it.
5. Open items: JLCPCB/LCSC stock and package for both ICs, which MLX90393 variant (IMC, package), and the TOL repo's footprints.
