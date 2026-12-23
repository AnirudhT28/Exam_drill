# Adaptive mastery build

Base `831a9ae` on Node 24.24.0. Installed dependencies. Starting typecheck passed. Starting tests passed in 38 files with 694 passed, 2 skipped and 0 failed.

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

## Marks and review

No feature measured or reviewed yet. No real-model work is included in this build.

## Run log

