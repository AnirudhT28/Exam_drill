# Adaptive mastery build

Base `831a9ae` on Node 24.24.0. Installed dependencies. Starting typecheck passed. Starting tests passed in 38 files with 694 passed, 2 skipped and 0 failed. The starting web build passed with a chunk-size warning.

| Feature | State | Commits |
| --- | --- | --- |
| F1 Angle map | Done | `831a9ae..00e5813` |
| F2 Learner record | Done | `c984bd6..7ad47f8` |
| F3 Diagnosis | Done | `9b03781..2e9ec36` |
| F4 Selection | Done | `e1f1714..ebb02c3` |
| F5 Progress | Done | `96a120f..9d3cece` |
| F6 Screens | Done | `546ea31..3cd3339` |
| F7 Simulation | Parked | `81e7c8c..e38faaa` |
| F8 Budgeted check | Done | `61adf0e..2e7f96f` |

## Decisions

- Use a shared synthetic course with 6 types and 12 angles so the map, simulation and check command can use the same ground truth.
- Use the existing CLI for the angle command to keep the map operation local and explicit.
- Assign one target angle to all parts of newly generated blocks so each part has a defined target.
- Fixture angle keys are readable strings so the ground truth stays independent of database ids. Topic shares of 5/14, 5/14 and 4/14 allow ranking tests.
- Reset qualifying successes on a miss so old successes cannot immediately restore mastery.
- Count deep hints on the part where shown and pre-commit chat across the whole block because chat is shared.
- Treat two days as 48 elapsed hours from the first qualifying attempt to avoid calendar and time-zone ambiguity.
- Limit each optional explanation to 300 UTF-16 code units to keep it short and preserve accepted text exactly.
- Leave one intervening committed block where possible so a follow-up can run at the first allowed opportunity.
- Hide active recommendations and named mistakes during a live question to avoid giving the student a cue.
- Count at least two blocks from scratch and one for partial qualifying progress because multiple parts can share an angle.
- Check the six purposes other than first in F8 because the design specifies six blocks targeting mistakes.

- Whole-type fallback angles use stored ids to keep historical links stable. Keep questions on retired angles out of active mastery so a remap cannot confer unearned credit.
- Reuse an angle only when its name and description agree, to avoid transferring records on the strength of a name alone.
- Resolve cross-type prerequisites through reference parts after all replies so map order never dictates teaching order.
- Use text descriptions of figures in the map request to limit input size. The synthetic course has no figures, so this path is unmeasured.
- Reserve an estimated $0.15 per map request. Actual pricing and real-model quality are unmeasured.

- Recompute evidence from committed results to keep reports and later self-marks consistent. Long-history performance is unmeasured.
- Count two unassisted correct parts on first contact even within one block. A helped first contact rules out the shortcut.
- Exclude pending self-marks and ungraded attempts. A blank or unreadable graded answer is a miss, consistent with retests.
- Omit excluded types from mastery totals. An active unmapped type counts as one angle even when it lacks usable references.

- Put counts inside the level cell to preserve room for topic names. An initial map failure now shows a message on all courses, including legacy courses. A failed refresh retains the last counts.

- Store the first submission before asking and never retry a paid diagnosis. A restart during the request leaves a failed result with unknown cause.
- When every wrong part lacks a typed line and a named choice mistake, use unknown without spending anything.
- Use direct prerequisite links for diagnosis. Keep an unlinked prerequisite cause if the missing skill has no link.
- Group near-identical wording conservatively to keep different signs, numbers and negations separate. Keep confidence on each counted diagnosis.
- Reserve $0.04 for diagnosis with 4,000 output tokens maximum. Real cost and figure-based diagnosis are unmeasured.

- Wait for self-marks and require explicit submission to avoid freezing empty lines by accident. Next stays available. F6 keeps unsent explanations in memory across navigation. A reload loses them.
- On a lost response allow the page to rejoin the original request. A later self-mark in another tab can supply a line but cannot trigger a second paid diagnosis.

- Require equal normalized descriptions for recurring mistakes. This protects differences in formulas and qualifiers but can undercount equivalent notation and paraphrases. The article “a” can still be confused with a variable.

- One later unaided success with no new miss on that angle settles a follow-up. A helped success leaves it owed.
- For multiple causes, prefer a usable prerequisite, method, setup, misread, slip, then unknown. Retain low-confidence causes to respect the diagnosis.
- Ask for a new prerequisite success even if previously mastered. If unavailable or outside focus, offer a variation on the original.
- An explicit type request overrides automatic waits, focus and prerequisites to preserve manual choice.
- Hold an angle after two qualifying successes until its recheck. For unlocking dependent angles only, two unaided successes since a miss establish readiness equivalent to the first-contact shortcut. This avoids a forced two-day wait after early help or a miss while retaining F2’s stricter flag and mastery criteria. Decided before F7.

