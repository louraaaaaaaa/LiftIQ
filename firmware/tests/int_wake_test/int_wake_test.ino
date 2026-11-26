// LiftIQ bench test: can the BMI160 INT1 line wake the XIAO ESP32-C3 from deep sleep?
//
// STANDALONE TEST SKETCH. Not part of the product firmware (firmware/LiftIQ_BLE is untouched, BLE protocol frozen).
// Written 2026-11-25 for docs/HANDOFF_FIRMWARE_INT_WAKE_TEST.md. Every register value below was checked in
// hardware/datasheets/BMI160.pdf (BST-BMI160-DS000-09 rev 1.0); the section numbers are given next to each write.
//
// Wiring (hardware/v2/PINOUT_V2.md): SDA = D4/GPIO6, SCL = D5/GPIO7, BMI160 INT1 -> D1/GPIO3, battery divider -> D2/GPIO4.
//
// Cycle (setup() runs after every wake; loop() is never reached):
//   boot -> print wake cause + history -> read BMI160 INT_STATUS (what woke us) -> reconfigure -> wait until still
//   -> accelerometer to low-power mode, any-motion interrupt on INT1 (push-pull, active high, latched) -> clear latch
//   -> INT1 must read low -> arm GPIO3 (wake on HIGH) + 60 s timer -> deep sleep.
//
// Bench variant for the XIAO ESP32-S3 (selected automatically by the board): same pads D4/D5/D1/D2 = GPIO5/6/2/3, wake via EXT1.
//   arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32S3:CDCOnBoot=cdc firmware/tests/int_wake_test
//   It tests the BMI160 configuration and the latch handling only; it does not validate the C3 GPIO wake path.
// Build: arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32C3:CDCOnBoot=cdc firmware/tests/int_wake_test
//   (CDCOnBoot=cdc so Serial is the USB port; without it nothing is printed). Compile-only here; uploading is the owner's call.
// Note: the USB serial port disappears while the chip is in deep sleep and comes back on wake. The sketch therefore waits
//   BOOT_SERIAL_WAIT_MS for the port and prints a history of the last cycles (kept in RTC memory) on every boot.

#include <Wire.h>
#include <sys/time.h>
#include "esp_sleep.h"
#include "esp_system.h"

// ---- things to tune at the bench -------------------------------------------------------------------------------------
static const uint32_t STILL_SECONDS       = 10;     // still for this long before sleeping
static const uint32_t STILL_DELTA_MG      = 60;    // an accel change above this between two 20 ms reads is "motion"
static const uint32_t TIMER_WAKE_S        = 60;    // fallback wake so a missed interrupt shows as cause TIMER
static const uint32_t BOOT_SERIAL_WAIT_MS = 4000;  // wait for the USB serial port after (re)boot
static const uint8_t  ANYM_TH             = 0x14;  // any-motion slope threshold, x 3.91 mg at +-2 g (0x14 = 20 -> ~78 mg)
static const uint8_t  ANYM_DUR            = 0;     // consecutive slope samples above threshold minus 1 (0..3)
static const uint8_t  ANYM_AXES           = 0x07;  // INT_EN[0] bits 2..0: z, y, x
static const uint8_t  LP_ODR_CODE         = 0x6;   // acc_odr 0b0110 = 25 Hz (datasheet 2.11.11)
static const uint8_t  LP_AVG_CODE         = 0x2;   // acc_bwp 0b010 = 2^2 = 4 averaged samples (2.4.1.2); ~12 uA at 25 Hz (Table 8)
static const uint32_t ARM_SETTLE_MS       = 400;   // let the motion engine run a few samples (25 Hz -> 10 samples) before clearing

