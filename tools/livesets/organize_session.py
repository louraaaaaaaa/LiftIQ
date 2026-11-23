#!/usr/bin/env python
"""Sort a day's per-set CSVs into <exercise>/<NN>_<athlete>_set<k>.csv by capture time.

    python organize_session.py SESSION_DIR --athletes lourenco miguel

Files are ordered by their `captured_at` header per exercise; athletes alternate in that order (the
app's set numbers restart when the exercise is picked again, so they cannot be used). Writes
manifest.csv (old name -> new name, reps entered, weight). Re-running is safe: moved files are skipped.
"""
import argparse
import csv
import os
import shutil


def header(path):
    h = {}
    with open(path, newline="", encoding="utf-8") as f:
        for line in f:
            if not line.startswith("#"):
                break
            k, _, v = line[1:].partition(":")
            h[k.strip()] = v.strip()
    return h


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("session_dir")
    ap.add_argument("--athletes", nargs="+", required=True)
    a = ap.parse_args()
    items = []
    for name in sorted(os.listdir(a.session_dir)):
        p = os.path.join(a.session_dir, name)
        if name.endswith(".csv") and os.path.isfile(p):
            h = header(p)
            items.append((h.get("exercise", "unknown"), h.get("captured_at", ""), name, h))
    rows, count = [], {}
    for ex, cap, name, h in sorted(items):
        slug = ex.lower().replace(" ", "-")
        n = count.get(slug, 0)
        count[slug] = n + 1
        who = a.athletes[n % len(a.athletes)]
        k = n // len(a.athletes) + 1
        new = os.path.join(slug, f"{n + 1:02d}_{who}_set{k}.csv")
        os.makedirs(os.path.join(a.session_dir, slug), exist_ok=True)
        shutil.move(os.path.join(a.session_dir, name), os.path.join(a.session_dir, new))
        rows.append([new.replace(os.sep, "/"), name, ex, who, k, cap, h.get("reps_confirmed", ""), h.get("weight_kg", ""), h.get("sensor_name", "")])
    if rows:
        with open(os.path.join(a.session_dir, "manifest.csv"), "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["file", "original_name", "exercise", "athlete", "athlete_set", "captured_at", "reps_confirmed", "weight_kg_in_file", "sensor"])
            w.writerows(rows)
    print(f"moved {len(rows)} files")


if __name__ == "__main__":
    main()
