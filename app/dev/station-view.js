// DOM for station sessions (station.js): the start sheet, the live screen (current set with its estimate and velocity,
// or the rest with whose turn it is), and the download + review sheet. Rendering only; actions go to app.js.
import { STATION } from "./station.js";
import { LiveVelocityChart, formatVelocity, velocityLossPct } from "./live-chart.js";
import { formatWeight } from "./set-format.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const titleCase = (s) => String(s ?? "").replace(/\b([a-z])/g, (m) => m.toUpperCase());

export function clockText(s) {
  if (s === null || s === undefined || !Number.isFinite(s)) return "–";
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
const peopleText = (n) => (n === 1 ? "Just me" : `${n} people taking turns`);

/** Short text for the workout card while a station runs. */
export function stationCardText(v) {
  if (!v) return "";
  if (v.phase === STATION.DOWNLOADING || v.phase === STATION.STOPPING) return "Getting the recording… tap to open";
  if (v.phase === STATION.REVIEW) return "Recorded · tap to check and save";
  if (v.phase === STATION.ERROR) return "Needs attention · tap to open";
  if (v.inSet) return `Recording · set ${v.current.setNo} · ${v.current.isMe ? "you" : v.current.name.toLowerCase()}`;
  return `Recording · ${v.mySets} set${v.mySets === 1 ? "" : "s"} for you${v.people.length > 1 ? ` · ${v.myTurnNext ? "your turn next" : `${v.upNextName.toLowerCase()} next`}` : ""}`;
}

export class StationView {
  constructor() {
    this.chart = null;
    this.peaksKey = "";
    this.setsKey = "";
    this.reviewKey = "";
  }

  // ---- start sheet --------------------------------------------------------------------
  renderSetup({ open, exerciseName, people, myPosition, logging, connected }) {
    $("stationSetup").hidden = !open;
    $("stationSetupBackdrop").hidden = !open;
    if (!open) return;
    $("stationSetupExercise").textContent = titleCase(exerciseName);
    for (const b of $("stationPeople").querySelectorAll("[data-people]")) b.setAttribute("aria-pressed", String(Number(b.dataset.people) === people));
    $("stationTurnField").hidden = people < 2;
    const ord = ["1st", "2nd", "3rd", "4th"];
    $("stationTurn").innerHTML = Array.from({ length: people }, (_, i) => `<button type="button" data-turn="${i}" aria-pressed="${i === myPosition}">${ord[i]}</button>`).join("");
    $("stationSetupNote").textContent = !connected
      ? "Connect the sensor first."
      : logging
        ? "The sensor records everything itself: the phone can be in your pocket, locked, or out of range. While the app is open you see each set live."
        : "This sensor's firmware cannot record on its own, so keep this page open and the phone near the machine (update to s0.5 for pocket mode).";
    $("stationStart").disabled = !connected;
  }

  // ---- live screen --------------------------------------------------------------------
  renderLive(v, { open, connected }) {
    const show = Boolean(open && v && [STATION.STARTING, STATION.RECORDING, STATION.ERROR].includes(v.phase));
    $("stationLive").hidden = !show;
    document.body.classList.toggle("station-open", show);
    if (!show) { $("stConfirm").hidden = true; return; }
    const n = v.people.length;
    $("stExercise").textContent = titleCase(v.cfg.exerciseName);
    $("stMeta").textContent = `${peopleText(n)} · ${clockText(v.nowS)}`;
    const link = $("stLink");
    link.dataset.level = v.phase === STATION.ERROR ? "error" : !connected || !v.streaming ? "warn" : "ok";
    link.textContent = v.phase === STATION.ERROR ? v.error
      : !connected ? (v.logging ? "Phone not connected: the sensor keeps recording. Sets done meanwhile appear after Finish." : "Sensor disconnected: this sensor cannot record on its own. Reconnect it.")
      : !v.streaming ? "Waiting for the sensor…"
      : v.logging ? "Recording on the sensor · you can put the phone away" : "Recording on this phone · keep this page open";

    $("stLifting").hidden = !v.inSet;
    $("stResting").hidden = v.inSet;
    if (v.inSet) {
      const c = v.current;
      $("stWho").textContent = `Set ${c.setNo} · ${c.isMe ? "You" : c.name}`;
      $("stWho").dataset.me = String(c.isMe);
      $("stCount").textContent = String(c.count);
      this.chart ??= new LiveVelocityChart($("stChart"));
      this.chart.update(v.trace);
      const peaks = v.peaks;
      const key = `${c.unit}|${peaks.length}|${peaks[peaks.length - 1] ?? ""}`;
      if (key !== this.peaksKey) {
        this.peaksKey = key;
        $("stUnit").textContent = c.unit;
        // the pulse estimate leaves the setup pull out; its peak is the first one recorded
        const setup = c.method !== "tilt" && peaks.length > c.count ? 1 : 0;
        const reps = peaks.slice(setup);
        $("stLastPeak").textContent = reps.length ? `${formatVelocity(reps[reps.length - 1], c.unit)} ${c.unit}` : "–";
        const loss = velocityLossPct(reps);
        $("stLoss").textContent = loss === null ? "" : loss <= 0 ? "best so far" : `−${loss}% vs best`;
        $("stLoss").dataset.level = loss === null ? "" : loss >= 20 ? "high" : "ok";
        $("stPeaks").innerHTML = reps.map((x, i) => `<li><small>${i + 1}</small>${formatVelocity(x, c.unit)}</li>`).join("");
        $("stPeaks").scrollLeft = $("stPeaks").scrollWidth;
      }
    } else {
      this.peaksKey = "";
      const none = !v.sets.length && !v.pending;
      let next;
      let label;
      if (none) {
        next = n > 1 ? `${v.myTurnNext ? "You start" : `${v.upNextName} starts`}` : "Ready";
        label = "Lift when you are ready: each set is found by itself.";
      } else if (v.pending) {
        next = `${v.pending.name === "You" ? "Your" : `${v.pending.name}'s`} set: ${v.pending.reps} reps so far`;
        label = "Still for a moment… the set closes after 8 s without movement.";
      } else if (n === 1) {
        next = `Rest · ${v.mySets} set${v.mySets === 1 ? "" : "s"} done`;
        label = v.myAvgRestS ? `Your average rest ${clockText(v.myAvgRestS)}` : "Rest timer since your last set";
      } else {
        next = v.myTurnNext ? "Your turn next" : `${v.upNextName}'s turn`;
        label = v.myRestS !== null ? `Your rest ${clockText(v.myRestS)}${v.myAvgRestS ? ` · average ${clockText(v.myAvgRestS)}` : ""}` : "You have not lifted yet";
      }
      $("stNext").textContent = next;
      $("stNext").dataset.me = String(Boolean(v.myTurnNext && n > 1));
      $("stRest").textContent = none ? "–" : v.pending ? "…" : clockText(n === 1 ? v.myRestS : v.restS);
      $("stRestLabel").textContent = label;
    }
    $("stPeople").innerHTML = n > 1 ? v.summary.map((p) => `<span class="st-person${p.person === v.me ? " is-me" : ""}"><b>${esc(p.name)}</b> ${p.sets} set${p.sets === 1 ? "" : "s"}${p.avgRestS ? ` · rest ${clockText(p.avgRestS)}` : ""}</span>`).join("") : "";
    const setsKey = JSON.stringify(v.sets.map((s) => [s.reps, s.name, s.interrupted]));
    if (setsKey !== this.setsKey) {
      this.setsKey = setsKey;
      $("stSets").innerHTML = v.sets.map((s) => `<li class="${s.isMe ? "is-me" : ""}">
        <span class="st-n">${s.i + 1}</span>
        ${n > 1 ? `<button class="st-chip" type="button" data-live-set="${s.i}" aria-label="Set ${s.i + 1} by ${esc(s.name)}. Tap to change">${esc(s.name)}</button>` : ""}
        <b>${s.interrupted ? "?" : s.reps}</b><small>${s.interrupted ? "not seen live" : "reps"}</small>
        ${s.meanSpeed ? `<small>${formatVelocity(s.meanSpeed, s.method === "tilt" ? "deg/s" : "m/s")} ${s.method === "tilt" ? "deg/s" : "m/s"}</small>` : ""}</li>`).join("");
    }
  }

  // ---- download + review --------------------------------------------------------------
  renderReview(st, { open }) {
    const phase = st.phase;
    const show = Boolean(open && [STATION.STOPPING, STATION.DOWNLOADING, STATION.REVIEW, STATION.SAVING].includes(phase));
    $("stationReview").hidden = !show;
    $("stationReviewBackdrop").hidden = !show;
    if (!show) { this.reviewKey = ""; return; }
    const cfg = st.cfg;
    $("srSub").textContent = `${titleCase(cfg.exerciseName)} · ${peopleText(cfg.people.length)}`;
    const loading = phase === STATION.STOPPING || phase === STATION.DOWNLOADING;
    $("srProgress").hidden = !loading;
    $("srBody").hidden = loading;
    $("srError").hidden = !st.error;
    $("srError").textContent = st.error;
    if (loading) {
      const p = st.progress;
      $("srProgressText").textContent = phase === STATION.STOPPING ? "Stopping the sensor's recording…" : p.total ? `Getting the recording from the sensor… ${Math.round((100 * p.received) / p.total)}%` : "Getting the recording from the sensor…";
      $("srProgressFill").style.width = p.total ? `${(100 * p.received) / p.total}%` : "4%";
      return;
    }
    const rows = st.rows();
    const ignored = st.ignored();
    const key = JSON.stringify([rows, ignored.map((x) => x.k), st.review.weights, phase]);
    if (key === this.reviewKey) return;
    this.reviewKey = key;
    const people = cfg.people;
    $("srWeights").innerHTML = people.map((name, p) => `<label class="st-weight"><span>${esc(name)}</span>
      <input type="number" inputmode="decimal" min="0" max="999" step="0.5" data-weight="${p}" value="${st.review.weights[p] ? formatWeight(st.review.weights[p]) : ""}" placeholder="–"><small>kg</small></label>`).join("");
    $("srRows").innerHTML = rows.length ? rows.map((r) => `<li class="${r.isMe ? "is-me" : ""}">
      <span class="st-n">${r.n}</span>
      ${people.length > 1 ? `<button class="st-chip" type="button" data-person="${r.k}" aria-label="Set ${r.n} by ${esc(r.person)}. Tap to change">${esc(r.person)}</button>` : ""}
      <div class="sr-reps"><button type="button" data-reps="${r.k}" data-d="-1" aria-label="One rep fewer">−</button><b>${r.reps}</b><button type="button" data-reps="${r.k}" data-d="1" aria-label="One rep more">+</button></div>
      <small>${r.edited ? `found ${r.detected}` : r.restored ? "added back" : r.meanSpeed !== null ? `${formatVelocity(r.meanSpeed, r.unit)} ${r.unit}` : ""}${r.ownRestS !== null && r.ownRestS !== undefined ? ` · rest ${clockText(r.ownRestS)}` : ""}</small></li>`).join("")
      : '<li class="empty-history">No set was found. Were the sets at least 4 s long with 2 reps or more?</li>';
    $("srIgnoredBox").hidden = !ignored.length;
    $("srIgnoredCount").textContent = ignored.length ? `(${ignored.length})` : "";
    $("srIgnored").innerHTML = ignored.map((x) => `<li><span>${clockText(x.tStart)} · ${esc(x.reason)}</span><button class="og-link" type="button" data-restore="${x.k}">Count it</button></li>`).join("");
    const mine = rows.filter((r) => r.isMe).length;
    $("srSave").textContent = mine ? `Save my ${mine} set${mine === 1 ? "" : "s"}` : "Nothing of mine to save";
    $("srSave").disabled = !mine || phase === STATION.SAVING;
  }
}
