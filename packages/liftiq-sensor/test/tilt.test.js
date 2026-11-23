import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTiltSet } from '../src/analysis/tilt.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures/gym-2026-11-23-rotary');
const golden = JSON.parse(fs.readFileSync(path.join(dir, 'golden.json'), 'utf8'));

function load(file) {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const head = lines[0].split(',');
  const col = (n) => head.indexOf(n);
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    return { elapsed_s: +c[col('elapsed_s')], ax_m_s2: +c[col('ax_m_s2')], ay_m_s2: +c[col('ay_m_s2')], az_m_s2: +c[col('az_m_s2')] };
  });
}

test('fixtures: 14 rotary sets, lat pulldown and T-bar', () => {
  assert.equal(golden.sets.length, 14);
});

for (const g of golden.sets) {
  test(`${g.file}: counts and reps match the prototype (${g.reps_excluding_from_rest} reps)`, () => {
    const r = analyzeTiltSet(load(g.file));
    assert.equal(r.method, 'tilt');
    assert.equal(r.totalExcursions, g.total_excursions);
    assert.equal(r.repCount, g.reps_excluding_from_rest);
    const counted = g.prototype_reps.filter((p) => !p.from_rest);
    r.reps.forEach((rep, i) => {
      assert.ok(Math.abs(rep.t - counted[i].t_s) < 0.03, `rep ${i + 1} time`);
      assert.ok(Math.abs(rep.romDeg - counted[i].rom_deg) < 0.2, `rep ${i + 1} range`);
      assert.ok(Math.abs(rep.peakSpeedDegS - counted[i].peak_speed_deg_s) < 1.5, `rep ${i + 1} speed`);
    });
    assert.equal(Boolean(r.fromRestPull), g.prototype_reps.some((p) => p.from_rest));
  });
}

test('includeFromRest adds the pull from rest back', () => {
  const g = golden.sets[0];
  const s = load(g.file);
  assert.equal(analyzeTiltSet(s, { includeFromRest: true }).repCount, g.total_excursions);
});

test('a still sensor and tiny inputs give no reps and a warning', () => {
  const still = Array.from({ length: 500 }, (_, i) => ({ t: i * 0.02, ax: 0, ay: 0, az: 9.81 }));
  assert.equal(analyzeTiltSet(still).repCount, 0);
  const tiny = analyzeTiltSet([{ t: 0, ax: 0, ay: 0, az: 9.8 }]);
  assert.equal(tiny.repCount, 0);
  assert.ok(tiny.warnings.length > 0);
});

test('a seated-row (vertical stack) set is not mistaken for a rotary one', () => {
  // vertical translation barely changes the gravity direction: far fewer than one excursion per rep
  const stack = Array.from({ length: 2500 }, (_, i) => ({ t: i * 0.02, ax: 0, ay: 0, az: 9.81 + 3 * Math.sin((2 * Math.PI * i * 0.02) / 3) }));
  assert.ok(analyzeTiltSet(stack).totalExcursions <= 1);
});

// --- T3: causal live counter ---
import { createTiltLiveCounter } from '../src/analysis/tilt-live-counter.js';

function feed(rows, counter = createTiltLiveCounter()) {
  const events = [];
  let last = { count: 0, ready: false };
  for (const r of rows) {
    last = counter.push({ t: r.elapsed_s, ax: r.ax_m_s2, ay: r.ay_m_s2, az: r.az_m_s2 });
    if (last.newRep) events.push(last.newRep);
  }
  return { last, events, counter };
}

for (const g of golden.sets) {
  test(`${g.file}: live count equals the offline count (${g.reps_excluding_from_rest}), latency <= 2.2 s`, () => {
    const { last, events } = feed(load(g.file));
    assert.equal(last.ready, true);
    assert.equal(last.count, g.reps_excluding_from_rest);
    for (const e of events) assert.ok(e.latencyS <= 2.2, `latency ${e.latencyS.toFixed(2)} s`);
  });
}

test('live counter: never looks ahead (count after half the set equals the offline count of that half)', () => {
  const g = golden.sets[1];
  const rows = load(g.file);
  const half = rows.slice(0, Math.floor(rows.length / 2));
  const live = feed(half).last.count;
  const t = half[half.length - 1].elapsed_s;
  const offline = analyzeTiltSet(rows).reps.filter((r) => r.t < t - 2.2).length;
  assert.ok(live >= offline && live <= offline + 1, `live ${live} vs offline-before-cutoff ${offline}`);
});

test('live counter: not ready and count 0 before gravity is established; a still sensor stays at 0', () => {
  const c = createTiltLiveCounter();
  assert.deepEqual(c.push({ t: 0, ax: 0, ay: 0, az: 9.81 }), { count: 0, ready: false });
  const still = Array.from({ length: 600 }, (_, i) => ({ elapsed_s: i * 0.02, ax_m_s2: 0, ay_m_s2: 0, az_m_s2: 9.81 }));
  const { last } = feed(still);
  assert.equal(last.ready, true);
  assert.equal(last.count, 0);
});
