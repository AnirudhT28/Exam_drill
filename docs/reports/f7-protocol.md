# F7 measurement protocol

Written and committed on Dec 23, 2026, before the simulation existed and before any outcome was seen. The numbers are in `server/src/sim/protocol.ts`; this page says what they mean. The pass marks are those of the design.

## The student

In one sentence: a simulated student answers right on every angle except the ones a planted weakness covers, answers those wrong until enough practice after the first miss has cleared it, and never forgets.

- Course: the hand-written fixture, 12 angles in 6 types in 3 topics. Exam shares are counts of its reference questions. Every block has one part, on one angle, is always produced, and is answered without help.
- A weakness has one angle, drawn evenly from all 12, and a cause. A `prerequisite` weakness has an angle drawn from the 9 that require another; the required angle is the missing skill, and the student can do neither. A miss on the missing skill itself has the cause `method` or `setup`, evenly drawn. Two weaknesses never share an angle; each has a cause drawn evenly from the four.
- A `slip` weakness gives a wrong answer at a stated rate: always in one case, half the time in another. A student who still slips counts as unable to do the angle, even when an answer comes out right.
- Practice needed is 1, 2 or 3, drawn evenly. Nothing counts before the first miss, and the missed block itself counts nothing. After it, each block on an angle of the weakness counts 1 with the purpose that answers its cause and 0.5 with any other purpose, whether answered right or not, and it counts after the answer. Purposes: `recognise` for method, `setup` for setup, `check` for slip. For a missing skill, a block on that skill counts 1 as a `stepback` or with the purpose that answers its own cause; a block on the angle that needs it counts 0.5.
- The rules send a student who slips twice running to `setup`. That counts 0.5 here, because the planted cause is still a slip. This is against the adaptive selector.
- Guessing: every part is taken to be a choice part, the worst case, and an answer the student cannot give is right with a chance of 20%.
- Diagnosis is immediate. At the stated accuracy it gives the true cause; otherwise one of the other causes of `method`, `setup`, `slip`, `misread` and, where the angle requires another, `prerequisite`, evenly drawn. `unknown` is not used as a wrong cause.

## The strategies

All four get the same students. Every random draw is a function of the seed, the student, the angle and how many times that angle has been answered, so the nth answer on an angle meets the same luck and the same diagnosis draw whatever chose it. The mastery rule is `foldAngle` for all.

1. Adaptive: `selectNext` with the student's whole history, no focus, no skips.
2. Fixed: the 12 angles in the fixture's order, which puts prerequisites first, over and over, purpose `first`. It never leaves out a mastered angle.
3. Random: one of the 12 angles, evenly, purpose `first`.
4. Previous scheduler: the app's own `chooseTopic`, `chooseType`, `chooseAngle`, `difficultyFor`, `applyEvidence`, `needsRetest` and `RETEST_GAP`, put together as `session.ts` does for a course with no map. A due retest goes first, the earliest miss first. Levels start at 2. Purpose `variation` for a retest, `first` otherwise. Difficulty does not affect the student. *Corrected after the freeze (see the end): two questions are written ahead, as in the app. The frozen text said "Unlike the app it prepares nothing ahead, so it always acts on up-to-date levels."*

## The clock

The same for all: a block takes 15 minutes, a session lasts 6 hours, and sessions start every 48 hours. That holds two rounds of the fixed set, so its third round comes exactly 48 hours after its first and any three right rounds running are enough for mastery. This was chosen so that the two-day rule costs the fixed set no blocks. When the adaptive selector says to wait, the clock moves to the time it gives, or to the next session if that is past the end. Waiting costs time, not blocks.

A run ends when all 12 angles are mastered at once by the learner rules, or after 480 blocks, which is not completed.

## What is counted

Each case has 200 students and every student is in every denominator.

