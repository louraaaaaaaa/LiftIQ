// Dev channel only (?sim=1): a simulated LiftIQ sensor for the browser, where there is no Bluetooth. Not in the stable app
// (tools/release-app.mjs leaves sim/ out). Ported from the openGym fork's sim-transport.js (same author).
//
// It is a BleTransport for the package's BleClient and plays back a REAL recording (a seated cable row, 5 reps plus the
// setup pull, tests/fixtures/seated-row-2026-11-22) as 50 Hz v1 packets, so the decoder, ready check, live counters and
// analysis run as with the hardware. Session log (protocol 1.2): START builds a machine visit from the same recording
// (SIM_SETS sets with still rests); while it records, the live stream IS that visit, so the station screen sees the sets
// happen. STOP stores it; DOWNLOAD sends it in chunks and loses one in 50 on the first pass (the resend path runs too).
import {
  INFO_UUID, NOTIFY_UUID, RAW_UUID, SESSION_UUID, SESSION_CMD, SESSION_STATE, SESSION_CHUNK,
  encodeSessionStream, chunkSessionStream,
} from "../vendor/liftiq-sensor/index.js";

export const SIM_URL = "./sim/seated-row-86c1eceb.csv";
export const SIM_FIRMWARE = "sim-0.5";
export const SIM_SETS = 4;
export const SIM_REST_S = 20;
const IDLE_ROWS = 100; // 2 s of rest, looped
const LEAD_ROWS = 150; // 3 s of rest before the first movement

export function parseSimCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
  const head = lines.shift().split(",");
  const c = { ax: head.indexOf("ax_m_s2"), ay: head.indexOf("ay_m_s2"), az: head.indexOf("az_m_s2"), phase: head.indexOf("phase_id"), rep: head.indexOf("rep_count") };
  if (c.ax < 0 || c.ay < 0 || c.az < 0) throw new Error("Not a LiftIQ session CSV.");
  return lines.map((l) => {
    const f = l.split(",");
    return { ax: +f[c.ax], ay: +f[c.ay], az: +f[c.az], phase: c.phase >= 0 ? +f[c.phase] || 0 : 0, repCount: c.rep >= 0 ? +f[c.rep] || 0 : 0 };
  }).filter((r) => [r.ax, r.ay, r.az].every(Number.isFinite));
}

export function playbackStart(rows) {
  if (!rows.length) return 0;
  const g0 = Math.hypot(rows[0].ax, rows[0].ay, rows[0].az);
  const moving = rows.findIndex((r) => Math.abs(Math.hypot(r.ax, r.ay, r.az) - g0) > 0.8);
  return Math.max(0, (moving < 0 ? 0 : moving) - LEAD_ROWS);
}

export function encodePacket(row, seq, { batteryMv = 3900, calibration = 2 } = {}) {
  const dv = new DataView(new ArrayBuffer(18));
  const cent = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 100)));
  dv.setInt16(0, cent(row.ax), true);
  dv.setInt16(2, cent(row.ay), true);
  dv.setInt16(4, cent(row.az), true);
  dv.setInt16(6, cent(Math.hypot(row.ax, row.ay, row.az)), true);
  dv.setInt16(8, 0, true);
  dv.setUint16(10, seq & 0xffff, true);
  dv.setUint8(12, row.phase || 0);
  dv.setUint8(13, calibration);
  dv.setUint16(14, (row.repCount || 0) & 0xffff, true);
  dv.setUint16(16, batteryMv, true);
  return dv;
}

/** Rows of a simulated machine visit: `sets` copies of the recorded set with still rests between. */
export function buildSimVisit(rows, { sets = SIM_SETS, restS = SIM_REST_S, hz = 50 } = {}) {
  const set = rows.slice(playbackStart(rows));
  const out = [];
  const rest = (n) => { for (let i = 0; i < n; i++) out.push({ ...rows[i % IDLE_ROWS], phase: 0, repCount: 0 }); };
  rest(5 * hz);
  for (let k = 0; k < sets; k++) {
    for (const r of set) out.push({ ...r, phase: 0, repCount: 0 });
    rest((k + 1 < sets ? restS : 5) * hz);
  }
  return out;
}

function frame(c) {
  const b = new Uint8Array(4 + c.length);
  b[0] = c.type; b[1] = c.index & 0xff; b[2] = c.index >> 8; b[3] = c.length;
  b.set(c.payload, 4);
  return new DataView(b.buffer);
}

function infoView() {
  const dv = new DataView(new ArrayBuffer(20));
  dv.setUint8(0, 1);
  dv.setUint8(1, 2);
  dv.setUint16(2, 3, true); // raw capture + session log
  for (let i = 0; i < SIM_FIRMWARE.length; i++) dv.setUint8(4 + i, SIM_FIRMWARE.charCodeAt(i));
  return dv;
}

