# Gym session 2026-11-23 (Lourenco and Miguel, alternating sets)

Sensor LiftIQ-C846, app 1.1.0 (stable). Sets alternate Lourenco / Miguel in capture order; the app's set numbers restarted
whenever the exercise was picked again, so the files were re-numbered by capture time (see `manifest.csv`, which keeps the
original file names). The pull from rest at the start of a set never counts as a rep (owner rule, 2026-11-23).
Weights were not entered (the seated-row files carry a leftover 50 kg for both people).

Folders: `<exercise>/NN_<athlete>_set<k>.csv` (raw sets), `analysis/<exercise>/<set>/` (overview, rep metrics, rep overlay, counts,
pulses.csv, summary.md) and `analysis/<exercise>/comparison_all_sets.{png,md}`.

| exercise | athlete | set | entered | all excursions/pulses | counted (rule) | mean peak speed | speed loss % | method |
|---|---|---|---|---|---|---|---|---|
| Lat pulldown | lourenco | 1 | 8 | 10 | 9 | 94 deg/s | 40 | tilt |
| Lat pulldown | miguel | 1 | 10 | 10 | 9 | 60 deg/s | 15 | tilt |
| Lat pulldown | lourenco | 2 | 8 | 9 | 8 | 49 deg/s | 41 | tilt |
| Lat pulldown | miguel | 2 | 10 | 10 | 9 | 49 deg/s | 45 | tilt |
| Lat pulldown | lourenco | 3 | 6 | 7 | 6 | 46 deg/s | 32 | tilt |
| Lat pulldown | miguel | 3 | 8 | 8 | 7 | 43 deg/s | 41 | tilt |
| Lat pulldown | lourenco | 4 | 9 | 10 | 9 | 59 deg/s | 58 | tilt |
| Lat pulldown | miguel | 4 | 7 | 8 | 7 | 41 deg/s | 43 | tilt |
| Seated cable row | lourenco | 1 | 9 | 10 | 9 | 0.73 m/s | 20 | pulse |
| Seated cable row | miguel | 1 | 9 | 9 | 8 | 0.49 m/s | 3 | pulse |
| Seated cable row | lourenco | 2 | 8 | 9 | 8 | 0.71 m/s | 42 | pulse |
| Seated cable row | miguel | 2 | 7 | 8 | 7 | 0.61 m/s | -4 | pulse |
| Seated cable row | lourenco | 3 | 6 | 7 | 6 | 0.60 m/s | 25 | pulse |
| Seated cable row | miguel | 3 | 8 | 9 | 8 | 0.67 m/s | 23 | pulse |
| Tbar Rows | lourenco | 1 | 8 | 8 | 8 | 42 deg/s | 55 | tilt |
| Tbar Rows | miguel | 1 | 10 | 10 | 10 | 65 deg/s | 50 | tilt |
| Tbar Rows | lourenco | 2 | 9 | 9 | 9 | 34 deg/s | 39 | tilt |
| Tbar Rows | miguel | 2 | 8 | 9 | 8 | 44 deg/s | 61 | tilt |
| Tbar Rows | lourenco | 3 | 8 | 8 | 8 | 30 deg/s | 49 | tilt |
| Tbar Rows | miguel | 3 | 8 | 9 | 9 | 46 deg/s | 55 | tilt |