// ---- pins -----------------------------------------------------------------------------------------------------------
// Same XIAO pads on both boards (D4 = SDA, D5 = SCL, D1 = INT1, D2 = battery); only the GPIO numbers differ
// (checked in the core's variants/XIAO_ESP32C3 and XIAO_ESP32S3 pins_arduino.h).
#if CONFIG_IDF_TARGET_ESP32S3
// BENCH VARIANT: XIAO ESP32-S3. Proves the BMI160 side only. The S3 has no GPIO deep-sleep wake (that is the C3 API);
// it wakes through EXT1 (RTC GPIO0..21). A pass here does NOT prove the ESP32-C3 wake path.
#define LIFTIQ_BOARD "XIAO ESP32-S3 (bench variant, EXT1 wake)"
static const int PIN_SDA  = 5;   // D4
static const int PIN_SCL  = 6;   // D5
static const int PIN_INT1 = 2;   // D1, RTC GPIO (EXT1 wake)
static const int PIN_BAT  = 3;   // D2
#elif CONFIG_IDF_TARGET_ESP32C3
#define LIFTIQ_BOARD "XIAO ESP32-C3 (target, GPIO deep-sleep wake)"
static const int PIN_SDA  = 6;   // D4
static const int PIN_SCL  = 7;   // D5
static const int PIN_INT1 = 3;   // D1, ESP32-C3 deep-sleep wake pins are GPIO0..5 (SOC_GPIO_DEEP_SLEEP_WAKE_VALID_GPIO_MASK)
static const int PIN_BAT  = 4;   // D2, ADC1_CH4
#else
#error "Select board XIAO_ESP32C3 (target) or XIAO_ESP32S3 (bench variant)"
#endif

// ---- BMI160 registers (datasheet section in comments) ------------------------------------------------------------------
static const uint8_t BMI_ADDR        = 0x68;  // SAO = GND
static const uint8_t REG_CHIP_ID     = 0x00;  // 2.11.1, reads 0xD1
static const uint8_t REG_ERR_REG     = 0x02;  // 2.11.2
static const uint8_t REG_PMU_STATUS  = 0x03;  // 2.11.3, bits 5:4 acc_pmu_status: 00 suspend, 01 normal, 10 low power
static const uint8_t REG_DATA_ACC    = 0x12;  // 2.11.4, ACC_X LSB .. ACC_Z MSB (6 bytes)
static const uint8_t REG_INT_STATUS0 = 0x1C;  // 2.11.7, 4 bytes 0x1C..0x1F: [0] bit2 anym_int; [2] bits 2..0 anym_first_z/y/x, bit 3 anym_sign
static const uint8_t REG_ACC_CONF    = 0x40;  // 2.11.11: bit7 acc_us, bits 6:4 acc_bwp, bits 3:0 acc_odr
static const uint8_t REG_ACC_RANGE   = 0x41;  // 2.11.12: 0b0011 = +-2 g (16384 LSB/g, datasheet table of mechanical characteristics)
static const uint8_t REG_INT_EN0     = 0x50;  // 2.11.19: bits 2..0 int_anymo_z/y/x_en
static const uint8_t REG_INT_OUT     = 0x53;  // 2.11.20: bit3 int1_output_en, bit2 int1_od (0 push-pull), bit1 int1_lvl (1 active high), bit0 edge (0 level)
static const uint8_t REG_INT_LATCH   = 0x54;  // 2.11.21: bits 3:0 = 0b1111 latched; bits 5:4 input enables = 0
static const uint8_t REG_INT_MAP0    = 0x55;  // 2.11.22: bit 2 = anymotion/significant motion -> INT1
static const uint8_t REG_INT_MOTION0 = 0x5F;  // 2.11.25: bits 1:0 int_anym_dur
static const uint8_t REG_INT_MOTION1 = 0x60;  // 2.11.25: int_anym_th<7:0>
static const uint8_t REG_CMD         = 0x7E;  // 2.11.38
static const uint8_t CMD_ACC_NORMAL  = 0x11;  // acc_set_pmu_mode 0b0001 00nn, nn = 01
static const uint8_t CMD_ACC_LOWPOW  = 0x12;  //                              nn = 10
static const uint8_t CMD_INT_RESET   = 0xB1;  // "resets the interrupt engine, INT_STATUS and the interrupt pin"
static const uint8_t CMD_SOFTRESET   = 0xB6;

// ---- RTC memory: survives deep sleep ------------------------------------------------------------------------------------
struct HistEntry { uint32_t boot; int8_t cause; uint8_t intStatus0; uint8_t intStatus2; uint32_t sleptMs; };
static const int HIST_N = 12;
RTC_DATA_ATTR uint32_t g_boot = 0;
RTC_DATA_ATTR int64_t  g_sleepStartUs = 0;     // wall-clock (RTC-backed) time when we went to sleep, us
RTC_DATA_ATTR uint32_t g_histCount = 0;
RTC_DATA_ATTR HistEntry g_hist[HIST_N];

