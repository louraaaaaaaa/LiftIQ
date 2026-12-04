// Workout splits: ready-made weekly plans (push/pull/legs, upper/lower, full body, ...). A split has days (Push, Pull, ...)
// and each day has slots: a muscle group, an exercise, sets and reps. The template gives the muscle layout (push = chest 3,
// triceps 2, shoulders 2) and a default exercise per slot; the person can swap any exercise, add or remove slots and change
// the sets. Their edits are kept per split and day, so switching splits never loses them. The weekly schedule decides
// which day is suggested today; a weekday can allow alternatives (Monday: push OR pull), and then the one done longest
// ago is suggested. Pure: no DOM, no storage (SplitStore below takes a { get, set } store).

export const MUSCLES = Object.freeze({
  chest: { label: "Chest", targets: ["pectorals"] },
  triceps: { label: "Triceps", targets: ["triceps"] },
  shoulders: { label: "Shoulders", targets: ["delts"] },
  back: { label: "Back", targets: ["lats", "upper back", "traps"] },
  biceps: { label: "Biceps", targets: ["biceps"] },
  rearDelts: { label: "Rear delts", targets: ["delts"] },
  quads: { label: "Quads", targets: ["quads"] },
  hamstrings: { label: "Hamstrings", targets: ["hamstrings"] },
  glutes: { label: "Glutes", targets: ["glutes"] },
  calves: { label: "Calves", targets: ["calves"] },
  abs: { label: "Abs", targets: ["abs"] },
  other: { label: "Other", targets: [] },
});

