// Station sessions in the app (docs/SESSION_RECORDING_DESIGN.md): put the sensor on the machine, tap Start once, then do
// all your sets (alone or taking turns) without touching the phone. Tap Finish when you leave the machine.
//
//  - The sensor logs the whole visit on board (firmware s0.5+, SESSION characteristic), so nothing is lost while the
//    phone is in a pocket or the page is closed. Older firmware: the phone keeps the stream itself (page must stay open).
//  - While the page is open the stream also goes through the live set detector: the current set, its rep estimate and
//    velocity, who is on (turns), and everyone's rest, live. Sets close themselves after 8 s still and get the full
//    analysis right away.
//  - Finish: STOP, download the log (lost chunks asked again), split it into sets (the same rules), review (who / reps /
//    weight per set), save my sets into the workout.
// State machine only: no DOM. BLE, clock, timers and storage are injected (tests use fakes).
import {
  createLiveSetDetector, splitSession, SESSION_CMD, SESSION_STATE, SESSION_CHUNK, encodeSessionCommand, parseSessionStatus,
  parseSessionInfo, parseSessionStream, SessionDownload, NOTIFY_HZ,
} from "./vendor/liftiq-sensor/index.js";
import { ME, peopleOrder, rotation, peopleSummary, reviewRows, ignoredSegments, cyclePerson, sessionCsv } from "./station-review.js";

export const STATION = Object.freeze({
  IDLE: "idle", STARTING: "starting", RECORDING: "recording", STOPPING: "stopping", DOWNLOADING: "downloading",
  REVIEW: "review", SAVING: "saving", ERROR: "error",
});
export const STATION_KEY = "liftiq-station";
export const STATION_TRACE_S = 8;
const MAX_MEMORY_SAMPLES = NOTIFY_HZ * 60 * 90; // phone-only recording: 90 min at most

export class StationMachine {
  /**
   * ble: BleClient (sessionSupported, writeSession, readSessionStatus). clock: { now() } ms. timers: { setInterval, clearInterval }.
   * store: { get(key), set(key, value), remove(key) } (JSON values). onSave(cfg, mySets, all) writes my sets; returns a promise.
   */
  constructor({ ble, clock = { now: () => Date.now() }, timers = globalThis, store = null, onSave = async () => {}, log = () => {} } = {}) {
    Object.assign(this, { ble, clock, timers, store, onSave, log });
    this.listeners = new Set();
    this._reset();
    this._restore();
  }

  _reset() {
    this.phase = STATION.IDLE;
    this.cfg = null; // { blockId, exerciseId, exerciseName, mount, people, startedAtMs, logging, plannedSets }
    this.liveSets = []; // closed segments seen live: real sets and interrupted ones (no samples kept here)
    this.liveOverrides = {};
    this.error = "";
    this.progress = { received: 0, total: 0 };
    this.sensorStatus = null;
    this.review = null;
    this._detector = null;
    this._trace = [];
    this._peaks = [];
    this._lastCount = 0;
    this._base = null; // stream clock: { t, seq }
    this._memory = null; // phone-only: every sample
    this._result = null;
    this._dl = null;
    this._watch = null;
    this._lastChunkAt = 0;
  }

