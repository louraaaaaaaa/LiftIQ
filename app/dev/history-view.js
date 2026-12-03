// History page: past workouts by day, each set with its numbers, chart (loaded on open), CSV download and delete.
// (Moved from the old train-view.js; not unit tested: needs a browser.)
import { pulseChartSvg, allPulses } from "./pulse-chart.js";
import { labelsFor, mountOfSet } from "./method-labels.js";
import { setLabel, shortSetLabel, uniqueSetFileNames } from "./set-format.js";

const fmt = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toFixed(d));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Show an inline "<text> [Yes] [No]" row under an action button (no pop-up). */
export function inlineConfirm(anchor, text, onYes) {
  const host = anchor.closest(".history-actions") || anchor.parentElement;
  const existing = host.parentElement.querySelector(":scope > .inline-confirm");
  if (existing) { existing.querySelector("button:last-child").focus(); return; }
  const row = document.createElement("div");
  row.className = "inline-confirm";
  row.setAttribute("role", "group");
  row.innerHTML = `<span></span><button type="button" class="button button-stop">Yes</button><button type="button" class="button button-secondary">No</button>`;
  row.querySelector("span").textContent = text;
  const [yes, no] = row.querySelectorAll("button");
  no.addEventListener("click", () => { row.remove(); anchor.focus(); });
  yes.addEventListener("click", () => { row.remove(); onYes(); });
  host.after(row);
  no.focus();
}

export class HistoryView {
  // ---- history ----------------------------------------------------------------
  render(workouts, sets, { onDownload, onDelete, loadSamples, analyze }) {
    const root = document.getElementById("workoutHistory");
    document.getElementById("historyCount").textContent = sets.length ? `${sets.length} ${sets.length === 1 ? "set" : "sets"}` : "";
    root.replaceChildren();
    if (!sets.length) {
      root.innerHTML = '<p class="empty-history">No sets yet. Saved sets show up here with a CSV download.</p>';
      return;
    }
    const names = uniqueSetFileNames(sets);
    const byWorkout = new Map();
    for (const s of sets) {
      if (!byWorkout.has(s.workoutId)) byWorkout.set(s.workoutId, []);
      byWorkout.get(s.workoutId).push(s);
    }
    const ordered = [...workouts].filter((w) => byWorkout.has(w.id));
    for (const [id] of byWorkout) if (!ordered.some((w) => w.id === id)) ordered.push({ id, startedAt: byWorkout.get(id)[0].startedAt, blocks: [] });
    ordered.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    let lastDay = "";
    for (const w of ordered) {
      const day = new Date(w.startedAt).toDateString();
      if (day !== lastDay) {
        lastDay = day;
        const h = document.createElement("h2");
        h.className = "history-day";
        h.textContent = new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(new Date(w.startedAt));
        root.append(h);
      }
      const card = document.createElement("section");
      card.className = "workout-card";
      const wsets = byWorkout.get(w.id).sort((a, b) => a.setNumber - b.setNumber);
      const blockIds = w.blocks.length ? w.blocks.map((b) => b.id) : [...new Set(wsets.map((s) => s.blockId))];
      const head = document.createElement("p");
      head.className = "workout-head";
      head.textContent = `${new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(w.startedAt))} · ${wsets.length} ${wsets.length === 1 ? "set" : "sets"}`;
      card.append(head);
      for (const blockId of blockIds) {
        const bsets = wsets.filter((s) => s.blockId === blockId);
        if (!bsets.length) continue;
        const title = document.createElement("h3");
        title.className = "block-title";
        title.textContent = bsets[0].exerciseName;
        card.append(title);
        for (const s of bsets) card.append(this.#setItem(s, names.get(s.id), { onDownload, onDelete, loadSamples, analyze }));
      }
      root.append(card);
    }
  }

  #setItem(set, fileName, { onDownload, onDelete, loadSamples, analyze }) {
    const d = document.createElement("details");
    d.className = "set-item";
    const sum = document.createElement("summary");
    sum.textContent = shortSetLabel(set);
    d.append(sum);
    const body = document.createElement("div");
    body.className = "set-body";
    const m = set.metrics || {};
    const L = labelsFor(set);
    const repsNote = set.repsSource === "manual" ? "logged by hand" : set.repsSource === "user-edited" ? `edited, detected ${set.repsDetectedExcludingSetup}` : set.setupPullIncluded ? `${L.firstPull} counted` : "";
    body.innerHTML = `<dl class="metric-grid">
      <div><dt>Reps</dt><dd>${set.repsConfirmed}${repsNote ? ` <small>${repsNote}</small>` : ""}</dd></div>
      <div><dt>${L.speedName}</dt><dd>${fmt(m.meanPeakVelocity, L.speedDigits)} ${L.speedUnit}</dd></div>
      <div><dt>${L.lossName}</dt><dd>${m.velocityLossPct === null || m.velocityLossPct === undefined ? "—" : `${fmt(m.velocityLossPct, 0)} %`}</dd></div>
      <div><dt>Rep period</dt><dd>${fmt(m.meanRepPeriodS, 1)} s</dd></div>
      <div><dt>Rest before next</dt><dd>${set.restS === null || set.restS === undefined ? "—" : `${set.restS} s`}</dd></div></dl>
      ${set.note ? `<p class="muted">Note: ${esc(set.note)}</p>` : ""}
      <div class="history-chart"></div>`;
    const actions = document.createElement("div");
    actions.className = "history-actions";
    const csv = document.createElement("button");
    csv.type = "button";
    csv.className = "icon-button";
    csv.textContent = "↓ CSV";
    csv.title = fileName;
    csv.setAttribute("aria-label", `Download CSV ${fileName}`);
    csv.addEventListener("click", () => onDownload(set, fileName));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-button delete-button";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete ${setLabel(set)}`);
    del.addEventListener("click", () => onDelete(set, del));
    actions.append(csv, del);
    body.append(actions);
    d.append(body);
    let loaded = false;
    d.addEventListener("toggle", async () => {
      if (!d.open || loaded) return;
      loaded = true;
      const samples = await loadSamples(set.id);
      if (!samples?.length) return;
      const a = analyze(samples, { includeSetupPull: set.setupPullIncluded, mount: mountOfSet(set) });
      body.querySelector(".history-chart").innerHTML = pulseChartSvg(a.series, allPulses(a), { includeSetup: set.setupPullIncluded, unit: L.chartUnit });
    });
    return d;
  }
}
