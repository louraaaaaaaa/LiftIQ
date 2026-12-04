// Station sessions (hands-free): the sensor logs the whole machine visit, the phone follows it live and downloads it at
// the end. A fake sensor speaks the real session-log protocol (the package's own encoder) and replays a session built
// from the real seated-row sets: four sets, two people taking turns, a pin change in a rest.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSession, loadCsv, FIXTURES } from "../../../packages/liftiq-sensor/test/session-fixtures.js";
import {
  SESSION_CMD, SESSION_STATE, SESSION_CHUNK, encodeSessionStream, chunkSessionStream, splitSession,
} from "../vendor/liftiq-sensor/index.js";
import { StationMachine, STATION, STATION_KEY } from "../station.js";
import { peopleOrder, rotation, peopleSummary, ME } from "../station-review.js";
import { WorkoutMachine } from "../workout.js";
import { MemoryWorkoutStorage } from "../workout-storage.js";
import { STATES } from "../session.js";

const here = path.dirname(fileURLToPath(import.meta.url));
void here;
const ROW_DIR = path.join(FIXTURES, "seated-row-2026-11-22");
const FILES = ["liftiq-2026-11-20-29c819f1.csv", "liftiq-2026-11-20-594989b0.csv", "liftiq-2026-11-20-86ae3b5f.csv", "liftiq-2026-11-20-d0656b91.csv"];
const REPS = [8, 8, 7, 9];
const { samples: SESSION } = buildSession(FILES.map((f) => loadCsv(path.join(ROW_DIR, f))), { restS: 45, bumps: [{ afterSet: 1, atS: 20, durS: 1.2, std: 0.8 }] });

const flush = () => new Promise((r) => setTimeout(r, 0));

class FakeSensor {
  constructor(samples) {
    this.samples = samples;
    this.sessionSupported = true;
    this.writes = [];
    this.state = SESSION_STATE.IDLE;
    this.station = null;
    this.firstPass = true;
    this.stream = null;
    this.epoch = 0;
  }
  status() {
    const p = new Uint8Array(20);
    const v = new DataView(p.buffer);
    p[0] = this.state;
    v.setUint32(4, this.samples.length, true);
    v.setUint32(8, 233375, true);
    v.setUint32(12, this.epoch, true);
    return { type: SESSION_CHUNK.STATUS, index: 0, length: 20, payload: p };
  }
  async readSessionStatus() { return this.status(); }
  async writeSession(bytes) {
    const cmd = bytes[0];
    this.writes.push(cmd);
    const send = (chunks) => queueMicrotask(() => { for (const c of chunks) this.station.onSessionChunk(c); });
    if (cmd === SESSION_CMD.START) { this.epoch = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1, true); this.state = SESSION_STATE.RECORDING; }
    if (cmd === SESSION_CMD.STOP) {
      this.state = SESSION_STATE.STOPPED;
      this.stream = encodeSessionStream(this.samples, { startEpochS: this.epoch });
      send([this.status()]);
    }
    if (cmd === SESSION_CMD.DOWNLOAD) {
      const all = chunkSessionStream(this.stream, 180);
      // the first pass loses every 40th data chunk: the app must ask for them again
      send(all.filter((c) => !(this.firstPass && c.type === SESSION_CHUNK.DATA && c.index % 40 === 7)));
      this.firstPass = false;
    }
    if (cmd === SESSION_CMD.RESEND) {
      const v = new DataView(bytes.buffer, bytes.byteOffset);
      const first = v.getUint16(1, true);
      const count = v.getUint16(3, true);
      const all = chunkSessionStream(this.stream, 180);
      send([...all.slice(1 + first, 1 + first + count), all[all.length - 1]]);
    }
  }
}

class MemStore {
  constructor() { this.m = new Map(); }
  get(k) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : null; }
  set(k, v) { this.m.set(k, JSON.stringify(v)); }
  remove(k) { this.m.delete(k); }
}

function rig({ supported = true, store = new MemStore(), onSave } = {}) {
  let now = Date.UTC(2026, 11, 3, 18, 0, 0);
  const clock = { now: () => now, set: (ms) => { now = ms; } };
  const timers = { setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1 };
  const sensor = new FakeSensor(SESSION);
  sensor.sessionSupported = supported;
  const saved = [];
  const st = new StationMachine({ ble: sensor, clock, timers, store, onSave: onSave ?? (async (cfg, mine, rows) => { saved.push({ cfg, mine, rows }); }) });
  sensor.station = st;
  return { st, sensor, clock, saved, store };
}

