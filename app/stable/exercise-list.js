// The exercise browser: search, filter chips (sensor-ready / all, body part, type, equipment) and the paginated list.
// Used twice: the Exercises tab (mode "browse": a tap opens the details) and the Add exercise sheet (mode "pick": a tap
// adds the exercise to the workout). Layout after openGym's exercise library. Pure rendering; data comes from app.js.
import { resolveImage } from "./exercises.js";
import { icon } from "./icons.js";
import { datasetMediaHtml, wireDatasetMedia } from "./exercise-media.js";
import { SUPPORT, PAGE_SIZE, facets, filterExercises, paginate } from "./exercise-db.js";
import { formatWeight, hasWeight, repsText } from "./set-format.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const titleCase = (s) => String(s ?? "").replace(/\b([a-z])/g, (m) => m.toUpperCase());

/** "Sensor" badge for supported and experimental equipment (rep counting works or is being tried). */
export function sensorBadge(support) {
  if (support === SUPPORT.SUPPORTED) return '<span class="og-badge og-badge-sensor" title="Rep counting with the sensor">Sensor</span>';
  if (support === SUPPORT.EXPERIMENTAL) return '<span class="og-badge og-badge-exp" title="Rep counting is experimental on this kind of machine">Sensor β</span>';
  return "";
}

/** Thumbnail: own photo, packaged example photo, the open dataset picture (online, with attribution), else openGym's neutral
 * tile with its dumbbell icon (what openGym shows for an exercise without a picture). */
export const TILE = `<span class="ds-frame thumb-x">${icon("dumbbell")}</span>`;
export function thumbHtml(e, { photo, media }) {
  const img = resolveImage(e, photo);
  if (img) return `<span class="ds-frame"><img src="${esc(img.url)}" alt="" loading="lazy" decoding="async"></span>`;
  const ds = e.ds?.imageFile && datasetMediaHtml({ sha: media.sha, kind: "image", file: e.ds.imageFile, alt: "", enabled: media.enabled, size: "thumb", placeholder: icon("dumbbell") });
  return ds || TILE;
}

