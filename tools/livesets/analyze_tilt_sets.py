#!/usr/bin/env python
"""Analyse live-set CSVs where the sensor ROTATES with the moving part (lat pulldown arm, T-bar lever)
instead of travelling up and down a cable stack.

    python analyze_tilt_sets.py SESSION_DIR/<exercise> [...] --out-root DIR

Method: smooth the accelerometer (0.3 s), take the angle between the smoothed gravity direction and the
resting one (first second), find one excursion per rep. Peaks whose prominence is under half of the
75th percentile are warm-up movement. A first excursion that starts from the resting angle (not the working level) is flagged. Per rep: range of motion (deg), peak angular speed (deg/s), rise and fall time.
Limits: the angle is unsigned; it is only valid while the sensor is not accelerating hard.
"""
import argparse
import csv
import glob
import os
import statistics as st

import numpy as np
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from scipy.signal import find_peaks  # noqa: E402

import analyze_live_sets as A  # noqa: E402  (shared load() and plot style)

WIN_S = 0.3
MIN_PROM_DEG = 3.0
REFRACTORY_S = 1.2
SETUP_RATIO = 1.3


def trough_before(ang, p, hyst=3.0):
    """Angle of the trough the upswing to peak p started from (walk back until the angle rises hyst deg above the running minimum)."""
    lo = ang[p]
    j = p
    while j > 0:
        j -= 1
        lo = min(lo, ang[j])
        if ang[j] > lo + hyst:
            break
    return float(lo)