// ---- BMI160 access (plain Wire, like the product firmware) ---------------------------------------------------------------
static bool wr8(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(BMI_ADDR);
  Wire.write(reg);
  Wire.write(val);
  bool ok = Wire.endTransmission() == 0;
  delayMicroseconds(600);  // datasheet 2.2.1: writes need ~400 us wait when all sensors are suspended / low power
  return ok;
}
static bool rd8(uint8_t reg, uint8_t &out) {
  Wire.beginTransmission(BMI_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)BMI_ADDR, 1) != 1) return false;
  out = Wire.read();
  return true;
}
static bool rdN(uint8_t reg, uint8_t *buf, size_t n) {  // only used in normal mode (stillness check)
  Wire.beginTransmission(BMI_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)BMI_ADDR, (int)n) != (int)n) return false;
  for (size_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}
static bool readIntStatus(uint8_t s[4]) {  // single-byte reads: safe in low-power mode
  for (int i = 0; i < 4; i++) if (!rd8(REG_INT_STATUS0 + i, s[i])) return false;
  return true;
}

static const char *causeName(esp_sleep_wakeup_cause_t c) {
  switch (c) {
    case ESP_SLEEP_WAKEUP_UNDEFINED: return "UNDEFINED (power-up / reset, not a wake)";
    case ESP_SLEEP_WAKEUP_TIMER: return "TIMER";
    case ESP_SLEEP_WAKEUP_GPIO: return "GPIO";
#if CONFIG_IDF_TARGET_ESP32S3
    case ESP_SLEEP_WAKEUP_EXT1: return "EXT1 (S3 equivalent of GPIO wake)";
#endif
    default: return "OTHER";
  }
}
static const char *resetName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_SW: return "SW";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_USB: return "USB";
    default: return "OTHER";
  }
}
static bool isPinWake(int c) {  // the wake source this sketch arms for INT1
#if CONFIG_IDF_TARGET_ESP32S3
  return c == ESP_SLEEP_WAKEUP_EXT1;
#else
  return c == ESP_SLEEP_WAKEUP_GPIO;
#endif
}
static void decodeIntStatus(const uint8_t s[4]) {
  Serial.printf("  INT_STATUS[0..3] = %02X %02X %02X %02X  -> anym_int=%d", s[0], s[1], s[2], s[3], (s[0] >> 2) & 1);
  Serial.printf("  anym_first x=%d y=%d z=%d sign=%s\n", s[2] & 1, (s[2] >> 1) & 1, (s[2] >> 2) & 1, (s[2] & 8) ? "neg" : "pos");
}

static void haltForever(const char *msg) {
  for (;;) { Serial.println(msg); delay(2000); }
}

static void printHistory() {
  Serial.println("History (oldest first; RTC memory, survives deep sleep):");
  Serial.println("  boot  cause   INT_STATUS[0] [2]  slept_ms");
  uint32_t n = g_histCount < HIST_N ? g_histCount : HIST_N;
  for (uint32_t k = 0; k < n; k++) {
    const HistEntry &e = g_hist[(g_histCount - n + k) % HIST_N];
    Serial.printf("  %4u  %-6s     %02X           %02X     %u\n", (unsigned)e.boot,
                  isPinWake(e.cause) ? "PIN" : e.cause == ESP_SLEEP_WAKEUP_TIMER ? "TIMER" : e.cause == 0 ? "-" : "OTHER",
                  e.intStatus0, e.intStatus2, (unsigned)e.sleptMs);
  }
}

// Configure everything except the interrupt enable. Returns false if the chip does not answer.
static bool configureBmi() {
  wr8(REG_CMD, CMD_SOFTRESET);
  delay(50);                                    // power-up < 10 ms (2.2); soft reset = PMU time + 300 us (2.11.38)
  wr8(REG_CMD, CMD_ACC_NORMAL);
  delay(20);                                    // Table 24: 3.2 ms typ / 3.8 ms max
  wr8(REG_ACC_RANGE, 0x03);                     // +-2 g
  wr8(REG_ACC_CONF, 0x28);                      // normal mode, 100 Hz, normal filter (reset value) for the stillness wait
  wr8(REG_INT_MOTION0, ANYM_DUR & 0x03);        // int_anym_dur<1:0>; int_slo_no_mot_dur stays 0
  wr8(REG_INT_MOTION1, ANYM_TH);                // int_anym_th
  wr8(REG_INT_MAP0, 0x04);                      // anymotion -> INT1 only (INT_MAP[0] bit 2)
  wr8(REG_INT_OUT, 0x0A);                       // int1_output_en=1, push-pull, active high, level
  wr8(REG_INT_LATCH, 0x0F);                     // latched
  wr8(REG_INT_EN0, 0x00);                       // all interrupt engines off until we are in low-power mode
  uint8_t pmu = 0xFF, err = 0xFF;
  rd8(REG_PMU_STATUS, pmu);
  rd8(REG_ERR_REG, err);
  Serial.printf("  config done: PMU_STATUS=0x%02X (acc_pmu_status=%u, expect 1=normal), ERR_REG=0x%02X (expect 0x00)\n", pmu, (pmu >> 4) & 3, err);
  return ((pmu >> 4) & 3) == 1;
}