- **Identified.** The first miss on an angle of the weakness whose diagnosis is its true cause. For a missing skill that is either angle: on the missing skill its own cause, on the other `prerequisite`. The count is of all blocks on that topic from the start of the run, including those before the weak angle was first met. Blocks since first contact are reported beside it and do not decide the mark. With two weaknesses both must be identified in time. Never identified is a failure. The other strategies are given the same diagnosis, only so that this can be measured.
- **Blocks to mastery.** Compared student by student. Adaptive is faster when it completes in strictly fewer blocks, or completes and the other does not. If neither completes it is not faster. Medians and 90th percentiles are nearest rank over all 200, with a run not completed above every number.
- **False declarations.** Every change of an angle to `mastered`, at any time, including one mastered again. It is false when the student could not do the angle at the moment of answering. The mark's denominator is all declarations; the same count over declarations on the weak angles alone is reported too, as the other angles can never be false.
- **Blocks on known angles.** Blocks on angles outside every weakness, and how many of them are beyond the 3 per angle that mastery takes.

## The marks

A mark passes only if every case it covers passes. Counts are of 200.

1. Identified within 6 blocks on the topic for at least 180, adaptive. Covers every case with a weakness and perfect diagnosis, guessing included.
2. a. Faster than the fixed set for at least 180, in the same cases. b. No more blocks than the fixed set for all 200 with no weakness.
3. a. No false declaration, adaptive, in every case where no answer is left to chance (guess 0, slip rate 1), whatever the diagnosis. b. At most 5% of all declarations false, adaptive, in every guessing case.
4. Faster than the fixed set for at least 150 in every case at 70% accuracy.
5. Two runs with the same seed give identical bytes.

The two cases that are not at 100% or 70%, or that go beyond the design ("always misdiagnosed", and two weaknesses at 70% with guessing), are covered by marks 3 and 4 where the wording above includes them.

## Known before running

- With no weakness every student is the same, so 200 students are one observation for all but the random picker. With one deterministic weakness there are at most 36 different students. The counts are not evidence from 200 independent people.
- In the fixture's longest chain the last angle has three prerequisites, and the selector asks for two right answers on each first. It cannot meet that angle before the 7th block on the topic, so mark 1 fails for students whose weakness is there.
- The previous rules give a topic at level 4 or above a score of zero, and ties go to the lowest id. Once all topics are there, the third may never be served again. Runs that end this way are reported as not completed. *This held only for the version with nothing written ahead. It does not happen in the corrected one, nor in the app's own session in the comparison below.*

## Changes after the freeze

- Before the first full run, one unit test of the previous scheduler was corrected. It expected the two blocks after a miss in topic 1 to be on two other topics. Topics 1 and 2 have equal shares and levels, so the app's rule alternates them and the retest comes as the fourth block after the miss. The scheduler, the students, the cases and the marks did not change.
- After the simulation was written and before its report was committed, `fa8d51d` changed how the previous scheduler counts the uses of a type and an angle: running totals in place of a search through the history. It was for speed only. The version before it (`21883bd`) gives the first report byte for byte.
- **After the first results were seen, the previous scheduler was corrected, because it was not the app's.** Review found that the real session gave a student who is always right topics 1, 2, 3 in turn for all 90 blocks compared, while the simulated one dropped topic 3 after block 12. The first report's "0 of 200 completed" in every case came from that error and is withdrawn. What was missing, now as in `session.ts`:
  - `BUFFER` (2) questions are written ahead. Each is chosen while an earlier one is being answered, by the levels of that moment, and keeps its difficulty.
  - A new question is on neither the topic being answered nor the topic of the newest question. This is what keeps three topics in turn, even when all of them score zero.
  - A question for a waiting retest is written before any other, also beyond the buffer, unless one of its type is ready. A due retest takes the oldest ready question of its type, which may have been written before the miss.
  - Uses of a type and an angle count questions written, not questions answered.
- What was not changed: `protocol.ts`, the students, seeds, clock, denominators and marks, the app, and the adaptive, fixed and random strategies. Against the first report, all 48 marks, the 60 case summaries of those three strategies, their 40 pairings and all 4,000 student rows are identical but for the previous scheduler's column.

## How the previous scheduler is checked

`server/test/simPrevious.test.ts` runs the app's own `makeSession` on the fixture course with no angle map and a fake writer, and asks that topic, type, difficulty and retest agree on every block. It covers all right (90 blocks), one miss at each of the first 12 blocks, missed retests with several types waiting, all wrong, one type never right, and misses at random at four rates. The app has no angles in such a course, so which angle a question is on is the simulation's own rule: the type's angle used least.

The comparison assumes that the writer never fails and finishes before the student answers.
