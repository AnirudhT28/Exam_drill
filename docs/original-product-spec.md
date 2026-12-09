# Exam Drill: Product Spec for the Local Web App

Dec 9, 2026 · @Anirudh tiwari

## Summary

Exam Drill is a single-user study app, run as a local web app on his own computer, that drills one student on exam-format questions chosen and written to fit what that student currently gets wrong. Version 1 is for Ani's own exams; it is also built as a software project he can show, in his own repository, structured so other students could be added later.

It replaces a method that works but is static: asking Claude for a 20 to 30 page study pack built from past papers. That method has four limits.

- **The pack cannot react.** Every student gets the same questions in the same order, whatever they already know.
- **Follow-up questions degrade.** Asking about the pack in the same chat fills the context window, and answers get worse.
- **Side questions go elsewhere.** A second chat window is needed for "why is this wrong?", and the two never share what they learn.
- **Rendering is rebuilt every time.** Each pack is generated as a fresh HTML page, so formula and diagram code is rewritten per pack.

The principle that stays from the packs: **the exam defines the syllabus.** Topics, weights and question formats come from past papers, and every question is new but written in the exam's own format.

## Goals, non-goals and anti-goals

**Goals**

- Every question is in the real exam's format, on a topic the past papers test, weighted by how often and for how many points it appears.
- The next question depends on the student's current level per topic and the mistakes they have made.
- Questions about the current problem are asked on the same screen, and what they reveal updates the student's record.
- Quality stays constant over a long session: no call carries the session history.
- Formulas and diagrams are drawn by fixed components built once. The model writes content as data, never as pages.
- A new course is set up by giving the app its past papers and formula sheet as PDFs.
- Progress is saved locally and survives closing the app.

**Non-goals for version 1**

- Other users, accounts, hosting on the internet or payment.
- A phone layout.
- Grading handwritten working.
- Teaching a course from zero. The app repairs and drills; first exposure stays with lectures and notes.

**Anti-goals (it has failed if this happens, even if it runs)**

- Questions that do not look like the real exam, or that test material the exam does not.
- A wrong answer key. One wrong key costs more trust than ten good questions earn.
- Flattering levels. A level goes up only on evidence the student could repeat in the exam.
- A tool that takes longer to set up for a course than writing the old study pack did.

## The experience

The app is one screen with two lanes: the drill on the left, and a side lane for questions on the right.

```
+--------------------------------------------------------------------+
| PHYS 212 Final    Topic: Displacement current    Level 2/5    12:40 |
+------------------------------------------+-------------------------+
| DRILL                                    | ASK                     |
|                                          |                         |
| A capacitor with circular plates of      | You: why isn't it the   |
| radius R = 0.20 m ...     [diagram]      | wire formula here?      |
|                                          |                         |
| 1) What is |B| at point P?               | Tutor: where is P       |
|   ( ) 1.13e-5 T                          | relative to the plates? |
|   ( ) 4.5e-6 T                           | What current passes     |
|   ( ) 1.8e-6 T                           | through your loop?      |
|                                          |                         |
| [Commit answer]   [Hint]   [Skip]        | [ type a question    ]  |
+------------------------------------------+-------------------------+
| Skill map: DC ##---  EM waves ###--  Polarization #----   [Mock]   |
+--------------------------------------------------------------------+
```

**A study session**

1. **Pick a course.** The first visit to a course runs a placement of 6 to 10 questions, one or two per topic, with no feedback until the end. It sets a starting level per topic.
2. **Drill.** The app serves one exam-format block at a time, chosen by the adaptive loop. The student commits an answer before seeing anything.
3. **Feedback.** A wrong answer shows which mistake leads to the chosen option, then asks one narrower question before revealing the solution. A right answer sometimes asks for the reason, to separate knowledge from a guess.
4. **Ask.** At any point the side lane answers questions about the current block. Before the student commits, it guides without giving the answer unless the student asks it to.
5. **End.** Closing the session shows what moved on the skill map and the three weakest high-value topics for next time.

**Mock mode** serves a full paper in the real exam's proportions and time limit, with the side lane and hints switched off. Results feed the same skill map.

## Data

Three records carry everything. They are plain structured data in a local database, and each can be exported as a file.

| Record | What it holds | Written by | Changes |
| --- | --- | --- | --- |
| Exam map | One per course and exam: topics, weights, formats, toolkit | The app's ingestion step, from past-paper PDFs; the student reviews it | Rarely |
| Question | One generated block: stem, parts, choices, solutions | The app, per question | Never after creation |
| Learner state | Level per topic, mistakes, history | The app, after every answer | Constantly |

