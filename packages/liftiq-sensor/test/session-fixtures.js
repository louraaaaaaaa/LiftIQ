// Test helper: builds one continuous "station session" from separately recorded sets (gym fixtures), as if the
// sensor had stayed on the machine. Between sets: a still rest with sensor-like noise; the resting orientation moves
// slowly from the end of one set to the start of the next. Optional bumps (pin change) inside a rest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures');

export function loadCsv(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const head = lines[0].split(',');
  const col = (n) => head.indexOf(n);
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    return { t: +c[col('elapsed_s')], ax: +c[col('ax_m_s2')], ay: +c[col('ay_m_s2')], az: +c[col('az_m_s2')] };
  });
}

// Deterministic noise (no Math.random: tests must not flake).
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 0xffffffff; };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()); }
const meanOf = (s, k) => s.reduce((a, p) => a + p[k], 0) / s.length;

/**
 * sets: arrays of samples {t, ax, ay, az}. Returns { samples, truth: [{ tStart, tEnd }] } with the session clock.
 * restS: rest length (number or array per gap); leadS/tailS: still time before the first / after the last set;
 * bumps: [{ afterSet, atS, durS, std }] extra activity inside the rest after set `afterSet` (0-based).
 */
export function buildSession(sets, { restS = 40, leadS = 10, tailS = 10, hz = 50, noise = 0.015, bumps = [], seed = 7 } = {}) {
  const r = rng(seed);
  const dt = 1 / hz;
  const out = [];
  const truth = [];
  let t = 0;
  const still = (from, to, durS, bump) => {
    const n = Math.round(durS * hz);
    const ramp = Math.min(3, durS / 3) * hz;
    for (let i = 0; i < n; i++) {
      const f = Math.min(1, Math.max(0, (i - (n - ramp) / 2) / ramp));
      const inBump = bump && i * dt >= bump.atS && i * dt < bump.atS + bump.durS;
      const sd = inBump ? bump.std : noise;
      out.push({
        t, ax: from.ax + (to.ax - from.ax) * f + sd * gauss(r), ay: from.ay + (to.ay - from.ay) * f + sd * gauss(r),
        az: from.az + (to.az - from.az) * f + sd * gauss(r),
      });
      t += dt;
    }
  };
  const ends = sets.map((s) => {
    const head = s.slice(0, Math.min(25, s.length));
    const tail = s.slice(-Math.min(25, s.length));
    return {
      start: { ax: meanOf(head, 'ax'), ay: meanOf(head, 'ay'), az: meanOf(head, 'az') },
      end: { ax: meanOf(tail, 'ax'), ay: meanOf(tail, 'ay'), az: meanOf(tail, 'az') },
    };
  });
  still(ends[0].start, ends[0].start, leadS);
  sets.forEach((s, k) => {
    // keep the recording's own time steps (dropped packets leave gaps the analysis must see as before)
    const t0 = t;
    for (let i = 0; i < s.length; i++) {
      if (i > 0) t += s[i].t - s[i - 1].t;
      out.push({ t, ax: s[i].ax, ay: s[i].ay, az: s[i].az });
    }
    truth.push({ tStart: t0, tEnd: t });
    t += dt;
    if (k + 1 < sets.length) {
      const rest = Array.isArray(restS) ? restS[k] : restS;
      still(ends[k].end, ends[k + 1].start, rest, bumps.find((b) => b.afterSet === k));
    }
  });
  still(ends[ends.length - 1].end, ends[ends.length - 1].end, tailS);
  return { samples: out, truth };
}
