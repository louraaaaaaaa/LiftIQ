import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeByMount, chooseMethod, createAutoLiveCounter, normalizeMount } from '../src/analysis/auto.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures');
const rot = path.join(root, 'gym-2026-11-23-rotary');
const stackDir = path.join(root, 'seated-row-2026-11-22');
const gold = JSON.parse(fs.readFileSync(path.join(rot, 'golden.json'), 'utf8'));
const stackGold = JSON.parse(fs.readFileSync(path.join(stackDir, 'golden.json'), 'utf8'));

function load(dir, file) {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const head = lines[0].split(',');
  const c = (n) => head.indexOf(n);
  return lines.slice(1).map((l) => {
    const x = l.split(',');
    return { elapsed_s: +x[c('elapsed_s')], ax_m_s2: +x[c('ax_m_s2')], ay_m_s2: +x[c('ay_m_s2')], az_m_s2: +x[c('az_m_s2')] };
  });
}
const live = (rows, mount) => {
  const c = createAutoLiveCounter({ mount });
  for (const r of rows) c.push({ t: r.elapsed_s, ax: r.ax_m_s2, ay: r.ay_m_s2, az: r.az_m_s2 });
  return c;
};

test('normalizeMount falls back to auto', () => {
  assert.equal(normalizeMount('rotary'), 'rotary');
  assert.equal(normalizeMount('x'), 'auto');
  assert.equal(normalizeMount(undefined), 'auto');
});

test('auto picks tilt for every rotary set and pulse for every stack set; explicit mounts win', () => {
  for (const g of gold.sets) assert.equal(chooseMethod(load(rot, g.file), 'auto'), 'tilt', g.file);
  for (const s of stackGold.sets) assert.equal(chooseMethod(load(stackDir, s.file), 'auto'), 'pulse', s.file);
  assert.equal(chooseMethod(load(rot, gold.sets[0].file), 'stack'), 'pulse');
  assert.equal(chooseMethod(load(stackDir, stackGold.sets[0].file), 'rotary'), 'tilt');
});

test('analyzeByMount: rotary sets give the tilt reps in the pulse result shape; the pull from rest is the "setup" pull', () => {
  for (const g of gold.sets) {
    const rows = load(rot, g.file);
    const without = analyzeByMount(rows, { mount: 'auto', includeSetupPull: false });
    const withIt = analyzeByMount(rows, { mount: 'auto', includeSetupPull: true });
    assert.equal(without.method, 'tilt');
    assert.equal(without.unit, 'deg');
    assert.equal(without.repCount, g.reps_excluding_from_rest);
    assert.equal(without.totalPulses, g.total_excursions);
    assert.equal(withIt.repCount, g.total_excursions);
    assert.equal(Boolean(without.setupPull), g.reps_excluding_from_rest !== g.total_excursions);
    assert.equal(without.series.t.length, without.series.v.length);
    // the chart draws bands from tStart/tEnd: they must be real numbers on every pulse
    for (const p of [without.setupPull, ...without.reps].filter(Boolean)) {
      assert.ok(Number.isFinite(p.tStart) && Number.isFinite(p.tEnd) && p.tEnd > p.tStart, `band of pulse ${p.n}`);
    }
  }
});

test('analyzeByMount: stack sets are unchanged (same as analyzeSet) and say so', () => {
  const s = stackGold.sets[0];
  const a = analyzeByMount(load(stackDir, s.file), { mount: 'auto', includeSetupPull: false });
  assert.equal(a.method, 'pulse');
  assert.equal(a.unit, 'm/s');
  assert.equal(a.repCount, s.reps_excluding_setup);
});

test('auto live counter: follows the pulse counter on a stack, the tilt counter on a rotary machine', () => {
  const st = live(load(stackDir, stackGold.sets[0].file), 'auto');
  assert.equal(st.method, 'pulse');
  assert.ok(st.count > 0);
  for (const g of gold.sets) {
    const c = live(load(rot, g.file), 'auto');
    assert.equal(c.method, 'tilt', g.file);
    assert.equal(c.count, g.reps_excluding_from_rest, g.file);
  }
});

test('live velocity for the graph: m/s on a stack set (up and back), deg/s on a rotary set', () => {
  const trace = (rows, mount) => {
    const c = createAutoLiveCounter({ mount });
    let max = 0;
    let min = 0;
    for (const r of rows) {
      c.push({ t: r.elapsed_s, ax: r.ax_m_s2, ay: r.ay_m_s2, az: r.az_m_s2 });
      max = Math.max(max, c.velocity);
      min = Math.min(min, c.velocity);
    }
    return { c, max, min };
  };
  const s = trace(load(stackDir, stackGold.sets[0].file), 'stack');
  assert.equal(s.c.unit, 'm/s');
  assert.ok(s.max > 0.2 && s.max < 3, `stack peak ${s.max}`);
  assert.ok(s.min < 0, 'the return stroke shows as negative velocity');
  const r = trace(load(rot, gold.sets[0].file), 'auto');
  assert.equal(r.c.method, 'tilt');
  assert.equal(r.c.unit, 'deg/s');
  assert.ok(r.max > 10 && r.max < 600, `rotary peak ${r.max}`);
  assert.equal(createAutoLiveCounter().velocity, 0, 'zero before the counter is ready');
});
