import { APP_VERSION, CHANNEL } from "./channel.js";
import {
  DEFAULT_REP_THRESHOLDS,
  LEGACY_DEVICE_NAME,
  encodeRepThresholds,
} from "./protocol.js";
import { PacketTracker } from "./packet-stats.js";
import { SessionMachine, STATES } from "./session.js";
import { RawCaptureMachine } from "./raw-session.js";
import { BleClient } from "./ble.js";
import { SessionStorage, requestPersistentStorage } from "./storage.js";
import { IdbWorkoutStorage, MemoryWorkoutStorage } from "./workout-storage.js";
import { PHASES, WorkoutMachine, sanitizeSettings } from "./workout.js";
import { SEED_EXERCISES, applyImageCredits, creditsEntries, customExercise } from "./exercises.js";
import { buildLibrary, leanExercise, loadExerciseIndex, loadExerciseDetails } from "./exercise-db.js";
import { isMediaEnabled, setMediaEnabled, wireDatasetMedia } from "./exercise-media.js";
import { ExerciseBrowser } from "./exercise-list.js";
import { BoardView, renderHome, recentWorkouts, exerciseSheetHtml, workoutProgress } from "./board-view.js";
import { HistoryView, inlineConfirm } from "./history-view.js";
import { RestAlert } from "./rest-alert.js";
import { analyzeByMount } from "./analysis/auto.js";
import { describeInfo, describeBattery, NOTIFY_HZ } from "./protocol.js";
import { createStillnessDetector } from "./ready-check.js";
import { PhotoService } from "./photos.js";
import { isDevToolsEnabled, setDevToolsEnabled } from "./dev-tools.js";
import { buildSetCsv } from "./set-format.js";
import { SignalChart } from "./chart.js";
import { WakeLockManager } from "./wakelock.js";
import { Views, collectElements } from "./ui.js";
import { StationMachine, STATION } from "./station.js";
import { StationView, stationCardText } from "./station-view.js";
import { SplitStore, SPLITS, MUSCLES, suggestDay, dayLayout, scheduleText, replaceSlotExercise, removeSlot, addSlot, stepSlotSets, moveSlot } from "./splits.js";
import { thumbHtml } from "./exercise-list.js";

const SENSOR_SETTINGS_KEY = "liftiq-sensor-settings";
const jsonStore = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const splits = new SplitStore(jsonStore);
let splitHistory = []; // [{ splitId, dayKey, startedAt }] from saved workouts
const TRAIN_SETTINGS_KEY = "liftiq-train-settings";

const elements = collectElements();
const views = new Views(elements);
const chart = new SignalChart(elements.telemetryChart);
const tracker = new PacketTracker();
const restAlert = new RestAlert();
const historyView = new HistoryView();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let storage = null;
let workout = null;
let workoutStorage = null;
let customExercises = [];
let photos = null;
let datasetRecords = []; // compact catalogue records (exercise-db), empty when the index could not be loaded
let datasetMeta = null;
let library = []; // custom + seeds + catalogue
let mediaEnabled = isMediaEnabled();
let lastByCache = {};
let recentCache = [];
let seedList = SEED_EXERCISES; // with default images once credits.json is loaded
const stillness = createStillnessDetector();
let connectionPending = false;
let lastTelemetryAt = null;
let batteryMillivolts = null;
let sensorSettings = { customName: "", thresholds: { ...DEFAULT_REP_THRESHOLDS } };
let sheetExercise = null; // the exercise shown in the details sheet

function sensorDisplayName() {
  return sensorSettings.customName || ble.name || LEGACY_DEVICE_NAME;
}

// ---- wiring ---------------------------------------------------------------
// Dev channel only: ?sim=1 plays a real recording through a simulated sensor (sim/, not in the stable app).
const simParams = new URLSearchParams(location.search);
const simTransport = CHANNEL === "dev" && simParams.has("sim")
  ? await (await import("./sim/sim-sensor.js")).loadSimTransport({ restS: Number(simParams.get("simRest")) || undefined }).catch((error) => { console.warn(error); return null; })
  : null;
const bleSupported = () => Boolean(simTransport) || BleClient.isSupported();
const ble = new BleClient({
  ...(simTransport ? { transport: simTransport } : {}),
  onPacket: handlePacket,
  onInvalidPacket: (dataView) => {
    tracker.recordInvalid(dataView);
    console.debug("[ble] invalid packet", dataView.byteLength, "bytes");
  },
  onDisconnect: handleDisconnect,
  onRawChunk: (chunk) => rawMachine.onChunk(chunk),
  onSessionChunk: (chunk) => station.onSessionChunk(chunk),
});

const machine = new SessionMachine({
  ble,
  storage: { save: (session) => (storage ? storage.save(session) : Promise.reject(new Error("Local storage is unavailable."))) },
  log: (message) => console.debug(message),
  isBlocked: () => rawMachine.busy,
});

const rawMachine = new RawCaptureMachine({
  ble,
  storage: { saveRaw: (record) => (storage ? storage.saveRaw(record) : Promise.reject(new Error("Local storage is unavailable."))) },
  log: (message) => console.debug(message),
  canRun: () => !liveSetActive(),
});

function liveSetActive() {
  return [STATES.CALIBRATING, STATES.RECORDING, STATES.PAUSED, STATES.REVIEWING, STATES.SAVING].includes(machine.state);
}

const wakeLock = new WakeLockManager({
  onUnavailable: (message) => { elements.sessionMessage.textContent = message; },
});

function handlePacket(reading, dataView) {
  const info = tracker.record(reading, dataView);
  lastTelemetryAt = Date.now();
  batteryMillivolts = reading.batteryMillivolts;
  views.showReading(reading);
  chart.push(reading.dynamicAccel);
  machine.onReading(reading, info);
  // ready check: sensor time from the unwrapped sequence counter, arrival time for legacy packets
  const t = info.seq !== null && info.seq !== undefined ? info.seq / NOTIFY_HZ : Date.now() / 1000;
  workout?.setReadiness(stillness.push({ t, ax: reading.ax, ay: reading.ay, az: reading.az }));
  station.onReading(reading, info);
  renderDevice();
}

function handleDisconnect() {
  tracker.reset();
  lastTelemetryAt = null;
  batteryMillivolts = null;
  machine.bleDisconnected();
  rawMachine.bleDisconnected();
  station.onDisconnected();
  stillness.reset();
  workout?.setReadiness({ ready: false, still: false, stillS: 0, progress: 0 });
  views.resetLive();
  renderDevice();
  renderTrain();
}

function batteryText() {
  const battery = describeBattery(batteryMillivolts);
  return battery.kind === "ok" ? `${battery.percent}%` : "";
}

function ctx() {
  const v = station.busy ? station.view() : null;
  return {
    connected: machine.connected, connecting: connectionPending, sensorName: sensorDisplayName(), batteryText: batteryText(),
    station: v ? { blockId: v.cfg.blockId, text: stationCardText(v) } : null,
  };
}