static bool waitStill() {
  Serial.printf("Waiting for %u s of stillness (accel change < %u mg per 20 ms)...\n", (unsigned)STILL_SECONDS, (unsigned)STILL_DELTA_MG);
  int16_t px = 0, py = 0, pz = 0;
  bool have = false;
  uint32_t stillSince = millis();
  uint32_t lastPrint = 0;
  uint32_t lastMotionPrint = 0;
  while (millis() - stillSince < STILL_SECONDS * 1000UL) {
    uint8_t d[6];
    if (!rdN(REG_DATA_ACC, d, 6)) return false;
    int16_t x = (int16_t)(d[0] | (d[1] << 8)), y = (int16_t)(d[2] | (d[3] << 8)), z = (int16_t)(d[4] | (d[5] << 8));
    if (have) {
      // 16384 LSB/g at +-2 g -> 1 mg = 16.384 LSB
      int32_t limit = (int32_t)(STILL_DELTA_MG * 16.384f);
      if (abs(x - px) > limit || abs(y - py) > limit || abs(z - pz) > limit) {
        stillSince = millis();
        if (millis() - lastMotionPrint > 1000) { Serial.println("  motion: countdown restarted"); lastMotionPrint = millis(); }
      }
    }
    px = x; py = y; pz = z; have = true;
    if (millis() - lastPrint >= 1000) {
      lastPrint = millis();
      int32_t left = (int32_t)STILL_SECONDS - (int32_t)((millis() - stillSince) / 1000);
      Serial.printf("  still: %d s to go\n", (int)left);
    }
    delay(20);
  }
  return true;
}

// Low-power mode + any-motion on INT1, latch cleared, INT1 low. Returns true if it is safe to sleep.
static bool armSensor() {
  wr8(REG_ACC_CONF, 0x80 | (LP_AVG_CODE << 4) | LP_ODR_CODE);  // acc_us=1 (undersampling, required for low power, 2.4.1.2)
  wr8(REG_CMD, CMD_ACC_LOWPOW);
  delay(20);
  wr8(REG_INT_EN0, ANYM_AXES & 0x07);                           // any-motion engine on
  delay(ARM_SETTLE_MS);
  uint8_t pmu = 0xFF, err = 0xFF;
  rd8(REG_PMU_STATUS, pmu);
  rd8(REG_ERR_REG, err);
  Serial.printf("  low-power: PMU_STATUS=0x%02X (acc_pmu_status=%u, expect 2=low power), ERR_REG=0x%02X (expect 0x00)\n", pmu, (pmu >> 4) & 3, err);
  if (((pmu >> 4) & 3) != 2) { Serial.println("  ERROR: accelerometer did not enter low-power mode, not sleeping"); return false; }
  pinMode(PIN_INT1, INPUT);
  for (int attempt = 1; attempt <= 5; attempt++) {
    wr8(REG_CMD, CMD_INT_RESET);                                // clears latch, INT_STATUS and the pin (2.11.38)
    delay(30);
    uint8_t s[4];
    if (!readIntStatus(s)) return false;
    int level = digitalRead(PIN_INT1);
    Serial.printf("  clear attempt %d: INT1 pin=%d, INT_STATUS[0]=%02X [2]=%02X\n", attempt, level, s[0], s[2]);
    if (level == 0) return true;
    delay(200);
  }
  Serial.println("  INT1 stays high after 5 clears: not sleeping (the chip would wake at once)");
  return false;
}