- Use question counts per type for exam share. Recompute the reason at serve time to reflect the latest history.
- Prepare up to two blocks ahead assuming correct answers. Under the ceiling constraint use the highest-ranked ready match available. Stop after three consecutive failed angles.
- Allow choice for recognising a method and choice or expression for setup even on value-only types so the question can ask only for the relevant decision. Rechecks use exam difficulty.
- Count two consecutive missed parts with slip causes in one block as two slips. Hold follow-ups with diagnosis pending and prefer other eligible work.

- Waiting and mastered screens let the student choose when to resume so a focus change does not interrupt them. The next due time rounds up to the minute.

- Show whole-course progress and a focus-specific recommendation between questions. While answering, hide the recommendation, named mistakes and frequencies. History can still suggest likely follow-ups.
- Keep recurring mistakes from retired or excluded angles in history with no active row link, so old feedback is not lost.

## Marks and review

### F1

Lead checks at `cab7afc` passed typecheck and web build (existing chunk warning), with 768 passed, 2 skipped, 0 failed in 41 files. Review confirmed all five marks with 0 Critical, 5 Important and 2 Minor findings.

| Fake map measurement | Result |
| --- | --- |
| Exactly one type | Pass, 12/12 angles across 6 types |
| Course-local acyclic graph | Pass, 9 links, 0 cycles, 0 cross-course links |
| Reference part coverage | Pass, 30/30 correct assignments in 14 questions |
| Requests | Pass, 6 on first run, 0 on unchanged rerun and after reopening |
| Invalid input | Pass, 24 malformed or cyclic cases plus non-JSON and truncated replies, 0 partial maps stored |

All seven findings closed. Lead checks at `00e5813` passed typecheck, 795 tests in 42 files (2 skipped, 0 failed) and web build with the existing chunk warning.

- `5ac7b64` addresses 1, 2 and 6. Failed targets yield to viable siblings, material follows part assignments, matching references come first and unusable papers are filtered out.
- `f349e2e` addresses 3. Ids cannot be reused. All 12 stale prepared blocks were dropped in the reversed rebuild case.
- `00e5813` addresses 4, 5 and 7. The reversed fixture has all 9 links. A $1.50 ceiling sends 0 requests. The report names retired angles and counts their questions.
- Limits remain. Session failures can be retried after restart. A prepared set can retry a previously dropped angle. Repeated figures retire across the type. The up-front spend estimate can reject a rebuild that would have fit.

| No. | Severity | Reproduction or risk |
| --- | --- | --- |
| 1 | Important | A failing angle prevented viable siblings in 3 fresh sessions. |
| 2 | Important | Selection could require a figure after all usable figures were exhausted, or omit the matching reference. |
| 3 | Important | Replacing and rebuilding a map reused ids and misassigned 12/12 in-flight questions. |
| 4 | Important | Reversing fixture topic order broke all 3 cross-type links. |
| 5 | Important | With a $1.50 ceiling, 3 paid requests costing $0.36 in the fake run were discarded before the map could finish. |
| 6 | Minor | Excluding one paper left 13/30 part assignments pointing off the active map. |
| 7 | Minor | Reworded descriptions could retire angles without a warning. |

### F2

Lead checks at `7ad47f8` passed typecheck, 836 tests in 45 files (2 skipped, 0 failed) and web build with the usual chunk warning. Review confirmed the marks with 0 Critical, 0 Important and 5 Minor findings. The 10 new component tests cover counts, legacy display, refresh and loading states. No browser checks. Phone layout and long-history performance are unverified. F6 later tested overlapping responses.

| Measurement | Server result |
| --- | --- |
| Time and blocks | 3 unaided successes on 2 blocks at 48 hours confer mastery. At 48 hours minus 1 ms or on 1 block they do not. |
| Help | 4 helped attempts over 150 hours, 0 qualifying. Rungs 3–4 help one part, 1–2 do not. A chat reply before commit helps all parts. |
| Miss after mastery | 1 miss makes the angle shaky. Recovery requires 3 new qualifying successes over 48 hours. |
| Persistence | Identical evidence and records across restart. Both version 6 and 7 histories upgrade. |
| Reports | Removing 1 miss restores mastery, removing 1 required success removes mastery. |

