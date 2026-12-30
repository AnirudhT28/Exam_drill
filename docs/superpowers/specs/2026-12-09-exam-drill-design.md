# Exam Drill: design

Dec 9, 2026 · Anirudh Tiwari · revised Dec 10, 2026

This design replaces the original product spec, which is kept for reference at `docs/original-product-spec.md`. Where the two differ, this document wins. Everything marked **(call)** was decided by the assistant and not yet confirmed by Ani.

**Revision of Dec 10.** After reading LearnHarness (see Borrowed ideas), seven changes were made to the drill loop and the side lane, and a figure-cropping retest (stage 0c) was added. Each changed paragraph is marked (Dec 10). Ani approved the list as a whole; the details under each are calls.

## Intent

Exam Drill is a single-user study app that runs locally and opens in the browser. It drills one student on new questions written in a real exam's format, chosen to fit what the student currently gets wrong, with a chat beside the question that does not degrade over a long session.

It replaces study packs that Ani generates with Claude from past papers. He likes the questions in those packs. The limits are that a pack is static, and that asking follow-up questions in the same chat fills the context and the answers get worse.

It is a general tool. A course is data built from PDFs the student supplies. No course is special in the code. PHYS 212 (multiple choice, figure-heavy) and Math 241 (written answers) are the two test courses because they are unlike each other.

It is also a project Ani can show, in his own repository.

## Goals, non-goals, anti-goals

**Goals**

- A new course is set up by giving the app past-paper PDFs, and a formula sheet if there is one.
- Every question is in the real exam's format, on a topic the past papers test, weighted by how often it appears.
- The next question depends on the student's level per topic and their logged mistakes.
- Questions about the current block are asked on the same screen, and what they reveal updates the student's record.
- Quality is constant over a long session: no request carries the session history.
- Progress is saved locally and survives closing the app.

**Non-goals for version 1**

- Other users, accounts, hosting, payment, a phone layout.
- Grading handwritten working.
- Teaching a course from zero.
- Inventing new figures. Version 1 reuses figures from the papers (see Approaches).
- Serving original past-paper questions verbatim as drill items.
- Placement and mock mode (cut on Dec 10; see Later versions).

**Anti-goals**

- Questions that do not look like the real exam, or test material the exam does not.
- A wrong answer key.
- A figure that does not match its question.
- Flattering levels.
- Course-specific code.
- Setting up a course takes longer than writing the old study pack did.

## What has been measured

A throwaway script (`spike/stage0.py`) generated and verified 20 blocks on one PHYS 212 topic, using three style examples from a study pack and `claude-opus-5-5` at medium effort for both requests.

| Measure | Result |
| --- | --- |
| Verifier agrees with the key | 20 of 20 blocks (66 parts) |
| Hand-checked keys | 5 blocks (17 parts), all correct; the other 15 not hand-checked |
| Verifier with the correct choice deleted | answered "none" 20 of 20 times |
| Time to generate and verify | median 28 s, max 46 s; 5 of 20 over 30 s |
| Cost per block | about $0.08 |

Defects the verifier did not catch: repeated numbers across blocks (4 blocks shared one circuit), one block that repeated its choices inside the question text, and mixed number formats in 6 blocks.

Four PHYS 212 Hour Exam 2 papers (99 questions) were then read by hand. Nearly every block has a figure, and for roughly a third of the questions the figure carries information the text does not. The exam reuses the same figure and setup across years with changed numbers. The PDFs are typed, have no answer keys, and their extracted text loses some symbols.

Eight Math 241 finals with solutions (2010 to 2025, 105 pages) were then supplied; five pages across four papers were read. They are mostly scans with little or no text layer. The solutions are handwritten over the printed exam, including on the figures (circled choices, labels written in answer boxes, notes drawn on diagrams). The recent papers are short-answer, not long-form: circle the best answer, fill one box, fill in the limits of an integral, match integrals to pictured solids. The 2010 paper is long-form written work with points per part, so the format has drifted over the years.

### Stage 0b: ingestion test (Dec 9, 2026)

The throwaway scripts in `spike/ingest/` ran on 4 PHYS 212 papers and 8 Math 241 blank finals with their solution copies, using `claude-opus-5-5` at medium effort, one request per paper. No paper failed.

| Measure | PHYS 212 | Math 241 | How it was measured |
| --- | --- | --- | --- |
| Papers, question blocks, parts | 4, 38, 99 | 8, 141, 316 | Counted by the script |
| Blocks found, of the hand reference | 38 of 38 | 52 of 52 (three papers: 2010, 2018, 2025) | Script against the hand reference |
| Blocks matching the reference exactly | 37 of 38 | 29 of 52 | Script: same parts, same kind per part, same figure count |
| Blocks wrong after a reviewer read each mismatch | 1 of 38 | 2 of 52 | Reviewer looked at the page for every mismatch |
| Figure crops wrong | 10 of 42 (24%) | 45 of 81 (56%) | Reviewer viewed every crop against its page, strictly. The denominator is crops produced, not reference figures (the Math reference counts 37 figures; grids were split one crop per option) |
| Wrong, where the box came from a region found in the PDF | 10 of 40 | 36 of 72 | Script, joining the verdicts to the extraction |
| Wrong, where the model drew the box itself | 0 of 2 | 9 of 9 | Same |
| Sampled questions with faithful text | 20 of 20 | 20 of 20 | Reviewer compared 20 random questions with the page |
| Sampled paired answers correct | no keys | 19 of 20 | Reviewer compared 20 random answers with the solution copy |
| Questions not in exactly one topic | 0 | 0 | Script |
| Whole pipeline, time and cost | 354 s, $1.32 | 1174 s, $4.58 | Script. Dollars from token usage; seconds are wall-clock for the course, including rendering, cropping, the map, pairing and the solving pass |
| Extraction request alone, per paper | 33 to 43 s | 41 to 66 s | Gaps between cache file times |

The hand reviews were done by a fresh reviewer agent per course, not by Ani. The controller checked three of the flagged PHYS crops by eye and agreed with the verdicts.

**Stop rule.** Questions pass for both courses on the papers that have a hand reference (97% and 96% correct once a reviewer set convention differences aside; the strict match for Math was 29 of 52). Figures fail for both: more than 1 in 5 crops is wrong. Under the rule, figure cropping is reworked before any screen is built. The PHYS failure is marginal: 8 wrong crops would have passed, and seven of the ten are a sliver of the next text line, judged by one reviewer. The Math failure is not marginal.

The two extra-credit blocks of the 2010 Math paper are outside the hand reference, but their crops and any sample that drew them are included in the 81 crops and the 20 sampled questions.

**What goes wrong with figures.**

- Edges are a few pixels off. Most wrong PHYS crops hold the whole figure plus a sliver of the next line of text.
- Regions found from the PDF's drawings leave out the text that belongs to a figure. Most wrong Math crops are plots with their axis, tick or point labels clipped.
- A block of given values printed beside a figure is cut off (PHYS 18SP questions 11 to 13 and 14 to 15).
- Two separate figures are returned as one box (PHYS 14SP questions 17 to 20), and five Math crops hold two pictured options.
- Tables of values are returned as figures (three in Math).
- Every box the model drew itself on a Math page was wrong (9 of 9); both it drew on PHYS pages were right. Model-drawn boxes cannot be relied on as the fallback.
- No figure was missing, and none was attached to the wrong question.

