// Station sessions: one continuous recording per machine visit, split into sets (docs/SESSION_RECORDING_DESIGN.md).
// The sessions are built from the real gym sets (fixtures) with still rests between them and a bump (pin change) in
// one rest; every set must be found, with the same rep count as when the set is analysed on its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSession, loadCsv, FIXTURES } from './session-fixtures.js';
import { splitSession, assignPeople, findSegments, SPLIT_DEFAULTS } from '../src/analysis/session-split.js';

const rot = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gym-2026-11-23-rotary/golden.json'), 'utf8'));
const stack = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'seated-row-2026-11-22/golden.json'), 'utf8'));

const MACHINES = [
  { name: 'lat pulldown (rotating arm)', mount: 'rotary', dir: 'gym-2026-11-23-rotary', sets: rot.sets.filter((g) => g.file.startsWith('lat')), reps: (g) => g.reps_excluding_from_rest },
  { name: 'T-bar row (rotating arm, plate loading between sets)', mount: 'rotary', dir: 'gym-2026-11-23-rotary', sets: rot.sets.filter((g) => g.file.startsWith('tbar')), reps: (g) => g.reps_excluding_from_rest },
  { name: 'seated cable row (stack)', mount: 'stack', dir: 'seated-row-2026-11-22', sets: stack.sets, reps: (g) => g.reps_excluding_setup },
];
const BUMP = { afterSet: 0, atS: 15, durS: 1.2, std: 0.8 }; // someone moves the pin during the first rest

for (const m of MACHINES) {
  test(`${m.name}: every set found once, with its own rep count, the pin change is not a set`, () => {
    const { samples, truth } = buildSession(m.sets.map((g) => loadCsv(path.join(FIXTURES, m.dir, g.file))), { bumps: [BUMP] });
    const { sets } = splitSession(samples, { mount: m.mount });
    const real = sets.filter((s) => s.isSet);
    assert.equal(real.length, truth.length, 'number of sets');
    real.forEach((s, k) => {
      assert.ok(s.tStart < truth[k].tEnd && s.tEnd > truth[k].tStart, `set ${k + 1} overlaps its true time`);
      assert.equal(s.repCount, m.reps(m.sets[k]), `set ${k + 1} reps (${m.sets[k].file})`);
      assert.equal(s.index, k + 1);
    });
    const bump = sets.find((s) => !s.isSet && s.tStart > truth[0].tEnd && s.tEnd < truth[1].tStart);
    assert.ok(bump, 'the bump in the first rest is reported as not a set');
    assert.match(bump.reason, /active for|rep/);
  });
}

test('rests: reported per set; a rest shorter than restMinS joins two sets', () => {
  const g = stack.sets.slice(0, 2);
  const parts = g.map((x) => loadCsv(path.join(FIXTURES, 'seated-row-2026-11-22', x.file)));
  const apart = splitSession(buildSession(parts, { restS: 30 }).samples, { mount: 'stack' }).sets.filter((s) => s.isSet);
  assert.equal(apart.length, 2);
  assert.equal(apart[0].restBeforeS, null);
  assert.ok(apart[1].restBeforeS > SPLIT_DEFAULTS.restMinS);
  // synthetic motion (the recorded files carry long still ends of their own): 10 s moving, pause, 10 s moving
  const burst = (pauseS) => {
    const out = [];
    let t = 0;
    const add = (s, moving) => { for (let i = 0; i < s * 50; i++, t += 0.02) out.push({ t, ax: 0, ay: 0, az: 9.81 + (moving ? 2 * Math.sin(2 * Math.PI * t / 2) : 0) }); };
    add(5, false); add(10, true); add(pauseS, false); add(10, true); add(5, false);
    return out;
  };
  assert.equal(findSegments(burst(3)).segments.length, 1, 'a 3 s pause does not end a set');
  assert.equal(findSegments(burst(20)).segments.length, 2, 'a 20 s rest does');
});

test('a still recording has no segments; too little data gives a warning', () => {
  const still = Array.from({ length: 1000 }, (_, i) => ({ t: i / 50, ax: 0.01 * Math.sin(i), ay: 0, az: 9.81 }));
  assert.equal(findSegments(still).segments.length, 0);
  assert.deepEqual(splitSession(still).sets, []);
  assert.match(splitSession([]).warnings.join(), /too few samples/);
});

test('people: round-robin in training order, one-tap correction re-flows the rest', () => {
  assert.deepEqual(assignPeople(5, ['me']), [0, 0, 0, 0, 0]);
  assert.deepEqual(assignPeople(5, ['me', 'Miguel']), [0, 1, 0, 1, 0]);
  assert.deepEqual(assignPeople(6, ['A', 'B', 'C']), [0, 1, 2, 0, 1, 2]);
  // Miguel did two in a row at set 3: correct set 3 (index 2) to Miguel, the rest follows from there
  assert.deepEqual(assignPeople(5, ['me', 'Miguel'], { 2: 1 }), [0, 1, 1, 0, 1]);
  assert.deepEqual(assignPeople(3, ['me', 'Miguel'], { 1: 7, 2: -1 }), [0, 1, 0], 'invalid overrides are ignored');
  assert.deepEqual(assignPeople(2, []), [0, 0]);
});

test('lat pulldown 2026-11-23: the rotation gives the real order (lourenco, miguel, ...)', () => {
  const sets = MACHINES[0].sets;
  const people = ['lourenco', 'miguel'];
  assert.deepEqual(assignPeople(sets.length, people).map((i) => people[i]), sets.map((g) => g.athlete));
});