function render(snap = machine.snapshot()) {
  views.render(snap, { sensorName: sensorDisplayName(), connectionPending });
  wakeLock.setWanted(snap.state === STATES.RECORDING || snap.state === STATES.PAUSED || rawMachine.busy || workout?.phase === PHASES.REST || (station.active && stationUi.live));
  renderTrain();
  views.renderLab(rawMachine.snapshot(), liveSetActive());
}

function renderTrain() {
  if (!workout) return;
  const snap = workout.snapshot();
  const c = ctx();
  board.render(snap, c);
  board.renderLive(snap, c);
  board.renderReview(snap);
  board.renderRest(snap);
  renderHome({ snap, ctx: c, recent: recentCache, plan: homePlan() });
  document.body.dataset.phase = snap.phase;
}

function renderDevice() {
  views.renderDevice({ connected: machine.connected, lastTelemetryAt, batteryMillivolts, info: ble.info });
}

machine.subscribe((snap) => {
  if (snap.state === STATES.CALIBRATING && elements.elapsedTime.textContent !== "00:00" && !snap.session?.startedAt) {
    views.resetElapsed();
  }
  render(snap);
});

// ---- connection -------------------------------------------------------------
async function connectSensor() {
  views.showError("");
  if (!bleSupported()) {
    views.showError("Web Bluetooth is not available in this browser. Use Chrome or Edge on your PC, or Chrome on Android. iPhone browsers are not supported.");
    return;
  }
  connectionPending = true;
  render();
  try {
    await ble.connect();
    tracker.reset();
    machine.bleConnected();
    rawMachine.setSupported(ble.rawSupported);
    rawMachine.bleConnected();
    void ble.readRawStatus().then((chunk) => rawMachine.onChunk(chunk)).catch(() => {});
    void station.onConnected();
    try {
      await ble.sendThresholds(sensorSettings.thresholds);
    } catch (error) {
      views.showError(`Connected, but the firmware thresholds were not sent: ${error.message}`);
    }
  } catch (error) {
    if (error.name !== "NotFoundError") views.showError(`Could not connect: ${error.message}`);
  }
  connectionPending = false;
  render();
  renderDevice();
}

function toggleConnection() {
  if (ble.isConnected()) ble.disconnect();
  else if (!connectionPending) void connectSensor();
}

// ---- sensor settings -------------------------------------------------------
function loadSensorSettings() {
  let saved = null;
  try { saved = localStorage.getItem(SENSOR_SETTINGS_KEY); } catch { /* storage unavailable */ }
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      const thresholds = { ...DEFAULT_REP_THRESHOLDS, ...parsed.thresholds };
      encodeRepThresholds(thresholds);
      sensorSettings = {
        customName: typeof parsed.customName === "string" ? parsed.customName.slice(0, 32) : "",
        thresholds,
      };
    } catch (error) {
      views.showError(`Saved sensor settings could not be loaded: ${error.message}`);
    }
  }
  elements.customSensorName.value = sensorSettings.customName;
  elements.startThreshold.value = sensorSettings.thresholds.start;
  elements.reversalThreshold.value = sensorSettings.thresholds.reversal;
  elements.restThreshold.value = sensorSettings.thresholds.rest;
}

async function saveSensorSettings(event) {
  event.preventDefault();
  const thresholds = {
    start: elements.startThreshold.valueAsNumber,
    reversal: elements.reversalThreshold.valueAsNumber,
    rest: elements.restThreshold.valueAsNumber,
  };
  try {
    const command = encodeRepThresholds(thresholds);
    sensorSettings = { customName: elements.customSensorName.value.trim(), thresholds };
    try { localStorage.setItem(SENSOR_SETTINGS_KEY, JSON.stringify(sensorSettings)); } catch { /* ignore */ }
    if (ble.isConnected()) await ble.write(command);
    elements.settingsMessage.textContent = "Saved.";
    render();
  } catch (error) {
    views.showError(`Could not save the sensor settings: ${error.message}`);
  }
}