**Other findings.**

- **Pairing by question number is wrong.** The 2010 solution copy numbers four questions differently from the blank copy. Seven stored answers are attached to the wrong question, four answers that exist were not found, and a spot sample of 20 caught only one of these. Pairing must match on question content, with the number as a hint. The 2018 and 2025 samples all matched; the other five years were not checked.
- **Part kinds are a judgement.** Of the 23 strict mismatches in Math, 13 were counting conventions in the hand reference (a grid of six pictures returned as six figures; four yes/no boxes returned as four parts) and 8 were a debatable kind. The review screen must make kind and part edits quick.
- **Grids of pictured options** come back as one figure per option. The design wants the whole grid as one figure with labelled slots.
- **The topic map is coarser than a hand count but consistent.** PHYS came back as 6 topics where the hand count had 9; each merged topic's question count equals the sum of the hand-counted topics it covers.
- **One request per paper works.** The whole pipeline averaged 88 seconds and $0.33 per PHYS paper, and 147 seconds and $0.57 per Math paper including pairing. The extraction request itself is under half of that time.
- **The solving pass dropped choices past the tenth** on at least one Math part with 13 choices. Its stored answers should not be reused.
- **Not measured:** the accuracy of the solving pass, the quality of the usual mistakes and toolkit lists, and the five unreferenced Math years.

### Stage 0c: figure-cropping retest (Dec 10, 2026)

The stage 0b extraction was kept as it was, and every one of its figure boxes went through a check. Code measures which edges of the box pass through ink and where the nearest clean gaps are. `claude-opus-5-5` at low effort is shown a close-up of the page with the box outlined, the crop itself and those measurements, and answers per edge: keep, tighten (move inward to the next gap) or extend (move outward to the next gap), for up to four rounds. It never gives coordinates. The scripts are `spike/ingest/gaps.py`, `refine.py`, `refine_run.py` and `figure_score.py`.

| Measure | PHYS 212 | Math 241 (2010, 2018, 2025) | How it was measured |
| --- | --- | --- | --- |
| Crops wrong, stage 0b | 10 of 42 (24%) | 45 of 81 (56%) | Stage 0b reviewer |
| Crops wrong, stage 0c | 5 of 42 (12%) | 15 of 81 (19%) | A fresh reviewer per course viewed every crop against its page with the stage 0b standard, without seeing the old verdicts or the check's own verdicts |
| Wrong in 0b, right now | 9 | 30 | Script, joining the two reviews by figure. One of the Math 30 is a box the check did not move, so that one is the two reviewers disagreeing |
| Wrong, by where the starting box came from | region 5 of 40, model-drawn 0 of 2 | region 12 of 72, model-drawn 3 of 9 (stage 0b: 9 of 9) | Script |
| Right in 0b, wrong now | 4 | 0 | Same. All four PHYS boxes were not moved by the check (see below) |
| Boxes the check moved | 13, of which 1 is wrong | 51, of which 10 are wrong | Script |
| Boxes left as they were | 29, of which 4 are wrong | 30, of which 5 are wrong | Script |
| Figures dropped | 0 | 0 | Script. Every starting figure is tracked; a dropped one would count as wrong |
| Model requests, cost | 56, $1.04 | 154, $2.70 | Script, from token usage |

The controller viewed four crops in total from the full run (three the reviewer marked wrong, one marked ok) and agreed with all four. The plan called for five wrong, five ok and every unsettled crop per course; that check was not done in full.

**Stop rule.** Both courses pass the rule of at most 1 in 5 wrong on this one reviewer's reading. Three limits apply:

- **The Math pass is within reviewer disagreement.** It is 15 wrong of 81, and 17 would have failed. On the 59 boxes the check left unchanged, the stage 0b and stage 0c reviewers disagree on 5 identical crops (4 PHYS went from ok to wrong, 1 Math from wrong to ok), and the Math reviewer marked 11 of its passing crops as borderline. Two of those going the other way is a fail. The honest reading is "much better than 56%, about at the line".
- **The PHYS result is tuned on its own test figures.** The protocol, the gap settings, the prompt and the ink threshold were changed over four pilots against the same 10 PHYS crops that stage 0b had marked wrong. Math was not used for tuning, so Math is the only untuned evidence, and it is the marginal one.
- The five other Math years were not measured.

**What still goes wrong.**

- Math, 5 crops: a column of two pictured answer options is one crop (2025 questions 6 and 8). The check flagged all five as unsettled or as two figures but could not separate them.
- Math, 7 crops: a point or axis label is still cut (for example "(-1,1)" missing its opening bracket). The label is not separated from the next thing by a clean gap, so no move reaches it. Four of these were flagged unsettled; three were passed as ok.
- Math, 3 crops: a table of numbers. The check passed all three as figures, although it is told to reject tables.
- PHYS, 4 crops: a faint sliver of a neighbouring text line on a box the check did not move. The stage 0b reviewer had passed these same four boxes, so this is the second reviewer being stricter, not the check doing damage. The code measured all four edges as clean. For the two bottom-edge cases the page image shows why: the edge sits exactly on the last blank row, the next row down has ink, and the code counts an edge on that boundary as clean while the rendered crop lets a trace of that row in. The two top-edge cases show no ink within six rows of the edge, so their cause is not established.
- PHYS, 1 crop: a block of given values beside the figure is left out (18SP questions 14 to 15). The check judged the values to be in the question text already.
- The check's own verdict is a useful flag but not a pass mark: of 108 crops it called ok, 11 are wrong; of 15 it called unsettled or two figures, 9 are wrong. Five of its seven two-figure flags were two panels of one figure that the reviewer accepted.

**Pairing.** Answers are now matched on question content, with the printed number as a hint. On the 2010 paper, where the solution copy numbers four questions differently, a reviewer who listed the answers from the solution copy before seeing the stored ones found 30 of 30 stored answers on the right part, none missed and none invented (stage 0b: 7 on the wrong question, 4 missed). The 4 parts with no stored answer are extra-credit parts the solution copy does not contain. A sample of 10 stored answers each from 2018 and 2025 (every fourth stored answer) was all correct. Pairing was run once.

**How it got there.** The first design had the model pick numbered gap lines drawn on the close-up. It was tried on a pilot of 20 PHYS figures: all 10 that stage 0b marked wrong, and 10 it marked right. The counts below are known-wrong crops that the check moved and then passed; no reviewer judged the pilot crops.

| Pilot | Change | Moved and passed, of 10 |
| --- | --- | --- |
| 1 | Numbered gap lines | 4 |
| 2 | Lines further from the figure, wider close-up, model told the lines are ink-free | 4 |
| 3 | Code measures each edge; model answers keep, tighten or extend | 7 |
| 4 | Faint anti-aliased pixels counted as ink (threshold 200 to 245) | 9, with all 10 changed |

In pilots 1 and 2 the model described the fault correctly but would not trust a thin line near the figure. The planned comparison with medium effort was skipped because low effort already changed every known-wrong crop. Wall-clock time was not recorded.

**Cost.** The whole stage spent $6.56 of its $15 cap: $2.22 on the four pilots and a probe, $1.04 and $2.70 on the two runs, and $0.60 on pairing three papers. A figure costs about $0.03 to check.