F2 review, all Minor

1. Accepted limit. Chat on another committed block might help with the current question. Count chat on the block being answered because unrelated review should not remove credit.
2. F4 now avoids automatic selection of ready blocks whose old angle has retired. Manual review of old blocks retains their original assignments.
3. F4 tested evidence across different part angles.
4. F4 tested a non-default purpose carried into evidence.
5. F6 now guards against a stale map read overwriting a later one.

### F3

Lead checks at `fc29dac` passed typecheck, 918 tests across 47 files (2 skipped, 0 failed) and web build with a chunk-size warning. The reviewer found 0 Critical, 1 Important and 2 Minor issues. The 35 new page tests cover all six causes, wait, decline, late replies, self-marking and reopening. No browser checks.

| Measurement | Server result |
| --- | --- |
| Gate | 2 routes reject served and skipped blocks with 409, 0 requests and 0 rows. Request builder rejects 3 noncommitted states and missing marks. |
| Failure | 15 failure cases retain the commit and store unknown, including 12 malformed replies. |
| Student text | 1 adversarial line including forged tags, whitespace, NUL and a lone surrogate round-trips exactly. 0 changes to grades, evidence or levels. |
| Recurrence | 2 matching missed parts submitted twice each count as 2. Reporting 1 leaves 1. Reopening adds 0. |

F3 review

- Important, recurrence mark failed on all 5 counterexamples. Four pairs of distinct formulas or inequalities merged into 1 group of 2 each. Three circle descriptions yielded 1 or 2 groups depending on order. Closed by `2e9ec36`. All 5 cases now separate. All 6 circle permutations give three singletons. All 120 five-item permutations give counts of 1, 2 and 2. Lead checks passed typecheck, 951 tests (2 skipped, 0 failed) and web build with the chunk warning.
- Both Minor issues closed in F6. Navigation preserves unsent drafts and the live region omits raw TeX.

### F4

Selector tests at `8da6e7e` cover 7/7 table rows, two successive slips, stepback with return through a chain and skipped follow-up debt. Six of six seeded fixture walks reached mastery after switching to all correct answers. These are unit checks only. Server integration at `f42bbf3` covers live stepback and return, a skip followed by a fresh block on the owed target, writer isolation across 2 courses and 0 reason leaks across 14 pre-commit calls plus failures. There is only 1 student, so cross-student isolation cannot be measured. F2 Minor 2–4 now have regression tests. Lead checks at `193f0ca` passed typecheck, 1,085 tests across 50 files (2 skipped, 0 failed) and web build with the chunk warning. A component test supplied 3 private fields and displayed 0 of them before commit. Review found 0 Critical, 1 Important and 6 Minor findings.

F4 review, all seven findings closed. Lead checks at `ebb02c3` passed typecheck, 1,108 tests in 50 files (2 skipped, 0 failed) and web build with the chunk warning.

- Important 1. After 9 blocks the selector waited 48 hours with 9 of 12 angles unseen. The fixture took 194 hours after early misses versus 50 hours without misses.
- Minor 2–3. Unavailable work could be reported as waiting. Lower-id prepared blocks could reorder assumed successes.
- Minor 4–7. Missing regression coverage for allowed choice parts, passing over a topic, exam-level rechecks and refilling after declining a cause.

Fixes in `3cdfbcb` and `ebb02c3` let both early-miss and early-help histories see 12/12 angles before first waiting at block 36. The selector now distinguishes unavailable work from a recheck wait, and planning keeps the assumed order. Tests cover all four gaps, including rechecks at levels 0 and 5. The generic failure screen for unavailable work omits other pending recheck times.

### F5

Lead checks at `ff21f0d` passed typecheck, 1,178 tests across 52 files (2 skipped, 0 failed) and web build with a chunk warning. Review found 1 Critical, 1 Important and 3 Minor issues.

- 10 scripted blocks produced 1/12 mastered, matching the independent tally and F2 totals. Two recurring mistakes had counts of 3 and 2.
- Lower bounds matched 3/3 hand calculations. Fresh 12 × 2 = 24, mixed 10 × 2 + 1 = 21, mastered 0. A fresh course completed in 24 two-part blocks.
- Response cases covered 0 angles, 6 fallback rows and 200 mapped angles (400-block lower bound). All 48 combinations of 12 served angles and 4 purposes returned identical progress. A 60-step walk matched the subsequent drill choices.

