#!/usr/bin/env node
// Builds the LiftIQ app's exercise index from openGym's exercise catalogue (text only).
// Source: https://github.com/DuarteSantos8/openGym, folder catalogue/exercises (one JSON file per exercise).
// Licences: entries with textSource "exercisedb" are MIT (ExerciseDB via hasaneyldrm/exercises-dataset);
// everything else is openGym's own text under AGPL-3.0 (LiftIQ is AGPL-3.0-or-later too).
// openGym's pictures and animations (catalogue/media) are licensed to openGym only: they are NEVER read or copied here.
// No dependencies. Usage:
//   node tools/exercise-db/build-opengym-index.mjs <openGym>/catalogue/exercises <commit-sha> [outDir] [--media <exercises.min.json> --media-sha <sha>]
// --media keeps the open dataset's media file names (m/im/gf) for the 1,324 ExerciseDB entries, so the optional runtime
// media links of the app keep working (see docs/EXERCISE_DATA.md); --media-sha is the pinned commit of hasaneyldrm/exercises-dataset
// those names belong to (meta.mediaSha, used for the media URLs).
// Writes exercises.min.json (list: names, tags, muscles), details/<bucket>.json (description and steps, loaded on demand)
// and meta.json to outDir (default app/dev/assets/exercise-db).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SOURCE_REPO = "https://github.com/DuarteSantos8/openGym";
export const SOURCE_PATH = "catalogue/exercises";
export const MEDIA_NOTICE = "© Gym visual — https://gymvisual.com/";
export const DETAIL_BUCKETS = 16;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The detail file an exercise id lives in (ids are four or more digits). */
export const bucketOf = (id) => String(Number.parseInt(id, 10) % DETAIL_BUCKETS);

const clean = (s) => String(s ?? "").replace(/в°/g, "°").replace(/\s+/g, " ").trim();

/**
 * Pure: catalogue entries -> { items, details }.
 * items (short keys): i id, n name, c category, b bodyPart, e equipment, t target, s secondaryMuscles, x 1 when the text is
 * from ExerciseDB (MIT), m/im/gf the open dataset's media names (ExerciseDB entries only, from `media`).
 * details: { [bucket]: { [id]: { d description, st steps } } }.
 * Variant stubs ({ id, variantOf } without a name: openGym's other-model media) are skipped.
 */
export function compactCatalogue(entries, media = new Map()) {
  const seen = new Set();
  const items = [];
  const details = {};
  for (const r of entries) {
    const id = String(r?.id ?? "").trim();
    if (!/^\d{4,}$/.test(id)) throw new Error(`bad id: ${id}`);
    if (seen.has(id)) throw new Error(`duplicate id: ${id}`);
    seen.add(id);
    if (!r.name) { if (r.variantOf) continue; throw new Error(`exercise ${id} has no name`); }
    const out = { i: id, n: clean(r.name), c: r.category || "", b: r.bodyPart || "", e: r.equipment || "", t: r.target || "", s: (r.secondaryMuscles ?? []).filter(Boolean) };
    if (r.textSource === "exercisedb") {
      out.x = 1;
      const m = media.get(id);
      if (m?.m) { out.m = m.m; if (m.im) out.im = m.im; if (m.gf) out.gf = m.gf; }
    }
    items.push(out);
    const b = bucketOf(id);
    (details[b] ||= {})[id] = { d: clean(r.description), st: (r.instructions ?? []).map(clean).filter(Boolean) };
  }
  items.sort((a, b) => a.i.localeCompare(b.i));
  return { items, details };
}

export const MEDIA_REPO = "https://github.com/hasaneyldrm/exercises-dataset";

export function buildIndex(entries, sha, { media, mediaSha = null, now = () => new Date().toISOString() } = {}) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new Error("sha must be a 40 character commit hash (pin the catalogue commit)");
  if (media?.size && !/^[0-9a-f]{40}$/.test(String(mediaSha))) throw new Error("--media needs --media-sha (the dataset commit the media names belong to)");
  const { items, details } = compactCatalogue(entries, media);
  const meta = {
    sha, count: items.length, generatedAt: now(), sourceUrl: SOURCE_REPO, sourcePath: SOURCE_PATH, detailBuckets: DETAIL_BUCKETS,
    textLicense: "ExerciseDB entries (x: 1) MIT, all other text AGPL-3.0 (openGym)", mediaNotice: MEDIA_NOTICE,
    mediaRepo: MEDIA_REPO, mediaSha: mediaSha || null,
  };
  return { items, details, meta };
}

function main(argv) {
  const args = argv.slice(2);
  const mediaAt = args.indexOf("--media");
  const mediaPath = mediaAt >= 0 ? args.splice(mediaAt, 2)[1] : null;
  const shaAt = args.indexOf("--media-sha");
  const mediaSha = shaAt >= 0 ? args.splice(shaAt, 2)[1] : null;
  const [dir, sha, outArg] = args;
  if (!dir || !sha) {
    console.error("usage: node tools/exercise-db/build-opengym-index.mjs <catalogue/exercises> <commit-sha> [outDir] [--media <exercises.min.json> --media-sha <sha>]");
    process.exit(2);
  }
  const outDir = path.resolve(outArg || path.join(ROOT, "app/dev/assets/exercise-db"));
  const entries = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const media = new Map();
  if (mediaPath) for (const r of JSON.parse(fs.readFileSync(mediaPath, "utf8"))) media.set(r.i, { m: r.m, im: r.im, gf: r.gf });
  const { items, details, meta } = buildIndex(entries, sha, { media, mediaSha });
  fs.mkdirSync(path.join(outDir, "details"), { recursive: true });
  const body = JSON.stringify(items);
  fs.writeFileSync(path.join(outDir, "exercises.min.json"), body);
  for (const [b, map] of Object.entries(details)) fs.writeFileSync(path.join(outDir, "details", `${b}.json`), JSON.stringify(map));
  fs.writeFileSync(path.join(outDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`${meta.count} exercises, list ${body.length} bytes, ${Object.keys(details).length} detail files -> ${outDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);