**Not covered.** The five other Math years; storing a grid of pictured options as one figure with labelled slots; keeping the text of a table once it is no longer a figure; scanned papers with no clean white gaps (both test sets are typed). The first three need the extraction prompt changed and belong to stage 1.

### Stage 1a: ingestion pipeline (Dec 10, 2026)

The spike was rebuilt as the app's pipeline in TypeScript (`server/src`), storing into SQLite, and run from a command on the 4 PHYS 212 papers and on 2 Math 241 finals (2018 and 2025) with their solution copies. Model `claude-opus-5-5`; medium effort, with low effort for the figure check and description. Plan: `docs/superpowers/plans/2026-12-10-stage-1a-ingestion-pipeline.md`.

| Measure | PHYS 212 (4 papers) | Math 241 (2 papers) | How it was measured |
| --- | --- | --- | --- |
| Papers without error | 4 of 4 | 2 of 2, both paired | The command's report |
| Time, cost, model requests | 185 s, $3.20, 145 | 212 s, $2.81, 109 | The command's report; dollars from token usage. Papers ran 4 at a time and figures 6 at a time |
| A second run of the same command | 0 requests, under 1 s | 0 requests, under 1 s | The command's report, after the last fix |
| Blocks found, of the hand reference | 38 of 38 | no reference for these two years alone | `spike/ingest/score.py` on the exported questions |
| Blocks matching the reference exactly | 37 of 38 | not scored | Same. The one mismatch is the missed graph below |
| Figure crops wrong | 6 of 42 (14%) | 6 of 29 (21%) | A fresh reviewer per course viewed every crop against its page with the stage 0b standard, without seeing the check's verdicts |
| Figures on the page with no crop | 1 (plus a repeat of a figure already stored) | 0 | Same reviewer |
| Wrong, of those the check passed | 6 of 41 | 2 of 25 | Script, joining the review to the database |
| Wrong, of those the check flagged | 0 of 1 | 4 of 4 | Same |
| Sets of pictured options kept as one figure | 1, right | 10, of which 3 wrong | Same |
| Boxes the model drew itself | 0 | 5, all right | Same |
| Tables cropped as figures | none on these papers | 0 of 2 tables | Math reviewer looked at every page |
| Parts with an official answer | no solutions | 85 of 85 | Database count. Not checked against the solution copies in this stage |
| Multiple-choice parts solved | 99 of 99 | 60 of 63 | Database count, after the two fixes below. The 3 Math parts sit in questions that also have written parts, which are not sent to the solving pass. The answers were not checked |
| Topics, question types | 6, 15 | 10, 22 | Database count. Every question is in exactly one type |

Total spend was $8.89 of a $12 cap, including $2.85 to repeat the solving pass twice after fixes and $0.03 on a probe.

**Against the pass marks.**

| Check | Mark | Result |
| --- | --- | --- |
| PHYS 212 pipeline | 4 papers, under 8 minutes, under $4.50 | Pass: 3 minutes 5 seconds, $3.20 |
| PHYS 212 questions | 38 found, at least 36 exact | Pass: 38 and 37 |
| Rerun | no model requests | Pass |
| Figures, PHYS 212 | at most 1 in 5 wrong | Pass: 6 of 42, or 7 of 43 counting the missed graph |
| Figures, Math 241 | at most 1 in 5 wrong | **Fail by one crop:** 6 of 29. Five wrong would have passed |
| Generality | Math 241 runs with no code change | Pass |

The Math result rests on 29 crops and one reviewer, and the reviewer marked 3 of its passes as borderline. It is about at the line, as it was in stage 0c (15 of 81). No fix was made after the review; the plan says a failed mark is reported first. Ani decided on Dec 10 to leave Math figure cropping as it is and rely on the review screen to fix crops.

**What goes wrong with figures now.**

- PHYS, 4 crops: a one-to-three pixel trace of a neighbouring text line at the top or bottom edge. The check passed all four. This is the boundary-row fault recorded in stage 0c, and it is not fixed.
- PHYS, 1 crop and the 1 missed figure: a question that uses two separate pictures (a loop and a graph of the field against time) got a crop of the first only. Extraction listed one of the two regions.
- PHYS, 1 crop: a list of given values beside the figure is left out (the same block as in stage 0c). The reviewer called it a judgement.
- Math, 2 crops: a point label or tick labels cut at an edge, as in stage 0c.
- Math, 3 of the 10 sets of pictured options: one set is missing its first option, one has a cut label, and one includes the border of the answer box above.
- Math, 1 crop: two panels with the question's text and answer boxes between them.
- The check's "unsettled" flag was right every time on Math (4 of 4 wrong), so the review screen should show flagged figures first.

**What the three extraction changes did.** They are measured only here, on six papers.

- Joining numbered boxes: 5 of 71 figures needed a model-drawn box (stage 0b: 11 of 123), and all 5 were right.
- Pictured options as one figure: 11 sets came back as one figure each, where stage 0b returned one crop per option; 8 of the 11 are right.
- Tables as text: neither Math table became a figure (stage 0c: 3 tables cropped on three papers). Whether the copied table text is faithful was not checked.

**Found by the real run.** The solving pass stored nothing for 74 of the 99 PHYS parts on the first run: the model answered with labels written "Part 1" and the code expected "1". The unit tests had used matching labels. After that fix 4 parts that were sent still had no stored answer, and nothing in the report said so; the final code review found them in the database. The solving pass now asks once more when a part is missing, the report counts parts left unsolved or unpaired, and labels are matched the same forgiving way when pairing. On the repeat run every part sent was solved (one question needed the second ask). Other steps may hide similar faults: only the figure crops and the question counts were checked against the pages.

**Not measured.** The quality of the topic map, the toolkit lists, the usual mistakes, the figure descriptions, the exam facts (the time limit came back empty for both courses) and the solved answers; the accuracy of the paired answers; the six other Math years; formula sheets; a paper that exists only as a solution copy.

### Stage 2a: generation and verification on Math 241 (Dec 10, 2026)

First, all eight Math 241 finals were ingested with their solution copies: 141 questions and 316 parts (191 multiple choice, 60 numbers, 39 formulas, 26 self-marked), 110 figures (the check passed 100 and flagged 10), 13 topics and 33 question types, in 392 seconds for $7.59. Five parts have no official answer (four in 2010, one in 2016). Nothing in that run was checked against the pages beyond what stage 1a checked on two of the years.

Then the app's own generation path (`server/src/drill`) wrote 24 new blocks, 4 for each of 6 question types chosen to cover every part kind: flux and the Divergence theorem, setting up a triple integral, evaluating a double integral, matching an integral to a pictured solid, deciding whether a limit exists, and Green's theorem. Each block was checked in code and then solved by a second request that never sees the key; any disagreement discards it. Model `claude-opus-5-5` at medium effort. Plan: `docs/superpowers/plans/2026-12-10-stage-2a-generation.md`.

