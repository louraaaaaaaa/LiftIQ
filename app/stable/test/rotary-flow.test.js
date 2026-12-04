// T4: the Train flow on a rotary machine (lat pulldown / T-bar): the mount picks the tilt method, live and in review.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { STATES } from "../session.js";
import { WorkoutMachine, PHASES } from "../workout.js";
import { MemoryWorkoutStorage } from "../workout-storage.js";
import { SEED_EXERCISES } from "../exercises.js";
import { buildSetCsv } from "../set-format.js";
import { labelsFor, mountOfSet } from "../method-labels.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../tests/fixtures");
const rotDir = path.join(root, "gym-2026-11-23-rotary");
const rotGold = JSON.parse(fs.readFileSync(path.join(rotDir, "golden.json"), "utf8"));
const stackDir = path.join(root, "seated-row-2026-11-22");
const stackGold = JSON.parse(fs.readFileSync(path.join(stackDir, "golden.json"), "utf8"));

function load(dir, file) {
  const lines = fs.readFileSync(path.join(dir, file), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  const head = lines[0].split(",");
  const c = (n) => head.indexOf(n);
  return lines.slice(1).map((l) => {
    const x = l.split(",");
    return { elapsed_s: +x[c("elapsed_s")], ax_m_s2: +x[c("ax_m_s2")], ay_m_s2: +x[c("ay_m_s2")], az_m_s2: +x[c("az_m_s2")] };
  });
}

class FakeClock { constructor() { this.time = Date.UTC(2026, 10, 23, 18, 0, 0); } now() { return this.time; } advance(ms) { this.time += ms; } }
const flush = () => new Promise((r) => setTimeout(r, 0));
const READY = { ready: true, still: true, stillS: 2, progress: 1 };

class FakeSession {
  constructor() { this.state = STATES.IDLE; this.session = null; this.listeners = new Set(); }
  subscribe(l) { this.listeners.add(l); }
  snapshot() { return { state: this.state, session: this.session, message: "", error: "", connected: true }; }
  emit() { for (const l of [...this.listeners]) l(this.snapshot()); }
  async startWithoutCalibration() { this.session = { samples: [], startedAt: "2026-11-23T18:00:06.000Z", createdAt: "x", droppedPackets: 0 }; this.state = STATES.RECORDING; this.emit(); return true; }
  async startSet() { return false; }
  feed(s) { this.session.samples.push(...s); this.emit(); }
  async stop() { this.session.durationMs = 50000; this.state = STATES.REVIEWING; this.emit(); return true; }
  abort() { this.session = null; this.state = STATES.IDLE; this.emit(); return true; }
  releaseReview() { const s = this.session; this.session = null; this.state = STATES.IDLE; this.emit(); return s; }
}

function make() {
  const session = new FakeSession();
  let n = 0;
  const wm = new WorkoutMachine({ session, storage: new MemoryWorkoutStorage(), clock: new FakeClock(), uuid: () => `id${++n}`, sensorName: () => "S" });
  return { wm, session };
}

async function record({ wm, session }, exercise, rows) {
  await wm.selectExercise(exercise);
  wm.continueToReady();
  wm.setReadiness(READY);
  await wm.startSet();
  // feed in chunks, as BLE packets would arrive
  for (let i = 0; i < rows.length; i += 50) session.feed(rows.slice(i, i + 50));
  const live = wm.snapshot().live;
  await wm.stopSet();
  await flush();
  return live;
}

const lat = (k) => rotGold.sets[k];
const LAT = { ...SEED_EXERCISES.find((e) => e.id === "lat-pulldown") }; // mount "auto"

test("seed exercises: cable-stack ones are 'stack', the rest 'auto'", () => {
  const byId = Object.fromEntries(SEED_EXERCISES.map((e) => [e.id, e.mount]));
  assert.equal(byId["seated-cable-row"], "stack");
  assert.equal(byId["lat-pulldown"], "auto");
  assert.ok(SEED_EXERCISES.every((e) => ["stack", "rotary", "auto"].includes(e.mount)));
});

test("lat pulldown (auto mount): live count follows the tilt counter, review uses the tilt method", async () => {
  const g = lat(2); // 03_lourenco_set2: 8 reps without the pull from rest, 9 with
  const ctx = make();
  const live = await record(ctx, LAT, load(rotDir, g.file));
  assert.equal(live.method, "tilt");
  assert.equal(live.count, g.reps_excluding_from_rest);
  const snap = ctx.wm.snapshot();
  assert.equal(ctx.wm.phase, PHASES.REVIEW);
  assert.equal(snap.review.method, "tilt");
  assert.equal(snap.review.count, g.reps_excluding_from_rest);
  assert.equal(snap.review.flagged, true);
  assert.equal(snap.review.repsWithSetup, g.total_excursions);
  assert.equal(snap.review.repsExcludingSetup, g.reps_excluding_from_rest);
});

test("the pull from rest can be included in review, and the saved set records the method", async () => {
  const g = lat(2);
  const ctx = make();
  await record(ctx, LAT, load(rotDir, g.file));
  ctx.wm.setIncludeSetup(true);
  assert.equal(ctx.wm.snapshot().review.count, g.total_excursions);
  ctx.wm.setIncludeSetup(false);
  await ctx.wm.confirmSet();
  const set = ctx.wm.lastSet;
  assert.equal(set.analysisMethod, "tilt");
  assert.equal(set.mount, "auto");
  assert.equal(set.repsConfirmed, g.reps_excluding_from_rest);
  assert.equal(set.setupPullFlagged, true);
  assert.equal(mountOfSet(set), "rotary");
  assert.equal(labelsFor(set).speedUnit, "°/s");
});

test("saved tilt set: CSV says analysis_method tilt and carries the tilt angle, not vertical velocity", async () => {
  const g = lat(0);
  const ctx = make();
  const rows = load(rotDir, g.file);
  await record(ctx, LAT, rows);
  await ctx.wm.confirmSet();
  const csv = buildSetCsv(ctx.wm.lastSet, rows);
  assert.match(csv, /# analysis_method: tilt/);
  assert.match(csv, /,tilt_angle_deg\r\n/);
  assert.doesNotMatch(csv, /vert_velocity_m_s/);
});

test("seated row (stack mount) still uses the pulse method and says so", async () => {
  const s = stackGold.sets[0];
  const ctx = make();
  const rows = load(stackDir, s.file);
  const row = SEED_EXERCISES.find((e) => e.id === "seated-cable-row");
  const live = await record(ctx, row, rows);
  assert.equal(live.method, "pulse");
  assert.equal(ctx.wm.snapshot().review.method, "pulse");
  assert.equal(ctx.wm.snapshot().review.count, s.reps_excluding_setup);
  await ctx.wm.confirmSet();
  assert.equal(ctx.wm.lastSet.analysisMethod, "pulse");
  assert.match(buildSetCsv(ctx.wm.lastSet, rows), /# analysis_method: pulse/);
  assert.match(buildSetCsv(ctx.wm.lastSet, rows), /vert_velocity_m_s/);
});

test("a rotary machine with an explicit 'stack' mount is not silently switched (the mount wins)", async () => {
  const ctx = make();
  const live = await record(ctx, { ...LAT, mount: "stack" }, load(rotDir, lat(1).file));
  assert.equal(live.method, "pulse");
  assert.equal(ctx.wm.snapshot().review.method, "pulse");
});

test("old saved sets (no analysisMethod) keep pulse labels and the pulse mount", () => {
  assert.equal(labelsFor({}).speedUnit, "m/s");
  assert.equal(mountOfSet({}), "stack");
});

// ---- T5: "Counted as" override ------------------------------------------------------------
import { sanitizeSettings } from "../workout.js";

test("review: switching 'Counted as' re-analyses the same set, resets the include switch, and is remembered for the exercise", async () => {
  const g = lat(2);
  const ctx = make();
  await record(ctx, LAT, load(rotDir, g.file));
  assert.equal(ctx.wm.snapshot().review.method, "tilt");
  ctx.wm.setIncludeSetup(true);
  assert.equal(ctx.wm.setMount("stack"), true);
  let snap = ctx.wm.snapshot();
  assert.equal(snap.mountChoice, "stack");
  assert.equal(snap.review.method, "pulse");
  assert.equal(snap.review.includeSetup, false);
  assert.equal(ctx.wm.setMount("rotary"), true);
  snap = ctx.wm.snapshot();
  assert.equal(snap.review.method, "tilt");
  assert.equal(snap.review.count, g.reps_excluding_from_rest);
  await ctx.wm.confirmSet();
  assert.equal(ctx.wm.lastSet.mount, "rotary");
  assert.equal(ctx.wm.settings.mountByExercise["lat-pulldown"], "rotary");
});

test("an edited rep count survives a mount switch; an invalid mount is refused", async () => {
  const ctx = make();
  await record(ctx, LAT, load(rotDir, lat(2).file));
  ctx.wm.editCount(12);
  ctx.wm.setMount("rotary");
  assert.equal(ctx.wm.snapshot().review.count, 12);
  assert.equal(ctx.wm.setMount("sideways"), false);
});

test("the remembered mount drives the next set's live counter, and beats the exercise's own mount", async () => {
  const row = SEED_EXERCISES.find((e) => e.id === "seated-cable-row"); // seed mount: stack
  const settings = { mountByExercise: { "seated-cable-row": "rotary" } };
  const session = new FakeSession();
  const wm = new WorkoutMachine({ session, storage: new MemoryWorkoutStorage(), clock: new FakeClock(), uuid: () => "x", sensorName: () => "S", settings });
  await wm.selectExercise(row);
  assert.equal(wm.effectiveMount(), "rotary");
  wm.continueToReady();
  wm.setReadiness(READY);
  await wm.startSet();
  session.feed(load(stackDir, stackGold.sets[0].file).slice(0, 200));
  assert.equal(wm.snapshot().live.method, "tilt");
});

test("sanitizeSettings keeps only valid mount choices", () => {
  const s = sanitizeSettings({ mountByExercise: { a: "rotary", b: "x", c: "stack", d: 3 } });
  assert.deepEqual(s.mountByExercise, { a: "rotary", c: "stack" });
  assert.deepEqual(sanitizeSettings(null).mountByExercise, {});
});