  // ---- observation ---------------------------------------------------------------------
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of [...this.listeners]) fn(this); }
  get active() { return [STATION.STARTING, STATION.RECORDING, STATION.STOPPING, STATION.DOWNLOADING].includes(this.phase); }
  get busy() { return this.phase !== STATION.IDLE; }

  _persist() {
    if (!this.store) return;
    if (!this.busy || this.phase === STATION.ERROR && !this.cfg) { this.store.remove(STATION_KEY); return; }
    this.store.set(STATION_KEY, {
      phase: [STATION.REVIEW, STATION.SAVING].includes(this.phase) ? STATION.STOPPING : this.phase === STATION.ERROR ? STATION.RECORDING : this.phase,
      cfg: this.cfg, liveSets: this.liveSets, liveOverrides: this.liveOverrides,
    });
  }

  _restore() {
    const v = this.store?.get(STATION_KEY);
    if (!v?.cfg) return;
    this.cfg = v.cfg;
    this.liveSets = Array.isArray(v.liveSets) ? v.liveSets : [];
    this.liveOverrides = v.liveOverrides || {};
    // after a reload the sensor is still logging; a stop that was under way is picked up when the sensor answers
    this.phase = v.phase === STATION.STOPPING || v.phase === STATION.DOWNLOADING ? STATION.STOPPING : STATION.RECORDING;
    this._detector = createLiveSetDetector({ mount: this.cfg.mount });
    if (!this.cfg.logging) {
      this.phase = STATION.ERROR;
      this.error = "The page was closed while the phone was recording (this sensor cannot log on its own). The live sets are kept; the raw data is lost.";
    }
  }

  // ---- start ---------------------------------------------------------------------------
  /** cfg: { blockId, exerciseId, exerciseName, mount, peopleCount, myPosition, plannedSets, myWeightKg (the card's, for the review) }. */
  async start({ blockId, exerciseId, exerciseName, mount = "auto", peopleCount = 1, myPosition = 0, plannedSets = 0, myWeightKg = null }) {
    if (this.busy) return false;
    this._reset();
    const logging = Boolean(this.ble?.sessionSupported);
    this.cfg = {
      blockId, exerciseId, exerciseName, mount, people: peopleOrder(peopleCount, myPosition), startedAtMs: this.clock.now(),
      logging, plannedSets,
      weights: {},
    };
    if (Number.isFinite(myWeightKg) && myWeightKg > 0) this.cfg.weights[this.cfg.people.indexOf(ME)] = myWeightKg;
    this._detector = createLiveSetDetector({ mount });
    if (!logging) this._memory = [];
    this.phase = STATION.STARTING;
    this._emit();
    try {
      if (logging) await this.ble.writeSession(encodeSessionCommand(SESSION_CMD.START, { epochS: Math.floor(this.cfg.startedAtMs / 1000) }));
    } catch (error) {
      this.phase = STATION.ERROR;
      this.error = `The sensor did not start recording (${error.message}).`;
      this._emit();
      return false;
    }
    this.phase = STATION.RECORDING;
    this._persist();
    this._emit();
    return true;
  }

  /** Session seconds of `now` (wall clock since Start). */
  nowS(now = this.clock.now()) { return this.cfg ? (now - this.cfg.startedAtMs) / 1000 : 0; }

  // ---- live stream -----------------------------------------------------------------------
  /** Every telemetry packet while connected. info.seq: unwrapped 50 Hz counter (null on legacy firmware). */
  onReading(reading, info = {}) {
    if (this.phase !== STATION.RECORDING && this.phase !== STATION.STARTING) return;
    const wall = this.nowS();
    let t = wall;
    const seq = info.seq;
    if (seq !== null && seq !== undefined) {
      if (!this._base || Math.abs(this._base.t + (seq - this._base.seq) / NOTIFY_HZ - wall) > 2) this._base = { t: wall, seq };
      t = this._base.t + (seq - this._base.seq) / NOTIFY_HZ;
    }
    const sample = { t, ax: reading.ax, ay: reading.ay, az: reading.az };
    if (this._memory && this._memory.length < MAX_MEMORY_SAMPLES) this._memory.push(sample);
    const events = this._detector.push(sample);
    for (const e of events) this._onEvent(e);
    this._traceSample(t);
    this._emit();
  }

  _onEvent(e) {
    if (e.type === "start") { this._trace = []; this._peaks = []; this._lastCount = 0; return; }
    if (e.type !== "set") return;
    const s = e.set;
    if (!s.isSet && !s.interrupted) return; // handling the machine: not listed live (the review has it)
    this.liveSets.push({
      activeStart: s.activeStart, activeEnd: s.activeEnd, durationS: s.durationS, isSet: s.isSet, interrupted: s.interrupted,
      reps: s.isSet ? s.repCount : s.liveCount, method: s.method,
      meanSpeed: s.analysis?.metrics?.meanPeakVelocity ?? null, lossPct: s.analysis?.metrics?.velocityLossPct ?? null,
      peaks: this._peaks.map((p) => p.v),
    });
    this._persist();
  }

  _traceSample(t) {
    const st = this._detector.state;
    const c = st.current;
    if (!c || !c.ready) return;
    this._trace.push({ t, v: c.velocity });
    while (this._trace.length && t - this._trace[0].t > STATION_TRACE_S) this._trace.shift();
    if (c.count > this._lastCount) {
      const since = this._peaks.length ? this._peaks[this._peaks.length - 1].t : -Infinity;
      let peak = null;
      for (const p of this._trace) if (p.t > since && (!peak || p.v > peak.v)) peak = { t: p.t, v: p.v };
      if (peak) this._peaks.push(peak);
      this._lastCount = c.count;
    }
  }

  /** Change who did a set seen live (tap on its chip); later sets follow the turn from it. */
  cycleLivePerson(i) {
    if (!this.cfg || i < 0 || i >= this.liveSets.length) return;
    const persons = rotation(this.liveSets.length, this.cfg.people.length, this.liveOverrides);
    this.liveOverrides = { ...this.liveOverrides, [i]: (persons[i] + 1) % this.cfg.people.length };
    this._persist();
    this._emit();
  }

  /** What the live screen shows. */
  view(now = this.clock.now()) {
    if (!this.cfg) return null;
    const people = this.cfg.people;
    const n = people.length;
    const me = people.indexOf(ME);
    const closed = this.liveSets.filter((s) => s.isSet || s.interrupted);
    const nowS = this.nowS(now);
    const st = this._detector?.state;
    const live = st?.inSet ? st.current : null;
    // a set that is still open: lifting, or already still for a few seconds (it closes after 8 s still)
    const lifting = Boolean(live && !st.resting);
    const pending = live ? { activeStart: live.activeStart, activeEnd: lifting ? nowS : nowS - live.stillS, pending: true, reps: live.count } : null;
    const sets = pending ? [...closed, pending] : closed;
    const persons = rotation(sets.length + 1, n, this.liveOverrides);
    const upNext = persons[sets.length];
    const summary = peopleSummary(sets, persons, people);
    const mine = summary[me];
    const lastEnd = sets.length ? sets[sets.length - 1].activeEnd : null;
    const onNow = lifting ? persons[sets.length - 1] : null;
    return {
      phase: this.phase, cfg: this.cfg, people, me, nowS, logging: this.cfg.logging,
      streaming: Boolean(st && st.now !== null && nowS - st.now < 2),
      sets: closed.map((s, i) => ({ ...s, i, person: persons[i], name: people[persons[i]], isMe: persons[i] === me })),
      inSet: lifting,
      current: lifting ? { count: live.count, method: live.method, unit: live.unit ?? "m/s", person: onNow, name: people[onNow], isMe: onNow === me, setNo: sets.length } : null,
      pending: pending && !lifting ? { reps: pending.reps, person: persons[sets.length - 1], name: people[persons[sets.length - 1]] } : null,
      upNext, upNextName: people[upNext], myTurnNext: upNext === me,
      restS: lifting || lastEnd === null ? null : Math.max(0, nowS - lastEnd), // since anyone's last set
      myRestS: mine?.lastEnd === null || mine?.lastEnd === undefined || onNow === me ? null : Math.max(0, nowS - mine.lastEnd),
      mySets: mine?.sets ?? 0, myAvgRestS: mine?.avgRestS ?? null, summary,
      trace: { points: this._trace, reps: this._peaks, windowS: STATION_TRACE_S, unit: live?.unit ?? "m/s" },
      peaks: this._peaks.map((p) => p.v),
      error: this.error, progress: this.progress, sensorStatus: this.sensorStatus,
    };
  }

  // ---- sensor link -----------------------------------------------------------------------
  /** After (re)connecting: ask the sensor whether it is still logging, so a reload or a walk away is picked up. */
  async onConnected() {
    this._base = null;
    if (!this.cfg?.logging || !this.ble?.sessionSupported) return;
    try { this.onSessionChunk(await this.ble.readSessionStatus()); } catch (error) { this.log(`[station] status read failed: ${error.message}`); }
    if (this.phase === STATION.DOWNLOADING) await this._requestMissing().catch(() => {});
  }

  onDisconnected() { this._base = null; this._emit(); }

  onSessionChunk(chunk) {
    if (!chunk) return;
    if (chunk.type === SESSION_CHUNK.STATUS) {
      const st = parseSessionStatus(chunk);
      if (!st) return;
      this.sensorStatus = st;
      if (st.state === SESSION_STATE.STOPPED && this.phase === STATION.STOPPING) { void this.download(); return; }
      if (st.state === SESSION_STATE.RECORDING && this.phase === STATION.STOPPING) void this.ble.writeSession(encodeSessionCommand(SESSION_CMD.STOP)).catch(() => {});
      if (st.state === SESSION_STATE.ERROR && this.active) { this.phase = STATION.ERROR; this.error = `The sensor reported a flash error (code ${st.error}).`; this._persist(); }
      if (st.state === SESSION_STATE.IDLE && this.phase === STATION.RECORDING && this.cfg?.logging) {
        this.phase = STATION.ERROR;
        this.error = "The sensor is not recording any more (it was restarted or lost power). The sets seen live are kept.";
        this._persist();
      }
      this._emit();
      return;
    }
    if (!this._dl) return;
    this._lastChunkAt = this.clock.now();
    if (chunk.type === SESSION_CHUNK.INFO) { this._dl.setInfo(parseSessionInfo(chunk)); this._progress(); return; }
    if (chunk.type === SESSION_CHUNK.DATA) { if (this._dl.addChunk(chunk.index, chunk.payload)) this._progress(); return; }
    if (chunk.type === SESSION_CHUNK.DONE) {
      if (!this._dl.info) this._dl.setInfo(parseSessionInfo(chunk));
      void this._requestMissing().catch((error) => this._fail(error));
    }
  }

  _progress() { this.progress = { received: this._dl.received, total: this._dl.total }; this._emit(); }
  _fail(error) { this._stopWatch(); this.phase = STATION.ERROR; this.error = String(error?.message || error); this._persist(); this._emit(); }
  _stopWatch() { if (this._watch) this.timers.clearInterval(this._watch); this._watch = null; }

  // ---- finish ----------------------------------------------------------------------------
  /** Finish at this machine: stop the sensor's log and download it (or use the phone's own copy), then review. */
  async finish() {
    if (!this.cfg || ![STATION.RECORDING, STATION.STARTING, STATION.ERROR, STATION.STOPPING].includes(this.phase)) return false;
    const end = this._detector?.finish();
    if (end) this._onEvent(end);
    if (!this.cfg.logging) {
      if (!this._memory?.length) { this.phase = STATION.ERROR; this.error = this.error || "Nothing was recorded on this phone."; this._emit(); return false; }
      this._analyze(this._memory);
      return true;
    }
    this.phase = STATION.STOPPING;
    this.error = "";
    this._persist();
    this._emit();
    try {
      await this.ble.writeSession(encodeSessionCommand(SESSION_CMD.STOP));
      // the STOPPED status starts the download; ask for it in case the notification is lost
      this.timers.setTimeout?.(() => { if (this.phase === STATION.STOPPING) void this.ble.readSessionStatus().then((c) => this.onSessionChunk(c)).catch(() => {}); }, 1500);
      return true;
    } catch (error) {
      this.phase = STATION.ERROR;
      this.error = `Could not reach the sensor (${error.message}). Connect it and tap Finish again; the recording is safe on the sensor.`;
      this._persist();
      this._emit();
      return false;
    }
  }

  async download() {
    this._dl = new SessionDownload();
    this._lastChunkAt = this.clock.now();
    this.phase = STATION.DOWNLOADING;
    this.progress = { received: 0, total: 0 };
    this._persist();
    this._emit();
    this._stopWatch();
    this._watch = this.timers.setInterval(() => {
      if (this._dl && this.clock.now() - this._lastChunkAt > 3000) { this._lastChunkAt = this.clock.now(); void this._requestMissing().catch(() => {}); }
    }, 1000);
    try {
      await this.ble.writeSession(encodeSessionCommand(SESSION_CMD.DOWNLOAD));
    } catch (error) {
      this._fail(new Error(`Download did not start (${error.message}). Connect the sensor; it keeps the recording.`));
    }
  }

  async _requestMissing() {
    if (!this._dl) return;
    if (!this._dl.info) { await this.ble.writeSession(encodeSessionCommand(SESSION_CMD.DOWNLOAD)); return; }
    const missing = this._dl.missingRanges();
    if (!missing.length) { this._finishDownload(); return; }
    const r = missing[0];
    await this.ble.writeSession(encodeSessionCommand(SESSION_CMD.RESEND, { first: r.first, count: Math.min(r.count, 200) }));
  }

  _finishDownload() {
    this._stopWatch();
    try {
      const parsed = parseSessionStream(this._dl.assemble());
      this._dl = null;
      this._analyze(parsed.samples);
    } catch (error) {
      this._dl = null;
      this._fail(new Error(`The downloaded recording could not be read: ${error.message}`));
    }
  }

  _analyze(samples) {
    const split = splitSession(samples, { mount: this.cfg.mount });
    this._result = { samples, split };
    // live corrections of who did which set carry over, matched by order among the real sets
    const overrides = {};
    const realK = split.sets.map((s, k) => (s.isSet ? k : -1)).filter((k) => k >= 0);
    for (const [i, p] of Object.entries(this.liveOverrides)) if (realK[+i] !== undefined) overrides[realK[+i]] = p;
    this.review = { overrides, edits: {}, restored: [], weights: { ...(this.cfg.weights || {}) }, setWeights: {} };
    this.phase = STATION.REVIEW;
    this._persist();
    this._emit();
  }

  // ---- review ----------------------------------------------------------------------------
  rows() { return this._result ? reviewRows(this._result.split, { people: this.cfg.people, ...this.review }) : []; }
  ignored() { return this._result ? ignoredSegments(this._result.split, this.review.restored) : []; }
  cyclePerson(k) { this.review.overrides = cyclePerson(this.review.overrides, this.rows(), k, this.cfg.people.length); this._emit(); }
  setReps(k, reps) { this.review.edits = { ...this.review.edits, [k]: Math.max(0, Math.min(999, Math.round(reps))) }; this._emit(); }
  stepReps(k, d) { const r = this.rows().find((x) => x.k === k); if (r) this.setReps(k, r.reps + d); }
  setWeight(personIdx, kg) { this.review.weights = { ...this.review.weights, [personIdx]: Number.isFinite(kg) && kg > 0 ? kg : null }; this._emit(); }
  setSetWeight(k, kg) { this.review.setWeights = { ...this.review.setWeights, [k]: Number.isFinite(kg) && kg > 0 ? kg : null }; this._emit(); }
  restore(k) { this.review.restored = [...new Set([...this.review.restored, k])]; this._emit(); }
  csv() { return sessionCsv(this.rows(), { exercise: this.cfg.exerciseName, startedAtMs: this.cfg.startedAtMs }); }

  /** Save my sets into the workout (each with its samples and analysis), then back to idle. */
  async save() {
    if (this.phase !== STATION.REVIEW) return false;
    this.phase = STATION.SAVING;
    this._emit();
    const rows = this.rows();
    const split = this._result.split;
    const mine = rows.filter((r) => r.isMe).map((r) => {
      const seg = split.sets[r.k];
      return {
        reps: r.reps, detected: r.detected, edited: r.edited, weightKg: r.weight, ownRestS: r.ownRestS,
        startedAtMs: Math.round(this.cfg.startedAtMs + r.activeStart * 1000), durationS: r.durationS,
        analysis: seg.analysis, samples: seg.samples, method: r.method,
      };
    });
    try {
      await this.onSave(this.cfg, mine, rows);
    } catch (error) {
      this.phase = STATION.REVIEW;
      this.error = `Not saved (${error.message}). Try again.`;
      this._emit();
      return false;
    }
    this._close();
    return true;
  }

  /** Leave without saving (the sensor keeps its recording until the next Start). */
  discard() { if (this.cfg?.logging && this.active) void this.ble?.writeSession(encodeSessionCommand(SESSION_CMD.STOP)).catch(() => {}); this._close(); }

  _close() { this._stopWatch(); this._reset(); this._persist(); this._emit(); }
}