**Exam map**

- **Exam facts:** format (multiple choice, written, mixed), length, time limit, allowed aids.
- **Topics:** name, share of past papers it appears on, typical points, and the past-paper questions it came from.
- **Question types per topic:** the recurring shapes (for PHYS 212 displacement current: field between plates, field beside the wire, rate of change of flux), each with two or three real examples as style references.
- **Toolkit per topic:** the rules needed, each marked as on the formula sheet or to be remembered.
- **Usual mistakes per topic:** the errors that produce the wrong answer choices on real papers.

**Question**

- Topic, question type and difficulty (easy, exam level, stretch).
- Stem, optional diagram specification, and one or more parts.
- Per part: the choices or expected answer, the correct one, and for each wrong choice the mistake that produces it.
- Solution steps, and the single step that decides the answer.

**Learner state**

- **Level per topic, 0 to 5:** 0 unseen, 1 recognises it, 2 follows a solution, 3 solves with a hint, 4 solves alone at exam level, 5 solves stretch variants.
- **Evidence per topic:** the last results with date, difficulty and whether a hint was used.
- **Mistake log:** which usual mistakes this student has made, with counts.
- **Notes from the side lane:** one-line records of misunderstandings the student revealed by what they asked.
- **Seen list:** question types and parameter patterns already served, so drills do not repeat.

## The adaptive loop

Each question is produced by a fresh, self-contained request to Claude. The request carries only the slice of the map and state that question needs, which is why quality does not fall as the session grows.

1. **Choose the topic.** Score each topic as exam weight × (4 − current level) and pick the highest. Every fourth question is instead a review of a topic already at level 3 or above, chosen by how long ago it was last tested.
2. **Choose the type and difficulty.** Pick a question type not recently seen. Difficulty is easy below level 2, exam level at 2 to 3, stretch at 4.
3. **Generate.** Send Claude the topic's toolkit, the style examples for that type, the usual mistakes, and the student's logged mistakes on this topic. Ask for one question record. Wrong choices must each come from a named mistake, and the student's own past mistakes are preferred.
4. **Verify.** A second request sees only the stem and solves it independently. If its answer differs from the key, the question is discarded and regenerated. No question is shown unverified.
5. **Serve and grade.** Multiple choice is graded by the app. Short typed answers are graded by Claude against the solution steps.
6. **Update the state.** Record the result, any mistake matched, and whether a hint was used. Then apply the level rule.
7. **Repeat.**

**Level rule.** A level rises by one after two correct answers at that level's difficulty on different question types, at least one without a hint. It falls by one after two misses in a row, or one failed review. Level 4 is the target, because it means solving alone at exam level.

**Side lane.** A question in the side lane is its own request: the current block, the topic's toolkit, and the last few side-lane turns. After each exchange, one small request asks whether the student's question reveals a misunderstanding and, if so, adds a one-line note to the state. Nothing else from the conversation is kept.

## Platform and constraints

The app runs on Ani's own computer and opens in the browser at a local address. All data stays on the machine except the requests sent to Claude. The stack below is a proposal, chosen to be conventional and easy to show; it is not yet agreed.

| Part | Proposed choice | What it means for the design |
| --- | --- | --- |
| Screen | A TypeScript and React single-page app | The two lanes, skill map and mock mode are ordinary components. |
| Server | A small local TypeScript server | It holds the API key, builds each request to Claude and applies the selection and level rules. The browser never sees the key. |
| Storage | One SQLite database file | Exam maps, questions and learner state are tables. Backing up or moving a course is copying a file. |
| Model | Claude through the API, with structured output | Each request is independent, which matches the fresh-request design. Usage is billed per request, separately from a Claude subscription. |
| Ingestion | Past-paper PDFs sent to Claude, which returns a draft exam map | The student reviews and corrects the draft before drilling starts. |
| Formulas | A maths typesetting library bundled with the app | Question text carries TeX; the screen renders it. |
| Diagrams | Fixed drawing components | The model sends a diagram specification (a type and its parameters), never drawing code. |

**Constraints to design around**