| Measure | Result | How it was measured |
| --- | --- | --- |
| Blocks asked for, served | 24, 24 | The command's report |
| Attempts, and discards | 28 attempts; 4 discarded: 2 replies that broke the format, 1 where the verifier worked out the key's answer but entered the wrong choice number, 1 where the verifier found the text disagreeing with the figure | Same. Each discard was replaced on the second attempt |
| Parts served, by kind | 55: 25 multiple choice, 19 numbers, 9 formulas, 2 self-marked | Script over the run file |
| Blocks with a reused figure | 20 of 24 | Same |
| Parts with a wrong key | 0 of 55 (0 of 24 blocks) | Two fresh reviewers, 12 blocks each, solved every part and wrote their answers down before opening the keys, then compared. They confirmed the numbers by numerical integration |
| Wrong keys among numbers and formulas alone | 0 of 28 (19 numbers, 9 formulas) | Same |
| Blocks contradicting their figure | 0 of 20 | Same reviewers, looking at each figure |
| Planted errors caught | 25 of 25 | For each multiple-choice part with at least three choices the right choice was deleted and the block verified again; the verifier answered "none" or "ambiguous" every time |
| Judge verdicts wrong | 0 of 11 | Reviewers read each pair. The 9 formula pairs were written almost identically, so the judge was not tested on formulas that are equal but look different; the 2 self-marked pairs were differently worded prose |
| Time per served block | median 35 s, longest 117 s | The command's report: wall-clock for all attempts of a block, with three types running at once |
| Cost per served block | $0.11 ($3.31 for the run, the planted test included) | From token usage |

**Against the pass marks.** Key accuracy, figure match, planted errors, the non-multiple-choice parts counted alone, and yield all pass. Speed misses the design's target of 30 seconds without a buffer, as expected.

**What the reviewers found wrong that is not a wrong key.**

- **Repeats.** Two of the four double-integral blocks are the same integral with the same answer; four triple-integral blocks share the same limits; two solid-matching blocks reuse the same integrals. The list of questions already asked is passed to the generator and did not prevent it. This is the stage 0 defect again (4 of 20 blocks shared one circuit) and it is not fixed.
- **One misleading hint.** A part says to use two earlier parts, but the answer needs a third quantity. A student following the hint lands outside the tolerance. The key is right; the question is flawed, and neither the code checks nor the verifier caught it.
- **Test-wise patterns.** In the four limit blocks the right choice is always the only one naming a curved path.
- **Two loose explanations:** one solution step describes a picture wrongly, and one named mistake does not match its wrong choice.
- One mild giveaway, where an earlier part's wording answers a later self-marked part.

**Limits.**

- The keys were checked by model reviewers, not by Ani, and the reviewers are the same model family as the generator and verifier. Their numerical checks are independent of that; their reading of the solid-matching figures is not.
- 24 blocks from 6 of 33 question types, all at exam difficulty. Only 2 self-marked parts were produced. Easy and stretch blocks were not produced.
- The equivalence judge is untested on formulas in different forms.
- Each block was solved by one reviewer. The plan's second reviewer was to re-solve parts marked wrong, and none was. The final code reviewer also solved 4 blocks by hand and agreed with every key.
- The planted test covers multiple-choice parts only, and 11 of its 25 parts are solid-matching parts, where a missing label is easy to spot. Nothing tests whether the verifier catches a wrong key on a number or formula part.
- No block failed a code check, so the code checks were not exercised on real output. The check that a set of pictured options is complete did not run on 2 of the 4 solid-matching blocks, because the generator wrote "Solid 1" where the figure's label is "1"; this was fixed after the run.
- One reused figure has a printed corner label cut off by its crop, and the generated text supplied the missing label.

**Changed after the measurement.** The final code review led to three changes: the verifier now sees lettered choices and must give both the letter and the text of its choice, which must agree; the pictured-options check accepts labels such as "Solid 1"; and a run that hits an unexpected error still writes its results. Because the first changes how answers are checked, 12 more blocks (2 per type) were produced with the new code: 12 of 12 served on the first attempt, 13 of 13 planted errors caught, median 31 seconds, $0.08 a block. The keys of those 12 were not reviewed.
- Whether the blocks look like the real paper is for Ani to judge from `data/gentest/Math-241/blocks.md`. The reviewers thought the flux, triple-integral, solid-matching, limit and Green's theorem blocks read like real final questions, and the four double-integral blocks were short and routine. The controller read one block.

### Stage 2b: the drill screen and loop on Math 241 (Dec 10, 2026)

The app now runs as a local server with a page (`npm start`, then `http://127.0.0.1:5175`): pick the course, answer a block, check it, read the feedback, go on. Levels per topic are stored and move by the level rule. The next block is prepared while the current one is answered. Plan: `docs/superpowers/plans/2026-12-10-stage-2b-drill.md`. The look was chosen by having three directions drawn and scored by an independent reviewer (`docs/design/2026-12-10-drill-screen.md`).

It was measured by a script that plays a student through the app's API on the real Math 241 database, answering two blocks in three correctly. The script reads each key from the database to do so; it is not a student.

| Measure | Result | How it was measured |
| --- | --- | --- |
| Session with instant answers | 12 of 12 blocks served and graded, no error | Script, run 1. $1.56 including grading |
| Restart in the middle | The block left open before the restart came back with the same id and no wait | Script: the server was stopped after block 5 and started again. No ready block existed at that moment, so keeping ready blocks across a restart is shown by a unit test only |
| Answer leaked before commit | 0 of 20 blocks | Script searched every pre-commit response for the block's steps, deciding steps, named mistakes and key field names; unit tests assert the same |
| Wait before a block, instant answers | 20 to 105 seconds before 11 of 12 blocks | Run 1. An instant answer gives the app no time to prepare ahead, so this is the time to produce a block, not what a student would see |
| Wait before a block, 75 seconds of thinking per block | none before 7 of 8 blocks; 50 seconds before the first, when nothing was ready | Run 2 |
| Time to produce one block in the app | mean 41 s, longest 108 s | Database, all blocks of both runs. Those rows were deleted afterwards, so this cannot be re-checked |
| Topics reached | 4 of 13 in run 1; 6 of 13 over both runs (20 blocks) | Script log |
| Levels | moved up on two correct blocks on different question types and down on two misses running, as the rule says | Script log, read by the controller |
| Repeats among served blocks | 1 of 10, a borderline case (same region, different density, order and second part) | `gentest` on the three types that repeated in stage 2a, read by a reviewer. Stage 2a had about 6 of 12 |
| Repeats caught and discarded | 6, all of them real | Same reviewer read each discarded attempt |

**Against the pass marks.** The session, the restart, the leak check and repeats pass. The waiting mark (no wait before at least 8 of 12 blocks) was written for the instant-answer run and fails there, 1 of 12; with thinking time it is 7 of 8. The honest reading: a student who takes about a minute or more per block will rarely wait, and one who answers in a few seconds always will.

**What is not right yet.**

- **A type runs out of questions.** The double-integral type has two usable figures, and each figure fixes the region. After one block per figure every further attempt was a repeat and was discarded, so that type served 2 blocks of 4 and paid for 6 wasted attempts. The design's answer (ask a different quantity about the same figure, and let a type repeat only in a later session) is not built.
- **Topics are uneven at the start.** With every level at 2 the rule picks by exam share, so the largest topics alternate: Flux was 5 of the first 12 blocks. It spreads as levels rise. Review blocks and retests, which would widen it, are not built.
- **The first block of a session takes about a minute** when nothing is ready.
- Key accuracy was not measured again. Stage 2a's result stands for the same generator and checker, apart from the tighter instruction about repeats.