def analyse(d):
    t = d["t"]
    dt = float(np.median(np.diff(t)))
    acc = np.c_[d["ax"], d["ay"], d["az"]]
    k = max(3, int(WIN_S / dt))
    ker = np.ones(k) / k
    lp = np.c_[[np.convolve(np.pad(acc[:, i], (k // 2, k - 1 - k // 2), mode="edge"), ker, "valid") for i in range(3)]].T
    u = lp / np.linalg.norm(lp, axis=1)[:, None]
    u0 = np.median(u[: int(1 / dt)], axis=0)
    u0 /= np.linalg.norm(u0)
    ang = np.degrees(np.arccos(np.clip(u @ u0, -1, 1)))
    rate = np.abs(np.gradient(ang, dt))
    pk, pr = find_peaks(ang, prominence=MIN_PROM_DEG, distance=int(REFRACTORY_S / dt), width=0)
    prom = pr["prominences"]
    keep = [i for i, p in enumerate(prom) if p >= 0.6 * np.percentile(prom, 75)] if len(prom) else []
    reps = []
    for n, i in enumerate(keep):
        p, lb, rb = pk[i], pr["left_bases"][i], pr["right_bases"][i]
        w = (t >= t[p] - 1.5) & (t <= t[p] + 1.5)
        reps.append({"n": n + 1, "i": int(p), "t": float(t[p]), "rom": float(prom[i]), "peak": float(ang[p]),
                     "wmax": float(rate[w].max()), "rise_s": float(t[p] - t[lb]), "fall_s": float(t[rb] - t[p]),
                     "t0": float(t[lb]), "t1": float(t[rb]), "setup": False, "kind": "rep",
                     "from_deg": trough_before(ang, int(p)), "to_deg": float(ang[rb])})
    # Between reps the sensor returns to a working level (e.g. 20 deg). A first excursion that starts from the
    # resting level is probably the pull into position: it is marked, counted in "all" and left out of "without".
    if len(reps) >= 4:
        base = st.median(r["from_deg"] for r in reps[1:])
        if base > 4 and reps[0]["from_deg"] < 0.5 * base:
            reps[0]["setup"], reps[0]["kind"] = True, "from-rest"
    for k2, r in enumerate(reps):
        r["period_s"] = reps[k2 + 1]["t"] - r["t"] if k2 + 1 < len(reps) else None
    return {"ang": ang, "rate": rate, "reps": reps, "dt": dt}


def only(reps):
    return [r for r in reps if not r["setup"]]


def speed_loss(reps):
    rp = only(reps)
    if len(rp) < 4:
        return None
    a = st.mean(r["wmax"] for r in rp[:2])
    b = st.mean(r["wmax"] for r in rp[-2:])
    return 100.0 * (a - b) / a


def figs(d, r, label, out):
    t, reps = d["t"], r["reps"]
    fig, axs = plt.subplots(2, 1, figsize=(13, 7), sharex=True, gridspec_kw={"height_ratios": [3, 1.6]})
    ax = axs[0]
    ax.plot(t, r["ang"], color=A.BLUE, lw=1.2, label="tilt from resting orientation")
    for p in reps:
        c = A.AMBER if p["setup"] else A.LIME
        ax.plot(p["t"], p["peak"], "v", color=c, ms=8)
        ax.text(p["t"], p["peak"] + 2, str(p["n"]) + ("*" if p["setup"] else ""), color=c, ha="center", fontsize=9)
        ax.axvspan(p["t0"], p["t1"], color=c, alpha=0.10, lw=0)
    ax.set_ylabel("deg")
    ax.set_title(f"{label}   entered={d['entered']}   excursions={len(reps)}   without first pull={len(only(reps))}")
    ax = axs[1]
    ax.plot(t, r["rate"], color=A.RED, lw=0.9)
    ax.set_ylabel("angular speed deg/s")
    ax.set_xlabel("time  s     (* = first pull, starts from rest)")
    fig.tight_layout()
    fig.savefig(os.path.join(out, "01_overview.png"), dpi=110)
    plt.close(fig)

    n = [p["n"] for p in reps]
    col = [A.AMBER if p["setup"] else A.LIME for p in reps]
    fig, axs = plt.subplots(1, 4, figsize=(15, 3.6))
    axs[0].bar(n, [p["rom"] for p in reps], color=col)
    axs[0].set_title("range of motion  deg")
    axs[1].bar(n, [p["wmax"] for p in reps], color=col)
    axs[1].set_title("peak angular speed  deg/s")
    axs[2].bar(n, [p["rise_s"] for p in reps], color=A.BLUE)
    axs[2].set_title("rise time  s")
    axs[3].bar(n, [p["fall_s"] for p in reps], color=A.GREY)
    axs[3].set_title("fall time  s")
    for a_ in axs:
        a_.set_xlabel("excursion #  (amber = starts from rest)")
    sl = speed_loss(reps)
    fig.suptitle(f"{label}   angular-speed loss first two -> last two: " + (f"{sl:.0f}%" if sl is not None else "n/a"))
    fig.tight_layout()
    fig.savefig(os.path.join(out, "02_rep_metrics.png"), dpi=110)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(9, 4.5))
    cmap = plt.get_cmap("viridis")
    for k, p in enumerate(reps):
        m = (t >= p["t"] - 2.5) & (t <= p["t"] + 2.5)
        ax.plot(t[m] - p["t"], r["ang"][m], color=cmap(k / max(1, len(reps) - 1)), lw=1.5,
                ls="--" if p["setup"] else "-", label=f"{p['n']}" + ("*" if p["setup"] else ""))
    ax.set_xlabel("time around the peak  s")
    ax.set_ylabel("deg")
    ax.set_title(f"{label}  rep shapes overlaid (early = purple, late = yellow)")
    ax.legend(title="#", ncol=2, fontsize=8)
    fig.tight_layout()
    fig.savefig(os.path.join(out, "03_rep_overlay.png"), dpi=110)
    plt.close(fig)

    with open(os.path.join(out, "pulses.csv"), "w", newline="") as h:
        w = csv.writer(h)
        w.writerow(["excursion", "t_s", "kind", "range_deg", "peak_angular_speed_deg_s", "rise_s", "fall_s", "time_to_next_s"])
        for p in reps:
            w.writerow([p["n"], f"{p['t']:.2f}", p["kind"], f"{p['rom']:.0f}", f"{p['wmax']:.0f}",
                        f"{p['rise_s']:.2f}", f"{p['fall_s']:.2f}", "" if p["period_s"] is None else f"{p['period_s']:.2f}"])
    rp = only(reps)
    with open(os.path.join(out, "summary.md"), "w") as h:
        h.write(f"# Set {label}\n\n- entered rep count: **{d['entered']}**\n")
        h.write(f"- excursions: **{len(reps)}**; without the from-rest first pull: **{len(rp)}**\n")
        if rp:
            h.write(f"- mean range of motion: {st.mean(p['rom'] for p in rp):.0f} deg\n")
            h.write(f"- mean peak angular speed: {st.mean(p['wmax'] for p in rp):.0f} deg/s\n")
        if sl is not None:
            h.write(f"- angular-speed loss (first two -> last two): {sl:.0f}%\n")
        h.write("\nRotating mount: tilt angle, not linear velocity. Files: 01_overview, 02_rep_metrics, 03_rep_overlay, pulses.csv.\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+")
    ap.add_argument("--out-root", required=True)
    a = ap.parse_args()
    files = []
    for item in a.inputs:
        files += sorted(glob.glob(os.path.join(item, "*.csv"))) if os.path.isdir(item) else [item]
    res = []
    for path in files:
        d = A.load(path)
        label = os.path.splitext(os.path.basename(path))[0]
        out = os.path.join(a.out_root, label)
        os.makedirs(out, exist_ok=True)
        r = analyse(d)
        figs(d, r, label, out)
        res.append((label, d, r))
        print(f"{label}: entered={d['entered']} excursions={len(r['reps'])} no-setup={len(only(r['reps']))}")
    fig, axs = plt.subplots(1, 3, figsize=(14, 4.2))
    cmap = plt.get_cmap("tab10")
    for k, (label, d, r) in enumerate(res):
        rp = only(r["reps"])
        ls = "-" if "lourenco" in label else "--"
        axs[0].plot(range(1, len(rp) + 1), [p["rom"] for p in rp], "o" + ls, color=cmap(k), label=label)
        axs[1].plot(range(1, len(rp) + 1), [p["wmax"] for p in rp], "o" + ls, color=cmap(k), label=label)
        per = [p["period_s"] for p in rp if p["period_s"]]
        axs[2].plot(range(1, len(per) + 1), per, "o" + ls, color=cmap(k), label=label)
    for a_, tt in zip(axs, ["range of motion  deg", "peak angular speed  deg/s", "time to next rep  s"]):
        a_.set_title(tt)
        a_.set_xlabel("rep # (first pull excluded)")
    axs[0].legend(fontsize=7)
    fig.tight_layout()
    fig.savefig(os.path.join(a.out_root, "comparison_all_sets.png"), dpi=110)
    plt.close(fig)
    with open(os.path.join(a.out_root, "comparison_all_sets.md"), "w") as h:
        h.write("| set | entered | excursions | without setup | mean ROM deg | mean peak deg/s | speed loss % |\n|---|---|---|---|---|---|---|\n")
        for label, d, r in res:
            rp = only(r["reps"])
            sl = speed_loss(r["reps"])
            h.write(f"| {label} | {d['entered']} | {len(r['reps'])} | {len(rp)} | {st.mean(p['rom'] for p in rp):.0f} | "
                    f"{st.mean(p['wmax'] for p in rp):.0f} | {'' if sl is None else f'{sl:.0f}'} |\n")


if __name__ == "__main__":
    main()
