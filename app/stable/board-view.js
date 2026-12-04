// DOM rendering for the workout board (one card per exercise with a set table), the live set screen, the review sheet,
// the rest dock and the Home summary. Layout after openGym's workout screen. State comes from WorkoutMachine snapshots;
// button presses go to the `actions` object given by app.js. (Not unit tested: needs a browser; the engine is tested in
// test/board.test.js.)
import { PHASES } from "./workout.js";
import { LiveVelocityChart, formatVelocity, velocityLossPct } from "./live-chart.js";
import { pictogramSvg } from "./exercises.js";
import { pulseChartSvg, allPulses } from "./pulse-chart.js";
import { labelsFor } from "./method-labels.js";
import { SUPPORT, SUPPORT_WARNING } from "./exercise-db.js";
import { formatWeight, hasWeight, repsText } from "./set-format.js";
import { sensorBadge, thumbHtml } from "./exercise-list.js";
import { WEEKDAY_NAMES, dayLayout } from "./splits.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toFixed(d));
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const titleCase = (s) => String(s ?? "").replace(/\b([a-z])/g, (m) => m.toUpperCase());

const CHECK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REC = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';

/** The rows a card shows: its plan, or (an older workout without a plan) its saved sets. */
export function cardRows(block, setsById) {
  if (Array.isArray(block.plan)) return block.plan.map((r) => ({ ...r, set: r.setId ? setsById[r.setId] || null : null }));
  return block.setIds.map((id) => setsById[id]).filter(Boolean).map((s) => ({ kg: s.weightKg, reps: s.repsConfirmed, setId: s.id, set: s }));
}

/** Done / planned set counts of a workout. */
export function workoutProgress(workout, setsById = {}) {
  let done = 0;
  let total = 0;
  for (const b of workout?.blocks || []) {
    const rows = cardRows(b, setsById);
    total += rows.length;
    done += rows.filter((r) => r.setId).length;
  }
  return { done, total };
}

/** What a done row says under the numbers: the sensor's speed, or "by hand". */
function doneNote(set) {
  if (!set) return "";
  if (set.repsSource === "manual") return "by hand";
  const L = labelsFor(set);
  const v = set.metrics?.meanPeakVelocity;
  const speed = Number.isFinite(v) ? `${fmt(v, L.speedDigits)} ${L.speedUnit}` : "";
  return [speed, set.repsSource === "user-edited" ? "edited" : ""].filter(Boolean).join(" · ") || "sensor";
}

export class BoardView {
  constructor(actions) {
    this.actions = actions;
    this.cards = $("boardCards");
    this.keys = new Map();
    this.library = new Map();
    this.photos = new Map();
    this.media = { enabled: true, sha: null };
    this.reviewKey = "";
    this.lastPhase = null;
    this.cards.addEventListener("click", (ev) => this.#click(ev));
    this.cards.addEventListener("change", (ev) => this.#change(ev));
  }

  setLibrary(list) { this.library = new Map(list.map((e) => [e.id, e])); this.keys.clear(); }
  setPhotos(map) { this.photos = map; this.keys.clear(); }
  setMedia(media) { this.media = { ...this.media, ...media }; this.keys.clear(); }

  // ---- events (delegated) ---------------------------------------------------------------
  #target(ev) {
    const btn = ev.target.closest("[data-act]");
    if (!btn || !this.cards.contains(btn)) return null;
    const card = btn.closest("[data-block]");
    const row = btn.closest("[data-row]");
    const idx = btn.dataset.idx !== undefined ? Number(btn.dataset.idx) : row ? Number(row.dataset.row) : null;
    return { act: btn.dataset.act, blockId: card?.dataset.block, idx, btn };
  }

  #click(ev) {
    const t = this.#target(ev);
    if (!t) return;
    const a = this.actions;
    switch (t.act) {
      case "w-": a.stepWeight(t.blockId, t.idx, -1); break;
      case "w+": a.stepWeight(t.blockId, t.idx, 1); break;
      case "r-": a.stepReps(t.blockId, t.idx, -1); break;
      case "r+": a.stepReps(t.blockId, t.idx, 1); break;
      case "tick": a.tick(t.blockId, t.idx); break;
      case "undo": a.undo(t.blockId, t.idx, t.btn); break;
      case "rec": a.record(t.blockId, t.idx); break;
      case "addrow": a.addRow(t.blockId); break;
      case "delrow": a.removeRow(t.blockId, t.idx); break;
      case "menu": this.#toggleMenu(t.btn); break;
      case "remove": a.removeBlock(t.blockId, t.btn); break;
      case "info": a.openExercise(t.blockId); break;
      case "connect": a.connect(); break;
      case "station": a.stationSetup(t.blockId); break;
      case "station-open": a.stationOpen(); break;
      default: break;
    }
  }

