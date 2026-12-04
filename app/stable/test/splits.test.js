// Workout splits: templates, today's suggested day (push/pull alternating), the person's edits, and starting a workout
// from a day. Pure logic + WorkoutMachine; the screens are checked in the browser.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  SPLITS, MUSCLES, splitById, resolveSplit, suggestDay, dayLayout, weekdayKey, SplitStore, SPLITS_KEY,
  replaceSlotExercise, removeSlot, addSlot, stepSlotSets, moveSlot, muscleOf, MAX_SETS,
} from "../splits.js";
import { SEED_EXERCISES } from "../exercises.js";
import { SEED_DATASET_MAP } from "../exercise-db.js";
import { WorkoutMachine } from "../workout.js";
import { MemoryWorkoutStorage } from "../workout-storage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const CATALOGUE = JSON.parse(fs.readFileSync(path.join(here, "../assets/exercise-db/exercises.min.json"), "utf8"));

// 2026-12-07 is a Monday
const day = (d) => new Date(2026, 11, d, 9, 0, 0);

test("weekday keys follow the local calendar (Monday first)", () => {
  assert.deepEqual([7, 8, 9, 10, 11, 12, 13].map((d) => weekdayKey(day(d))), ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
});

test("push day is chest 3, triceps 2, shoulders 2; every default exercise exists in the library", () => {
  const ppl = splitById("ppl-5");
  assert.equal(dayLayout(ppl.days.find((d) => d.key === "push")), "Chest 3 · Triceps 2 · Shoulders 2");
  const seeds = new Set(SEED_EXERCISES.map((e) => e.id));
  const mapped = new Set(Object.values(SEED_DATASET_MAP).map((m) => m.dsId));
  const ds = new Set(CATALOGUE.map((r) => r.i));
  for (const sp of SPLITS) for (const d of sp.days) for (const x of d.slots) {
    assert.ok(Object.hasOwn(MUSCLES, x.muscle), `${sp.id}/${d.key}: muscle ${x.muscle}`);
    if (x.exerciseId.startsWith("ds-")) {
      const id = x.exerciseId.slice(3);
      assert.ok(ds.has(id), `${sp.id}/${d.key}: ${x.exerciseId} is in the catalogue`);
      assert.ok(!mapped.has(id), `${x.exerciseId} is shown as a seed machine, use the seed id`);
      const rec = CATALOGUE.find((r) => r.i === id);
      if (x.muscle !== "rearDelts") assert.ok(MUSCLES[x.muscle].targets.includes(rec.t), `${x.exerciseId} (${rec.t}) fits ${x.muscle}`);
    } else assert.ok(seeds.has(x.exerciseId), `${x.exerciseId} is a seed`);
    for (const w of Object.keys(sp.schedule)) for (const k of sp.schedule[w]) assert.ok(sp.days.some((dd) => dd.key === k));
  }
});

test("PPL 5 days: Monday push, Tuesday pull, Wednesday legs, Friday push, Saturday pull; swaps when pull came first", () => {
  const ppl = resolveSplit(splitById("ppl-5"));
  const history = [];
  const walk = (d) => {
    const s = suggestDay(ppl, day(d), history);
    if (s.dayKey) history.push({ dayKey: s.dayKey, startedAt: day(d).toISOString() });
    return s.dayKey ?? `rest>${s.next.dayKey}`;
  };
  assert.deepEqual([7, 8, 9, 10, 11, 12, 13].map(walk), ["push", "pull", "legs", "rest>push", "push", "pull", "rest>push"]);
  // the next Monday someone does pull instead: Tuesday then suggests push
  history.push({ dayKey: "pull", startedAt: day(14).toISOString() });
  assert.equal(suggestDay(ppl, day(15), history).dayKey, "push");
  assert.deepEqual(suggestDay(ppl, day(15), history).alternatives, ["push", "pull"]);
});

test("edits: swap, add, remove, sets, order; the store keeps them per split and day and can reset a day", () => {
  const mem = new Map();
  const store = { get: (k) => mem.get(k) ?? null, set: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))) };
  const a = new SplitStore(store);
  assert.equal(a.active, null);
  a.choose("ppl-5");
  const push = a.active.days.find((d) => d.key === "push");
  let slots = replaceSlotExercise(push.slots, 1, { id: "ds-0025", name: "Barbell bench press" });
  slots = stepSlotSets(slots, 1, 1);
  slots = stepSlotSets(slots, 0, 99);
  slots = moveSlot(slots, 1, -1);
  slots = removeSlot(slots, 6);
  slots = addSlot(slots, { id: "ds-0334", name: "Dumbbell lateral raise", ds: { target: "delts" } });
  a.setDay("ppl-5", "push", slots);

  const b = new SplitStore(store); // a reload
  const p2 = b.active.days.find((d) => d.key === "push");
  assert.equal(b.activeId, "ppl-5");
  assert.equal(p2.edited, true);
  assert.deepEqual(p2.slots.map((x) => [x.exerciseId, x.sets]).slice(0, 2), [["ds-0025", 4], ["machine-chest-press", MAX_SETS]]);
  assert.equal(p2.slots.at(-1).muscle, "shoulders");
  assert.equal(dayLayout(p2), "Chest 3 · Triceps 2 · Shoulders 2");
  assert.equal(b.active.days.find((d) => d.key === "pull").edited, false, "other days keep the defaults");
  b.choose("full-body-3");
  b.choose("ppl-5");
  assert.equal(b.active.days.find((d) => d.key === "push").slots[0].exerciseId, "ds-0025", "switching splits keeps the edits");
  b.resetDay("ppl-5", "push");
  assert.equal(b.active.days.find((d) => d.key === "push").edited, false);
  assert.equal(mem.get(SPLITS_KEY).activeId, "ppl-5");
  assert.equal(new SplitStore({ get: () => ({ activeId: "nope" }), set() {} }).active, null, "an unknown split is ignored");
});

