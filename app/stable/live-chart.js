// Live velocity graph for the set screen: the last few seconds of the counter's velocity estimate, the zero line and a
// dot on each counted rep's peak. Canvas, redrawn at most once per animation frame. Pure drawing; data from
// WorkoutMachine.liveTrace() (points [{t, v}], reps [{t, v}], windowS, unit).

const FLOOR = { "m/s": 0.5, "deg/s": 40 }; // smallest top of the scale, so a still machine does not look busy

export class LiveVelocityChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.trace = null;
    this.frame = 0;
  }

  update(trace) {
    this.trace = trace;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  draw() {
    const { canvas, trace } = this;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width;
    const H = rect.height;
    g.clearRect(0, 0, W, H);
    const pts = trace?.points ?? [];
    const unit = trace?.unit ?? "m/s";
    const windowS = trace?.windowS ?? 8;
    let top = FLOOR[unit] ?? 0.5;
    let bottom = 0;
    for (const p of pts) { if (p.v > top) top = p.v; if (p.v < bottom) bottom = p.v; }
    top *= 1.15;
    bottom = Math.max(-top * 0.6, bottom * 1.1);
    const pad = { t: 8, b: 6, l: 2, r: 2 };
    const t1 = pts.length ? pts[pts.length - 1].t : windowS;
    const t0 = t1 - windowS;
    const x = (t) => pad.l + (W - pad.l - pad.r) * (t - t0) / windowS;
    const y = (v) => pad.t + (H - pad.t - pad.b) * (top - v) / (top - bottom);

    const css = getComputedStyle(canvas);
    const accent = css.getPropertyValue("--accent").trim() || "#30d158";
    const ink = css.getPropertyValue("--ink").trim() || "#fff";
    g.strokeStyle = css.getPropertyValue("--line").trim() || "rgba(84, 84, 88, .6)";
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, y(0)); g.lineTo(W, y(0)); g.stroke();
    if (pts.length < 2) return;

    // area above zero (the working stroke), then the line itself
    g.beginPath();
    g.moveTo(x(pts[0].t), y(0));
    for (const p of pts) g.lineTo(x(p.t), y(Math.max(0, p.v)));
    g.lineTo(x(pts[pts.length - 1].t), y(0));
    g.closePath();
    g.fillStyle = accent;
    g.globalAlpha = 0.18;
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(x(p.t), y(p.v)) : g.moveTo(x(p.t), y(p.v))));
    g.strokeStyle = accent;
    g.lineWidth = 2.2;
    g.lineJoin = "round";
    g.stroke();

    // counted reps: a dot on the peak
    g.fillStyle = ink;
    for (const r of trace.reps ?? []) {
      if (r.t < t0) continue;
      g.beginPath();
      g.arc(x(r.t), y(r.v), 3.5, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/** "0.62" (m/s) or "85" (deg/s). */
export function formatVelocity(v, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  return unit === "deg/s" ? String(Math.round(v)) : v.toFixed(2);
}

/** Drop from the best rep so far to the last one, in percent (null with fewer than 2 reps). */
export function velocityLossPct(peaks) {
  if (!peaks || peaks.length < 2) return null;
  const best = Math.max(...peaks);
  if (!(best > 0)) return null;
  return Math.round(100 * (best - peaks[peaks.length - 1]) / best);
}