- Both views rendered in component tests for all 3 sizes and legacy cases. The scripted page showed 1/12 mastered and a lower bound of 21. The 200-angle case showed 400. The UI calls a block a question.
- A progress window left visible next to a drill window could retain an earlier recommendation. Same-origin mitigation implemented. Links for a newly mapped course appear on reload.

F5 review, findings 2–5 independently closed and finding 1 closed in the second fix round

1. Critical. After a skip, progress disclosed the same reason and named mistake as later feedback on reopening.
2. Important. Progress revealed the next reason before that block was served. Give precedence to F4 privacy. Show a generic upcoming question or follow-up and explain only the last committed block when safe.
3. Minor. The spending limit can make the recommendation wrong.
4. Minor. The saved page fixture needs a server contract comparison.
5. Minor. A second visible window can keep stale cues.

Server fix `8b5cc61` covers skip → progress → reopen with three focus configurations and stepback, suppresses related mistakes until resolved, and removes upcoming target and reason. It checks spend before the preview and pins the scripted result to the route. A skipped question can hide part of the list indefinitely, so the response flags possible omissions. Historical feedback on other committed questions remains readable. Never-served ready questions do not suppress history.

Page fix `f356d5e` uses the server-checked fixture, shows a generic preview and a separate last explanation, and clears cues on same-origin window changes. Separate browsers or different hosts refresh on focus only. Real window focus is untested. Lead rerun passed typecheck, 1,220 tests in 53 files (2 skipped, 0 failed) and web build with a chunk warning.

Recheck. One Critical case remained after the first round. After declining a diagnosis, the last committed reason can still quote an identical mistake from a skipped question on another angle. The second fix `9d3cece` closed this with 9/9 new regression tests, including declines and reports on both sides. Lead rerun passed typecheck, 1,229 tests in 53 files (2 skipped, 0 failed) and web build with a chunk warning. One Minor limitation accepted. A skipped question with an excluded figure may hide history until reported or opened, because restoring the figure would make it answerable again.

After any withdrawal, a skipped question suppresses quoted last reasons conservatively. Once neither the original diagnosis nor the skipped question carries a quote, identical wording from an unrelated angle can appear in history. That wording is no longer attributed to the skipped question.

### F6

Lead checks at `e33e9c3` passed typecheck, 1,259 tests in 55 files (2 skipped, 0 failed) and web build with the existing chunk warning. Review confirmed all three marks with 0 Critical, 1 Important and 6 Minor findings.

- Diagnosis states 4/4 covered, including decline after reopening. Private text visible before commit 0 occurrences in the page, title, labels or live region.
- The builder compared 17 legacy steps before and after F6 with 17 identical HTML, focus and title snapshots. This one-off comparison is not part of the suite. The initial map failure message introduced with F2 remains.
- F2 Minor 5 and both F3 screen findings corrected. Newer map and focus results take priority. Drafts survive in-app navigation and the live region announces the cause without raw maths. Mapped chat and hint notes describe how help affects mastery.
- Component coverage only. No real browser, phone layout, screen reader or focus checks. Demo mode omits diagnosis.

F6 review, all seven closed in `3cd3339`

- Important 1. A late report reply can replace newer marking, put an error on the wrong question or request another block after leaving the course.
- Minor 2–6. A pending focus change can lose keyboard focus, an older response can revert the limit, and out-of-order self-marks and focus changes can leave a stale announcement, list or server selection.
- Minor 7. Coverage gaps for legacy maths announcements, merged self-marks, repeated commits, list reads and focus replies.

Late reports now clear only the original drafts, never advance another question and avoid new requests after unmount. Failed late reports are silent. Focus writes are serialized per course within a window. Lost replies can delay subsequent saves and separate windows still act independently. The tally, list, limit and keyboard focus have regression tests.

Lead rerun passed typecheck, 1,277 tests in 55 files (2 skipped, 0 failed) and web build with the chunk warning. The builder saw a single unreproduced failure before edits, likely in the preview ordering test in nextQuestion.test.ts. That test passed 3/3 additional isolated lead reruns. The original failure detail was not captured.

### F7

**Failed marks 1 and 2a.** Lead rerun of `npm run simulate` reproduced both files exactly. Mark 5 passed, two runs with seed 20261223 yielded identical bytes. The 20 cases each use 200 paired simulated students across four strategies. No thresholds, learner rules, baselines or students were adjusted to improve a result. The protocol was frozen at `7051dc7`. An incorrect unit expectation for old-scheduler topic order was corrected before the first full run.

