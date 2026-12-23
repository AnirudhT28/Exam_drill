# Adaptive mastery build

Base `831a9ae` on Node 24.24.0. Installed dependencies. Starting typecheck passed. Starting tests passed in 38 files with 694 passed, 2 skipped and 0 failed. The starting web build passed with a chunk-size warning.

| Feature | State | Commits |
| --- | --- | --- |
| F1 Angle map | Not started | — |
| F2 Learner record | Not started | — |
| F3 Diagnosis | Not started | — |
| F4 Selection | Not started | — |
| F5 Progress | Not started | — |
| F6 Screens | Not started | — |
| F7 Simulation | Not started | — |
| F8 Budgeted check | Not started | — |

## Decisions

- Use a shared synthetic course with 6 types and 12 angles so the map, simulation and check command can use the same ground truth.
- Use the existing CLI for the angle command to keep the map operation local and explicit.
- Assign one target angle to all parts of newly generated blocks so each part has a defined target.

- Reset qualifying successes on a miss so old successes cannot immediately restore mastery.
- Count deep hints on the part where shown and pre-commit chat across the whole block because chat is shared.
- Treat two days as 48 elapsed hours from the first qualifying attempt to avoid calendar and time-zone ambiguity.
- Limit each optional explanation to 300 UTF-16 code units to keep it short and preserve accepted text exactly.
- Leave one intervening committed block where possible so a follow-up can run at the first allowed opportunity.
- Hide active recommendations and named mistakes during a live question to avoid giving the student a cue.
- Count at least two blocks from scratch and one for partial qualifying progress because multiple parts can share an angle.
- Check the six purposes other than first in F8 because the design specifies six blocks targeting mistakes.

## Marks and review

No feature measured or reviewed yet. No real-model work is included in this build.

## Run log

