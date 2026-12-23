# F7 findings

Dec 23, 2026. Every number is in [the results](f7-simulation.md), which `npm run simulate` writes with [the full record](f7-simulation.json), one line a student included. The rules are in [the protocol](f7-protocol.md), committed before the first run. No mark, student or app rule was changed after it, and nothing of the adaptive, fixed and random strategies. **The previous scheduler was corrected after the first results were seen**; its first results are withdrawn. See [what changed](f7-protocol.md#changes-after-the-freeze).

**Two marks fail: 1 and 2a. Marks 2b, 3a, 3b, 4 and 5 pass.**

| Mark | Lowest case | Needed | Result |
| --- | --- | --- | --- |
| 1. Identified within 6 blocks on the topic, perfect diagnosis | 111/200 (two weaknesses, guessing); 9 of 11 cases fail | 180 | **Fail** |
| 2a. Fewer blocks than the fixed set, perfect diagnosis | 171/200 (slip half the time); the other 10 cases have 199 or 200 | 180 | **Fail** |
| 2b. No more blocks than the fixed set, no weakness | 200/200, all equal at 36 | 200 | Pass |
| 3a. False declarations, nothing left to chance | 0/2400 in each of 12 cases | 0 | Pass |
| 3b. False declarations when guessing | at most 3/2400 (0.1%) in 6 cases | at most 5% | Pass |
| 4. Fewer blocks than the fixed set at 70% diagnosis | 171/200 (slip half the time); the other 6 cases have 200 | 150 | Pass |
| 5. Same seed, same report | identical bytes, by the command and by a test | identical | Pass |

## Why mark 1 fails

The app reaches some angles too late. With one certain weakness (method, setup or slip) 155/200 are identified in time, and all 45 failures are on three of the twelve angles, first served as the 7th block on their topic: `solve-time`, `best-within-limits` and `reverse-condition`. Every one of the 200 is identified on the first block on the weak angle.

Smallest case: a weakness on `best-within-limits`. It has three prerequisites in a line, and the selector waits for two right answers on each, so six blocks come first. The other two have only two prerequisites in a line, four blocks; they come 7th because the topic's remaining angle is given its two blocks first.

The fixed set identifies 200/200 of these students in time, because its first round meets every angle. On this measure it is better than adaptive. Starting the count at first contact would give adaptive 200/200, but that is not the mark.

## Why mark 2a fails

A student who slips half the time often shows nothing. 28/200 never missed the weak angle, were declared to have mastered it and finished in 36 blocks under both strategies. One more tied at 37. There were 29 ties and no case where adaptive was slower.

The same case shows something no mark covers: **40 of the 200 declarations on weak angles (20%) came while the student still slipped half the time.** That is 1.7% of all declarations. Three right answers do not detect a slip that happens half the time. Mark 3a leaves this case out because its answers are left to chance, and 3b because there is no guessing.

## What the passes do not show

- **The gain is not evidence that diagnosis works.** With every diagnosis wrong, adaptive still beats the fixed set for 200/200, at a median of 41 blocks; the perfect-diagnosis single-weakness cases have medians of 39 or 40. Most of the gain comes from going back to the missed angle alone, while the fixed set repeats all twelve.
- The fixed set is the one the design names. It never drops a mastered angle, so each extra round costs up to 12 blocks. One that dropped them would probably come closer. It was not run.
- The 5% mark is diluted: 11 of 12 angles can never be false. On weak angles alone the guessing rate is at most 1.0% (2/200).
- **The previous scheduler does about as well as the fixed set, not worse.** It completes 200/200 in every case. With no weakness it takes 36 blocks, like fixed and adaptive. With one its medians run from 64 to 93, within 2 blocks of fixed in every case. Student by student over all 4,000 runs it took fewer blocks than fixed in 1,691, the same in 864 and more in 1,445. Its retests go to the missed question type, and it knows nothing of angles, so it still serves mastered angles again (up to 50 blocks a student on average).
- Adaptive takes fewer blocks than the previous scheduler for 200/200 in 17 of the 19 cases with a weakness. In the two cases of slipping half the time it is 172, with 28 ties. With no weakness all 200 tie. No mark covers this comparison.
- The first report said the previous scheduler never finished. That was an error in the simulation, which left out the questions the app writes ahead, and not a fault of the app. It is now checked block by block against the app's own session. That check assumes the writer never fails and is done before the student answers; a slow or failing one may give another order. Which angle a question lands on is the simulation's rule, since the app has no angles in such a course.
- Stepping back is barely tested with perfect diagnosis: 0 `stepback` blocks without guessing, 13 and 10 in the two guessing cases that had any. The selector meets the missing skill before the angle that needs it, so the miss happens there. Those "prerequisite" results mostly measure ordinary recovery on an earlier skill.
- 200 students are far from 200 separate observations: 1 different student with no weakness, 36 for a single weakness, 53 for a prerequisite one. Method and setup give the same numbers because the students differ only in the name of the cause.
- The learning rule (half credit for the wrong purpose, cleared after 1 to 3) is assumed. Forgetting, help, skips, focus, blocks with several parts, failed or late questions, and late or missing diagnoses are not simulated. Blocks prepared ahead are simulated for the previous scheduler only; adaptive always chooses with the last answer known, which may favour it.
- The clock favours the fixed set: the two-day rule never costs it a block. Days to mastery are not reported.

## Decisions the design did not settle

- Marks are judged case by case, and one failing case fails the mark. Guessing cases count as perfect diagnosis.
- A missing skill counts as identified on whichever of its two angles is flagged first. Asking for the flag on the later angle would fail nearly always, as that angle is rarely missed.
- `check` alone fully answers a slip. The app moves to `setup` after two slips running, which earns half; this costs adaptive about one block.
- The fixed set's rounds, the session clock, the 480-block limit and the half-rate slip case were chosen before the first run, as the protocol gives them.

## For the lead

The selector and learner were not touched. Two questions are open: whether mark 1 should be met by giving first questions on dependent angles sooner, or stands as failed; and whether an angle with a history of slips, or none at all, needs more than three right answers.