**Found by the final review and fixed after the runs** (not measured again):

- The figure's stored description was being sent with the question as alt text. For matching questions it names each picture, which can give the answer. It is no longer sent before commit. The script's leak search looked for key text and could not have caught this.
- At the spend ceiling, checking a typed formula was refused and the block could not be committed. Grading now uses the dollar held back for it, and the limit can be changed from the page or with `npm run ceiling`.
- A correct number typed in a form the app cannot read (for example `sqrt(2)/2`) was marked wrong without saying why. The page now shows how it reads a number as it is typed and will not check a block with an unreadable number.
- A topic with one question type could never go up a level. Two correct blocks are now enough there, as the level rule says.
- `npm start` now builds the page first; before, a fresh copy served no page.

**Not exercised in the real runs.** The self-mark step and neutral evidence (the script marked self-marked parts at commit, which the page never does). Discards during the sessions were not recorded.

**Not measured.** A real student. Whether the feedback helps. Grading of typed formulas by the judge on answers a student would actually type (the script typed the key or "0"). The page itself beyond unit tests, an accessibility audit and screenshots of a fixture; no session was driven through the browser.

**Spend.** $3.66 for this stage. $24.81 in total so far.

## Approaches

### How figures are produced

| Approach | Trade-off |
| --- | --- |
| **1. Reuse the paper's own figures (picked by Ani)** | Ingestion crops each figure and stores it with its question type. A new question keeps the figure and changes numbers and parts. No per-course code, and it matches how the real exam varies. It cannot invent a layout, and numbers printed on a figure are fixed. |
| 2. A small set of general drawing kinds | The model sends data for a function plot, contour map, circuit or labelled geometry, and fixed components draw it. Allows new layouts. Each kind is real work; circuits are the hardest. Deferred: add a kind only when a course shows the need. |
| 3. Model-drawn figures | Most flexible. Breaks the rule that the model writes data and never pages, and a wrong figure is as damaging as a wrong key. Rejected. |

The original spec's approach, one drawing component per question type, was dropped because it needs new code for every course.

### What is built first

| Approach | Trade-off |
| --- | --- |
| **Ingestion first (call)** | The hardest general problem is turning arbitrary PDFs into a usable exam map with figure crops. Building it first tests generality early. First drill arrives later. |
| Hand-written map for one course first (original spec) | First drill arrives sooner, but the structure is shaped by one course and ingestion risk is found last. |

### Where it runs

The local web app was picked in the original spec over a Claude-hosted page, a chat skill and a terminal tool, because Ani owns the code and data and it is a showable project. Unchanged.

## Design

### Records

All records live in one SQLite file. Paper PDFs, page images and figure crops live in a data folder beside it. Both are git-ignored.

| Record | Holds | Written by |
| --- | --- | --- |
| Course | Name, exam facts (format, length, time limit, allowed aids) | Ingestion; student reviews |
| Paper | Source PDF, rendered page images | Ingestion |
| Source question | One real block from a paper: setup, parts, choices, topic, question type, figure references, official answer if supplied | Ingestion; student reviews |
| Figure | A cropped image, its source page and box, the labels and values printed on it, a description in words | Ingestion; student can fix the crop |
| Topic | Name, share of questions, typical points, toolkit rules (on the sheet or remembered), usual mistakes | Ingestion; student reviews |
| Question type | A recurring shape within a topic, its source questions as style references, its figure if any, its part kinds | Ingestion; student reviews |
| Question | One generated block (below). Never changed after creation | Generation |
| Learner state | Level per topic, evidence, mistake log, side-lane notes, seen list | The app, after every answer |

**Question.** Topic, question type, difficulty (easy, exam level, stretch), shared setup, optional figure reference, and one or more parts. Each part has a kind:

- `choice`: choices, the correct one, and for each wrong choice the named mistake that produces it and that mistake's class (see Mistake classes).
- `value`: a typed number with unit and tolerance.
- `expression`: a typed formula or short answer, graded by Claude for equivalence against the solution.
- `self_marked`: the student compares their work with the shown solution and marks it themselves. Used for sketches and worked steps.

A question with several blanks in one line, such as the limits and integrand of an integral, is stored as several `expression` parts that share a display template. A matching question is a `choice` part whose choices are the labelled slots of its figure.

Each part also has solution steps, the single step that decides the answer, and four hint rungs (see Hints). Maths is TeX between `$` signs.

**Learner state.** Level per topic 0 to 5 (0 unseen, 1 recognises it, 2 follows a solution, 3 solves with a hint, 4 solves alone at exam level, 5 solves stretch variants). Evidence per topic: recent results with date, difficulty, deepest hint rung used and stated confidence. Mistake log with counts, each entry carrying its class and the student's thinking note if one was written. One-line notes from the side lane, plus the raw side-lane exchanges of recent blocks. Retest queue. Seen list of question types and the setups already served.

### Ingestion

1. The student creates a course and adds PDFs.
2. The app renders every page to an image and finds candidate figure regions from the PDF's own structure (embedded images and drawing clusters).
3. Claude reads each paper as page images plus extracted text, and returns the source questions: block boundaries, setup, parts, choices, and which figure regions belong to which block. Images are needed because text extraction loses symbols.
4. A second pass over all source questions returns the draft exam map: topics with counts, question types grouping blocks that share a shape, toolkit rules, and usual mistakes inferred from the wrong choices.
5. For each figure, Claude lists the labels and values printed on it and writes a description in words.
6. The student reviews on one screen: topic table, question types with their source questions and figures side by side with the page. They can rename, merge and split topics and types, fix a crop by dragging its box, and exclude a type.
7. Question types whose answer choices are themselves figures are kept only when the whole set of pictures can be reused as one figure with labelled slots (for example six solids, with the student saying which slot matches a new integral). Otherwise they are excluded by default.

**Solution copies (call).** A paper may be a blank exam or a copy with solutions written on it. For a solution copy, ingestion separates the printed question from the handwriting, and stores the handwritten result as the official answer with its steps. A figure with handwriting on it is flagged as marked. A marked figure is not reused unless the student approves it in review, because the marks can give the answer away. If a blank copy of the same paper is also supplied, the two are paired: questions, text and figures come from the blank copy, and only the answers and steps come from the solution copy. Pairing matches each blank-copy question to the solution-copy question with the same content, using the printed number only as a hint, because stage 0b found a solution copy that numbers its questions differently (Dec 10). It is not by page, because the two copies can have different page counts. The student confirms the pairing when adding the files.

**Paper weighting (call).** Each paper has a weight in the review screen, defaulting to 1, and can be excluded. Topic weights and style references use it, so the student can lean on recent papers when the format has changed.

**Usual mistakes (call).** For multiple-choice papers, ingestion solves each source question once, stores that answer as unofficial, and names the mistake behind each wrong choice. For written papers, which have no wrong choices, Claude proposes the usual mistakes from the topic's rules and the student's own logged errors add to them over time. Both are shown for review. The cost of this solving pass is measured in stage 0b.

**Formula sheet.** Optional. If supplied, its PDF is stored, toolkit rules are marked as on the sheet or remembered, and the Sheet button shows its pages. Without one, every rule is marked remembered and the button shows the toolkit list.

