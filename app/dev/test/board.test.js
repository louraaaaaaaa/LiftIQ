// The workout board (openGym-style workout screen): exercise cards with planned rows, recorded with the sensor or
// ticked by hand. Engine only (WorkoutMachine); the DOM is checked in the browser.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { STATES } from "../session.js";
import { PHASES, WorkoutMachine, DEFAULT_PLAN_REPS, DEFAULT_PLAN_SETS, LIVE_TRACE_S, carryWeight } from "../workout.js";
import { MemoryWorkoutStorage } from "../workout-storage.js";

const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../tests/fixtures/seated-row-2026-11-22");
function loadSamples(label) {
  const lines = fs.readFileSync(path.join(dataDir, `liftiq-2026-11-20-${label}.csv`), "utf8").trim().split(/\r?\n/);
  const head = lines[0].split(",");
  return lines.slice(1).map((l) => {
    const c = l.split(",");
    const o = {};
    head.forEach((h, i) => { o[h] = Number.isNaN(Number(c[i])) ? c[i] : Number(c[i]); });
    return o;
  });
}
const SET1 = loadSamples("29c819f1"); // 8 reps excluding the setup pull

class FakeSession {
  constructor() { this.state = STATES.IDLE; this.session = null; this.listeners = new Set(); }
  subscribe(l) { this.listeners.add(l); return () => this.listeners.delete(l); }
  snapshot() { return { state: this.state, session: this.session, message: "", error: "", connected: true }; }
  emit() { for (const l of [...this.listeners]) l(this.snapshot()); }
  async startWithoutCalibration(opts) {
    this.session = { samples: [], startedAt: "2026-12-02T14:00:06.000Z", createdAt: "2026-12-02T14:00:06.000Z", exercise: opts.exercise, sensorName: opts.sensorName, droppedPackets: 0 };
    this.state = STATES.RECORDING; this.emit();
    return true;
  }
  abort() { this.session = null; this.state = STATES.IDLE; this.emit(); return true; }
  feed(samples) { this.session.samples.push(...samples); this.emit(); }
  async stop() { this.session.durationMs = 40000; this.state = STATES.REVIEWING; this.emit(); return true; }
  releaseReview() { if (this.state !== STATES.REVIEWING) return null; const s = this.session; this.session = null; this.state = STATES.IDLE; this.emit(); return s; }
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const READY = { ready: true, still: true, stillS: 2, progress: 1 };
const ROW = { id: "seated-cable-row", name: "Seated cable row", machine: "Cable stack", muscles: ["Back"], mount: "stack" };
const CURL = { id: "ds-0868", name: "Cable curl", machine: "Cable", muscles: ["Biceps"] };

function make({ storage = new MemoryWorkoutStorage() } = {}) {
  let time = Date.UTC(2026, 11, 2, 14, 0, 0);
  const clock = { now: () => time, advance: (ms) => { time += ms; } };
  const session = new FakeSession();
  let n = 0;
  const wm = new WorkoutMachine({ session, storage, clock, uuid: () => `id${++n}`, versions: { app: "dev" }, sensorName: () => "LiftIQ-1", settings: { restS: 60, stepKg: 5 } });
  return { wm, session, storage, clock };
}

async function recordFirstSet({ wm, session }, blockId, idx) {
  wm.setReadiness(READY);
  assert.equal(await wm.recordRow(blockId, idx), true);
  assert.equal(wm.phase, PHASES.SET);
  session.feed(SET1);
  assert.ok(wm.snapshot().live.count > 0, "live reps while lifting");
  await wm.stopSet();
  await flush();
  assert.equal(wm.phase, PHASES.REVIEW);
}

test("cards: add exercises with planned rows (prefilled from the last set), edit, add and remove rows", async () => {
  const rig = make();
  const { wm, storage } = rig;
  await storage.saveSet({ id: "old", workoutId: "w0", blockId: "b0", exerciseId: ROW.id, exerciseName: ROW.name, setNumber: 1, weightKg: 45, repsConfirmed: 8, startedAt: "2026-11-30T10:00:00.000Z", metrics: {} }, null);
  const rowId = await wm.addBlock(ROW);
  const curlId = await wm.addBlock(CURL, { sets: 2 });
  const snap = wm.snapshot();
  assert.equal(snap.workout.blocks.length, 2);
  const [row, curl] = snap.workout.blocks;
  assert.equal(row.plan.length, DEFAULT_PLAN_SETS);
  assert.deepEqual(row.plan[0], { kg: 45, reps: 8, setId: null }, "prefilled from the last set");
  assert.deepEqual(curl.plan, [{ kg: null, reps: DEFAULT_PLAN_REPS, setId: null }, { kg: null, reps: DEFAULT_PLAN_REPS, setId: null }]);
  assert.equal(row.exercise.name, ROW.name);

  assert.ok(await wm.stepRowWeight(rowId, 0, 1));
  assert.ok(await wm.stepRowReps(rowId, 0, -1));
  assert.deepEqual(wm.snapshot().workout.blocks[0].plan[0], { kg: 50, reps: 7, setId: null });
  assert.equal(await wm.stepRowWeight(curlId, 0, -1), false, "unknown weight does not go below nothing");
  assert.ok(await wm.setRow(curlId, 0, { kg: "12.5" }));
  assert.equal(await wm.setRow(curlId, 0, { reps: 1.5 }), false);
  assert.ok(await wm.addRow(curlId));
  assert.deepEqual(wm.snapshot().workout.blocks[1].plan[2], { kg: null, reps: DEFAULT_PLAN_REPS, setId: null }, "a copy of the last row");
  assert.ok(await wm.removeRow(curlId, 2));
  assert.equal(wm.snapshot().workout.blocks[1].plan.length, 2);

  // a planned workout is resumable even before any set is saved
  assert.ok((await storage.getActive())?.workout?.blocks?.length === 2);
});

test("record a row with the sensor: live count, review, the row is filled and the rest timer runs", async () => {
  const rig = make();
  const { wm, storage, clock } = rig;
  const blockId = await wm.addBlock(ROW);
  await wm.setRow(blockId, 1, { kg: 40 });
  await recordFirstSet(rig, blockId, 1);
  assert.equal(wm.snapshot().rowIdx, 1);
  assert.equal(wm.snapshot().weightKg, 40, "the row's weight goes to the review");
  assert.equal(wm.snapshot().review.count, 8);
  assert.ok(await wm.confirmSet());
  const snap = wm.snapshot();
  assert.equal(snap.phase, PHASES.REST);
  const row = snap.workout.blocks[0].plan[1];
  assert.equal(row.reps, 8);
  assert.equal(row.kg, 40);
  assert.ok(row.setId);
  const set = snap.boardSets[row.setId];
  assert.equal(set.repsSource, "sensor-confirmed");
  assert.equal(set.setNumber, 1);
  assert.ok(set.metrics.meanPeakVelocity > 0);
  assert.equal((await storage.getSamples(row.setId)).length, SET1.length);
  assert.equal(snap.rowIdx, null);

  // recording another row ends the rest and stores the rest time on the previous set
  clock.advance(75_000);
  await recordFirstSet(rig, blockId, 0);
  assert.equal(wm.boardSets.get(row.setId).restS, 75);
  await wm.editCount(9);
  await wm.confirmSet();
  assert.equal(wm.snapshot().workout.blocks[0].plan[0].reps, 9);
  assert.equal(wm.boardSets.get(wm.snapshot().workout.blocks[0].plan[0].setId).setNumber, 2);
});

test("cancelling or discarding a recording leaves the row planned and shows the board again", async () => {
  const rig = make();
  const { wm, session } = rig;
  const blockId = await wm.addBlock(ROW);
  wm.setReadiness(READY);
  await wm.recordRow(blockId, 0);
  await wm.cancelSet();
  assert.ok([PHASES.SETUP, PHASES.HOME].includes(wm.phase));
  assert.equal(wm.snapshot().arming, false);
  assert.equal(wm.snapshot().workout.blocks[0].plan[0].setId, null);
  await recordFirstSet(rig, blockId, 0);
  await wm.discardSet();
  assert.equal(wm.snapshot().workout.blocks[0].plan[0].setId, null);
  assert.equal(session.state, STATES.IDLE);
});

test("not still yet: the set waits (arming) and starts by itself once the machine is still", async () => {
  const { wm } = make();
  const blockId = await wm.addBlock(ROW);
  wm.setReadiness({ ready: false, still: false, stillS: 0, progress: 0 });
  assert.equal(await wm.recordRow(blockId, 0), "arming");
  assert.equal(wm.snapshot().arming, true);
  wm.setReadiness(READY);
  await flush();
  assert.equal(wm.phase, PHASES.SET);
});

test("tick a row by hand: a manual set, rest timer; undo deletes it and plans the row again", async () => {
  const { wm, storage } = make();
  const blockId = await wm.addBlock(CURL);
  await wm.setRow(blockId, 0, { kg: 15, reps: 12 });
  assert.ok(await wm.logRow(blockId, 0));
  let snap = wm.snapshot();
  assert.equal(snap.phase, PHASES.REST);
  const setId = snap.workout.blocks[0].plan[0].setId;
  assert.deepEqual([snap.boardSets[setId].repsSource, snap.boardSets[setId].repsConfirmed, snap.boardSets[setId].weightKg], ["manual", 12, 15]);
  assert.equal((await storage.getWorkouts()).length, 1, "the workout is saved with its first set");
  assert.equal(await wm.setRow(blockId, 0, { reps: 3 }), false, "a done row is not edited");
  assert.equal(await wm.logRow(blockId, 0), false, "not twice");

  assert.ok(await wm.undoRow(blockId, 0));
  snap = wm.snapshot();
  assert.deepEqual(snap.workout.blocks[0].plan[0], { kg: 15, reps: 12, setId: null });
  assert.equal(snap.phase, PHASES.HOME, "the rest of the undone set stops");
  assert.equal((await storage.getSets()).length, 0);
  assert.equal((await storage.getWorkouts()).length, 0, "no sets left: no saved workout");
});

test("rest dock: end it; finish the workout from the board; resume after a reload", async () => {
  const storage = new MemoryWorkoutStorage();
  const rig = make({ storage });
  const { wm, clock } = rig;
  const a = await wm.addBlock(ROW);
  await wm.addBlock(CURL);
  await recordFirstSet(rig, a, 0);
  await wm.confirmSet();
  clock.advance(30_000);
  assert.ok(await wm.endRest());
  assert.equal(wm.phase, PHASES.HOME);

  // reload: a new machine on the same storage resumes the board with its saved set
  const again = make({ storage });
  assert.ok(await again.wm.pendingWorkout());
  assert.ok(await again.wm.resume());
  const snap = again.wm.snapshot();
  assert.equal(snap.workout.blocks.length, 2);
  const setId = snap.workout.blocks[0].plan[0].setId;
  assert.equal(snap.boardSets[setId].repsConfirmed, 8);

  const finished = await again.wm.finishWorkout();
  assert.ok(finished.endedAt);
  assert.ok(finished.blocks[0].endedAt);
  assert.equal(await storage.getActive(), null);
  assert.equal((await storage.getWorkouts())[0].blocks[0].plan[0].setId, setId, "the plan is kept with the workout");
});

test("remove a card (its sets too) and discard a whole workout", async () => {
  const { wm, storage } = make();
  const a = await wm.addBlock(ROW);
  const b = await wm.addBlock(CURL);
  await wm.logRow(a, 0);
  await wm.logRow(b, 0);
  assert.ok(await wm.removeBlock(a));
  assert.equal(wm.snapshot().workout.blocks.length, 1);
  assert.equal((await storage.getSets()).length, 1);
  assert.ok(await wm.discardWorkout());
  assert.equal(wm.snapshot().workout, null);
  assert.equal((await storage.getSets()).length, 0);
  assert.equal((await storage.getWorkouts()).length, 0);
  assert.equal(await storage.getActive(), null);
});

test("a done row's weight carries to later rows that have no weight yet; filled rows keep theirs", () => {
  const plan = [
    { kg: 40, reps: 8, setId: "s1" },
    { kg: null, reps: 8, setId: null },
    { kg: 35, reps: 8, setId: null },
    { kg: null, reps: 8, setId: null },
  ];
  assert.deepEqual(carryWeight(plan, 0).map((r) => r.kg), [40, 40, 35, 40]);
  assert.equal(carryWeight(plan, 0)[0], plan[0]);
  assert.deepEqual(carryWeight([{ kg: null, reps: 8, setId: "s" }, { kg: null, reps: 8, setId: null }], 0).map((r) => r.kg), [null, null]);
});

test("live velocity while lifting: a rolling trace for the graph and one peak per counted rep; reset for the next set", async () => {
  const rig = make();
  const { wm, session } = rig;
  const blockId = await wm.addBlock(ROW);
  wm.setReadiness(READY);
  await wm.recordRow(blockId, 0);
  session.feed(SET1.slice(0, 50));
  session.feed(SET1.slice(50));
  const snap = wm.snapshot();
  const { points, reps, windowS, unit } = snap.liveTrace;
  assert.equal(unit, "m/s");
  assert.equal(windowS, LIVE_TRACE_S);
  assert.ok(points.length > 100);
  assert.ok(points[points.length - 1].t - points[0].t <= LIVE_TRACE_S + 1e-9, "only the last seconds are kept");
  assert.equal(snap.live.repPeaks.length, snap.live.count, "one peak per counted rep");
  assert.ok(snap.live.repPeaks.every((v) => v > 0.1 && v < 3), `peaks ${snap.live.repPeaks}`);
  assert.deepEqual(reps.map((r) => r.v), snap.live.repPeaks);
  assert.ok(Number.isFinite(snap.live.v));
  await wm.stopSet();
  await flush();
  await wm.confirmSet();
  await wm.recordRow(blockId, 1);
  assert.equal(wm.snapshot().liveTrace.points.length, 0);
  assert.deepEqual(wm.snapshot().live.repPeaks ?? [], []);
});