static void goToSleep() {
  esp_sleep_enable_timer_wakeup((uint64_t)TIMER_WAKE_S * 1000000ULL);
#if CONFIG_IDF_TARGET_ESP32S3
  esp_err_t e = esp_sleep_enable_ext1_wakeup_io(1ULL << PIN_INT1, ESP_EXT1_WAKEUP_ANY_HIGH);
  Serial.printf("esp_sleep_enable_ext1_wakeup_io(GPIO%d, ANY_HIGH) -> %s; timer fallback %u s\n", PIN_INT1, e == ESP_OK ? "ESP_OK" : "ERROR", (unsigned)TIMER_WAKE_S);
#else
  esp_err_t e = esp_deep_sleep_enable_gpio_wakeup(1ULL << PIN_INT1, ESP_GPIO_WAKEUP_GPIO_HIGH);
  Serial.printf("esp_deep_sleep_enable_gpio_wakeup(GPIO%d, HIGH) -> %s; timer fallback %u s\n", PIN_INT1, e == ESP_OK ? "ESP_OK" : "ERROR", (unsigned)TIMER_WAKE_S);
#endif
  if (e != ESP_OK) haltForever("wake source rejected, stopping");
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  g_sleepStartUs = (int64_t)tv.tv_sec * 1000000LL + tv.tv_usec;
  Serial.println("Going to deep sleep now. Tap or shake the board; do nothing to see the TIMER wake.");
  Serial.flush();
  delay(100);
  esp_deep_sleep_start();
}

void setup() {
  Serial.begin(115200);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < BOOT_SERIAL_WAIT_MS) delay(10);
  delay(300);

  esp_sleep_wakeup_cause_t cause = esp_sleep_get_wakeup_cause();
  g_boot++;
  Serial.println();
  Serial.println("=== LiftIQ INT1 deep-sleep wake test ===");
  Serial.println("board: " LIFTIQ_BOARD);
  Serial.printf("boot #%u   reset reason: %s   wake-up cause: %s (%d)\n", (unsigned)g_boot, resetName(esp_reset_reason()), causeName(cause), (int)cause);
  uint32_t sleptMs = 0;
  if (isPinWake(cause) || cause == ESP_SLEEP_WAKEUP_TIMER) {
    struct timeval tv;
    gettimeofday(&tv, nullptr);
    int64_t now = (int64_t)tv.tv_sec * 1000000LL + tv.tv_usec;
    sleptMs = (uint32_t)((now - g_sleepStartUs) / 1000);
    Serial.printf("time slept ~%u ms (RTC-backed gettimeofday, internal RC clock: estimated, +-few %%)\n", (unsigned)sleptMs);
  }
  if (isPinWake(cause)) {
#if CONFIG_IDF_TARGET_ESP32S3
    Serial.printf("EXT1 wake status mask = 0x%llX (expect bit %d set)\n", (unsigned long long)esp_sleep_get_ext1_wakeup_status(), PIN_INT1);
#else
    Serial.printf("GPIO wake status mask = 0x%llX (expect bit %d set)\n", (unsigned long long)esp_sleep_get_gpio_wakeup_status(), PIN_INT1);
#endif
  }

  uint32_t mv = analogReadMilliVolts(PIN_BAT);
  Serial.printf("battery sense: pin %u mV x2 = %u mV (divider 22k/22k; USB-only gives a low or odd value)\n", (unsigned)mv, (unsigned)(mv * 2));

  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);
  uint8_t id = 0;
  if (!rd8(REG_CHIP_ID, id)) haltForever("I2C: no answer from 0x68 (check SDA D4/GPIO6, SCL D5/GPIO7, power, SAO=GND)");
  Serial.printf("BMI160 CHIP_ID = 0x%02X %s\n", id, id == 0xD1 ? "(ok)" : "(WRONG, expected 0xD1)");
  if (id != 0xD1) haltForever("wrong chip id, stopping");

  pinMode(PIN_INT1, INPUT);
  Serial.printf("INT1 (GPIO%d) level at boot: %d\n", PIN_INT1, digitalRead(PIN_INT1));
  uint8_t s[4] = {0, 0, 0, 0};
  if (readIntStatus(s)) {
    Serial.println("What the BMI160 says woke us (read before any reset):");
    decodeIntStatus(s);
  }

  HistEntry &h = g_hist[g_histCount % HIST_N];
  h = {g_boot, (int8_t)cause, s[0], s[2], sleptMs};
  g_histCount++;
  printHistory();

  for (;;) {
    Serial.println("Configuring BMI160:");
    if (!configureBmi()) { Serial.println("  ERROR: accelerometer not in normal mode, retrying in 2 s"); delay(2000); continue; }
    if (!waitStill()) { Serial.println("  I2C read failed, retrying"); delay(1000); continue; }
    if (armSensor()) break;
    Serial.println("Not safe to sleep yet, starting over in 2 s");
    delay(2000);
  }
  goToSleep();
}

void loop() {
  delay(1000);  // not reached: setup() ends in esp_deep_sleep_start()
}