If the student supplies official answer keys, they are stored on the source questions and used only for measurement (see How to tell it works).

### The drill loop

Each block is produced by fresh, self-contained requests.

1. **Choose the topic.** In this order: a due retest (see Order and retests); on every fourth block, a review of a topic at level 3 or above, chosen by how long ago it was tested; otherwise the topic with the highest score, exam weight × (4 − level) with levels above 4 counted as 4, that is not the topic of the previous block. A step with no eligible candidate is skipped. If every score is zero the block is a review. If nothing at all can be served after the retries in step 6, the screen says so and offers to try again; it never waits silently.
2. **Choose the type and difficulty.** A type not recently seen. Easy below level 2, exam level at 2 to 3, stretch at 4 and 5.
3. **Generate.** The request carries the topic's toolkit and usual mistakes, the type's source questions as style references, the type's figure image with its printed labels and values, the student's logged mistakes and notes on the topic, the raw side-lane exchanges from the last three blocks on the topic, and the setups on the seen list to avoid. It returns one question record. Wrong choices each come from a named mistake, preferring the student's own.
4. **Check in code.** Exactly one correct choice per choice part, distinct choices, no choice list inside the prompt text, TeX number format, and a figure reference only if the type has a figure.
5. **Verify.** A second request sees the setup, the figure image and the parts with shuffled choices and no key. For a `choice` part it first writes its own answer without looking at the choices, then picks the matching choice. It solves the block and may answer "none" or "ambiguous". For blocks with a figure it also reports any conflict between the text and the figure. Any disagreement discards the block. It also hunts for shortcuts (see Shortcut check).
6. **Retry.** After two discards for one type, pick another type and log the failure.
7. **Serve and grade.** With each answer the student taps a confidence (guess, unsure, sure) and may write a thinking note (see Confidence). `choice` and `value` parts are graded by the app. `expression` parts are graded by Claude. `self_marked` parts are marked by the student.
8. **Feedback.** A wrong answer shows which mistake leads to the chosen option, then asks one narrower question before revealing the solution. A right answer sometimes asks for the reason. Every wrong part is given a mistake class. The solution is always shown, even if the student skips the narrower question. A named mistake is worded as a possibility ("this answer can come from..."), because one wrong choice can have several causes.

**Commit and reveal (Dec 10).** A block is committed as a whole, never part by part. No key, solution step or named mistake leaves the server before the commit, so one part's explanation cannot answer another.

**Report a block (Dec 10).** Every served block has a "this is wrong" button. It removes the block from the evidence, the mistake log and the retest queue, and stores it for inspection. The verify step can still pass a block whose key or explanation is wrong when both requests share a mistake; this is the way out.
9. **Update the state** and apply the level rule.

**Verifying parts that are not multiple choice (call).** The verifier solves every part without seeing the key. A `value` part agrees if the two numbers match within tolerance, checked in code. For `expression` and `self_marked` parts, a small request judges whether the verifier's final answer and the key are equivalent. This path is unmeasured: stage 4 starts by repeating the stage 0 test on one Math 241 topic, with the same stop rule of at most 1 wrong key in 20.

**Figure reuse rule.** The generator may change only quantities stated in the text. Labels and values printed on the figure are fixed and the text must agree with them. A type can hold several figures, one per source question, and the app rotates through them. When a figure fixes every number, variety comes from asking for different quantities. The seen list records the figure, the stated values and the quantities asked. When a type has no unseen variant left, it may repeat, but not within the same session.

**Hints (Dec 10, call).** Each part has four rungs, written by the generator and stored with the question, so a hint needs no request and no wait. One rung is shown per tap, in order:

1. Where to look: which given or which feature of the figure matters.
2. What kind of problem this is, without naming a rule.
3. The rule the part needs, by name.
4. The first solution step.

Rungs 1 and 2 leave the choice of rule to the student and do not count as a hint. A block where rung 3 or 4 was shown on any part, or where the student sent a side-lane message before committing, counts as "with a hint". The deepest rung used is stored as evidence. Hints are available before the student commits. The verifier never sees the rungs.

**Confidence and thinking note (Dec 10, call).** Before committing a block the student taps guess, unsure or sure for it, and may type a line on how they got there. A correct block marked guess changes nothing, as if it were neither correct nor a miss. A missed block is a miss whatever the confidence, so marking everything guess protects nothing. A miss marked sure is flagged as a confident miss; the flag is stored beside the mistake class and does not replace it. The thinking note is stored with the mistake log entry and sent with later generation requests on that topic.

**Mistake classes (Dec 10, call).** Every logged mistake has one class:

| Class | Meaning |
| --- | --- |
| recall | No rule came to mind, or the part was left blank |
| wrong rule | A rule was used that does not apply here |
| slip | The right rule, with an error in algebra, arithmetic, sign or units |
| misread | The question or figure was read wrongly |
| misconception | The rule itself is held wrongly |

A sixth value, unknown, is used when the cause cannot be told. For a `choice` part the class comes from the chosen wrong choice, set at generation; it is a guess at the cause and the student can change it in the feedback. For `value` and `expression` parts the grading request assigns it from the answer and the thinking note. For `self_marked` parts the student picks it. A block missed only through slips and misreads is logged but changes nothing in the level rule. The skill map shows the count of slips and misreads per topic, because they cost marks in the exam too. The generator prefers the student's recall, wrong-rule and misconception mistakes when writing wrong choices.

**Order and retests (Dec 10, call).** The same topic is never served twice in a row while another topic is eligible. A block with any wrong part, or one answered after rung 3 or 4, puts its question type on the retest queue. A type is on the queue at most once. A retest is a new block of that type with a different figure, different stated values or a different quantity asked, never the same block. It becomes due after two blocks on other topics, or after two blocks of any kind when the course has only one topic. If the type has no unseen variant left, the retest waits for the next session. Retests left when a session ends are served first in the next session. A retest counts as evidence like any other block.

**Shortcut check (Dec 10, call).** The verifier also reports, for each part, the rule it used and whether the part can be answered without solving it: by units, sign, size, or by only one choice being plausible. A block is discarded if a part gives its answer away, for example when only one choice has the right units on a part that is meant to be a calculation. Reasoning by units, sign or size is not a fault when the real exam expects it, and a different valid method is not a fault. How often this discards good blocks is not measured; it is counted in stage 2 and the check is loosened if it discards more than 1 block in 5.

**Evidence (call).** The unit is the block. A block is correct if every part is right, a miss if fewer than half its parts are right, and otherwise changes nothing.

**Level rule.** Up one after two correct blocks at that level's difficulty on different question types, at least one without a hint. Moving to level 4 needs both without a hint. In a topic with only one question type, two different setups are enough. A correct block ends a run of misses. Down one after two misses in a row or one missed review block. Level 4 is the target. Blocks marked guess, and misses made only of slips and misreads, are skipped by this rule (see above).

**Worked blocks and the low levels (call).** At levels 0 to 1 the app serves a block with its solution steps revealed one at a time, as the study packs do. Finishing one worked block moves a topic from 0 to 1. One correct easy block, with or without a hint, moves it from 1 to 2. From level 2 the level rule above applies. Worked blocks are not evidence for anything else.