// ---- history ----------------------------------------------------------------
function downloadText(text, fileName) {
  const file = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadCsv(saved) {
  downloadText(saved.csv, `liftiq-${saved.createdAt.slice(0, 10)}-${saved.id.slice(0, 8)}.csv`);
}

function downloadRawCsv(record) {
  downloadText(record.csv, `liftiq-raw-${record.createdAt.slice(0, 10)}-${record.id.slice(0, 8)}.csv`);
}

async function downloadSet(set, fileName) {
  try {
    const samples = await workoutStorage.getSamples(set.id);
    downloadText(buildSetCsv(set, samples || []), fileName);
  } catch (error) {
    views.showError(`Could not export this set: ${error.message}`);
  }
}

function deleteSet(set, anchor) {
  inlineConfirm(anchor, "Delete this set and its data?", () => void doDeleteSet(set));
}

async function doDeleteSet(set) {
  try {
    if (workout?.workout?.id === set.workoutId) { // a set of the running workout: undo its row instead
      const b = workout.workout.blocks.find((x) => x.setIds.includes(set.id));
      const idx = b?.plan?.findIndex((r) => r.setId === set.id) ?? -1;
      if (b && idx >= 0) { await workout.undoRow(b.id, idx); await refreshHistory(); return; }
    }
    await workoutStorage.deleteSet(set.id);
    const w = await workoutStorage.getWorkout(set.workoutId);
    if (w) {
      w.blocks = w.blocks.map((b) => ({ ...b, setIds: b.setIds.filter((id) => id !== set.id), plan: b.plan?.map((r) => (r.setId === set.id ? { ...r, setId: null } : r)) })).filter((b) => b.setIds.length);
      if (w.blocks.length) await workoutStorage.saveWorkout(w);
      else await workoutStorage.deleteWorkout(w.id);
    }
    await refreshHistory();
    void refreshLibrary();
  } catch (error) {
    views.showError(error.message);
  }
}

async function refreshRawList() {
  if (!storage) return;
  try {
    views.renderRawList(await storage.getAllRaw(), {
      onDownload: downloadRawCsv,
      onDelete: async (record) => {
        if (!window.confirm(`Delete raw capture "${record.exercise || "capture"}" from this device?`)) return;
        try {
          await storage.deleteRaw(record.id);
          await refreshRawList();
        } catch (error) {
          views.showError(error.message);
        }
      },
    });
  } catch (error) {
    views.showError(error.message);
  }
}

async function refreshHistory() {
  if (!workoutStorage) return;
  try {
    const [workouts, sets] = [await workoutStorage.getWorkouts(), await workoutStorage.getSets()];
    const running = workout?.workout?.id;
    recentCache = recentWorkouts(workouts.filter((w) => w.id !== running), sets);
    splitHistory = workouts.filter((w) => w.split).map((w) => ({ splitId: w.split.id, dayKey: w.split.dayKey, startedAt: w.startedAt }));
    historyView.render(workouts, sets, {
      onDownload: downloadSet,
      onDelete: deleteSet,
      loadSamples: (id) => workoutStorage.getSamples(id),
      analyze: analyzeByMount,
    });
    if (storage) {
      views.renderHistory(await storage.getAll(), {
        onDownload: downloadCsv,
        onDelete: (saved, anchor) => inlineConfirm(anchor, "Delete this set?", async () => {
          try {
            await storage.delete(saved.id);
            await refreshHistory();
          } catch (error) {
            views.showError(error.message);
          }
        }),
      });
    }
    renderTrain();
  } catch (error) {
    views.showError(error.message);
  }
}

function renderCredits(credits) {
  const list = elements.creditsList;
  list.replaceChildren();
  for (const c of creditsEntries(credits)) {
    const li = document.createElement("li");
    const license = Object.assign(document.createElement("a"), { textContent: c.license, href: c.licenseUrl, target: "_blank", rel: "noopener noreferrer" });
    const source = Object.assign(document.createElement("a"), { textContent: "Wikimedia Commons", href: c.sourceUrl, target: "_blank", rel: "noopener noreferrer" });
    li.append(Object.assign(document.createElement("b"), { textContent: `“${c.title}”` }), ` by ${c.author}. `, source, " · ", license, `. Used for: ${c.usedFor.join(", ")}. Modified: ${c.changes}`);
    list.append(li);
  }
}

// ---- exercise library ---------------------------------------------------------------
const media = () => ({ enabled: mediaEnabled, sha: datasetMeta?.mediaSha ?? null });

async function refreshLibrary() {
  try { customExercises = await workoutStorage.getExercises(); } catch { customExercises = []; }
  customExercises.sort((x, y) => x.name.localeCompare(y.name));
  library = buildLibrary({ seeds: seedList, custom: customExercises, records: datasetRecords });
  try { lastByCache = await workout.lastByExercise(); } catch { lastByCache = {}; /* history unavailable */ }
  const data = { library, lastBy: lastByCache, photos: photos?.map ?? new Map(), media: media() };
  exBrowser.setData(data);
  picker.setData(data);
  board.setLibrary(library);
  board.setPhotos(photos?.map ?? new Map());
  board.setMedia(media());
  renderTrain();
}

// ---- pages, sheets and the Android back button ----------------------------------------
function showPage(name) {
  views.showPage(name);
  window.scrollTo?.({ top: 0 });
  if (name === "history") void refreshHistory();
  if (name === "workout") chart.schedule();
}

const sheets = {
  picker: [$("pickerSheet"), $("pickerBackdrop")],
  exercise: [$("exerciseSheet"), $("exerciseBackdrop")],
  split: [$("splitSheet"), $("splitBackdrop")],
  splitEdit: [$("splitEditSheet"), $("splitEditBackdrop")],
};
const SHEET_ORDER = ["exercise", "picker", "split", "splitEdit"]; // topmost first (DOM order, last on top)
let ignorePops = 0; // history.back() calls made by closeSheet itself
function openSheet(name) {
  const [sheet, backdrop] = sheets[name];
  sheet.hidden = false;
  backdrop.hidden = false;
  document.body.classList.add("sheet-open");
  history.pushState({ liftiq: "sheet", name }, "");
}
function closeSheet(name, { fromPop = false } = {}) {
  const [sheet, backdrop] = sheets[name];
  if (sheet.hidden) return;
  sheet.hidden = true;
  backdrop.hidden = true;
  document.body.classList.toggle("sheet-open", Object.values(sheets).some(([s]) => !s.hidden));
  if (name === "picker") pickerSlot = null;
  if (!fromPop && history.state?.liftiq === "sheet") { ignorePops++; history.back(); }
}
for (const name of Object.keys(sheets)) sheets[name][1].addEventListener("click", () => closeSheet(name));
$("pickerClose").addEventListener("click", () => closeSheet("picker"));
$("splitClose").addEventListener("click", () => closeSheet("split"));
$("splitEditClose").addEventListener("click", () => closeSheet("splitEdit"));
$("exSheetClose").addEventListener("click", () => closeSheet("exercise"));
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  const top = SHEET_ORDER.find((n) => !sheets[n][0].hidden);
  if (top) closeSheet(top);
});

// Back: closes a sheet; during a set or the review it asks first (the set is never lost by accident).
history.replaceState({ liftiq: "base" }, "");
window.addEventListener("popstate", () => {
  if (ignorePops > 0) { ignorePops--; return; }
  for (const name of SHEET_ORDER) {
    if (!sheets[name][0].hidden) { closeSheet(name, { fromPop: true }); return; }
  }
  if (stationUi.setup) { closeStationSetup(); return; }
  if (stationUi.live && station.busy) { stationUi.live = false; renderStation(); render(); return; }
  if (!workout) return;
  if (workout.phase === PHASES.SET) { workout.requestConfirm("cancel-set"); history.pushState({ liftiq: "guard" }, ""); return; }
  if (workout.phase === PHASES.REVIEW) { workout.requestConfirm("discard-set"); history.pushState({ liftiq: "guard" }, ""); return; }
  if (workout.phase === PHASES.SETUP && workout.arming) { void workout.startSet(); history.pushState({ liftiq: "guard" }, ""); }
});

// ---- the workout board ----------------------------------------------------------------
async function startOrContinue() {
  restAlert.prime();
  if (!workout.workout) await workout.startWorkout();
  showPage("workout");
  if (!workout.workout.blocks.length) openPicker();
}

function openPicker() {
  pickerSlot = null;
  $("pickerTitle").textContent = "Add exercise";
  picker.reset({ chip: "sensor" });
  openSheet("picker");
  setTimeout(() => picker.focus(), 50);
}