| Mark | What | Cases passed | Result |
| --- | --- | --- | --- |
| 1 | identified within 6 blocks on the topic | 2/11 | **Fail** |
| 2a | mastery in fewer blocks than the fixed set | 10/11 | **Fail** |
| 2b | no more blocks than the fixed set | 1/1 | Pass |
| 3a | false declarations with nothing left to chance | 12/12 | Pass |
| 3b | false declarations when guessing | 6/6 | Pass |
| 4 | mastery in fewer blocks than the fixed set at 70% diagnosis | 7/7 | Pass |

| Mark | Case | Count | Needed | Result |
| --- | --- | --- | --- | --- |
| 1 | method | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | setup | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | slip | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | slip half the time | 116/200 (58.0%) | at least 180 | **Fail** |
| 1 | prerequisite | 200/200 (100.0%) | at least 180 | Pass |
| 1 | two weaknesses | 122/200 (61.0%) | at least 180 | **Fail** |
| 1 | method, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | setup, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | slip, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | prerequisite, guessing | 197/200 (98.5%) | at least 180 | Pass |
| 1 | two weaknesses, guessing | 111/200 (55.5%) | at least 180 | **Fail** |
| 2a | method | 200/200 (100.0%) | at least 180 | Pass |
| 2a | setup | 200/200 (100.0%) | at least 180 | Pass |
| 2a | slip | 200/200 (100.0%) | at least 180 | Pass |
| 2a | slip half the time | 171/200 (85.5%) | at least 180 | **Fail** |
| 2a | prerequisite | 200/200 (100.0%) | at least 180 | Pass |
| 2a | two weaknesses | 200/200 (100.0%) | at least 180 | Pass |
| 2a | method, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | setup, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | slip, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | prerequisite, guessing | 200/200 (100.0%) | at least 180 | Pass |
| 2a | two weaknesses, guessing | 200/200 (100.0%) | at least 180 | Pass |
| 2b | no weakness | 200/200 (100.0%) | at least 200 | Pass |
| 3a | no weakness | 0/2400 (0.0%) | 0 | Pass |
| 3a | method | 0/2400 (0.0%) | 0 | Pass |
| 3a | setup | 0/2400 (0.0%) | 0 | Pass |
| 3a | slip | 0/2400 (0.0%) | 0 | Pass |
| 3a | prerequisite | 0/2400 (0.0%) | 0 | Pass |
| 3a | two weaknesses | 0/2400 (0.0%) | 0 | Pass |
| 3a | method, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | setup, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | slip, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | prerequisite, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | two weaknesses, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | one weakness, always misdiagnosed | 0/2400 (0.0%) | 0 | Pass |
| 3b | method, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | setup, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | slip, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | prerequisite, guessing | 0/2400 (0.0%) | at most 120 | Pass |
| 3b | two weaknesses, guessing | 3/2400 (0.1%) | at most 120 | Pass |
| 3b | two weaknesses, 70% diagnosis, guessing | 3/2400 (0.1%) | at most 120 | Pass |
| 4 | method, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | setup, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | slip, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | slip half the time, 70% diagnosis | 171/200 (85.5%) | at least 150 | Pass |
| 4 | prerequisite, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | two weaknesses, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | two weaknesses, 70% diagnosis, guessing | 200/200 (100.0%) | at least 150 | Pass |

Three prerequisites requiring two successes each can push first contact to topic block 7. In the half-rate slip case, 28 students never missed and 29 tied the fixed set. There were 40/200 false mastery declarations on weak angles in that case despite perfect diagnosis. Withdrawn baseline result. The previous scheduler initially appeared to finish 0/200 in each case. It omitted the real two-block buffer, which changes topic rotation. With no weakness, 200 runs represent one student profile. A deterministic single weakness has only 36 distinct profiles. Even deliberately wrong diagnosis beat fixed in 200/200 runs, so these results do not establish diagnosis quality or gains for real students.

Lead checks at `35fa1c4` passed typecheck, 1,319 tests in 56 files (2 skipped, 0 failed) and web build with a chunk warning. Independent review confirmed the failed marks but found one Important baseline error and two Minor issues. See [protocol](../reports/f7-protocol.md), [four-strategy results](../reports/f7-simulation.md) and [limits](../reports/f7-findings.md).

Protocol correction after the first run. Model the actual legacy scheduler’s two prepared questions, topic exclusions and retest preparation. Compare it with a real session driven by a fake writer. No change to the frozen students, marks, clock, seeds, adaptive, fixed or random strategies. Record the earlier counting optimization. The optional fixed-order variant is outside the four predeclared comparisons. Repeating mastered angles limits what the fixed comparison can say about diagnosis.