- **Running cost.** Each question costs two requests (generate, verify) plus grading and side-lane requests. Cost per study hour is unmeasured; stage 0 measures it.
- **Speed.** Time per question is unmeasured. The app prepares the next question while the student works on the current one.
- **Diagram coverage.** Only question types whose figure fits a fixed component can have a figure. Others are described in words or left out of the drill.
- **Ingestion quality.** Scanned or figure-heavy papers may map badly. The review step exists because a wrong map makes every later question wrong.
- **Model output is untrusted.** Text from Claude is placed as text, never as page markup.
- **Past papers are course material.** They stay on the local machine and are not published with the code.

## Approaches considered

The local web app was picked because it is the version Ani owns end to end: his code, his data, and a project he can show. It costs more build time than a page hosted inside Claude, and it will not be ready for exams this month.

| Approach | Time to first use | Strength | Weakness |
| --- | --- | --- | --- |
| Skill inside a Claude chat | An afternoon | No build | No fixed renderer, so pages are regenerated; no side lane; state saved by hand |
| Page hosted inside Claude | One to two days | Two lanes, fixed rendering, saved state, no setup or API cost | Lives in a Claude account, not a repository; limits untested; weak as a showable project |
| Terminal harness in a repository | A few days | Real code quickly | Formulas and diagrams render badly; no side lane |
| **Local web app (picked)** | Two to three weeks of evenings | Full control; PDF ingestion; style-match measurement; a showable project | Slowest to first use; needs an API key and pays per request |

The page hosted inside Claude remains the fallback if a usable tool is needed before the local app exists. The three records are the same in both.

## Build stages

The build starts with a throwaway script on one PHYS 212 topic, because the three biggest unknowns (speed, cost and answer-key accuracy) decide whether the rest is worth building. Stages 1 to 4 are planned for after the December exams.

| Stage | Scope | Effort | Done when |
| --- | --- | --- | --- |
| 0. Test script | One topic (PHYS 212 displacement current), generate and verify only, no screen | 2 to 3 hours | 20 questions generated; speed, cost and key accuracy measured |
| 1. Drill for one course | Database, hand-written PHYS 212 exam map, drill lane with formulas and diagrams, placement, level rule, skill map | 4 to 5 evenings | A one-hour session runs end to end and resumes after closing |
| 2. Side lane and mock mode | Side lane with notes into the learner state; timed mock papers | 3 to 4 evenings | A side question changes a later drill question; a timed mock runs |
| 3. Ingestion | PDFs in, draft exam map out, review screen; a second course with written answers (Math 241) | 4 to 5 evenings | Math 241 goes from PDFs to first question in under 30 minutes |
| 4. Measurement and write-up | Style-match and key-accuracy measurements on a fixed question set; README with results | 2 to 3 evenings | The repository shows the numbers and how they were produced |

**Stop rule for stage 0.** If more than 1 in 20 verified questions has a wrong key, or a question takes over 30 seconds to appear, the generate-and-verify design is reworked before any screen is built.

**How to tell it works**

- **Accuracy:** of 30 served questions checked by hand, none has a wrong key.
- **Exam likeness:** Ani judges at least 8 in 10 questions as ones that could appear on the real paper.
- **Adaptation:** after a session, the three weakest topics on the skill map match what a timed past paper shows.
- **No decay:** the last 10 questions of a two-hour session are as good as the first 10.
- **Setup cost:** a new course goes from past papers to first question in under 30 minutes.

## Open questions and calls made

**Open questions for Ani**

- [ ] **Timing.** This plan puts all building after the December exams. Is that right, or is a usable tool wanted before then (which points to the fallback)?
- [ ] **Stack.** TypeScript, React and SQLite are proposed. Is another stack preferred, for example to match the roles being applied for?
- [ ] **API spend.** Is paying per request acceptable, and is there a monthly ceiling the app should enforce?
- [ ] **Written answers.** For courses like Math 241, is typing a final answer enough, or must the app accept worked steps?
- [ ] **Scope of the first map.** Is the PHYS 212 final cumulative? The existing study guide covers lectures 22 to 24 only.

**Calls made in this spec (not yet agreed)**

- Level 4 of 5 is the target for every topic.
- Topic choice is exam weight × (4 − level), with every fourth question a review.
- Every question is verified by a second independent request before it is shown.
- The side lane withholds the answer before the student commits, unless asked.
- Diagrams come from a fixed set of components; question types that need other figures are described in words.
- Ingestion produces a draft the student must review, not a finished map.
- The stage 0 stop thresholds: 1 wrong key in 20, or 30 seconds per question.