async function addToWorkout(e) {
  restAlert.prime();
  await workout.addBlock(leanExercise(e));
  closeSheet("picker");
  closeSheet("exercise");
  showPage("workout");
  requestAnimationFrame(() => $("boardCards").lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" }));
}

async function createCustom(name) {
  const clean = String(name ?? "").trim().slice(0, 60);
  if (!clean) return;
  const known = [...customExercises, ...seedList].find((e) => e.name.toLowerCase() === clean.toLowerCase());
  let e = known;
  if (!e) {
    e = customExercise(clean, "");
    try { await workoutStorage.saveExercise(e); } catch (error) { views.showError(`Your machine was not saved: ${error.message}`); }
  }
  await refreshLibrary();
  const chosen = library.find((x) => x.id === e.id) || e;
  if (pickerSlot) pickFromSplit(chosen);
  else await addToWorkout(chosen);
}

function confirmOnBoard(text, onYes) {
  const row = $("wkConfirm");
  $("wkConfirmText").textContent = text;
  row.hidden = false;
  row.scrollIntoView({ block: "nearest" });
  $("wkConfirmNo").focus();
  const done = (yes) => {
    row.hidden = true;
    $("wkConfirmYes").onclick = null;
    $("wkConfirmNo").onclick = null;
    if (yes) onYes();
  };
  $("wkConfirmYes").onclick = () => done(true);
  $("wkConfirmNo").onclick = () => done(false);
}

const board = new BoardView({
  stepWeight: (b, i, d) => void workout.stepRowWeight(b, i, d),
  stepReps: (b, i, d) => void workout.stepRowReps(b, i, d),
  setRow: (b, i, v) => void workout.setRow(b, i, v),
  tick: (b, i) => { restAlert.prime(); void workout.logRow(b, i); },
  undo: (b, i, btn) => {
    const set = workout.snapshot().boardSets[workout.workout.blocks.find((x) => x.id === b)?.plan?.[i]?.setId];
    const what = set?.repsSource === "manual" ? "Undo this set?" : "Undo this set? Its sensor recording is deleted.";
    inlineConfirm(btn, what, () => void workout.undoRow(b, i));
  },
  record: (b, i) => {
    restAlert.prime();
    views.resetElapsed();
    views.resetLive();
    chart.clear();
    history.pushState({ liftiq: "guard" }, "");
    void workout.recordRow(b, i);
  },
  addRow: (b) => void workout.addRow(b),
  removeRow: (b, i) => void workout.removeRow(b, i),
  removeBlock: (b, btn) => {
    const block = workout.workout.blocks.find((x) => x.id === b);
    const n = block?.setIds.length || 0;
    const text = n ? `Remove ${block.exerciseName} and its ${n} saved ${n === 1 ? "set" : "sets"}?` : `Remove ${block?.exerciseName}?`;
    inlineConfirm(btn, text, async () => { await workout.removeBlock(b); void refreshHistory(); });
  },
  openExercise: (b) => {
    const block = workout.workout.blocks.find((x) => x.id === b);
    const e = library.find((x) => x.id === block?.exerciseId) || block?.exercise;
    if (e) openExerciseSheet(e, { inWorkout: true });
  },
  connect: () => toggleConnection(),
  stationSetup: (b) => openStationSetup(b),
  stationOpen: () => openStationScreen(),
});

const exBrowser = new ExerciseBrowser($("exBrowser"), {
  mode: "browse", chip: "all",
  onOpen: (e) => openExerciseSheet(e),
  onCount: (n) => { $("exCount").textContent = `${n.toLocaleString("en")} exercises`; },
});
const picker = new ExerciseBrowser($("pickerBrowser"), {
  mode: "pick", chip: "sensor",
  onAdd: (e) => (pickerSlot ? pickFromSplit(e) : void addToWorkout(e)),
  onCreate: (name) => void createCustom(name),
});

function openExerciseSheet(e, { inWorkout = false } = {}) {
  sheetExercise = e;
  const body = $("exSheetBody");
  const draw = (details) => {
    if (sheetExercise !== e) return;
    body.innerHTML = exerciseSheetHtml(e, { photo: photos?.map.get(e.id), media: media(), details });
  };
  draw(e.ds?.steps?.length ? { description: e.ds.description, steps: e.ds.steps } : null);
  if (e.ds && !e.ds.steps?.length) {
    loadExerciseDetails(e.ds.id).then((d) => {
      if (d) { e.ds.steps = d.steps; e.ds.description = d.description; }
      draw(d || { description: "", steps: [] });
    });
  }
  $("exSheetAdd").hidden = inWorkout;
  $("exSheetAdd").textContent = workout.workout ? "Add to workout" : "Start a workout with it";
  $("removePhotoButton").hidden = !photos?.map.get(e.id);
  $("exSheetRemove").hidden = !e.custom;
  $("photoMessage").textContent = "Your own photo is shown instead of the picture and stays on this device.";
  openSheet("exercise");
}
wireDatasetMedia($("exSheetBody"));
$("exSheetAdd").addEventListener("click", async () => {
  if (!sheetExercise) return;
  if (!workout.workout) await workout.startWorkout();
  await addToWorkout(sheetExercise);
});
$("exSheetRemove").addEventListener("click", () => {
  const e = sheetExercise;
  inlineConfirm($("exSheetRemove"), `Remove "${e.name}" and its photo from your machines? Saved sets keep their name.`, async () => {
    await photos?.remove(e.id).catch(() => {});
    await workout.deleteCustomExercise(e.id);
    closeSheet("exercise");
    await refreshLibrary();
  });
});

// machine photos (own photos only, downscaled to <= 800 px JPEG, stored locally)
async function onPhotoChosen(input) {
  const file = input.files?.[0];
  input.value = "";
  const e = sheetExercise;
  if (!file || !e || !photos) return;
  $("photoMessage").textContent = "Saving photo…";
  try {
    await photos.set(e.id, file);
    $("photoMessage").textContent = "Photo saved on this device.";
  } catch (error) {
    $("photoMessage").textContent = `Could not use this photo: ${error.message}`;
  }
  $("removePhotoButton").hidden = !photos.map.get(e.id);
  await refreshLibrary();
  openExerciseSheetBody(e);
}
function openExerciseSheetBody(e) {
  $("exSheetBody").innerHTML = exerciseSheetHtml(e, { photo: photos?.map.get(e.id), media: media(), details: e.ds?.steps?.length ? { description: e.ds.description, steps: e.ds.steps } : null });
}
$("takePhotoButton").addEventListener("click", () => $("photoCamera").click());
$("pickPhotoButton").addEventListener("click", () => $("photoGallery").click());
$("photoCamera").addEventListener("change", (event) => void onPhotoChosen(event.target));
$("photoGallery").addEventListener("change", (event) => void onPhotoChosen(event.target));
$("removePhotoButton").addEventListener("click", async () => {
  const e = sheetExercise;
  try { await photos.remove(e.id); $("photoMessage").textContent = "Photo removed."; } catch (error) { $("photoMessage").textContent = error.message; }
  $("removePhotoButton").hidden = true;
  await refreshLibrary();
  openExerciseSheetBody(e);
});


// ---- station sessions: record a whole machine visit (all sets, alone or taking turns) --------------------------------
const station = new StationMachine({
  ble,
  store: jsonStore,
  onSave: async (cfg, mine) => {
    if (!mine.length) return;
    if (!workout.workout) await workout.startWorkout();
    const ok = await workout.addStationSets(cfg.blockId, mine, {
      sensorName: sensorDisplayName(), firmwareVersion: ble.info ? describeInfo(ble.info) : "", mount: cfg.mount,
    });
    if (!ok) throw new Error("this exercise is no longer in the workout");
    restAlert.prime();
    void refreshHistory();
    void refreshLibrary();
  },
  log: (message) => console.debug(message),
});
const stationView = new StationView();
const stationUi = { setup: null, live: false, people: 1, myPosition: 0 };
const PEOPLE_KEY = "liftiq-station-people";
try { Object.assign(stationUi, JSON.parse(localStorage.getItem(PEOPLE_KEY) || "{}")); } catch { /* ignore */ }

function blockMount(block) {
  return workout.settings.mountByExercise?.[block.exerciseId] ?? block.exercise?.mount ?? library.find((x) => x.id === block.exerciseId)?.mount ?? "auto";
}

function openStationSetup(blockId) {
  if (station.busy) { openStationScreen(); return; }
  const block = workout.workout?.blocks.find((x) => x.id === blockId);
  if (!block) return;
  restAlert.prime();
  stationUi.setup = block;
  stationUi.myPosition = Math.min(stationUi.myPosition, stationUi.people - 1);
  history.pushState({ liftiq: "station" }, "");
  renderStation();
}
function closeStationSetup() { stationUi.setup = null; renderStation(); }

async function startStation() {
  const block = stationUi.setup;
  if (!block) return;
  try { localStorage.setItem(PEOPLE_KEY, JSON.stringify({ people: stationUi.people, myPosition: stationUi.myPosition })); } catch { /* ignore */ }
  if (workout.phase === PHASES.REST) await workout.endRest();
  const plannedSets = Array.isArray(block.plan) ? block.plan.filter((r) => !r.setId).length : 0;
  const myWeightKg = (Array.isArray(block.plan) ? block.plan.find((r) => !r.setId) ?? block.plan[block.plan.length - 1] : null)?.kg ?? null;
  stationUi.setup = null;
  stationUi.live = true;
  const ok = await station.start({
    blockId: block.id, exerciseId: block.exerciseId, exerciseName: block.exerciseName, mount: blockMount(block),
    peopleCount: stationUi.people, myPosition: stationUi.myPosition, plannedSets, myWeightKg,
  });
  if (!ok) views.showError(station.error || "The recording did not start.");
  renderStation();
}

function openStationScreen() {
  if (!station.busy) return;
  stationUi.live = true;
  history.pushState({ liftiq: "station" }, "");
  renderStation();
}

let stationFrame = 0;
function renderStation() {
  if (stationFrame) return;
  stationFrame = requestAnimationFrame(() => {
    stationFrame = 0;
    const s = stationUi.setup;
    stationView.renderSetup({
      open: Boolean(s), exerciseName: s?.exerciseName, people: stationUi.people, myPosition: stationUi.myPosition,
      logging: ble.sessionSupported, connected: machine.connected,
    });
    const v = station.busy ? station.view() : null;
    stationView.renderLive(v, { open: stationUi.live, connected: machine.connected });
    stationView.renderReview(station, { open: station.busy });
    const sheet = Boolean(s) || !$("stationReview").hidden;
    document.body.classList.toggle("station-sheet", sheet);
    document.body.classList.toggle("station-busy", station.busy);
  });
}
let lastStationPhase = STATION.IDLE;
let lastStationCard = "";
station.subscribe(() => {
  renderStation();
  const card = station.busy ? stationCardText(station.view()) : "";
  if (station.phase !== lastStationPhase || card !== lastStationCard) {
    lastStationPhase = station.phase;
    lastStationCard = card;
    if (!station.busy) stationUi.live = false;
    render();
  }
});

$("stationSetupClose").addEventListener("click", closeStationSetup);
$("stationSetupBackdrop").addEventListener("click", closeStationSetup);
$("stationPeople").addEventListener("click", (e) => {
  const b = e.target.closest("[data-people]");
  if (!b) return;
  stationUi.people = Number(b.dataset.people);
  stationUi.myPosition = Math.min(stationUi.myPosition, stationUi.people - 1);
  renderStation();
});
$("stationTurn").addEventListener("click", (e) => {
  const b = e.target.closest("[data-turn]");
  if (b) { stationUi.myPosition = Number(b.dataset.turn); renderStation(); }
});
$("stationStart").addEventListener("click", () => void startStation());
$("stMinimize").addEventListener("click", () => { stationUi.live = false; renderStation(); render(); });
$("stSets").addEventListener("click", (e) => { const b = e.target.closest("[data-live-set]"); if (b) station.cycleLivePerson(Number(b.dataset.liveSet)); });
$("stFinish").addEventListener("click", () => void station.finish());
$("stDiscard").addEventListener("click", () => { $("stConfirm").hidden = false; $("stConfirmNo").focus(); });
$("stConfirmNo").addEventListener("click", () => { $("stConfirm").hidden = true; });
$("stConfirmYes").addEventListener("click", () => { $("stConfirm").hidden = true; station.discard(); });
$("srRows").addEventListener("click", (e) => {
  const p = e.target.closest("[data-person]");
  if (p) { station.cyclePerson(Number(p.dataset.person)); return; }
  const r = e.target.closest("[data-reps]");
  if (r) station.stepReps(Number(r.dataset.reps), Number(r.dataset.d));
});
$("srWeights").addEventListener("change", (e) => {
  const i = e.target.closest("[data-weight]");
  if (i) station.setWeight(Number(i.dataset.weight), i.value === "" ? null : Number(i.value));
});
$("srIgnored").addEventListener("click", (e) => { const b = e.target.closest("[data-restore]"); if (b) station.restore(Number(b.dataset.restore)); });
$("srSave").addEventListener("click", async () => { if (await station.save()) showPage("workout"); });
$("srCsv").addEventListener("click", () => downloadText(station.csv(), `liftiq-machine-${new Date(station.cfg.startedAtMs).toISOString().slice(0, 16).replace(/[T:]/g, "-")}.csv`));
$("srDiscard").addEventListener("click", () => inlineConfirm($("srDiscard"), "Discard this recording? Nothing is saved.", () => station.discard()));


// ---- workout splits: ready-made weekly plans whose days start a workout with their exercises ------------------------
let pickerSlot = null; // { mode: "swap", i } or { mode: "add" } while the picker chooses for the split editor
const splitEdit = { day: null };

function homePlan() {
  const split = splits.active;
  if (!split) return null;
  const now = workout?.workout;
  const history = splitHistory.filter((h) => h.splitId === split.id);
  if (now?.split?.id === split.id) history.push({ dayKey: now.split.dayKey, startedAt: now.startedAt });
  return { split, suggestion: suggestDay(split, new Date(), history) };
}

/** The exercise of a slot from the library, or a small stand-in when the catalogue is not loaded. */
function slotExercise(x) {
  return library.find((e) => e.id === x.exerciseId)
    || { id: x.exerciseId, name: x.name, machine: "", muscles: [MUSCLES[x.muscle]?.label ?? ""], cue: "", pictogram: "custom", opengymId: null, image: null, custom: false };
}

async function startSplitDay(dayKey) {
  const split = splits.active;
  const day = split?.days.find((d) => d.key === dayKey);
  if (!day || workout.workout) return;
  restAlert.prime();
  await workout.startSplitDay({ id: split.id, dayKey: day.key, name: day.name },
    day.slots.map((x) => ({ exercise: leanExercise(slotExercise(x)), sets: x.sets, reps: x.reps })));
  showPage("workout");
}

function openSplitChooser() {
  const cur = splits.activeId;
  const item = (sp) => {
    const r = splits.resolve(sp.id);
    return `<li><button class="split-option" type="button" data-split="${sp.id}" aria-pressed="${sp.id === cur}">
      <span class="split-option-head"><b>${esc(sp.short)}</b>${sp.id === cur ? '<span class="og-tag">Current</span>' : ""}</span>
      <small>${esc(sp.blurb)}</small>
      <span class="split-option-days">${r.days.map((d) => `<span><b>${esc(d.name)}</b> ${esc(dayLayout(d))}</span>`).join("")}</span>
      <small class="split-option-week">${esc(scheduleText(sp))}</small></button></li>`;
  };
  $("splitList").innerHTML = SPLITS.map(item).join("")
    + `<li><button class="split-option" type="button" data-split="" aria-pressed="${!cur}"><span class="split-option-head"><b>No split</b></span><small>Pick the exercises yourself each time.</small></button></li>`;
  openSheet("split");
}
$("splitList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-split]");
  if (!b) return;
  splits.choose(b.dataset.split || null);
  closeSheet("split");
  if (!$("splitEditSheet").hidden) {
    if (splits.active) { splitEdit.day = null; openSplitEditor(); } else closeSheet("splitEdit");
  }
  renderTrain();
});