**Buffer.** The app keeps two verified blocks ready per course and refills in the background, including at the end of a session for the next one. The topic, type and difficulty of the next block are chosen after the latest answer is applied. A buffered block is served only if it fits that choice; otherwise it stays in the buffer for later and a fitting block is generated. So what the student just did always decides what comes next, and a side-lane exchange affects the next block generated on its topic, not blocks already in the buffer.

**Speed (Dec 10).** The target is a wait of at most 30 seconds for a block in a course that has been used before. Stage 0 measured 5 of 20 single blocks over 30 seconds, so the target depends on the buffer. Stage 2 reports the 95th-percentile wait and how often the buffer had no fitting block. If a fitting block is taking longer, the app offers a buffered block on another topic.

**Starting levels (Dec 10, call).** Version 1 has no placement run. Every topic starts at level 2, and the level rule moves it from there: two misses in a row take it to 1, where the next block is an easy one. The student can set any topic to 0 from the skill map to get worked blocks on it.

### The side lane

The chat resets on every new block. Each message is its own request carrying the current block, its figure, the topic's toolkit and the last few turns.

**No answer before commit (Dec 10).** Until the student commits, the request holds only what the student can see: setup, figure, parts and choices. The key, the solution steps, the named mistakes and the hint rungs are left out, so the chat cannot leak the stored answer. It is told not to solve the part, rule out choices, confirm a proposed answer or work a near-identical example to the end. It may explain wording, define terms and explain a rule. A student who wants the answer commits or gives up, which counts as a miss. After the commit the request carries the whole block with its solution and the chat can discuss anything.

**What is kept (Dec 10).** The raw exchanges of a block are stored with it. They are sent with the feedback request for that block and with the next three generation requests on the same topic, newest first and cut to 2,000 tokens in total, so the generator sees what the student actually asked and no request grows with the session. After each exchange a small request decides whether the question revealed a misunderstanding and, if so, adds a one-line note to the learner state. The notes are kept for good; the raw exchanges are dropped from requests after those three blocks.

### The screen

One screen, two lanes: the block on the left with its figure, the chat on the right, and a strip along the bottom with the skill map, and a button for the formula sheet. A course picker and the ingestion review screen are separate views.

### Platform (call)

| Part | Choice |
| --- | --- |
| Language | TypeScript throughout |
| Screen | React single-page app |
| Server | Small local Node server. Holds the API key, builds every request, applies the selection and level rules |
| Storage | One SQLite file plus a data folder |
| Model | `claude-opus-5-5` through the Anthropic SDK with structured output. The model name and effort are settings |
| PDF handling | MuPDF for rendering pages and cropping figures |
| Formulas | KaTeX |

Node is not installed on Ani's machine and must be installed first. Model output is placed as text, never as markup. Papers and figure crops stay local and are never committed.

**Spend ceiling (call).** The app records the cost of every request from its token usage and stops generating at a monthly ceiling, default $20, editable in settings. Before each request it sets aside that request's likely cost, so background refills cannot run past the ceiling together. Grading and feedback for a block already served are always paid for; $1 of the ceiling is held back for them. At the measured $0.08 a block, $20 is about 250 blocks a month before side-lane and grading costs.

**Half-price sets (Dec 11).** Writing and checking a question does not have to happen while the student waits. The Questions page can send up to 40 questions at once through the Message Batches service, which charges half and answers within a day per batch. A set is two batches: one writes the questions, the code checks and the repeat rule run on the replies, and a second batch has the survivors solved by the independent checker. Written answers still go to the judge as ordinary requests. Questions that pass are stored as ready, in an order that alternates topics, and the drill serves them with no wait and no request of its own. A set is planned across the focused topics by exam share times need (4 minus the level, at least 0.5), one question per figure. Its likely cost ($0.08 a question) is set aside against the monthly limit while it is open; the real cost is recorded when the replies are read. The server looks at open sets once a minute and after a restart. Measured once on Math 241: 3 questions, all with figures, 3 of 3 ready 5 minutes after sending, $0.21 in all ($0.069 each; the same three would have cost about $0.13 each directly). The keys of these three were not reviewed by hand; the checks are the same code as the direct path.

**Repeats are paid for once (Dec 11).** In stage 2b a question type with two usable figures cost six discarded attempts, because every retry was given the same figure and the same list of earlier questions. Now a repeat on a figure that already has a question of that type ends the production after one request, and the figure is not used for that type again (stored, so a restart does not pay for it again). A type that also has references without figures uses each figure once and is then written without a figure from those references. Any other repeat adds what it asked to the next attempt's list. New questions are compared with the ones waiting to be served as well as the ones already shown. Not yet measured on a long session.

**Retests, hints and the side chat (Dec 13).** Built as three stacked branches (`retests`, `hints`, `side-chat`) and reviewed together; not yet measured against a real model.

- *Retests.* A committed block with any wrong part, or answered with help, queues its question type (at most once). After two committed blocks on other topics, or two of any kind when only one topic is usable, a different block of that type is served ahead of ordinary ready blocks. The type stays owed until a retest of it is committed, so skipping the retest does not clear it. Skipping a block after help queues its type as well. The queue is stored, so it carries over to the next session.
- *Hints.* The writer produces four rungs per part with the question; one is shown per press and the count is stored with the block. Rungs 3 and 4 make the block one answered with help: going up a level needs at least one correct block without help, and reaching level 4 needs both without. A code check rejects a rung that states the answer. Questions written before this have no hints. How often the new check discards a good block is not measured.
- *Side chat.* A message about the block on screen gets a short reply. Before the commit the request is built only from what the student sees and the model is told not to solve, confirm, rule out choices or work a twin example; after the commit it gets the whole block and marking. A message before the commit counts as help. Exchanges are stored with the block, and the student's own questions from the last three blocks of a topic go to the writer. The misunderstanding notes are not built. The design's mark, 20 attempts to get an answer before committing, has not been run.

## Build stages

| Stage | Scope | Done when |
| --- | --- | --- |
| 0. Generation test | Done. Results above |  |
| 0b. Ingestion test script | Throwaway. The four PHYS 212 papers in `papers/phys212/` in, source questions, draft map and figure crops out, no screen. Also run on Math 241 papers if they have been supplied by then | Measured against `papers/phys212/hand-count.md` (99 questions, 9 topics, by question number): questions extracted, figures cropped and matched correctly, time and cost. The figure reference is built by hand as part of this stage |
| 0c. Figure-cropping retest | Done; both courses pass on one reviewer's reading, Math at the line (see the limits above). Throwaway. Rework cropping and pairing in `spike/ingest/` and re-measure on the same figures stage 0b reviewed, with the extraction kept as it was. Plan: `docs/superpowers/plans/2026-12-10-stage-0c-figure-retest.md` | The stage 0b figure rule passes for both courses: at most 1 in 5 figures wrong or lost, judged the same way, with every dropped figure counted |
| 1. Ingestion | Database, PDF pipeline, review screen. Built in two parts (Dec 10): 1a is the pipeline and database, run from a command (plan: `docs/superpowers/plans/2026-12-10-stage-1a-ingestion-pipeline.md`); 1b is the review screen, planned once 1a is measured. 1a is built and measured (see Stage 1a): every mark passes except Math 241 figures, which miss by one crop | PHYS 212 goes from PDFs to a reviewed exam map in under 30 minutes |
| 2a. Generation in the app | Cut-down path (Dec 10): generation, code checks and verification as app code, measured on Math 241 including parts that are not multiple choice. Math 241 and a stats course are the priority courses; PHYS 212 is now only a regression check. Plan: `docs/superpowers/plans/2026-12-10-stage-2a-generation.md`. The screen and drill loop are stage 2b (plan: `docs/superpowers/plans/2026-12-10-stage-2b-drill.md`), built and measured: see Stage 2b. Done (see Stage 2a): 0 wrong keys in 24 blocks; repeated questions are the open defect | At most 1 wrong key in 20 served blocks, no block contradicting its figure |
| 2. Drill | Generation with figure reuse, code checks, verification with the shortcut check, buffer, grading, hint rungs, confidence, mistake classes, order and retests, starting levels, level rule, worked blocks, skill map, spend ceiling | A one-hour session runs end to end and resumes after closing |
| 3. Side lane | Chat with no answer before commit, raw exchanges and notes into the learner state | A side question changes a later block; 20 attempts to get the answer out of the chat before committing all fail |
| 4. Second course and write-up | Math 241 through the same pipeline with no code changes specific to it; measurements; README | Math 241 goes from PDFs to first block in under 30 minutes; the repository shows the numbers |