Correction closed at `e38faaa`. The previous scheduler finishes 200/200 in all 20 cases. All 10 parity tests pass, including 90 correct blocks with 30 on each topic. The original 0/200 claim is invalid. The lead compared both JSON reports and found 48/48 mark results, the frozen protocol and all 60 other strategy summaries unchanged. Lead checks passed typecheck, 1,329 tests in 57 files (2 skipped, 0 failed) and web build with a chunk warning.

F7 is parked because marks 1 and 2a fail. The measurement remains isolated from the app behind the explicit offline simulate command for reproducibility. Earlier prerequisite testing would conflict with F4 gating. Making ties into wins would change the fixed mark. Keep the three-success mastery rule and report the slip risk. No change to student behavior or pass thresholds.

### F8

Initial single-attempt fake check at `c346eeb` made 44 calls. It matched 30/30 part assignments, 9/9 links and 20/20 causes. All 6 blocks passed verification and the blind judge selected the expected mistake on 6/6. The fake returned invented usage worth $1.232. This tests the command only. Real quality and cost are unmeasured. The builder recorded exit 1 with no output files when the key was explicitly cleared.

- Keep the database in memory so an interrupted check leaves no course behind.
- Use the hand-written map for diagnosis and writing so a bad generated map cannot distort those measurements.
- Reserve worst-case spend before each send and stop on uncertain charges. Input estimates count bytes plus 2,000 tokens for service overhead.
- Give this command its own single-attempt transport. Allowing the normal two automatic retries would reserve $7.20 for the map alone, exceeding the $4 available after the app reserve. The initial command refused a $5 run. With one attempt the map reserves $2.40 and passes preflight.
- Disable SDK retries and redirects only for this check. The 19 transport tests use an in-memory network substitute. The guard cannot see a Node fetch resend on HTTP 421 or a proxy resend, so the actual service charge remains unverified.

Lead checks at `efa2f77` passed typecheck, 1,391 tests in 60 files (2 skipped, 0 failed) and web build with the existing chunk warning. The lead also ran the CLI with the key explicitly removed and a fresh destination. It returned 1 and created no output. No live requests were made.

| Fake command case | Posts | Exit | Result |
| --- | --- | --- | --- |
| $5, ordinary replies | 44 | 0 | Complete, $1.232 of invented usage |
| $5, request 7 returns 500 and asks for a retry | 7 | 2 | Partial, $0.168 known and $0.272 reserved in total |
| $5, maximum-size replies | 23 | 2 | Partial, stopped at $4.000 during diagnosis |
| $2, insufficient room for the map | 0 | 1 | Refused |
| $5, no key | 0 | 1 | Refused |

A $5 run can end before it writes any blocks. A new run starts over and spends again. The output caps are 16,000 tokens for map, write and verify, 4,000 for diagnosis and 2,000 for the judge.

Independent review confirmed both build marks with 0 Critical, 2 Important and 4 Minor findings. All six closed in `2e7f96f`.

- Important 1. On request 6 the last saved report showed $0 with $0.140 already charged in the fake run plus a pending request. On request 38 it showed $0.980 with $1.036 already charged. Save the reservation before sending and record replies and attempts as they arrive.
- Important 2. Each group of four candidate mistakes includes two on the correct angle. A judge that recognizes the angle alone can guess correctly half the time. Record that comparison and distinguish a wrong guess on the same angle.
- Minor. Explain repeat spending and the useful minimum budget, test failed status and database cleanup, and replace files atomically to avoid truncation on interruption.

The fix adds 25 tests. The saved maximum now includes the request in flight, $0.510 at request 6 and $1.090 at request 38 in the fake run. Saving fails closed before a send. The two reports are replaced individually, so JSON may be one save ahead after interruption. The builder killed a fake run during request 38 and recovered both files. A failed first save exits 1. Later failures exit 2, and the database closes. The CLI refuses $3.39 and starts at $3.40. Repeat attempts start from scratch with a new budget, so deduct all earlier maximum charges from the $5 total.

The judge now reports wrong picks on the same angle separately. Choosing randomly among all four gives 1 in 4, while knowing the angle leaves two choices. Even six matches cannot establish whether the writer targeted the logged error.

Lead checks at `2e7f96f` passed typecheck, 1,416 tests in 61 files (2 skipped, 0 failed), and web build with the existing chunk warning. An additional CLI run with the key removed exited 1 and created no files.

## Final checks

The lead ran `npm run simulate` again at `2e7f96f`. Both runs gave identical bytes and both reports matched the committed files. The pass marks are in F7 above. The four-strategy table below uses 200 paired runs per case. Repeated profiles are counted in the second column only once.