function openSplitEditor() {
  const split = splits.active;
  if (!split) { openSplitChooser(); return; }
  if (!split.days.some((d) => d.key === splitEdit.day)) splitEdit.day = homePlan()?.suggestion?.dayKey ?? split.days[0].key;
  renderSplitEditor();
  if ($("splitEditSheet").hidden) openSheet("splitEdit");
}

function renderSplitEditor() {
  const split = splits.active;
  if (!split) return;
  const day = split.days.find((d) => d.key === splitEdit.day) || split.days[0];
  $("splitEditTitle").textContent = split.short;
  $("splitEditDays").style.gridTemplateColumns = `repeat(${split.days.length}, 1fr)`;
  $("splitEditDays").innerHTML = split.days.map((d) => `<button type="button" data-day="${d.key}" aria-pressed="${d.key === day.key}">${esc(d.name)}</button>`).join("");
  $("splitEditLayout").textContent = `${dayLayout(day)}. Tap an exercise to swap it for another of the same muscle.`;
  const n = day.slots.length;
  $("splitEditSlots").innerHTML = day.slots.map((x, i) => {
    const e = slotExercise(x);
    return `<li data-i="${i}">
      <button class="split-slot-main" type="button" data-act="swap" aria-label="Swap ${esc(x.name)}">${thumbHtml(e, { photo: photos?.map.get(e.id), media: media() })}
        <span><small>${esc(MUSCLES[x.muscle]?.label ?? "Other")}</small><b>${esc(titleCaseName(x.name))}</b></span></button>
      <div class="split-slot-tools">
        <div class="split-sets"><button type="button" data-act="sets-" aria-label="One set fewer">−</button><span>${x.sets} × ${x.reps}</span><button type="button" data-act="sets+" aria-label="One set more">+</button></div>
        <button class="og-round og-round-small" type="button" data-act="up" aria-label="Move up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="og-round og-round-small" type="button" data-act="down" aria-label="Move down" ${i === n - 1 ? "disabled" : ""}>↓</button>
        <button class="og-round og-round-small og-danger" type="button" data-act="remove" aria-label="Remove ${esc(x.name)}">×</button>
      </div></li>`;
  }).join("") || '<li class="empty-history">No exercises on this day. Add some.</li>';
  $("splitEditReset").hidden = !day.edited;
}
const titleCaseName = (t) => String(t).replace(/\b([a-z])/g, (m) => m.toUpperCase());

