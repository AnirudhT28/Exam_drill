# Results, decisions and limits

## What was measured

Nothing here shows that anyone learns faster. No student has used the app for a real exam yet. What has been measured is whether the parts do what they are meant to.

**Simulated students** (`npm run simulate`; no model involved). Each student is a written rule, for example "cannot set up one angle until it has had two follow-ups of the right kind". 200 students per case went through the app's real selection rules on a made-up course of 12 angles, and through three other ways of choosing questions. The targets were fixed before the code was written.

| Student | This app | Fixed set, same for everyone | Random |
| --- | --- | --- | --- |
| No weakness | 36 | 36 | 82 |
| One weakness in method or set-up | 39 | 91 | 110 |
| One missing earlier skill | 39 | 66 | 95 |
| Two weaknesses | 42 | 93 | 120 |
| One weakness, every cause read wrongly | 41 | 85 | 107 |

Median questions until every angle is mastered. [Full tables](reports/f7-simulation.md) and [what they do not show](reports/f7-findings.md).

Two targets were missed, and are left as they are:

- **Finding the weakness within 6 questions:** target 90% of students, measured 55 to 78%. The app checks earlier skills first, which delays the first question on the weak one.
- **Fewer questions than the fixed set for 90% of students:** met in 10 of 11 cases. For a student who slips only half the time it was 85.5%, because some never slipped and tied. In that same case 40 of 200 weak angles were called mastered too early: three right answers are not enough evidence for a student like that.

**The real model, on the made-up course** (one run, $0.80; [report with every question](reports/realcheck-2026-12-30.md)):

| Check | Result |
| --- | --- |
| Cause of a miss matches the cause each of 20 written cases was built around | 19 of 20 |
| Question written and passed the separate solver, for each of the six purposes | 6 of 6 |
| A judge shown only the question picks the mistake it was written for | 4 of 6 (a guess is right 1 in 4) |
| Angle map: hand-written angles the model's map also has | 12 of 12, though it built 18 |

Twenty cases is a first look, not an accuracy figure.

**Answer keys.** On an earlier version, two reviewers solved 55 question parts written from a real calculus final before opening the keys, and found none wrong. The reviewers were the same model family as the writer, so that number is weaker than it looks.

## Decisions

- **A second request checks every key, and disagreement discards the question.** A wrong key costs more trust than a slow question. It adds about a quarter to the cost of each question.
- **A typed line, not a photo of working.** One line is quick to give and cheap to read. It tells the app less than the working would.
- **Nothing that could cue the answer is shown before you commit.** That includes the reason a follow-up was chosen, because knowing "this one is about your sign error" would make the result worthless as evidence.
- **Targets before measurements.** The simulation's pass marks were written first, and the two that failed were reported rather than moved.
- **Questions can be prepared ahead at half price.** A live question costs about 10 cents and takes 30 to 45 seconds. A set sent to the batch service costs about half and is ready with no wait, but cannot react to mistakes you have not made yet.

## Limits

- No real student has used it for an exam. Whether it raises a score is unknown.
- Since the angle map was added it has only run on a made-up course.
- Figures are reused from the papers, never drawn. About one crop in five from scanned papers is wrong and has to be excluded by hand.
- The original past-paper questions are used as references only. Serving them as practice is not built.
- One student, one computer. No accounts and no hosting.
- Reading 8 papers took about 6 minutes and $8.
