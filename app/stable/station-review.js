// Station session review (docs/SESSION_RECORDING_DESIGN.md): who did which set, the rows the review lists, the people
// summary (sets and rest per person) and the CSV of everyone's sets. Pure: no DOM, no BLE. Ported from the openGym fork's
// session-review.js (same author, AGPL-3.0-or-later).

export const ME = "You";
export const MAX_PEOPLE = 4;

/** Names in training order for `count` people where I am at position `me` (0-based): e.g. 2, 1 -> ["Partner", "You"]. */
export function peopleOrder(count, me = 0) {
  const n = Math.max(1, Math.min(MAX_PEOPLE, Math.round(count) || 1));
  const pos = Math.max(0, Math.min(n - 1, Math.round(me) || 0));
  const others = n === 2 ? ["Partner"] : ["Partner 1", "Partner 2", "Partner 3"].slice(0, n - 1);
  const out = [...others];
  out.splice(pos, 0, ME);
  return out;
}

/** Person index of each of `count` sets: round-robin from `first`; an override sets a set's person and the turn goes on from it. */
export function rotation(count, peopleCount, overrides = {}, first = 0) {
  const n = Math.max(1, peopleCount);
  const out = [];
  let p = ((first % n) + n) % n;
  for (let i = 0; i < count; i++) {
    const o = overrides[i];
    if (Number.isInteger(o) && o >= 0 && o < n) p = o;
    out.push(p);
    p = (p + 1) % n;
  }
  return out;
}

/** The person whose turn comes after `count` sets. */
export function nextPerson(count, peopleCount, overrides = {}) {
  const r = rotation(count + 1, peopleCount, overrides);
  return r[count];
}

/**
 * Per person: sets done, their own rest between their sets (start of a set minus the end of their previous one) and the
 * average of it. sets: [{ activeStart, activeEnd }] in order; persons: person index per set.
 */
export function peopleSummary(sets, persons, people) {
  return people.map((name, p) => {
    const mine = sets.filter((_, i) => persons[i] === p);
    const rests = [];
    for (let i = 1; i < mine.length; i++) rests.push(mine[i].activeStart - mine[i - 1].activeEnd);
    const avgRestS = rests.length ? rests.reduce((a, b) => a + b, 0) / rests.length : null;
    return { person: p, name, sets: mine.length, rests, avgRestS, lastEnd: mine.length ? mine[mine.length - 1].activeEnd : null };
  });
}

/**
 * The review rows: every detected set (plus restored "not a set" segments), in time order, with person, reps and weight.
 * split: splitSession() result. overrides: { [k]: personIndex } (k = segment index). edits: { [k]: reps }.
 * weights: { [personIndex]: kg }. setWeights: { [k]: kg }.
 */
export function reviewRows(split, { people = [ME], overrides = {}, edits = {}, restored = [], weights = {}, setWeights = {} } = {}) {
  const n = Math.max(1, people.length);
  const restoredSet = new Set(restored);
  const rows = [];
  let next = 0;
  let prevEndByPerson = {};
  split.sets.forEach((seg, k) => {
    if (!seg.isSet && !restoredSet.has(k)) return;
    const o = overrides[k];
    const p = Number.isInteger(o) && o >= 0 && o < n ? o : next;
    next = (p + 1) % n;
    const a = seg.analysis;
    const detected = a ? a.repCount : 0;
    const reps = Number.isInteger(edits[k]) ? edits[k] : detected;
    const activeStart = seg.activeStart ?? seg.tStart;
    const activeEnd = seg.activeEnd ?? activeStart + seg.durationS;
    const ownRestS = prevEndByPerson[p] === undefined ? null : activeStart - prevEndByPerson[p];
    prevEndByPerson = { ...prevEndByPerson, [p]: activeEnd };
    rows.push({
      k, n: rows.length + 1, personIdx: p, person: people[p] ?? ME, isMe: (people[p] ?? ME) === ME,
      reps, detected, edited: Number.isInteger(edits[k]) && edits[k] !== detected, restored: !seg.isSet,
      weight: setWeights[k] ?? weights[p] ?? null,
      tStart: seg.tStart, activeStart, activeEnd, durationS: seg.durationS, restBeforeS: seg.restBeforeS, ownRestS,
      method: a?.method ?? null, unit: a?.method === "tilt" ? "deg/s" : "m/s",
      meanSpeed: a?.metrics?.meanPeakVelocity ?? null, lossPct: a?.metrics?.velocityLossPct ?? null,
    });
  });
  return rows;
}

/** Segments that are not sets (handling, pin changes), for the "not counted" list. */
export function ignoredSegments(split, restored = []) {
  const r = new Set(restored);
  return split.sets.map((seg, k) => ({ k, seg })).filter(({ k, seg }) => !seg.isSet && !r.has(k))
    .map(({ k, seg }) => ({ k, tStart: seg.tStart, durationS: seg.durationS, reason: seg.reason }));
}

/** Tap on a set's person chip: the next person for that set; later sets follow the turn from it. */
export function cyclePerson(overrides, rows, k, peopleCount) {
  const row = rows.find((r) => r.k === k);
  if (!row) return overrides;
  return { ...overrides, [k]: (row.personIdx + 1) % Math.max(1, peopleCount) };
}

const cell = (v) => {
  const t = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
};

/** One line per set and person (everyone), for the CSV download. */
export function sessionCsv(rows, { exercise = "", startedAtMs = 0 } = {}) {
  const head = ["set", "person", "started_at", "reps", "reps_detected", "weight_kg", "method", "mean_peak_speed", "speed_unit", "speed_loss_pct", "rest_before_s", "own_rest_s"];
  const lines = rows.map((r) => [
    r.n, r.person, new Date(startedAtMs + r.activeStart * 1000).toISOString(), r.reps, r.detected, r.weight ?? "", r.method ?? "",
    r.meanSpeed === null ? "" : r.unit === "m/s" ? r.meanSpeed.toFixed(2) : Math.round(r.meanSpeed), r.unit,
    r.lossPct === null ? "" : Math.round(r.lossPct), r.restBeforeS === null ? "" : Math.round(r.restBeforeS), r.ownRestS === null ? "" : Math.round(r.ownRestS),
  ].map(cell).join(","));
  return ["# format: liftiq-session v1", `# exercise: ${String(exercise).replace(/[\r\n]+/g, " ")}`, head.join(","), ...lines].join("\r\n") + "\r\n";
}