function editDaySlots(fn) {
  const split = splits.active;
  const day = split?.days.find((d) => d.key === splitEdit.day);
  if (!day) return;
  splits.setDay(split.id, day.key, fn(day.slots));
  renderSplitEditor();
  renderTrain();
}

$("splitEditDays").addEventListener("click", (e) => { const b = e.target.closest("[data-day]"); if (b) { splitEdit.day = b.dataset.day; renderSplitEditor(); } });
$("splitEditSlots").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  const li = e.target.closest("[data-i]");
  if (!b || !li) return;
  const i = Number(li.dataset.i);
  const act = b.dataset.act;
  if (act === "swap") {
    const x = splits.active.days.find((d) => d.key === splitEdit.day).slots[i];
    const m = MUSCLES[x.muscle];
    pickerSlot = { mode: "swap", i };
    $("pickerTitle").textContent = `Swap ${m?.label.toLowerCase() ?? ""} exercise`.replace("  ", " ");
    picker.reset({ chip: "all", targets: m?.targets ?? [], muscle: m?.label ?? "" });
    openSheet("picker");
    return;
  }
  if (act === "sets-") editDaySlots((s) => stepSlotSets(s, i, -1));
  if (act === "sets+") editDaySlots((s) => stepSlotSets(s, i, 1));
  if (act === "up") editDaySlots((s) => moveSlot(s, i, -1));
  if (act === "down") editDaySlots((s) => moveSlot(s, i, 1));
  if (act === "remove") inlineConfirm(b, "Remove this exercise from the day?", () => editDaySlots((s) => removeSlot(s, i)));
});
$("splitEditAdd").addEventListener("click", () => {
  const day = splits.active?.days.find((d) => d.key === splitEdit.day);
  pickerSlot = { mode: "add" };
  $("pickerTitle").textContent = `Add to ${day?.name ?? ""} day`;
  picker.reset({ chip: "all" });
  openSheet("picker");
});
$("splitEditReset").addEventListener("click", () => {
  const split = splits.active;
  inlineConfirm($("splitEditReset"), "Use the default exercises for this day again?", () => { splits.resetDay(split.id, splitEdit.day); renderSplitEditor(); renderTrain(); });
});
$("splitEditChange").addEventListener("click", () => openSplitChooser());

function pickFromSplit(e) {
  const slot = pickerSlot;
  if (!slot) return;
  const lean = { ...e, ds: e.ds };
  editDaySlots((s) => (slot.mode === "swap" ? replaceSlotExercise(s, slot.i, lean) : addSlot(s, lean)));
  closeSheet("picker");
}