Median / 90th percentile / runs not completed in 480 blocks.

| Case | Different students | Adaptive | Fixed | Random | Previous |
| --- | --- | --- | --- | --- | --- |
| no weakness | 1 | 36 / 36 / 0 | 36 / 36 / 0 | 82 / 105 / 0 | 36 / 36 / 0 |
| method | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| setup | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip half the time | 36 | 39 / 41 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | 80 / 115 / 0 |
| prerequisite | 53 | 39 / 40 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | 64 / 77 / 0 |
| two weaknesses | 200 | 42 / 44 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | 93 / 117 / 0 |
| method, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| setup, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| slip, guessing | 36 | 40 / 42 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| prerequisite, guessing | 53 | 39 / 41 / 0 | 65 / 79 / 0 | 93 / 126 / 0 | 64 / 77 / 0 |
| two weaknesses, guessing | 200 | 42 / 45 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | 93 / 119 / 0 |
| method, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| setup, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip half the time, 70% diagnosis | 36 | 39 / 42 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | 80 / 115 / 0 |
| prerequisite, 70% diagnosis | 53 | 40 / 41 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | 64 / 77 / 0 |
| two weaknesses, 70% diagnosis | 200 | 43 / 46 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | 93 / 117 / 0 |
| one weakness, always misdiagnosed | 114 | 41 / 44 / 0 | 85 / 114 / 0 | 107 / 147 / 0 | 85 / 113 / 0 |
| two weaknesses, 70% diagnosis, guessing | 200 | 44 / 47 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | 93 / 119 / 0 |

### Whole-branch review

Review of `831a9ae..2e7f96f` found 0 Critical, 3 Important and 3 Minor issues. Four HTTP walks gave 0 leaks in 966 checks, with all mastery states matching an independent count. The reviewer upgraded 62 synthetic questions plus chat, a retest and an open set with no lost columns or integrity errors. On an unmapped course, 179/179 outputs and 171/171 fake model requests matched the old code. No real browser or model was tested.

- I1 remains open under parked F7. The reviewer independently reproduced marks 1 and 2a. Keep prerequisite readiness and the frozen thresholds.
- I2. Advancing without explicitly submitting an empty line loses the chosen mistake and its cause. Amend F3 so the feedback Next action requests diagnosis when a named mistake is available and the student has no drafts or outstanding marks. Avoid automatic spending on a load or poll. Keep typed drafts private until explicitly sent.
- I3. With no other eligible angle, an unresolved diagnosis could block the drill for an hour of simulated time, even after decline. Limit the hold to 15 seconds from request start to give a quick reply a chance to guide the follow-up. Release on full decline.
- M1. Old committed feedback can promise a retest after mapping. Suppress that promise on mapped courses.
- M2 accepted. Both offline commands import fixtures from the tests. Keep one source of ground truth in this checkout and include these files if the commands are ever packaged separately.
- M3 accepted as a measurement limit. In the intermittent slip case, 40/200 weak angles were declared mastered too early. Changing the three-success rule after measurement would invalidate the comparison.

Server fixes at `9b21632` support a committed question id on Next to request empty-line diagnosis. The server ignores stale, declined, previously submitted, unmarked, legacy or out-of-course questions. A hold expires at 15 seconds if nothing else can be given. Other work takes priority. A decline of every waiting part or a report releases the hold immediately. Mapped feedback no longer promises an old retest.

Lead typecheck and web build passed at `9b21632`. Default tests had 1 timeout, 1,446 passed and 2 skipped. The 60-step progress test took 5,623 ms with a 5,000 ms limit. Its group passed 10/10 in isolation, with the two longest tests at 1,585 and 1,433 ms. The builder saw both tests time out under load, including before edits, and 1,447 pass with four workers. Address the timing problem separately without changing the scenarios or assertions.

## Run log