export class ExerciseBrowser {
  /**
   * mode "browse" | "pick". Callbacks: onOpen(exercise) (browse), onAdd(exercise) (pick), onCreate(name) (pick:
   * "Add <query> as your own machine"), onCount(total) (the number of exercises, for a heading).
   */
  constructor(root, { mode = "browse", chip = "all", onOpen = () => {}, onAdd = () => {}, onCreate = () => {}, onCount = () => {} } = {}) {
    Object.assign(this, { root, mode, onOpen, onAdd, onCreate, onCount });
    this.state = { query: "", chip, bodyPart: "", category: "", equipment: "", targets: [], muscle: "" };
    this.library = [];
    this.lastBy = {};
    this.photos = new Map();
    this.media = { enabled: true, sha: null };
    this.list = [];
    this.page = 0;
    root.innerHTML = `
      <label class="og-search"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <input type="search" autocomplete="off" maxlength="60" aria-label="Search exercises, muscles or equipment" placeholder="Search…">
        <span class="og-search-count" aria-hidden="true"></span>
        <button class="og-search-clear" type="button" aria-label="Clear search" hidden>×</button></label>
      <div class="og-chips" data-k="muscle" role="group" aria-label="Muscle" hidden></div>
      <div class="og-chips" data-k="chip" role="group" aria-label="Which exercises"></div>
      <div class="og-chips og-scroll" data-k="bodyPart" role="group" aria-label="Body part"></div>
      <div class="og-chips og-scroll" data-k="category" role="group" aria-label="Type"></div>
      <div class="og-chips og-scroll" data-k="equipment" role="group" aria-label="Equipment"></div>
      <button class="og-create" type="button" hidden></button>
      <ul class="og-ex-list" aria-label="Exercises"></ul>
      <div class="list-sentinel" aria-hidden="true"></div>
      <button class="og-btn og-btn-ghost og-more" type="button" hidden>Show more</button>`;
    this.input = root.querySelector("input");
    this.count = root.querySelector(".og-search-count");
    this.clear = root.querySelector(".og-search-clear");
    this.ul = root.querySelector(".og-ex-list");
    this.create = root.querySelector(".og-create");
    this.more = root.querySelector(".og-more");
    wireDatasetMedia(this.ul);
    let timer = 0;
    this.input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { this.state.query = this.input.value; this.refresh(); }, 120); });
    this.clear.addEventListener("click", () => { this.input.value = ""; this.state.query = ""; this.refresh(); this.input.focus(); });
    root.addEventListener("click", (ev) => {
      const chip = ev.target.closest("[data-v]");
      if (chip && root.contains(chip)) {
        const k = chip.parentElement.dataset.k;
        if (k === "muscle") { this.state.targets = []; this.state.muscle = ""; this.refresh(); return; }
        this.state[k] = chip.dataset.v;
        this.refresh();
        return;
      }
      if (ev.target.closest("a")) return; // attribution links
      const item = ev.target.closest("[data-id]");
      if (!item) return;
      const e = this.library.find((x) => x.id === item.dataset.id);
      if (!e) return;
      if (this.mode === "pick" && ev.target.closest(".og-ex-add")) this.onAdd(e);
      else if (this.mode === "pick") this.onAdd(e);
      else this.onOpen(e);
    });
    this.create.addEventListener("click", () => this.onCreate(this.create.dataset.name));
    this.more.addEventListener("click", () => this.loadMore());
    if (typeof IntersectionObserver === "function") {
      this.observer = new IntersectionObserver((entries) => { if (entries.some((x) => x.isIntersecting)) this.loadMore(); }, { rootMargin: "400px 0px" });
      this.observer.observe(root.querySelector(".list-sentinel"));
    }
  }

  setData({ library, lastBy, photos, media }) {
    if (library) this.library = library;
    if (lastBy) this.lastBy = lastBy;
    if (photos) this.photos = photos;
    if (media) this.media = { ...this.media, ...media };
    this.refresh();
  }

  /** Reset search and filters (the picker opens fresh each time). targets/muscle: a split slot's muscle group (removable). */
  reset({ chip, targets = [], muscle = "" } = {}) {
    this.state = { query: "", chip: chip ?? this.state.chip, bodyPart: "", category: "", equipment: "", targets: [...targets], muscle };
    this.input.value = "";
    this.refresh();
  }

  focus() { this.input.focus({ preventScroll: true }); }

  #chips() {
    const f = facets(this.library);
    const row = (k, items) => {
      const el = this.root.querySelector(`[data-k="${k}"]`);
      el.innerHTML = items.map(([v, label]) => `<button class="og-chip" type="button" data-v="${esc(v)}" aria-pressed="${this.state[k] === v}">${esc(label)}</button>`).join("");
    };
    const m = this.root.querySelector('[data-k="muscle"]');
    m.hidden = !this.state.targets.length;
    m.innerHTML = this.state.targets.length ? `<button class="og-chip" type="button" data-v="" aria-pressed="true" aria-label="Only ${esc(this.state.muscle)} exercises. Tap to show all">${esc(this.state.muscle)} ×</button>` : "";
    row("chip", [["sensor", "Sensor-ready"], ["all", "All"]]);
    row("bodyPart", [["", "All"], ...f.bodyParts.map((v) => [v, titleCase(v)])]);
    row("category", [["", "Any type"], ...f.categories.map((v) => [v, cap(v)])]);
    row("equipment", [["", "Any equipment"], ...f.equipment.map((v) => [v, titleCase(v)])]);
  }

  refresh() {
    this.#chips();
    const s = this.state;
    const chip = s.chip === "sensor" ? "sensor" : "all";
    this.list = filterExercises(this.library, { chip, bodyPart: s.bodyPart, category: s.category, equipment: s.equipment, targets: s.targets, query: s.query, lastBy: this.lastBy });
    this.input.placeholder = `Search ${this.library.length.toLocaleString("en")} exercises…`;
    const filtering = Boolean(s.query.trim() || s.bodyPart || s.category || s.equipment || s.targets.length || chip !== "all");
    this.count.textContent = filtering ? String(this.list.length) : "";
    this.clear.hidden = !s.query;
    const name = s.query.trim().replace(/\s+/g, " ").slice(0, 60);
    const known = this.library.some((e) => e.name.toLowerCase() === name.toLowerCase());
    this.create.hidden = !(this.mode === "pick" && name && !known);
    this.create.dataset.name = name;
    this.create.innerHTML = `<span class="og-create-icon" aria-hidden="true">+</span><span><b>Add “${esc(name)}” as your own machine</b><small>Rep counting is tried; check the count after each set.</small></span>`;
    this.onCount(this.library.length);
    this.page = 0;
    this.ul.replaceChildren();
    if (!this.list.length) {
      this.ul.innerHTML = `<li class="empty-history">No match. Try “All”, clear the filters${this.mode === "pick" ? ", or add it as your own machine" : ""}.</li>`;
      this.more.hidden = true;
      this.hasMore = false;
      return;
    }
    this.#appendPage();
  }

  #item(e) {
    const last = this.lastBy[e.id];
    const sub = last
      ? `Last: ${hasWeight(last.weightKg) ? `${formatWeight(last.weightKg)} kg × ` : ""}${repsText(last.repsConfirmed)}`
      : [titleCase(e.ds?.target || e.muscles?.[0] || ""), titleCase(e.ds?.equipment || e.machine || "")].filter(Boolean).join(" · ");
    const trail = this.mode === "pick"
      ? '<span class="og-ex-add" aria-hidden="true">+</span>'
      : '<span class="og-ex-chev" aria-hidden="true">›</span>';
    return `<li><div class="og-ex" data-id="${esc(e.id)}">${thumbHtml(e, { photo: this.photos.get(e.id), media: this.media })}
      <button class="og-ex-main" type="button" aria-label="${esc(`${this.mode === "pick" ? "Add" : "Open"} ${e.name}`)}"><b>${esc(titleCase(e.name))}</b>
        <small class="${last ? "last-line" : ""}">${esc(sub)} ${sensorBadge(e.support)}</small></button>${trail}</div></li>`;
  }

  #appendPage() {
    const { items, hasMore, nextPage } = paginate(this.list, this.page, PAGE_SIZE);
    this.ul.insertAdjacentHTML("beforeend", items.map((e) => this.#item(e)).join(""));
    this.page = nextPage;
    this.hasMore = hasMore;
    this.more.hidden = !hasMore || Boolean(this.observer);
  }

  loadMore() { if (this.hasMore && this.root.offsetParent !== null) this.#appendPage(); }
}