/** Stream the session as 50 Hz packets (from..to seconds), the wall clock following the sensor clock. */
function stream({ st, clock }, from = 0, to = Infinity, seq0 = 1000) {
  const t0 = st.cfg.startedAtMs;
  for (let i = 0; i < SESSION.length; i++) {
    const s = SESSION[i];
    if (s.t < from || s.t > to) continue;
    clock.set(t0 + s.t * 1000);
    st.onReading({ ax: s.ax, ay: s.ay, az: s.az }, { seq: seq0 + i });
  }
}

test("people in turns: order, rotation with a correction, own rest per person", () => {
  assert.deepEqual(peopleOrder(1), [ME]);
  assert.deepEqual(peopleOrder(2, 1), ["Partner", ME]);
  assert.deepEqual(peopleOrder(3, 0), [ME, "Partner 1", "Partner 2"]);
  assert.deepEqual(rotation(5, 2), [0, 1, 0, 1, 0]);
  assert.deepEqual(rotation(5, 2, { 2: 1 }), [0, 1, 1, 0, 1], "a correction and the turn goes on from it");
  const sets = [{ activeStart: 0, activeEnd: 30 }, { activeStart: 60, activeEnd: 90 }, { activeStart: 120, activeEnd: 150 }];
  const s = peopleSummary(sets, [0, 1, 0], [ME, "Partner"]);
  assert.equal(s[0].sets, 2);
  assert.equal(s[0].avgRestS, 90, "my rest spans the partner's set");
  assert.equal(s[1].sets, 1);
});