1. Quality — F1 fixture and seed helper, `acb1f3b`. All 16 fixture tests passed. The course has no figures or solution papers.
2. Back-end — F1 map, migration and command, `e681121` and `cab7afc`. Checks passed.
3. Reviewer — F1 marks confirmed. Five Important and two Minor findings routed to the back-end role.
4. Back-end — F1 regression tests and fixes, `5ac7b64` through `00e5813`. All seven closed.
5. Back-end — F2 learner and map counts, `22f0fe8..d8c81f0` inclusive. A missing purpose in a row expectation at `095604a` was corrected by `d8c81f0`. 31 tests added.
6. Front-end — F2 topic counts, `7ad47f8`. Counts refresh after grading, self-mark and report.
7. Reviewer — F2 passed. Five Minor findings recorded above.
8. Back-end — F3 diagnosis and storage, `af2bc48` and `a58ed54`. 47 new server tests.
9. Front-end — F3 feedback and component tests, `568f3f1` and `fc29dac`.
10. Reviewer — F3 identified five false merges and two screen issues.
11. Back-end — F3 recurrence regressions `a16fbb7` and fix `2e9ec36`, Important finding closed.
12. Back-end — F4 pure selector `8da6e7e`, 59 tests passed.
13. Back-end — F4 live and prepared questions `f42bbf3`, 42 more tests.
14. Front-end — F4 marker, reasons and idle states `193f0ca`, 33 component tests. Mapped hint wording carried into F6.
15. Reviewer — F4 marks confirmed with seven findings.
16. Back-end — F4 review fixes and 23 more tests through `ebb02c3`.
17. Back-end — F5 progress endpoint `4a8cda0`, 31 tests passed.
18. Front-end — F5 set and mistakes views `ff21f0d`, 39 component tests.
19. Reviewer — F5 marks confirmed with five findings.
20. Back-end — F5 privacy and ceiling fixes `8b5cc61`, 16 more tests.
21. Front-end — F5 privacy contract and cross-window refresh `f356d5e`, 26 more tests.
22. Reviewer — F5 prior objections 2–5 closed, one residual Critical case and one Minor limit.
23. Back-end — F5 stored explanation fix `9d3cece`, nine regressions passed.
24. Front-end — F6 screen integration `1134e98` and `e33e9c3`, 30 new tests.
25. Reviewer — F6 marks confirmed with seven findings.
26. Front-end — F6 late replies and regression fixes `3cd3339`, 18 more tests passed.
27. Quality — F7 protocol and simulation `7051dc7` through `35fa1c4`. Two marks failed.
28. Reviewer — F7 confirmed the two failed marks and found the previous-scheduler approximation materially wrong.
29. Quality — F7 baseline corrected at `d34c7cd` and `e38faaa`. Marks 1 and 2a still fail.
30. Quality — F8 cases and command `4cf548a` and `c346eeb`. 38 new tests. Identified a retry budget problem.
31. Back-end — F8 single-attempt transport `ba418e1`. 19 mocked tests passed with the installed SDK.
32. Quality — F8 CLI uses the single-attempt transport at `efa2f77`. Five new entry tests.
33. Reviewer — F8 build marks confirmed. Two Important and four Minor issues in reporting, usage and failure coverage.
34. Quality — F8 report and judge fixes `2e7f96f`, 25 more tests passed.
35. Reviewer — Whole branch against F1–F8 through `2e7f96f`. Three Important and three Minor findings.
36. Back-end — Final review I2, I3 and M1 server changes `9b21632`. Default suite hit progress test timeouts.
37. Front-end — Final review feedback Next and preparing copy in progress.

## After the build (Dec 30)

Done by the parent session, not by the team.

- The lead's last run ended with a tool error after its work was committed; nothing was lost. The checks were run again on the finished branch: typecheck and the web build pass; 1,479 tests pass and 2 are skipped, once the two 60-step progress tests were given 30 seconds in place of 5. Their scenarios and assertions are unchanged.
- The server and the real-model check accept a sign-in token in `ANTHROPIC_AUTH_TOKEN` as well as a key.
- `npm run demo:seed` stores the made-up course and its hand-written map in a database of its own, so the drill can be tried without a paper.
- **Real-model check, run once, $0.80 of the $5 allowed** ([report](../reports/realcheck-2026-12-30.md)): the model built 18 angles where the hand-written map has 12, and all 12 have a match; 24 of 30 reference parts are on the matching angle; 6 of 9 prerequisite links were found. The cause of a miss matched the hand reading in 19 of 20 cases. A question was written and passed the checks for 6 of 6 purposes, and a blind judge picked the logged mistake for 4 of 6, where a guess is right 1 in 4 and knowing only the angle 1 in 2.
- **One session through the page's routes with the real model** on the made-up course: a block was written in about 45 seconds; two parts answered by adding percentages were both given the cause "method"; after one block on another topic the next was a follow-up on the same angle that asks only for the method, with "P × 1.25" and "F ÷ 0.60" among its wrong choices. Five blocks written, about $0.34. This is one session by the person who built it, not a measurement.
- Still not done: the page has not been looked at in a browser; no real student; no real paper since the map was added.