test("muscleOf maps catalogue targets and seed muscles to a group", () => {
  assert.equal(muscleOf({ ds: { target: "pectorals" } }), "chest");
  assert.equal(muscleOf({ ds: { target: "upper back" } }), "back");
  assert.equal(muscleOf({ muscles: ["Lats", "Biceps"] }), "back");
  assert.equal(muscleOf({ muscles: [] }), "other");
});

test("starting a split day makes one card per slot with its sets and target reps, and remembers the day", async () => {
  const storage = new MemoryWorkoutStorage();
  let n = 0;
  const wm = new WorkoutMachine({ session: { subscribe() {}, snapshot: () => ({}) }, storage, clock: { now: () => Date.UTC(2026, 11, 7, 18) }, uuid: () => `id${++n}`, versions: { app: "dev" }, sensorName: () => "", settings: { restS: 60, stepKg: 5 } });
  await storage.saveSet({ id: "old", workoutId: "w0", exerciseId: "lat-pulldown", weightKg: 55, repsConfirmed: 9, startedAt: "2026-12-01T10:00:00Z" }, []);
  const ppl = resolveSplit(splitById("ppl-5"));
  const pull = ppl.days.find((d) => d.key === "pull");
  const ok = await wm.startSplitDay({ id: "ppl-5", dayKey: "pull", name: "Pull" }, pull.slots.map((x) => ({ exercise: { id: x.exerciseId, name: x.name, muscles: [] }, sets: x.sets, reps: x.reps })));
  assert.equal(ok, true);
  assert.deepEqual(wm.workout.split, { id: "ppl-5", dayKey: "pull", name: "Pull" });
  assert.deepEqual(wm.workout.blocks.map((b) => b.exerciseId), pull.slots.map((x) => x.exerciseId));
  assert.deepEqual(wm.workout.blocks[0].plan[0], { kg: 55, reps: 9, setId: null }, "history wins over the slot's target");
  assert.deepEqual(wm.workout.blocks[2].plan.map((r) => r.reps), [12, 12, 12], "no history: the slot's reps");
  assert.equal(await wm.startSplitDay({ id: "ppl-5", dayKey: "push", name: "Push" }, []), false, "not while a workout runs");
  assert.equal((await storage.getActive()).workout.split.dayKey, "pull", "kept across a reload");
});
