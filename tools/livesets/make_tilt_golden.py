#!/usr/bin/env python
"""Copy the rotary-mount sets of a session into tests/fixtures/<name>/ and write golden.json from the Python prototype.

    python make_tilt_golden.py SESSION_DIR FIXTURE_DIR
"""
import csv
import json
import os
import shutil
import sys

import analyze_live_sets as A
import analyze_tilt_sets as T

NOTES = {
    "lat-pulldown/01_lourenco_set1.csv": "entered 8, found 9: a rep missed, or the pull from rest was counted",
    "lat-pulldown/02_miguel_set1.csv": "entered 10, found 9: probably the pull from rest was counted",
    "lat-pulldown/04_miguel_set2.csv": "entered 10, found 9: probably the pull from rest was counted",
    "lat-pulldown/06_miguel_set3.csv": "entered 8, found 7: probably the pull from rest was counted",
    "tbar-rows/06_miguel_set3.csv": "entered 8, found 9: a rep skipped or a partial rep not counted",
}


def main(src, dst):
    os.makedirs(dst, exist_ok=True)
    sets = []
    for r in csv.DictReader(open(os.path.join(src, "manifest.csv"))):
        if "cable" in r["exercise"].lower():
            continue
        name = r["file"].replace("/", "_")
        shutil.copy(os.path.join(src, r["file"]), os.path.join(dst, name))
        res = T.analyse(A.load(os.path.join(src, r["file"])))
        reps = res["reps"]
        sets.append({
            "file": name, "exercise": r["exercise"], "athlete": r["athlete"], "entered": int(r["reps_confirmed"]),
            "total_excursions": len(reps), "reps_excluding_from_rest": len(T.only(reps)),
            "note": NOTES.get(r["file"], ""),
            "prototype_reps": [{"t_s": round(p["t"], 2), "rom_deg": round(p["rom"], 1), "peak_speed_deg_s": round(p["wmax"], 1),
                                "from_rest": p["setup"]} for p in reps],
        })
    json.dump({"rule": "the pull from rest never counts", "source": "analyze_tilt_sets.py", "sets": sets},
              open(os.path.join(dst, "golden.json"), "w"), indent=1)
    print(len(sets), "sets")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
