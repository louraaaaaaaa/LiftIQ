// Live station sessions: the live detector must find the same sets with the same rep counts as the offline splitter,
// on sessions rebuilt from the real gym sets (session-fixtures.js), sample by sample as they would arrive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSession, loadCsv, FIXTURES } from './session-fixtures.js';
import { splitSession } from '../src/analysis/session-split.js';
import { createLiveSetDetector } from '../src/analysis/live-sets.js';

const rot = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gym-2026-11-23-rotary/golden.json'), 'utf8'));
const stack = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'seated-row-2026-11-22/golden.json'), 'utf8'));
const MACHINES = [
  { name: 'lat pulldown (rotating arm)', mount: 'rotary', dir: 'gym-2026-11-23-rotary', sets: rot.sets.filter((g) => g.file.startsWith('lat')), reps: (g) => g.reps_excluding_from_rest },
  { name: 'T-bar row (rotating arm)', mount: 'rotary', dir: 'gym-2026-11-23-rotary', sets: rot.sets.filter((g) => g.file.startsWith('tbar')), reps: (g) => g.reps_excluding_from_rest },
  { name: 'seated cable row (stack)', mount: 'stack', dir: 'seated-row-2026-11-22', sets: stack.sets, reps: (g) => g.reps_excluding_setup },
];
const BUMP = { afterSet: 0, atS: 15, durS: 1.2, std: 0.8 };

function run(samples, mount) {
  const d = createLiveSetDetector({ mount });
  const events = [];
  const peak = []; // highest live estimate seen per set
  let k = -1;
  for (const s of samples) {
    for (const e of d.push(s)) { events.push(e); if (e.type === 'start') k++; }
    const st = d.state;
    if (st.inSet) peak[k] = Math.max(peak[k] ?? 0, st.current.count);
  }
  const last = d.finish();
  if (last) events.push(last);
  return { d, events, peak };
}

for (const m of MACHINES) {
  test(`live: ${m.name} gives the offline sets and counts, while they happen`, () => {
    const { samples, truth } = buildSession(m.sets.map((g) => loadCsv(path.join(FIXTURES, m.dir, g.file))), { bumps: [BUMP] });
    const offline = splitSession(samples, { mount: m.mount }).sets.filter((s) => s.isSet);
    const { events, peak } = run(samples, m.mount);
    const live = events.filter((e) => e.type === 'set' && e.set.isSet).map((e) => e.set);
    assert.equal(live.length, truth.length, 'number of sets');
    live.forEach((s, k) => {
      assert.equal(s.repCount, m.reps(m.sets[k]), `set ${k + 1} final reps`);
      assert.equal(s.repCount, offline[k].repCount, `set ${k + 1} same as offline`);
      assert.ok(Math.abs(s.activeStart - offline[k].tStart - 2) < 1.5, `set ${k + 1} start ${s.activeStart} vs ${offline[k].tStart}`);
      assert.equal(s.index, k + 1);
      assert.equal(s.interrupted, false);
      // rest = from the end of the previous real set (handling in between does not shorten it)
      if (k > 0) {
        const want = (offline[k].tStart + 2) - (offline[k - 1].tStart + 2 + offline[k - 1].durationS);
        assert.ok(Math.abs(s.restBeforeS - want) < 1.5, `rest ${s.restBeforeS} vs ${want}`);
      }
    });
    // the live estimate during the set ends within one rep of the final count
    const starts = events.filter((e) => e.type === 'start').length;
    assert.ok(starts >= truth.length);
    const setEvents = events.filter((e) => e.type === 'set');
    setEvents.forEach((e, i) => { if (e.set.isSet) assert.ok(Math.abs(peak[i] - e.set.repCount) <= 1, `${m.name} set ${e.set.index}: live ${peak[i]} vs ${e.set.repCount}`); });
  });
}

test('live: a gap in the stream closes the running set as interrupted and starts over cleanly', () => {
  const g = stack.sets.slice(0, 2);
  const { samples } = buildSession(g.map((x) => loadCsv(path.join(FIXTURES, 'seated-row-2026-11-22', x.file))));
  const d = createLiveSetDetector({ mount: 'stack' });
  const events = [];
  let cut = null;
  for (const s of samples) {
    if (cut === null && d.state.inSet && d.state.current.count >= 2) cut = s.t;
    if (cut !== null && s.t > cut && s.t < cut + 20) continue; // the phone was away for 20 s
    events.push(...d.push(s));
  }
  const gap = events.find((e) => e.type === 'gap');
  assert.ok(gap);
  const interrupted = events.find((e) => e.type === 'set' && e.set.interrupted);
  assert.ok(interrupted, 'the set that was running is closed as interrupted');
  assert.ok(events.some((e) => e.type === 'set' && e.set.isSet && !e.set.interrupted), 'the next set is found normally');
});

test('live: resting is shown after a few still seconds, before the set is closed', () => {
  const { samples } = buildSession([loadCsv(path.join(FIXTURES, 'seated-row-2026-11-22', stack.sets[0].file))]);
  const d = createLiveSetDetector({ mount: 'stack' });
  let sawRestingInSet = false;
  let closed = false;
  for (const s of samples) {
    for (const e of d.push(s)) if (e.type === 'set') closed = true;
    if (!closed && d.state.inSet && d.state.resting) sawRestingInSet = true;
  }
  assert.ok(closed && sawRestingInSet);
  assert.ok(d.state.lastSetEnd > 0);
});