export const WEEKDAYS = Object.freeze(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
export const WEEKDAY_NAMES = Object.freeze({ mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" });
export const MAX_SLOTS = 12;
export const MAX_SETS = 8;

// Default exercises: weight-stack and cable machines first (the sensor counts those), then the usual free-weight lifts.
// Seed ids are LiftIQ's own machines; ds-* ids are catalogue entries. `name` is the fallback when the catalogue is offline.
const EX = Object.freeze({
  chestPress: { id: "machine-chest-press", name: "Machine chest press" },
  inclinePress: { id: "ds-0169", name: "Cable incline bench press" },
  benchPress: { id: "ds-0025", name: "Barbell bench press" },
  pecDeck: { id: "cable-fly", name: "Pec deck (machine fly)" },
  cableFly: { id: "ds-0227", name: "Cable standing fly" },
  pushdown: { id: "triceps-pushdown", name: "Cable triceps pushdown" },
  overheadExt: { id: "ds-0194", name: "Cable overhead triceps extension (rope attachment)" },
  shoulderPress: { id: "machine-shoulder-press", name: "Machine shoulder press" },
  lateralRaise: { id: "ds-0178", name: "Cable lateral raise" },
  latPulldown: { id: "lat-pulldown", name: "Lat pulldown" },
  seatedRow: { id: "seated-cable-row", name: "Seated cable row" },
  straightArm: { id: "ds-0238", name: "Cable straight arm pulldown" },
  tbarRow: { id: "ds-0606", name: "Lever t bar row" },
  curl: { id: "cable-biceps-curl", name: "Cable biceps curl" },
  hammerCurl: { id: "ds-0165", name: "Cable hammer curl (with rope)" },
  rearDeltRow: { id: "ds-0203", name: "Cable rear delt row (with rope)" },
  legPress: { id: "machine-leg-press", name: "Leg press" },
  legExt: { id: "leg-extension", name: "Leg extension" },
  squat: { id: "ds-0043", name: "Barbell full squat" },
  legCurl: { id: "leg-curl", name: "Leg curl" },
  lyingLegCurl: { id: "ds-0586", name: "Lever lying leg curl" },
  rdl: { id: "ds-0116", name: "Barbell straight leg deadlift" },
  pullThrough: { id: "ds-0196", name: "Cable pull through (with rope)" },
  calfRaise: { id: "ds-0594", name: "Lever seated calf raise" },
});

const slot = (muscle, ex, sets = 3, reps = 10) => Object.freeze({ muscle, exerciseId: ex.id, name: ex.name, sets, reps });

const PUSH = [
  slot("chest", EX.chestPress, 3, 8), slot("chest", EX.inclinePress, 3, 10), slot("chest", EX.pecDeck, 3, 12),
  slot("triceps", EX.pushdown, 3, 12), slot("triceps", EX.overheadExt, 3, 12),
  slot("shoulders", EX.shoulderPress, 3, 10), slot("shoulders", EX.lateralRaise, 3, 15),
];
const PULL = [
  slot("back", EX.latPulldown, 3, 10), slot("back", EX.seatedRow, 3, 10), slot("back", EX.straightArm, 3, 12),
  slot("biceps", EX.curl, 3, 12), slot("biceps", EX.hammerCurl, 3, 12),
  slot("rearDelts", EX.rearDeltRow, 3, 15),
];
const LEGS = [
  slot("quads", EX.legPress, 3, 10), slot("quads", EX.legExt, 3, 12),
  slot("hamstrings", EX.legCurl, 3, 12), slot("hamstrings", EX.rdl, 3, 10),
  slot("glutes", EX.pullThrough, 3, 12), slot("calves", EX.calfRaise, 3, 15),
];

const day = (key, name, slots) => Object.freeze({ key, name, slots: Object.freeze(slots) });

export const SPLITS = Object.freeze([
  {
    id: "ppl-5", name: "Push / Pull / Legs", short: "PPL · 5 days",
    blurb: "Push and pull alternate on Monday, Tuesday, Friday and Saturday; legs on Wednesday.",
    days: [day("push", "Push", PUSH), day("pull", "Pull", PULL), day("legs", "Legs", LEGS)],
    schedule: { mon: ["push", "pull"], tue: ["push", "pull"], wed: ["legs"], fri: ["push", "pull"], sat: ["push", "pull"] },
  },
  {
    id: "ppl-3", name: "Push / Pull / Legs", short: "PPL · 3 days",
    blurb: "Each day once a week: push Monday, pull Wednesday, legs Friday.",
    days: [day("push", "Push", PUSH), day("pull", "Pull", PULL), day("legs", "Legs", LEGS)],
    schedule: { mon: ["push"], wed: ["pull"], fri: ["legs"] },
  },
  {
    id: "upper-lower-4", name: "Upper / Lower", short: "Upper / Lower · 4 days",
    blurb: "Upper body Monday and Thursday, lower body Tuesday and Friday.",
    days: [
      day("upper", "Upper", [
        slot("chest", EX.chestPress, 3, 8), slot("chest", EX.pecDeck, 3, 12), slot("back", EX.latPulldown, 3, 10),
        slot("back", EX.seatedRow, 3, 10), slot("shoulders", EX.shoulderPress, 3, 10), slot("biceps", EX.curl, 2, 12),
        slot("triceps", EX.pushdown, 2, 12),
      ]),
      day("lower", "Lower", [
        slot("quads", EX.legPress, 3, 10), slot("quads", EX.legExt, 3, 12), slot("hamstrings", EX.legCurl, 3, 12),
        slot("hamstrings", EX.rdl, 3, 10), slot("glutes", EX.pullThrough, 2, 12), slot("calves", EX.calfRaise, 3, 15),
      ]),
    ],
    schedule: { mon: ["upper"], tue: ["lower"], thu: ["upper"], fri: ["lower"] },
  },
  {
    id: "full-body-3", name: "Full body", short: "Full body · 3 days",
    blurb: "The whole body three times a week: Monday, Wednesday and Friday.",
    days: [day("full", "Full body", [
      slot("quads", EX.legPress, 3, 10), slot("chest", EX.chestPress, 3, 10), slot("back", EX.latPulldown, 3, 10),
      slot("hamstrings", EX.legCurl, 3, 12), slot("back", EX.seatedRow, 3, 10), slot("shoulders", EX.shoulderPress, 2, 12),
      slot("biceps", EX.curl, 2, 12), slot("triceps", EX.pushdown, 2, 12),
    ])],
    schedule: { mon: ["full"], wed: ["full"], fri: ["full"] },
  },
  {
    id: "bro-5", name: "Body part split", short: "Body part · 5 days",
    blurb: "One muscle group a day: chest, back, legs, shoulders, arms.",
    days: [
      day("chest", "Chest", [slot("chest", EX.benchPress, 4, 8), slot("chest", EX.chestPress, 3, 10), slot("chest", EX.inclinePress, 3, 10), slot("chest", EX.pecDeck, 3, 12), slot("chest", EX.cableFly, 3, 15)]),
      day("back", "Back", [slot("back", EX.latPulldown, 4, 10), slot("back", EX.seatedRow, 3, 10), slot("back", EX.tbarRow, 3, 10), slot("back", EX.straightArm, 3, 12), slot("rearDelts", EX.rearDeltRow, 3, 15)]),
      day("legs", "Legs", LEGS),
      day("shoulders", "Shoulders", [slot("shoulders", EX.shoulderPress, 4, 10), slot("shoulders", EX.lateralRaise, 4, 15), slot("rearDelts", EX.rearDeltRow, 3, 15)]),
      day("arms", "Arms", [slot("biceps", EX.curl, 3, 12), slot("biceps", EX.hammerCurl, 3, 12), slot("triceps", EX.pushdown, 3, 12), slot("triceps", EX.overheadExt, 3, 12)]),
    ],
    schedule: { mon: ["chest"], tue: ["back"], wed: ["legs"], thu: ["shoulders"], fri: ["arms"] },
  },
].map((s) => Object.freeze(s)));

export const splitById = (id) => SPLITS.find((s) => s.id === id) || null;

/** Weekday key of a date (local time): "mon" .. "sun". */
export function weekdayKey(date = new Date()) {
  return WEEKDAYS[(date.getDay() + 6) % 7];
}

const cleanSlot = (s) => {
  if (!s || typeof s.exerciseId !== "string" || !s.exerciseId) return null;
  return {
    muscle: Object.hasOwn(MUSCLES, s.muscle) ? s.muscle : "other",
    exerciseId: s.exerciseId.slice(0, 80), name: String(s.name ?? "").slice(0, 80) || s.exerciseId,
    sets: Math.max(1, Math.min(MAX_SETS, Math.round(Number(s.sets)) || 3)),
    reps: Math.max(1, Math.min(99, Math.round(Number(s.reps)) || 10)),
  };
};

/** The split with the person's edits applied: { ...template, days: [{ key, name, slots, edited }] }. */
export function resolveSplit(template, custom = {}) {
  if (!template) return null;
  return {
    ...template,
    days: template.days.map((d) => {
      const own = Array.isArray(custom?.[d.key]) ? custom[d.key].map(cleanSlot).filter(Boolean) : null;
      return { key: d.key, name: d.name, slots: own ?? d.slots.map((x) => ({ ...x })), edited: Boolean(own) };
    }),
  };
}

/** "Chest 3 · Triceps 2 · Shoulders 2": the muscle layout of a day, in slot order. */
export function dayLayout(d) {
  const counts = new Map();
  for (const s of d.slots) counts.set(s.muscle, (counts.get(s.muscle) || 0) + 1);
  return [...counts].map(([m, n]) => `${MUSCLES[m]?.label ?? m} ${n}`).join(" · ");
}

/** Short schedule text: "Mon Push/Pull · Tue Push/Pull · Wed Legs ...". */
export function scheduleText(split) {
  const name = (k) => split.days.find((d) => d.key === k)?.name ?? k;
  return WEEKDAYS.filter((w) => split.schedule[w]).map((w) => `${WEEKDAY_NAMES[w].slice(0, 3)} ${split.schedule[w].map(name).join("/")}`).join(" · ");
}

/**
 * Which day of the split is for `date`. history: [{ dayKey, startedAt }] of this split's past workouts (any order).
 * A scheduled weekday with alternatives suggests the one done longest ago (never done first, then template order).
 * Returns { dayKey, scheduled, alternatives } — dayKey null on a rest day (then `next` names the next training day).
 */
export function suggestDay(split, date = new Date(), history = []) {
  const last = {};
  for (const h of history) if (h?.dayKey && (!last[h.dayKey] || String(h.startedAt) > last[h.dayKey])) last[h.dayKey] = String(h.startedAt);
  const pick = (alts) => [...alts].sort((a, b) => {
    const la = last[a] ?? "";
    const lb = last[b] ?? "";
    return la === lb ? alts.indexOf(a) - alts.indexOf(b) : la.localeCompare(lb);
  })[0];
  const today = weekdayKey(date);
  const alts = split.schedule[today] || [];
  if (alts.length) return { dayKey: pick(alts), scheduled: true, alternatives: alts, weekday: today };
  const idx = WEEKDAYS.indexOf(today);
  for (let i = 1; i <= 7; i++) {
    const w = WEEKDAYS[(idx + i) % 7];
    if (split.schedule[w]) return { dayKey: null, scheduled: false, alternatives: [], weekday: today, next: { weekday: w, dayKey: pick(split.schedule[w]) } };
  }
  return { dayKey: null, scheduled: false, alternatives: [], weekday: today, next: null };
}

/** Which muscle group an exercise belongs to (for a slot added by hand). */
export function muscleOf(exercise) {
  const t = exercise?.ds?.target;
  if (t) for (const [k, m] of Object.entries(MUSCLES)) if (k !== "rearDelts" && m.targets.includes(t)) return k;
  const named = String(exercise?.muscles?.[0] ?? "").toLowerCase();
  for (const [k, m] of Object.entries(MUSCLES)) if (m.label.toLowerCase() === named || (named === "lats" && k === "back")) return k;
  return "other";
}

// ---- edits (each returns a new slot list) --------------------------------------------------------------------
export const replaceSlotExercise = (slots, i, exercise) => slots.map((s, j) => (j === i ? { ...s, exerciseId: exercise.id, name: exercise.name } : s));
export const removeSlot = (slots, i) => slots.filter((_, j) => j !== i);
export const addSlot = (slots, exercise, muscle = muscleOf(exercise)) => (slots.length >= MAX_SLOTS ? slots : [...slots, { muscle, exerciseId: exercise.id, name: exercise.name, sets: 3, reps: 10 }]);
export const stepSlotSets = (slots, i, d) => slots.map((s, j) => (j === i ? { ...s, sets: Math.max(1, Math.min(MAX_SETS, s.sets + d)) } : s));
export const moveSlot = (slots, i, d) => {
  const j = i + d;
  if (j < 0 || j >= slots.length) return slots;
  const out = [...slots];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};

// ---- storage -------------------------------------------------------------------------------------------------
export const SPLITS_KEY = "liftiq-splits";

/** The chosen split and the person's edits, kept in a JSON store ({ get(key), set(key, value) }). */
export class SplitStore {
  constructor(store) {
    this.store = store;
    const raw = store?.get(SPLITS_KEY);
    this.activeId = splitById(raw?.activeId) ? raw.activeId : null;
    this.custom = raw?.custom && typeof raw.custom === "object" ? raw.custom : {};
  }
  _save() { this.store?.set(SPLITS_KEY, { activeId: this.activeId, custom: this.custom }); }
  get active() { return this.activeId ? this.resolve(this.activeId) : null; }
  resolve(id) { return resolveSplit(splitById(id), this.custom[id]); }
  choose(id) { this.activeId = splitById(id) ? id : null; this._save(); }
  setDay(splitId, dayKey, slots) {
    this.custom = { ...this.custom, [splitId]: { ...(this.custom[splitId] || {}), [dayKey]: slots.map(cleanSlot).filter(Boolean) } };
    this._save();
  }
  resetDay(splitId, dayKey) {
    const own = { ...(this.custom[splitId] || {}) };
    delete own[dayKey];
    this.custom = { ...this.custom, [splitId]: own };
    this._save();
  }
}