// ---- UI events --------------------------------------------------------------
elements.connectButton.addEventListener("click", toggleConnection);
$("homeConnectButton").addEventListener("click", toggleConnection);
$("wkConnect").addEventListener("click", toggleConnection);
elements.calibrationCancelButton.addEventListener("click", () => void machine.stop());
elements.retryCalibrationButton.addEventListener("click", () => void machine.retryCalibration());
elements.continueSetButton.addEventListener("click", () => machine.continueSet());
elements.calibrateButton.addEventListener("click", () => void machine.startSet({ calibrateOnly: true }));
rawMachine.subscribe(() => render());
elements.labArmButton.addEventListener("click", () => void rawMachine.arm());
elements.labStartButton.addEventListener("click", () => void rawMachine.start());
elements.labStopButton.addEventListener("click", () => void rawMachine.stop());
elements.labDownloadButton.addEventListener("click", () => void rawMachine.startDownload());
elements.labEraseButton.addEventListener("click", () => {
  if (window.confirm("Erase the capture stored on the sensor? Download it first if you need it.")) void rawMachine.erase();
});
elements.labDiscardButton.addEventListener("click", () => {
  if (window.confirm("Discard the downloaded capture on this phone without saving?")) rawMachine.discard();
});
elements.labSaveButton.addEventListener("click", async () => {
  const record = await rawMachine.save({
    exercise: elements.labExercise.value,
    loadKg: elements.labLoad.value,
    knownRomCm: elements.labRom.value,
    notes: elements.labNotes.value,
    deviceName: ble.device?.name || ble.name,
  });
  if (record) {
    downloadRawCsv(record);
    await refreshRawList();
  }
});
elements.dismissErrorButton.addEventListener("click", () => machine.clearError());
elements.homeTab.addEventListener("click", () => showPage("home"));
elements.workoutTab.addEventListener("click", () => void startOrContinue());
elements.exercisesTab.addEventListener("click", () => showPage("exercises"));
elements.historyTab.addEventListener("click", () => showPage("history"));
elements.sensorTab.addEventListener("click", () => showPage("sensor"));
$("homeStartButton").addEventListener("click", () => {
  const day = $("homeStartButton").dataset.day;
  if (!workout.workout && day) void startSplitDay(day);
  else void startOrContinue();
});
$("todayOtherDays").addEventListener("click", (e) => { const b = e.target.closest("[data-day]"); if (b) void startSplitDay(b.dataset.day); });
$("homeEmptyWorkout").addEventListener("click", () => void startOrContinue());
$("homeSplitLink").addEventListener("click", () => (splits.active ? openSplitEditor() : openSplitChooser()));
$("homeHistoryLink").addEventListener("click", () => showPage("history"));
elements.sensorSettingsForm.addEventListener("submit", (event) => void saveSensorSettings(event));
elements.connPanelButton.addEventListener("click", () => ble.disconnect());
// Status pill: connects when no sensor is connected, otherwise opens the small panel with Disconnect.
elements.sensorStatus.addEventListener("click", () => {
  if (!ble.isConnected()) { if (!connectionPending) void connectSensor(); return; }
  const open = elements.connPanel.hidden;
  elements.connPanel.hidden = !open;
  elements.sensorStatus.setAttribute("aria-expanded", String(open));
});

// workout header
$("wkCollapse").addEventListener("click", () => showPage("home"));
$("wkAddExercise").addEventListener("click", () => openPicker());
$("wkMenuButton").addEventListener("click", () => {
  const menu = $("wkMenu");
  menu.hidden = !menu.hidden;
  $("wkMenuButton").setAttribute("aria-expanded", String(!menu.hidden));
});
$("wkDiscard").addEventListener("click", () => {
  $("wkMenu").hidden = true;
  const { done } = workoutProgress(workout.workout, workout.snapshot().boardSets);
  confirmOnBoard(done ? `Discard this workout and its ${done} saved ${done === 1 ? "set" : "sets"}?` : "Discard this workout?", async () => {
    await workout.discardWorkout();
    await refreshHistory();
    showPage("home");
  });
});
$("wkFinish").addEventListener("click", () => {
  const { done, total } = workoutProgress(workout.workout, workout.snapshot().boardSets);
  const left = total - done;
  confirmOnBoard(left ? `Finish now? ${left} planned ${left === 1 ? "set is" : "sets are"} not done and will be dropped.` : "Finish the workout?", async () => {
    await workout.finishWorkout();
    await refreshHistory();
    await refreshLibrary();
    showPage("history");
  });
});

// live set
elements.stopButton.addEventListener("click", () => void workout.stopSet());
$("cancelSetButton").addEventListener("click", () => {
  if (workout.phase === PHASES.SETUP && workout.arming) void workout.startSet(); // second press cancels the waiting set
  else workout.requestConfirm("cancel-set");
});
$("liveConfirmYes").addEventListener("click", () => void workout.answerConfirm(true));
$("liveConfirmNo").addEventListener("click", () => void workout.answerConfirm(false));

// review
$("reviewMountSelect").addEventListener("change", () => {
  if (!workout.setMount($("reviewMountSelect").value)) return;
  try { localStorage.setItem(TRAIN_SETTINGS_KEY, JSON.stringify(workout.settings)); } catch { /* ignore */ }
});
$("includeSetupToggle").addEventListener("change", () => workout.setIncludeSetup($("includeSetupToggle").checked));
const num = (id) => ($(id).value === "" ? null : Number($(id).value));
$("reviewWeightMinus").addEventListener("click", () => workout.stepWeight(-1));
$("reviewWeightPlus").addEventListener("click", () => workout.stepWeight(1));
$("reviewWeightInput").addEventListener("input", () => workout.setWeight(num("reviewWeightInput")));
$("repMinus").addEventListener("click", () => workout.stepCount(-1));
$("repPlus").addEventListener("click", () => workout.stepCount(1));
$("confirmRepsButton").addEventListener("click", () => { restAlert.prime(); void workout.confirmSet(); });
$("discardSetButton").addEventListener("click", () => workout.requestConfirm("discard-set"));
$("reviewConfirmYes").addEventListener("click", () => void workout.answerConfirm(true));
$("reviewConfirmNo").addEventListener("click", () => void workout.answerConfirm(false));

// rest dock
$("restMinus").addEventListener("click", () => workout.shortenRest());
$("restPlus").addEventListener("click", () => workout.extendRest());
$("restDone").addEventListener("click", () => void workout.endRest());

elements.exerciseMediaToggle.checked = mediaEnabled;
elements.exerciseMediaToggle.addEventListener("change", () => {
  mediaEnabled = setMediaEnabled(elements.exerciseMediaToggle.checked);
  void refreshLibrary();
});
elements.trainSettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const settings = workout.updateSettings({ restS: elements.restSetting.valueAsNumber, stepKg: elements.stepSetting.valueAsNumber });
  try { localStorage.setItem(TRAIN_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  elements.trainSettingsMessage.textContent = `Saved: rest ${settings.restS} s, step ${settings.stepKg} kg.`;
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { workout?.tick(); renderTrain(); } });

