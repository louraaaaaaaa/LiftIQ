// VENDORED FROM packages/liftiq-sensor@0.1.0 — do not edit (run tools/vendor-sensor.mjs)
// SPDX-License-Identifier: AGPL-3.0-or-later
// Live station sessions (docs/SESSION_RECORDING_DESIGN.md): the causal counterpart of session-split.js. The sensor stays
// on the machine for the whole visit; this follows the stream as it arrives and finds the sets while they happen, so
// the phone can show "set 3, 7 reps", the velocity and the rest without anyone pressing Start or Stop.
//
// Same rules and thresholds as splitSession (SPLIT_DEFAULTS), applied on a trailing window:
//   a set starts   when the activity (1 s rolling std, largest axis) rises above `activeStd`;
//   a set ends     once the sensor has been still for `restMinS` (shorter pauses stay inside the set);
//   not a set      shorter than `minSetS` active, or fewer than `minReps` reps (pin change, loading plates).
// While a set runs, the live counter of the mount gives an estimate (the setup pull is not counted, decision D1). When it
// ends, the whole set goes through the offline analysis (analyzeByMount), the same as after a download, so the count in
// the list is the final one. A gap in the stream (phone away) closes the current set as `interrupted`; the sensor's own
// log still has it, and the download fills it in.
// Pure ES module: no DOM, no BLE.
import { normalizeSamples } from './pulses.js';
import { SPLIT_DEFAULTS } from './session-split.js';
import { analyzeByMount, createAutoLiveCounter } from './auto.js';

export const LIVE_SET_DEFAULTS = Object.freeze({
  ...SPLIT_DEFAULTS,
  restShowS: 3, // still this long inside a set: the UI may already show "resting" (the set can still go on)
  gapS: 1.5, // a hole this long in the stream is a lost connection, not data
});

export function createLiveSetDetector({ mount = 'auto', ...options } = {}) {
  const o = { ...LIVE_SET_DEFAULTS, ...options };
  const win = []; // trailing activity window
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  const pre = []; // recent still samples for the pre-roll (padS + windowS)
  const sets = []; // finished segments (sets and not-sets), in order
  let cur = null;
  let lastT = null;
  let lastActiveEnd = null; // activeEnd of the last real set (for rest)
  let act = 0;

  const AX = ['ax', 'ay', 'az'];
  function activity(s) {
    win.push(s);
    AX.forEach((k, j) => { sum[j] += s[k]; sq[j] += s[k] * s[k]; });
    while (win.length > 1 && s.t - win[0].t > o.windowS) {
      const r = win.shift();
      AX.forEach((k, j) => { sum[j] -= r[k]; sq[j] -= r[k] * r[k]; });
    }
    const n = win.length;
    let best = 0;
    for (let j = 0; j < 3; j++) {
      const mu = sum[j] / n;
      best = Math.max(best, Math.sqrt(Math.max(0, sq[j] / n - mu * mu)));
    }
    return best;
  }

  function resetWindows() {
    win.length = 0;
    pre.length = 0;
    sum.fill(0);
    sq.fill(0);
    act = 0;
  }

  const liveEstimate = (c) => (c.method === 'tilt' ? c.count : Math.max(0, c.count - 1));

  function begin(s) {
    const activeStart = s.t - o.windowS / 2;
    const tStart = activeStart - o.padS;
    const roll = pre.filter((p) => p.t >= tStart);
    cur = { tStart: roll.length ? roll[0].t : s.t, activeStart, lastActive: s.t, samples: [...roll], counter: createAutoLiveCounter({ mount }) };
    for (const p of roll) cur.counter.push(p);
    return { type: 'start', t: activeStart };
  }

  function close({ interrupted = false } = {}) {
    const c = cur;
    cur = null;
    const activeEnd = interrupted ? lastT : Math.max(c.activeStart, c.lastActive - o.windowS / 2);
    const slice = c.samples.filter((p) => p.t <= activeEnd + o.padS);
    const tStart = slice.length ? slice[0].t : c.tStart;
    const tEnd = slice.length ? slice[slice.length - 1].t : activeEnd;
    const durationS = activeEnd - c.activeStart;
    const restBeforeS = lastActiveEnd === null ? null : c.activeStart - lastActiveEnd;
    let analysis = null;
    let reason = '';
    if (durationS < o.minSetS) reason = `active for ${durationS.toFixed(1)} s only`;
    else {
      const local = slice.map((p) => ({ t: Math.round((p.t - tStart) * 1e6) / 1e6, ax: p.ax, ay: p.ay, az: p.az }));
      analysis = analyzeByMount(local, { mount });
      if (!analysis.repCount) reason = 'no rep found';
      else if (analysis.repCount < o.minReps) reason = `${analysis.repCount} rep only (handling the machine?)`;
    }
    const set = {
      isSet: !reason, reason, interrupted, tStart, tEnd, activeStart: c.activeStart, activeEnd, durationS, restBeforeS,
      repCount: analysis ? analysis.repCount : 0, liveCount: liveEstimate(c.counter), method: analysis?.method ?? c.counter.method,
      analysis, samples: slice,
    };
    if (set.isSet) {
      lastActiveEnd = activeEnd;
      set.index = sets.filter((x) => x.isSet).length + 1;
    } else set.index = null;
    sets.push(set);
    return { type: 'set', set };
  }

  return {
    /** Feed one sample ({t, ax, ay, az} or app fields, sensor time in s). Returns the events it caused (often none). */
    push(sample) {
      const [s] = normalizeSamples([sample]);
      const events = [];
      if (!s) return events;
      if (lastT !== null && (s.t - lastT > o.gapS || s.t <= lastT)) {
        if (cur) events.push(close({ interrupted: true }));
        resetWindows();
        events.push({ type: 'gap', from: lastT, to: s.t });
      }
      lastT = s.t;
      act = activity(s);
      const moving = act > o.activeStd && win.length > 1 && s.t - win[0].t >= o.windowS * 0.5;
      if (!cur) {
        pre.push(s);
        while (pre.length > 1 && s.t - pre[0].t > o.padS + o.windowS) pre.shift();
        if (moving) events.push(begin(s));
        return events;
      }
      cur.samples.push(s);
      cur.counter.push(s);
      if (moving) cur.lastActive = s.t;
      else if (s.t - cur.lastActive >= o.restMinS) {
        events.push(close());
        pre.length = 0;
        for (const p of win) pre.push(p);
      }
      return events;
    },
    /** Close a running set (end of the visit). Returns its event, or null. */
    finish() { return cur ? close() : null; },
    /** Where things stand now: the running set (estimate, velocity), stillness, the last real set's end. */
    get state() {
      const c = cur;
      return {
        now: lastT, activity: act, inSet: Boolean(c),
        current: c ? {
          activeStart: c.activeStart, count: liveEstimate(c.counter), method: c.counter.method, unit: c.counter.unit,
          velocity: c.counter.velocity, stillS: lastT - c.lastActive, ready: c.counter.ready,
        } : null,
        resting: !c || lastT - c.lastActive >= o.restShowS,
        lastSetEnd: lastActiveEnd,
      };
    },
    get sets() { return sets.slice(); },
    options: o,
  };
}