  #change(ev) {
    const input = ev.target.closest("input[data-field]");
    if (!input) return;
    const card = input.closest("[data-block]");
    const row = input.closest("[data-row]");
    const value = input.value.trim();
    if (input.dataset.field === "kg") this.actions.setRow(card.dataset.block, Number(row.dataset.row), { kg: value === "" ? null : Number(value) });
    else this.actions.setRow(card.dataset.block, Number(row.dataset.row), { reps: value === "" ? 0 : Math.round(Number(value)) });
  }

  #toggleMenu(btn) {
    const menu = btn.closest("[data-block]").querySelector(".og-card-menu");
    menu.hidden = !menu.hidden;
    btn.setAttribute("aria-expanded", String(!menu.hidden));
  }

  // ---- the board ------------------------------------------------------------------------
  render(snap, ctx) {
    const w = snap.workout;
    const sets = snap.boardSets || {};
    const blocks = w?.blocks || [];
    $("wkEmpty").hidden = blocks.length > 0;
    const { done, total } = workoutProgress(w, sets);
    $("wkTitle").textContent = w?.split ? `${w.split.name} day` : "Workout";
    this.progress = { done, total };
    $("wkProgressFill").style.width = total ? `${Math.round((100 * done) / total)}%` : "0%";
    this.renderClock(w);
    $("wkFinish").disabled = !w || done === 0;
    const sensor = $("wkSensor");
    sensor.dataset.state = ctx.connected ? "on" : "off";
    $("wkSensorText").textContent = ctx.connecting ? "Connecting…" : ctx.connected ? `${ctx.sensorName}${ctx.batteryText ? ` · ${ctx.batteryText}` : ""}` : "Sensor not connected";
    $("wkConnect").hidden = ctx.connected || ctx.connecting;
    $("wkMessage").textContent = snap.phase !== PHASES.SET && snap.phase !== PHASES.REVIEW ? (snap.error || "") : "";

    // next row to record: the first planned row of the card that was used last, else of the first card with one
    const ids = new Set(blocks.map((b) => b.id));
    for (const id of [...this.keys.keys()]) if (!ids.has(id)) this.keys.delete(id);
    const existing = new Map([...this.cards.children].map((n) => [n.dataset.block, n]));
    let prev = null;
    for (const b of blocks) {
      const rows = cardRows(b, sets);
      const nextIdx = rows.findIndex((r) => !r.setId);
      const focused = snap.block?.id === b.id;
      const key = JSON.stringify([b.exerciseName, rows.map((r) => [r.kg, r.reps, r.setId, r.set?.repsConfirmed, r.set?.metrics?.meanPeakVelocity]), nextIdx, ctx.connected, focused, Array.isArray(b.plan), ctx.station?.blockId === b.id ? ctx.station.text : Boolean(ctx.station)]);
      let node = existing.get(b.id);
      const editing = node && node.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
      if (!node) {
        node = document.createElement("article");
        node.className = "og-card wk-card";
        node.dataset.block = b.id;
      }
      if (this.keys.get(b.id) !== key && !editing) {
        this.keys.set(b.id, key);
        node.innerHTML = this.#card(b, rows, nextIdx, ctx);
      }
      if (prev ? prev.nextSibling !== node : this.cards.firstChild !== node) {
        if (prev) prev.after(node); else this.cards.prepend(node);
      }
      prev = node;
      existing.delete(b.id);
    }
    for (const node of existing.values()) node.remove();
  }

  /** Header clock: workout time and sets done (called every second too). */
  renderClock(workout) {
    const p = this.progress || { done: 0, total: 0 };
    const s = workout ? Math.max(0, Math.floor((Date.now() - Date.parse(workout.startedAt)) / 1000)) : 0;
    const h = Math.floor(s / 3600);
    const time = h ? `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : clock(s);
    $("wkMeta").textContent = `${time} · ${p.done}/${p.total} sets`;
  }

  #card(b, rows, nextIdx, ctx) {
    const lib = this.library.get(b.exerciseId) || b.exercise || { id: b.exerciseId, name: b.exerciseName, pictogram: "custom" };
    const support = lib.support ?? SUPPORT.UNKNOWN;
    const tags = [lib.ds?.target || lib.muscles?.[0], lib.ds?.equipment || lib.machine].filter(Boolean).map((t) => `<span class="og-tag">${esc(titleCase(t))}</span>`).join("");
    const planned = Array.isArray(b.plan);
    const rowHtml = rows.map((r, i) => {
      if (r.setId) {
        return `<div class="wk-row is-done" data-row="${i}">
          <span class="wk-n">${i + 1}</span>
          <span class="wk-done-val"><b>${hasWeight(r.set?.weightKg ?? r.kg) ? formatWeight(r.set?.weightKg ?? r.kg) : "—"}</b><small>kg</small></span>
          <span class="wk-done-val"><b>${r.set?.repsConfirmed ?? r.reps}</b><small>reps</small></span>
          <span class="wk-done-note">${esc(doneNote(r.set))}</span>
          <button class="wk-check is-done" type="button" data-act="undo" aria-label="Set ${i + 1} done. Undo">${CHECK}</button>
        </div>`;
      }
      return `<div class="wk-row${i === nextIdx ? " is-next" : ""}" data-row="${i}">
        <span class="wk-n">${i + 1}</span>
        <div class="wk-step" role="group" aria-label="Set ${i + 1} weight">
          <button type="button" data-act="w-" aria-label="Less weight">−</button>
          <input data-field="kg" type="number" inputmode="decimal" min="0" max="999" step="0.5" value="${hasWeight(r.kg) ? formatWeight(r.kg) : ""}" placeholder="–" aria-label="Set ${i + 1} weight in kg">
          <button type="button" data-act="w+" aria-label="More weight">+</button>
        </div>
        <div class="wk-step" role="group" aria-label="Set ${i + 1} reps">
          <button type="button" data-act="r-" aria-label="One rep fewer">−</button>
          <input data-field="reps" type="number" inputmode="numeric" min="0" max="999" step="1" value="${r.reps}" aria-label="Set ${i + 1} reps">
          <button type="button" data-act="r+" aria-label="One rep more">+</button>
        </div>
        <button class="wk-check" type="button" data-act="tick" aria-label="Mark set ${i + 1} done without the sensor"></button>
      </div>`;
    }).join("");
    const next = rows[nextIdx];
    // hands-free: one tap records the whole machine visit (all sets, any number of people); one set only stays possible
    let recordBar = "";
    const st = ctx.station;
    if (st && st.blockId === b.id) {
      recordBar = `<button class="og-btn wk-station-on" type="button" data-act="station-open"><i class="rec-dot" aria-hidden="true"></i><span>${esc(st.text)}</span></button>`;
    } else if (st) {
      recordBar = "";
    } else if (ctx.connected) {
      recordBar = `<button class="og-btn og-btn-record" type="button" data-act="station">${REC}<span>Record this machine</span></button>`
        + (planned && next ? `<button class="og-link wk-one-set" type="button" data-act="rec" data-idx="${nextIdx}">Record one set only (set ${nextIdx + 1})</button>` : "");
    } else {
      recordBar = `<button class="og-btn og-btn-ghost wk-connect" type="button" data-act="connect">${REC}<span>Connect the sensor to record this machine</span></button>`;
    }
    return `<div class="wk-card-head">
        <button class="wk-thumb" type="button" data-act="info" aria-label="About ${esc(lib.name)}">${thumbHtml(lib, { photo: this.photos.get(lib.id), media: this.media })}</button>
        <div class="wk-card-title"><h3>${esc(titleCase(b.exerciseName))}</h3><div class="og-tags">${tags}${sensorBadge(support)}</div></div>
        <button class="og-round og-round-small" type="button" data-act="menu" aria-label="Options for ${esc(b.exerciseName)}" aria-expanded="false">
          <svg viewBox="0 0 24 24" width="16" height="16"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg></button>
      </div>
      <div class="og-card-menu" hidden>
        <button class="og-menu-item" type="button" data-act="info">About this exercise</button>
        ${planned && rows.length > 1 && !rows[rows.length - 1].setId ? `<button class="og-menu-item" type="button" data-act="delrow" data-row="${rows.length - 1}">Remove last set</button>` : ""}
        <button class="og-menu-item og-danger" type="button" data-act="remove">Remove exercise</button>
      </div>
      <div class="wk-table">
        <div class="wk-row wk-row-head" aria-hidden="true"><span class="wk-n"></span><span>Weight (kg)</span><span>Reps</span><span></span></div>
        ${rowHtml}
      </div>
      ${recordBar}
      ${planned ? '<button class="og-link" type="button" data-act="addrow">+ Add set</button>' : ""}`;
  }

  // ---- live set (full screen) ------------------------------------------------------------
  renderLive(snap, ctx) {
    const live = $("liveSet");
    const arming = snap.phase === PHASES.SETUP && snap.arming;
    const show = snap.phase === PHASES.SET || arming;
    live.hidden = !show;
    document.body.classList.toggle("live-open", show);
    if (!show) { $("liveConfirm").hidden = true; return; }
    $("liveExercise").textContent = titleCase(snap.exercise?.name || "Set");
    $("liveMeta").textContent = `Set ${snap.setNumber}${hasWeight(snap.weightKg) ? ` · ${formatWeight(snap.weightKg)} kg` : ""}`;
    $("liveArming").hidden = !arming;
    $("liveCounting").hidden = arming;
    if (arming) {
      const r = snap.readiness;
      $("stillRing").style.strokeDashoffset = String(100 - Math.round(r.progress * 100));
      $("stillTitle").textContent = r.ready ? "Starting…" : "Keep the machine still";
      $("stillText").textContent = r.still ? `Still for ${r.stillS.toFixed(1)} s…` : "Waiting for it to settle…";
      $("readyHint").hidden = !snap.readyHint;
      $("armingOffline").hidden = ctx.connected;
      $("stateLabel").textContent = "Get ready";
      $("stopButton").hidden = true;
      $("cancelSetButton").textContent = "Cancel";
      return;
    }
    $("stopButton").hidden = false;
    $("cancelSetButton").textContent = "Cancel set";
    $("repCount").textContent = String(snap.live.count);
    this.renderVelocity(snap);
    $("repNote").textContent = snap.live.ready
      ? (snap.live.method === "tilt" ? "The pull from rest is not counted." : "Includes the setup pull; you can drop it after the set.")
      : "Hold still for a second…";
    $("setConnLost").hidden = ctx.connected;
    const confirm = snap.confirm === "cancel-set";
    $("liveConfirm").hidden = !confirm;
  }

  /** Live velocity graph under the count: the trace, the last rep's peak, the drop from the best rep, each rep's peak. */
  renderVelocity(snap) {
    const unit = snap.live.unit || "m/s";
    this.liveChart ??= new LiveVelocityChart($("liveChart"));
    this.liveChart.update(snap.liveTrace);
    const peaks = snap.live.repPeaks || [];
    const key = `${unit}|${snap.live.method}|${peaks.length}|${peaks[peaks.length - 1] ?? ""}`;
    if (key === this.peaksKey) return;
    this.peaksKey = key;
    $("liveUnit").textContent = unit;
    $("liveLastPeak").textContent = peaks.length ? `${formatVelocity(peaks[peaks.length - 1], unit)} ${unit}` : "–";
    // stack (pulse) counting includes the setup pull as the first rep: shown, but not compared
    const setup = snap.live.method !== "tilt" && peaks.length > 1 ? 1 : 0;
    const loss = velocityLossPct(peaks.slice(setup));
    $("liveLoss").textContent = loss === null ? "" : loss <= 0 ? "best so far" : `−${loss}% vs best`;
    $("liveLoss").dataset.level = loss === null ? "" : loss >= 20 ? "high" : "ok";
    $("livePeaks").innerHTML = peaks.map((v, i) => `<li${i < setup ? ' class="is-setup" title="Setup pull"' : ""}><small>${i < setup ? "setup" : i + 1 - setup}</small>${formatVelocity(v, unit)}</li>`).join("");
    $("livePeaks").scrollLeft = $("livePeaks").scrollWidth;
  }

  // ---- review sheet -----------------------------------------------------------------------
  renderReview(snap) {
    const sheet = $("reviewSheet");
    const show = snap.phase === PHASES.REVIEW && Boolean(snap.review);
    const opening = show && sheet.hidden;
    sheet.hidden = !show;
    $("reviewBackdrop").hidden = !show;
    if (!show) { this.reviewKey = ""; $("reviewConfirm").hidden = true; return; }
    const r = snap.review;
    const L = labelsFor(r.method);
    $("reviewSub").textContent = `${titleCase(snap.exercise?.name || "")} · set ${snap.setNumber}`;
    $("reviewCount").textContent = String(r.count);
    $("reviewCountNote").textContent = r.edited ? `reps (edited, detected ${r.detected})` : (r.count === 1 ? "rep" : "reps");
    $("confirmRepsButton").textContent = `Save ${r.count} ${r.count === 1 ? "rep" : "reps"}`;
    $("confirmRepsButton").disabled = r.saving;
    $("discardSetButton").disabled = r.saving;
    $("includeSetupRow").hidden = !r.flagged;
    $("includeSetupToggle").checked = r.includeSetup;
    $("includeSetupLabel").textContent = `Count the ${L.firstPull}`;
    $("includeSetupNote").textContent = r.includeSetup ? `${r.repsWithSetup} reps with it` : `${L.firstPullLong}.`;
    if (document.activeElement !== $("reviewMountSelect")) $("reviewMountSelect").value = snap.mountChoice || "auto";
    $("reviewMountNote").textContent = snap.mountChoice === "auto" ? `Auto: ${L.method === "tilt" ? "rotating arm" : "cable stack"}` : "Remembered for this machine";
    $("reviewMessage").textContent = snap.error || "";
    const warn = SUPPORT_WARNING[this.library.get(snap.exercise?.id)?.support] || "";
    $("supportWarning").textContent = warn;
    $("supportWarning").hidden = !warn;
    if (document.activeElement !== $("reviewWeightInput")) $("reviewWeightInput").value = hasWeight(snap.weightKg) ? formatWeight(snap.weightKg) : "";
    $("reviewConfirm").hidden = snap.confirm !== "discard-set";
    if (opening) $("reviewTitle").focus({ preventScroll: true });

    const key = `${r.includeSetup}|${r.analysis.totalPulses}|${r.sampleCount}|${r.method}`;
    if (key !== this.reviewKey) {
      this.reviewKey = key;
      const a = r.analysis;
      const all = allPulses(a);
      $("reviewChart").innerHTML = pulseChartSvg(a.series, all, { includeSetup: r.includeSetup, unit: L.chartUnit });
      $("reviewChartCaption").textContent = `${L.chartLabel}. Estimates.`;
      const m = a.metrics;
      $("reviewMetrics").innerHTML = [
        [L.speedName, `${fmt(m.meanPeakVelocity, L.speedDigits)} ${L.speedUnit}`],
        [L.lossName, m.velocityLossPct === null ? "— (needs 4 reps)" : `${fmt(m.velocityLossPct, 0)} %`],
        ["Mean rep period", `${fmt(m.meanRepPeriodS, 1)} s`],
        [L.lenName, `${fmt(m.meanUpstrokeCm, 0)} ${L.lenUnit}${L.lenNote}`],
      ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
      const maxV = Math.max(0.01, ...all.map((p) => p.vPeak));
      let n = 0;
      $("reviewBars").innerHTML = all.map((p) => {
        const excluded = p.setup && !r.includeSetup;
        const label = excluded ? (L.method === "tilt" ? "From rest" : "Setup") : `Rep ${++n}`;
        return `<li class="${excluded ? "is-setup" : ""}"><span class="bar-label">${label}</span>
          <span class="bar-track"><span style="width:${(100 * p.vPeak / maxV).toFixed(0)}%"></span></span>
          <span class="bar-values">${fmt(p.vPeak, L.speedDigits)} ${L.speedUnit} · ${fmt(p.upstrokeCm, 0)} ${L.lenUnit} · ${p.timeToNextS === null ? "end" : `${fmt(p.timeToNextS, 1)} s`}</span></li>`;
      }).join("");
    }
  }

  // ---- rest dock -----------------------------------------------------------------------------
  renderRest(snap) {
    const dock = $("restDock");
    const show = snap.phase === PHASES.REST && Boolean(snap.rest);
    dock.hidden = !show;
    document.body.classList.toggle("rest-open", show);
    if (!show) return;
    const rest = snap.rest;
    $("restCountdown").textContent = clock(rest.remainingS);
    const last = snap.lastSet;
    $("restLast").textContent = last ? `Rest · ${titleCase(last.exerciseName)} ${hasWeight(last.weightKg) ? `${formatWeight(last.weightKg)} kg × ` : ""}${repsText(last.repsConfirmed)}` : "Rest";
    const frac = rest.totalS > 0 ? Math.min(1, rest.remainingS / rest.totalS) : 0;
    $("restFill").style.width = `${(frac * 100).toFixed(0)}%`;
    const over = rest.remainingS === 0;
    dock.classList.toggle("is-done", over);
    $("restStatus").textContent = over ? "Rest over." : "";
  }
}

/**
 * Home: today card (start / continue; with a split: today's day, its exercises and the other days), sensor card, last
 * workouts. plan: { split (resolveSplit), suggestion (suggestDay) } or null.
 */
export function renderHome({ snap, ctx, recent, plan = null }) {
  const w = snap?.workout;
  const { done, total } = workoutProgress(w, snap?.boardSets || {});
  $("homeDate").textContent = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const split = plan?.split;
  const sug = plan?.suggestion;
  const day = split && !w ? split.days.find((d) => d.key === (sug?.dayKey ?? sug?.next?.dayKey)) : null;
  $("todayEyebrow").textContent = split ? `Today · ${split.short}` : "Today";
  $("homeSplitLink").textContent = split ? "Edit split" : "Choose a split";
  $("homeSplitLink").dataset.split = split ? split.id : "";
  if (w) {
    $("todayTitle").textContent = w.split ? `${w.split.name} day in progress` : "Workout in progress";
    $("todayText").textContent = `${w.blocks.length} ${w.blocks.length === 1 ? "exercise" : "exercises"} · ${done}/${total} sets done.`;
    $("homeStartButton").textContent = "Continue workout";
  } else if (day) {
    const rest = !sug.dayKey;
    $("todayTitle").textContent = rest ? "Rest day" : `${day.name} day`;
    $("todayText").textContent = rest
      ? `Next: ${day.name} on ${WEEKDAY_NAMES[sug.next.weekday]}. You can still train today.`
      : `${day.slots.length} exercises · ${dayLayout(day)}`;
    $("homeStartButton").textContent = `Start ${day.name} day`;
  } else {
    $("todayTitle").textContent = "Ready to train?";
    $("todayText").textContent = "Pick a split for a ready-made plan, or add your machines yourself. The sensor counts the reps as you go.";
    $("homeStartButton").textContent = "Start workout";
  }
  $("homeStartButton").dataset.day = day ? day.key : "";
  $("todaySlots").hidden = !day;
  $("todaySlots").innerHTML = day ? day.slots.map((x) => `<li><span>${esc(titleCase(x.name))}</span><small>${x.sets} × ${x.reps}</small></li>`).join("") : "";
  const others = day ? split.days.filter((d) => d.key !== day.key) : [];
  $("todayOther").hidden = !others.length;
  $("todayOtherDays").innerHTML = others.map((d) => `<button class="og-chip" type="button" data-day="${esc(d.key)}">${esc(d.name)}</button>`).join("");
  $("homeEmptyWorkout").hidden = !day;
  $("homeSensorText").textContent = ctx.connecting ? "Connecting…"
    : ctx.connected ? `${ctx.sensorName} connected${ctx.batteryText ? ` · battery ${ctx.batteryText}` : ""}` : "Not connected. Shake it to wake it up.";
  $("homeConnectButton").textContent = ctx.connected ? "Disconnect" : "Connect";
  $("homeConnectButton").disabled = Boolean(ctx.connecting);
  $("homeRecent").hidden = !recent.length;
  $("homeRecentList").innerHTML = recent.map((r) => `<li><b>${esc(r.title)}</b><small>${esc(r.when)} · ${r.sets} ${r.sets === 1 ? "set" : "sets"}</small></li>`).join("");
}

/** Last workouts for Home: newest first, with the exercise names. */
export function recentWorkouts(workouts, sets, n = 3) {
  const byWorkout = new Map();
  for (const s of sets) {
    if (!byWorkout.has(s.workoutId)) byWorkout.set(s.workoutId, []);
    byWorkout.get(s.workoutId).push(s);
  }
  return [...workouts].filter((w) => byWorkout.has(w.id))
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, n)
    .map((w) => {
      const ws = byWorkout.get(w.id);
      const names = [...new Set(ws.map((s) => titleCase(s.exerciseName)))];
      return {
        id: w.id, sets: ws.length,
        title: names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : ""),
        when: new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(w.startedAt)),
      };
    });
}

/** Exercise details sheet body. `details` = { description, steps } once loaded. */
export function exerciseSheetHtml(e, { photo, media, details }) {
  const ds = e.ds;
  const cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : "");
  const tags = [ds?.bodyPart, ds?.target, ds?.equipment, ds?.category].filter(Boolean).map((t) => `<span class="og-tag">${esc(titleCase(t))}</span>`).join("");
  const supportText = {
    supported: "The sensor counts reps on this kind of machine (weight stack or cable).",
    experimental: "Rep counting is experimental on this kind of machine (lever, sled, smith). Check the count after each set.",
    unsupported: "The sensor is not made for this equipment. You can still log sets by hand.",
    unknown: "",
  }[e.support] || "";
  const steps = details?.steps?.length ? `<h3 class="og-h3">How to do it</h3><ol class="instruction-list">${details.steps.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : "";
  const desc = details?.description ? `<p class="og-desc">${esc(details.description)}</p>` : "";
  const muscles = ds ? `<p class="og-muted">Target: ${esc(cap(ds.target))}${ds.secondary?.length ? ` · Also: ${esc(ds.secondary.map(cap).join(", "))}` : ""}</p>` : (e.cue ? `<p class="og-desc">${esc(e.cue)}</p>` : "");
  return `<div class="ex-sheet-head">${thumbHtml(e, { photo, media })}<div><h3 class="og-h3">${esc(titleCase(e.name))}</h3><div class="og-tags">${tags}${sensorBadge(e.support)}</div></div></div>
    ${supportText ? `<p class="og-note">${esc(supportText)}</p>` : ""}
    ${desc}${muscles}${steps || (ds ? '<p class="og-muted ex-loading">Loading the steps…</p>' : "")}`;
}

export { pictogramSvg };