export function createSimTransport({ rows, sets = SIM_SETS, restS = SIM_REST_S, timers = globalThis } = {}) {
  if (!rows?.length) throw new Error("Simulated sensor has no recording.");
  const disconnects = new Set();
  const device = { name: "LiftIQ-SIM0", id: "liftiq-sim", simulated: true };
  let notify = null;
  let sessNotify = null;
  let timer = null;
  let connected = false;
  let seq = 23441;
  let idle = 0;
  let state = SESSION_STATE.IDLE;
  let visit = null;
  let recorded = [];
  let epoch = 0;
  let stream = null;
  let queue = [];
  let dropped = false;
  let statusSeq = 0;
  let ticks = 0;

  const statusChunk = () => {
    const p = new Uint8Array(20);
    const v = new DataView(p.buffer);
    p[0] = state;
    v.setUint32(4, recorded.length, true);
    v.setUint32(8, 233375, true);
    v.setUint32(12, epoch, true);
    v.setUint32(16, Math.floor(recorded.length / 50), true);
    return { type: SESSION_CHUNK.STATUS, index: statusSeq++ & 0xffff, length: 20, payload: p };
  };
  const sendStatus = () => { if (sessNotify && connected) sessNotify(frame(statusChunk())); };
  const command = (bytes) => {
    const cmd = bytes[0];
    if (cmd === SESSION_CMD.START) {
      epoch = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1, true);
      visit = buildSimVisit(rows, { sets, restS }); recorded = []; state = SESSION_STATE.RECORDING; stream = null;
    } else if (cmd === SESSION_CMD.STOP && state === SESSION_STATE.RECORDING) {
      stream = encodeSessionStream(recorded.map((r, i) => ({ t: i / 50, ax: r.ax, ay: r.ay, az: r.az })), { startEpochS: epoch });
      state = SESSION_STATE.STOPPED;
    } else if (cmd === SESSION_CMD.DOWNLOAD && stream) {
      queue = chunkSessionStream(stream, 180); dropped = false; state = SESSION_STATE.UPLOADING;
    } else if (cmd === SESSION_CMD.RESEND && stream) {
      const v = new DataView(bytes.buffer, bytes.byteOffset);
      const all = chunkSessionStream(stream, 180);
      const first = v.getUint16(1, true);
      const count = v.getUint16(3, true);
      queue = [...all.slice(1 + first, 1 + first + count), all[all.length - 1]]; dropped = true; state = SESSION_STATE.UPLOADING;
    } else if (cmd === SESSION_CMD.ERASE && state !== SESSION_STATE.RECORDING) {
      state = SESSION_STATE.IDLE; stream = null; recorded = [];
    }
    sendStatus();
  };
  // the sensor keeps logging while the phone is away: one row per tick whether connected or not
  const nextRow = () => {
    if (state === SESSION_STATE.RECORDING) {
      const r = recorded.length < visit.length ? visit[recorded.length] : { ...rows[recorded.length % IDLE_ROWS], phase: 0, repCount: 0 };
      recorded.push(r);
      return r;
    }
    return { ...rows[idle++ % IDLE_ROWS], phase: 0, repCount: 0 };
  };
  const tick = () => {
    const row = nextRow();
    const s = seq++;
    if (!connected) return;
    if (state === SESSION_STATE.UPLOADING && sessNotify) {
      for (let k = 0; k < 6 && queue.length; k++) {
        const c = queue.shift();
        if (!dropped && c.type === SESSION_CHUNK.DATA && c.index % 50 === 7) continue; // a lost notification
        sessNotify(frame(c));
      }
      if (!queue.length) { state = SESSION_STATE.STOPPED; dropped = true; }
    }
    if (++ticks % 50 === 0) sendStatus();
    notify?.(encodePacket(row, s));
  };
  const ensureTimer = () => { timer ??= timers.setInterval(tick, 20); };

  return {
    simulated: true,
    device,
    isSupported: () => true,
    async requestDevice() { return device; },
    async connect() { connected = true; ensureTimer(); },
    disconnect() {
      if (!connected) return;
      connected = false;
      for (const cb of [...disconnects]) cb();
    },
    isConnected: () => connected,
    async getCharacteristic(_device, _service, uuid) {
      if (uuid === RAW_UUID) throw new Error("No research-capture characteristic (simulated).");
      return { uuid };
    },
    async startNotifications(ch, onValue) {
      if (ch.uuid === SESSION_UUID) sessNotify = onValue;
      if (ch.uuid === NOTIFY_UUID) notify = onValue;
      ensureTimer();
    },
    async stopNotifications(ch) {
      if (ch.uuid === SESSION_UUID) sessNotify = null;
      if (ch.uuid === NOTIFY_UUID) notify = null;
    },
    async readValue(ch) {
      if (ch.uuid === INFO_UUID) return infoView();
      if (ch.uuid === SESSION_UUID) return frame(statusChunk());
      throw new Error("Not readable.");
    },
    async writeValue(ch, bytes) {
      if (ch.uuid === SESSION_UUID) command(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    },
    onDisconnect(_device, callback) {
      disconnects.add(callback);
      return () => disconnects.delete(callback);
    },
    get sessionState() { return state; },
  };
}

export async function loadSimTransport(options = {}) {
  const res = await fetch(SIM_URL);
  if (!res.ok) throw new Error(`Could not load the simulated recording (${res.status}).`);
  return createSimTransport({ rows: parseSimCsv(await res.text()), ...options });
}