// developer tools (Lab, live signal, firmware calibration and thresholds, debug): hidden unless switched on under Sensor
function applyDevTools(enabled) {
  elements.devToolsToggle.checked = enabled;
  elements.devTools.hidden = !enabled;
  elements.signalSection.hidden = !enabled;
  elements.thresholdFields.hidden = !enabled;
  if (enabled) chart.schedule();
  if (!enabled && !elements.labPage.hidden) showPage("sensor");
}
elements.devToolsToggle.addEventListener("change", () => applyDevTools(setDevToolsEnabled(elements.devToolsToggle.checked)));
elements.openLabButton.addEventListener("click", () => { showPage("lab"); void refreshRawList(); });
elements.labBackButton.addEventListener("click", () => showPage("sensor"));
applyDevTools(isDevToolsEnabled());

// ---- periodic UI refresh ------------------------------------------------------
let lastClock = 0;
setInterval(() => {
  const now = Date.now();
  views.updateElapsed(now);
  views.updateCalibrationProgress(now);
  if (workout?.tick()) renderTrain();
  if (workout?.phase === PHASES.REST) board.renderRest(workout.snapshot());
  if (workout?.phase === PHASES.SETUP && workout.arming) board.renderLive(workout.snapshot(), ctx());
  if (station.phase === STATION.RECORDING || station.phase === STATION.ERROR) renderStation();
  if (now - lastClock >= 1000 && workout?.workout) { lastClock = now; board.renderClock(workout.workout); }
  renderDevice();
  views.renderDebug(tracker.snapshot(), machine.snapshot(), batteryMillivolts);
}, 250);
window.addEventListener("resize", () => chart.schedule());

// ---- startup ----------------------------------------------------------------
document.documentElement.dataset.channel = CHANNEL;
elements.appVersion.textContent = `v${APP_VERSION}`;
if (elements.devBadge) elements.devBadge.hidden = CHANNEL !== "dev";
loadSensorSettings();
showPage("home");

if (!window.isSecureContext) {
  elements.browserNotice.hidden = false;
  elements.browserNotice.textContent = "Open this app over HTTPS (not as a local file) for Bluetooth and install support.";
}
if (!bleSupported()) {
  elements.browserNotice.hidden = false;
  elements.browserNotice.textContent = "This browser has no Web Bluetooth. Use Chrome on Android or a computer; iPhone browsers do not support it.";
}

try {
  storage = await SessionStorage.open();
  try {
    const persistent = await requestPersistentStorage();
    elements.storageNote.textContent = persistent
      ? "Stored on this device and protected from automatic cleanup. Clearing site data still deletes it."
      : "Stored on this device. The browser may clear it, so download CSV backups of sets you want to keep.";
  } catch (error) {
    views.showError(`Could not check local storage retention: ${error.message}`);
  }
  workoutStorage = new IdbWorkoutStorage(storage.database);
} catch (error) {
  views.showError(`Local app storage could not be opened: ${error.message}. Sets will not be saved after you close the app.`);
}

function loadTrainSettings() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(TRAIN_SETTINGS_KEY) || "null"); } catch { /* ignore */ }
  return sanitizeSettings(raw);
}
const trainSettings = loadTrainSettings();
elements.restSetting.value = trainSettings.restS;
elements.stepSetting.value = trainSettings.stepKg;
workoutStorage ??= new MemoryWorkoutStorage();
workout = new WorkoutMachine({
  session: machine,
  storage: workoutStorage,
  settings: trainSettings,
  versions: { app: APP_VERSION, firmware: () => (ble.info ? describeInfo(ble.info) : "") },
  sensorName: sensorDisplayName,
  onRestDone: () => restAlert.fire(),
  log: (message) => console.debug(message),
});
photos = new PhotoService({ storage: workoutStorage });
try { // default machine images + credits (optional: pictograms are the fallback)
  const credits = await (await fetch("./assets/machines/credits.json")).json();
  seedList = applyImageCredits(SEED_EXERCISES, credits);
  renderCredits(credits);
} catch (error) {
  console.warn(`Machine image credits not loaded: ${error.message}`);
  elements.creditsList.innerHTML = "<li class=\"muted\">No images loaded.</li>";
}
try { // the exercise catalogue (optional: the seed machines work without it)
  const { meta, records } = await loadExerciseIndex();
  datasetRecords = records;
  datasetMeta = meta;
  const note = document.getElementById("datasetMeta");
  if (note) note.textContent = `${meta.count.toLocaleString("en")} exercises, catalogue commit ${meta.sha.slice(0, 7)}.`;
} catch (error) {
  console.warn(`Exercise index not loaded: ${error.message}`);
}
await photos.init().catch(() => {});
let lastWorkoutPhase = null;
workout.subscribe((snap) => {
  render();
  if (snap.phase !== lastWorkoutPhase) {
    if (snap.phase === PHASES.REST) { void refreshHistory(); void refreshLibrary(); }
    lastWorkoutPhase = snap.phase;
  }
});
try {
  if (await workout.pendingWorkout()) await workout.resume(); // an unfinished workout simply continues
  await refreshLibrary();
  await refreshHistory();
  if (storage) await refreshRawList();
} catch (error) {
  views.showError(`Could not load saved data: ${error.message}`);
}

render();
renderDevice();
chart.draw();

if ("serviceWorker" in navigator && window.isSecureContext) {
  // Offline caching is optional: a failure must never block the app with an error banner.
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    console.warn(`Offline app setup failed: ${error.message}`);
  });
}

// Dev channel only: handle for manual UI tests in the browser (fake sensor packets). Not in stable.
// ---- appearance (theme + accent, as in openGym; applied early by appearance.js) ----
const ACCENT_VARS = { lime: "--green", sky: "--blue", orange: "--orange", violet: "--purple", pink: "--pink", red: "--red", teal: "--teal", gold: "--yellow" };
function renderAppearance() {
  const A = window.LiftIQAppearance;
  if (!A) return;
  const cur = A.read();
  for (const b of document.querySelectorAll("[data-theme-choice]")) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === cur.theme));
  $("accentSwatches").innerHTML = A.ACCENTS.map((k) => `<button class="swatch" type="button" data-accent-choice="${k}" style="--sw: var(${ACCENT_VARS[k]})" aria-label="Accent ${k}" aria-pressed="${k === cur.accent}"></button>`).join("");
}
$("themeSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-theme-choice]"); if (b) { window.LiftIQAppearance?.set({ theme: b.dataset.themeChoice }); renderAppearance(); } });
$("accentSwatches").addEventListener("click", (e) => { const b = e.target.closest("[data-accent-choice]"); if (b) { window.LiftIQAppearance?.set({ accent: b.dataset.accentChoice }); renderAppearance(); } });
renderAppearance();

renderStation();
if (station.busy) render();

if (CHANNEL === "dev") window.__liftiq = { workout, machine, stillness, rawMachine, views, board, photos, tracker, station, stationUi, ble, simTransport };