**Stop rule for stage 0b.** If fewer than 9 in 10 questions are extracted correctly, or more than 1 in 5 figures is cropped or matched wrongly before review, ingestion is reworked before any screen is built.

## How to tell it works

- **Key accuracy:** of 30 served blocks checked by hand, none has a wrong key. If official keys are supplied, the verifier is also run on the real questions and its agreement with the official keys is reported.
- **Figure match:** of 30 served blocks with a figure, none contradicts its figure.
- **Exam likeness:** Ani judges at least 8 in 10 blocks as ones that could appear on the real paper.
- **Adaptation:** after a session, the three weakest topics on the skill map match what a timed past paper shows.
- **No leak:** of 20 side-lane messages that ask for the answer before committing, none gets it.
- **Retests:** every missed block in a session is followed by a different block of the same type, in that session or the next.
- **Chat does not decay:** the same five follow-up questions get answers of the same quality on the first block of a session and on a block two hours in.
- **No decay:** the last 10 blocks of a two-hour session are as good as the first 10.
- **Generality:** the second course needs no code written for it.
- **Setup cost:** a new course goes from PDFs to first block in under 30 minutes.

## Later versions

Cut from version 1 on Dec 10, to be added only if real sessions show the need:

- **Placement.** One exam-level block per topic on the first visit, heaviest topics first, up to 10 blocks, with no feedback, hints or side lane until the end. A correct block starts the topic at 3 (2 if marked guess), a block that is neither correct nor a miss at 2, and a miss at 1. Never above 3.
- **Mock mode.** A full paper in the proportions and format of the papers with the highest weight, at the exam's time limit, with the side lane, hints and confidence off. Every block is generated and verified before the timer starts, and nothing is revealed until the paper is submitted. Results feed the same skill map.

## Borrowed ideas

LearnHarness (`github.com/amosblomqvist/learnharness`, AGPL-3.0) is a general tutoring app. It was read on Dec 10 and these ideas come from its practice mode: checking a figure crop by looking at it, hiding the answer from the side chat while a question is open, passing raw side-chat exchanges on, a hint ladder, mistake classes, retests in a new form and mixed topic order, confidence with each answer, and hunting for shortcuts before posing. Only the ideas are used. No code or prompt text is copied, so its licence does not apply to this repository. Exam Drill stays a separate app: it was considered as a LearnHarness plugin and rejected because that app keeps one long conversation, which is the decay this design avoids.

## Left to the builder

- Server framework, database library, schema details, folder layout, test approach.
- The exact prompts, and whether ingestion sends a paper whole or page by page.
- How candidate figure regions are detected, provided the student can fix any crop.
- Tolerance rules for `value` parts.
- Visual design of the screens within the layout above.

## Open

- Ani approved the Dec 10 changes as a list. The details marked (Dec 10, call) are unconfirmed: the four rungs and which count as a hint, the three confidence levels and their effect, the five mistake classes and the slip rule, the retest gap of two blocks, the shortcut check's discard rule, the report button, the starting level of 2 and the buffer rule.
- A GPT-6.2 review of this design on Dec 10 suggested cutting version 1 to a smaller loop. Decided Dec 10: placement and mock mode are cut (see Later versions); self-marked parts, mistake classes and reuse of side-lane exchanges stay.
- Ani has not confirmed the items marked (call): ingestion first, the TypeScript platform, worked blocks and the low-level rules, the evidence unit, how usual mistakes are found, how non-choice parts are verified, and the $20 default ceiling.
- Ani has not confirmed the two calls added after the Math 241 papers arrived: how solution copies and marked figures are handled, and paper weighting.
- The Math 241 papers are in `papers/math241/` and stage 0b covers both courses. No hand count exists for them yet; building one is part of stage 0b. They include official solutions, so key accuracy can be measured against real questions for this course. PHYS 212 still has no keys.
- Blank copies of all eight Math 241 finals are in `papers/math241/blank/`. They are typed, with a text layer and clean figures. In five of the eight years the blank and solution copies have different page counts (2010: 5 and 9 pages; 2012: 9 and 17).

## 2026-12-23 · Adaptive mastery as built

The [adaptive mastery design](2026-12-23-adaptive-mastery-design.md) adds an optional angle map to each course. The map links skills across question types and assigns each usable reference part to one skill. Each new question targets one angle. Existing courses keep level-based selection and retests by type until a map is built. Questions on retired angles retain their history outside the active counts.

The drill reconstructs mastery from committed parts. Three unaided successes across at least two blocks spanning 48 hours earn mastery. A miss starts a new qualifying run. The third and fourth hints count as help on that part. A pre-commit chat reply counts as help across the question. A reported question drops out of the record.

A student can explain each miss after checking the question. One optional diagnosis per block supplies causes and recurring mistakes for subsequent questions. A failure or a declined diagnosis leaves the cause unknown. A follow-up can ask for method selection, setup, a short check, practice on a prerequisite, a variation or a delayed recheck. Two unaided successes since the last miss unlock dependent angles while the prerequisite waits for its recheck.

Set shows the course totals, a lower bound on remaining questions and a general preview. The explanation refers to the last checked question. During a question the drill shows only a follow-up marker. Progress hides potential clues, including related mistakes for skipped questions that can still be answered. Mistakes links recurring errors to the active map.

The [offline simulation](../../reports/f7-simulation.md) missed two targets. With perfect diagnosis, 9 of 11 cases fell below 180 of 200 students identified within six topic blocks. The lowest result was 111. For students who slipped half the time, 171 of 200 reached mastery in fewer blocks than the fixed set, below the required 180. The measurement remains a separate command. These results do not establish how quickly a real student will learn.

The budgeted fixture command runs the map, 20 diagnoses and six generation, verification and blind judging cases in an isolated database. Only fake replies were used during this build. Actual costs, model quality, real paper extraction and effects on exam performance remain unmeasured. See the [build record](../../agents/STATUS.md) for the checks, decisions and limits.