test("hands-free: start once, sets, turns and rest appear live; finish downloads (lost chunks resent), review, save mine", async () => {
  const r = rig();
  const { st, sensor, saved } = r;
  assert.ok(await st.start({ blockId: "b1", exerciseId: "x", exerciseName: "Seated row", mount: "stack", peopleCount: 2, myPosition: 0 }));
  assert.equal(st.phase, STATION.RECORDING);
  assert.deepEqual(sensor.writes, [SESSION_CMD.START]);

  // first set (mine) while it happens: an estimate, my turn
  const firstEnd = SESSION.findIndex((s) => s.t > 38);
  stream(r, 0, SESSION[firstEnd].t);
  let v = st.view();
  assert.ok(v.inSet, "a set is running");
  assert.ok(v.current.isMe && v.current.count >= 3, `live estimate ${v.current.count}`);
  assert.equal(v.sets.length, 0);

  stream(r, SESSION[firstEnd].t + 0.001, 80);
  v = st.view();
  assert.equal(v.sets.length, 1);
  assert.equal(v.sets[0].reps, REPS[0]);
  assert.ok(v.sets[0].isMe);
  assert.equal(v.upNextName, "Partner", "the partner is up next");
  assert.ok(v.restS > 5 && v.myRestS === v.restS);

  stream(r, 80.001);
  v = st.view();
  assert.deepEqual(v.sets.map((s) => s.reps), REPS, "all four sets, the pin change is not one");
  assert.deepEqual(v.sets.map((s) => s.name), [ME, "Partner", ME, "Partner"]);
  assert.equal(v.mySets, 2);
  assert.ok(v.myAvgRestS > 60, `my rest includes the partner's set: ${v.myAvgRestS}`);
  assert.equal(r.store.get(STATION_KEY).liveSets.length, 4, "live sets survive a reload");

  await st.finish();
  for (let i = 0; i < 5 && st.phase !== STATION.REVIEW; i++) await flush();
  assert.equal(st.phase, STATION.REVIEW, st.error);
  assert.ok(sensor.writes.includes(SESSION_CMD.RESEND), "lost chunks were asked again");
  const rows = st.rows();
  assert.deepEqual(rows.map((x) => x.reps), REPS);
  assert.deepEqual(rows.map((x) => x.person), [ME, "Partner", ME, "Partner"]);
  assert.ok(st.ignored().length >= 1, "the pin change is listed as not counted");

  // corrections: partner's weight, one of my sets one rep fewer, then the second set was mine after all
  st.setWeight(0, 40);
  st.stepReps(rows[2].k, -1);
  assert.equal(st.rows()[2].reps, REPS[2] - 1);
  assert.match(st.csv(), /# format: liftiq-session v1/);

  assert.ok(await st.save());
  assert.equal(st.phase, STATION.IDLE);
  assert.equal(r.store.get(STATION_KEY), null);
  const mine = saved[0].mine;
  assert.deepEqual(mine.map((m) => m.reps), [REPS[0], REPS[2] - 1]);
  assert.ok(mine.every((m) => m.weightKg === 40 && m.samples.length > 100 && m.analysis));
  assert.ok(mine[1].ownRestS > 60);
});

test("a reload while the sensor logs: the visit carries on, with the sets already seen", async () => {
  const store = new MemStore();
  const a = rig({ store });
  await a.st.start({ blockId: "b1", exerciseId: "x", exerciseName: "Seated row", mount: "stack", peopleCount: 1 });
  stream(a, 0, 90);
  assert.equal(a.st.view().sets.length, 1);
  const b = rig({ store });
  assert.equal(b.st.phase, STATION.RECORDING);
  assert.equal(b.st.view().sets.length, 1);
  b.sensor.state = SESSION_STATE.RECORDING;
  await b.st.onConnected();
  assert.equal(b.st.phase, STATION.RECORDING);
  // the sensor was restarted meanwhile: say so, keep what was seen
  b.sensor.state = SESSION_STATE.IDLE;
  await b.st.onConnected();
  assert.equal(b.st.phase, STATION.ERROR);
  assert.match(b.st.error, /not recording/);
});

test("older firmware (no on-board log): the phone keeps the stream and splits it itself", async () => {
  const r = rig({ supported: false });
  await r.st.start({ blockId: "b1", exerciseId: "x", exerciseName: "Seated row", mount: "stack", peopleCount: 1 });
  assert.equal(r.st.cfg.logging, false);
  assert.deepEqual(r.sensor.writes, []);
  stream(r);
  await r.st.finish();
  assert.equal(r.st.phase, STATION.REVIEW);
  assert.deepEqual(r.st.rows().map((x) => x.reps), REPS);
  assert.ok(r.st.rows().every((x) => x.isMe));
});

test("the workout card takes my station sets: planned rows first, then new rows, with data and rest", async () => {
  class Idle { constructor() { this.state = STATES.IDLE; } subscribe() { return () => {}; } snapshot() { return { state: this.state, session: null, connected: true }; } }
  const storage = new MemoryWorkoutStorage();
  let n = 0;
  const wm = new WorkoutMachine({ session: new Idle(), storage, clock: { now: () => Date.UTC(2026, 11, 3, 18) }, uuid: () => `id${++n}`, versions: { app: "dev" }, sensorName: () => "LiftIQ-1", settings: { restS: 60, stepKg: 5 } });
  const blockId = await wm.addBlock({ id: "seated-cable-row", name: "Seated cable row", machine: "Cable stack", muscles: ["Back"], mount: "stack" }, { sets: 2 });
  const split = splitSession(SESSION, { mount: "stack" }).sets.filter((s) => s.isSet);
  const mine = split.slice(0, 3).map((s, i) => ({
    reps: s.repCount, detected: s.repCount, edited: false, weightKg: 45, ownRestS: i ? 70 : null,
    startedAtMs: Date.UTC(2026, 11, 3, 18) + s.activeStart * 1000, durationS: s.durationS, analysis: s.analysis, samples: s.samples, method: s.analysis.method,
  }));
  assert.equal(await wm.addStationSets(blockId, mine, { mount: "stack" }), 3);
  const plan = wm.snapshot().workout.blocks[0].plan;
  assert.equal(plan.length, 3, "two planned rows filled, one added");
  assert.deepEqual(plan.map((r) => r.reps), split.slice(0, 3).map((s) => s.repCount));
  assert.ok(plan.every((r) => r.setId && r.kg === 45));
  const set = wm.boardSets.get(plan[1].setId);
  assert.equal(set.repsSource, "sensor-session");
  assert.equal(set.restS, 70);
  assert.ok(set.metrics.meanPeakVelocity > 0);
  assert.ok((await storage.getSamples(set.id)).length > 100);
});
