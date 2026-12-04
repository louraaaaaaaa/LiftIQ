# exercise-db (generated)

Generated from openGym's exercise catalogue, https://github.com/DuarteSantos8/openGym, folder `catalogue/exercises`, at the
commit in `meta.json`. Do not edit by hand.

- `exercises.min.json`: the list (id, name, category, body part, equipment, target and other muscles). 5,632 exercises.
- `details/<n>.json`: description and steps, 16 files by `id % 16`, loaded when an exercise is opened.
- `meta.json`: commit, count, licences.
- `LICENSE-exercises-dataset.txt`: the MIT licence of the ExerciseDB text.

**Licences.** Entries with `x: 1` (the 1,324 ExerciseDB exercises) keep text that is MIT (ExerciseDB v1 by AscendAPI via
hasaneyldrm/exercises-dataset, see `LICENSE-exercises-dataset.txt`). All other text (the newer exercises and every description)
was written for openGym and is AGPL-3.0, like LiftIQ. openGym's pictures and animations are licensed to openGym only and are
**not** used. For the ExerciseDB entries the app can link the open dataset's media at runtime (Settings switch, see
`docs/EXERCISE_DATA.md`); those files are never stored here.

Regenerate (no dependencies):

```
# 1. a checkout of openGym at the commit to pin
git -C <openGym> rev-parse HEAD
# 2. build (--media keeps the dataset media names of the ExerciseDB entries from the current list)
node tools/exercise-db/build-opengym-index.mjs <openGym>/catalogue/exercises <sha> app/dev/assets/exercise-db --media app/dev/assets/exercise-db/exercises.min.json --media-sha <meta.json mediaSha>
# 3. check
cd app && npm run test:all
```

If the seed mapping (`SEED_DATASET_MAP` in `app/dev/exercise-db.js`) references an id that no longer exists, the tests fail.
The previous generator for the dataset alone, `tools/exercise-db/build-index.mjs`, is kept for reference.
