# Stage 2b: Math 241 Drill Screen and Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ani opens the app in a browser, picks Math 241, and drills new verified blocks one after another, with grading, feedback, levels per topic and progress that survives closing the app.

**Architecture:** The local Node server gains a session layer over the stage 2a generation code: a scheduler picks the next topic and question type, a small buffer produces the next block while the student works on the current one, and committed answers are graded and applied to per-topic levels, all stored in SQLite. A small HTTP API exposes this to a React page built with Vite. The server holds the API key and builds every model request; the page only shows data. The visual design is chosen by producing three directions and having an independent reviewer pick one against the brief.

**Tech Stack:** As before, plus `hono` and `@hono/node-server` for HTTP, `vite`, `react`, `react-dom`, `katex`, and `@testing-library/react` with `jsdom` for page tests.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (sections Records, The drill loop, Evidence, Level rule, Starting levels, Buffer, Speed, Report a block, The screen, Platform, and the Stage 2a results).

**Scope.** This is the cut-down drill: Math 241 only, every part kind. Left for later stages: hint rungs, confidence, mistake classes, retests, worked blocks, review blocks, the side chat, dragging a crop to fix it, topic and type editing, the formula sheet button, other courses' quirks. Kept from the full design because they are cheap and protect the record: commit and reveal as a whole block, the named mistake behind a wrong choice, "report a block", the spend ceiling.

## Global Constraints

- Everything in the stage 1a and 2a Global Constraints still holds (no course-specific code, local-only papers and data, key from `ANTHROPIC_API_KEY` only, no network in unit tests, TeX between `$` signs, no attribution lines in commits, a block is served only on full agreement).
- No key, solution step, deciding step, named mistake or correct flag leaves the server for a block before that block is committed. This holds for every API route, including errors.
- A block is committed as a whole. A committed block is never changed.
- Model output is placed in the page as text, never as markup: no `dangerouslySetInnerHTML` on model text except the HTML KaTeX itself produces from a TeX string, rendered with `throwOnError: false` and `trust: false`.
- The server listens on `127.0.0.1` only, default port `5175`.
- The page never calls the model provider; it calls only `/api/*` on its own origin.
- Levels: 0 to 5; every topic starts at 2. Difficulty by level: 0 to 1 `easy`, 2 to 3 `exam`, 4 to 5 `stretch`.
- Evidence: a block is correct if every part is right, a miss if fewer than half its parts are right, otherwise neutral. A reported block is no evidence.
- Existing databases must keep their data: schema changes are migrations, never a rebuild.
- The two skills in `.claude/skills/` are used where named: `frontend-design` for Tasks 6 and 7, `web-design-guidelines` for Task 8.

## Review Focus

1. **The student closes the tab or the server mid-block:** on return the same uncommitted block is shown again, with no second charge for it, and a block produced in the background is not lost. Test in Task 4.
2. **The model is slow or a block cannot be produced** (two discards, the ceiling, a network error): the screen says what happened and offers to try again or take another topic; it never waits silently, and the session is not corrupted. Tests in Tasks 4 and 7.
3. **A typed answer the grader must be lenient or strict about:** `0.5`, `.5`, `1/2` and `0,5` for a number; spaces and a trailing unit; an empty answer. A fraction and a decimal comma are accepted; an empty or unreadable answer is wrong, not an error. Test in Task 3.
4. **Committing twice, or committing answers for a block that is not the current one** (double click, two tabs): the second commit changes nothing and returns the first result. Test in Task 4.
5. **TeX the page cannot render, and very long or wide content:** the raw text is shown in place, the rest of the block still renders, and a wide formula or figure scrolls inside its own box at phone width. Test in Task 7.

---

## File Structure

```
server/src/db/migrations/001-drill.sql   new tables and columns
server/src/db/open.ts                    runs migrations by user_version
server/src/db/records.ts                 + question, attempt, level, figure-exclusion functions
server/src/drill/repeats.ts              similarity of a new block to blocks already served
server/src/drill/schedule.ts             chooseNext (pure)
server/src/drill/level.ts                evidenceOf, applyEvidence (pure)
server/src/drill/grade.ts                parseNumber, gradeBlock
server/src/drill/session.ts              current block, buffer, commit, report
server/src/http/app.ts                   the API (Hono), built from a db and an ask
server/src/http/serve.ts                 `npm start`
web/                                     Vite + React page: index.html, src/{main.tsx, api.ts, MathText.tsx, Drill.tsx, Feedback.tsx, SkillMap.tsx, Figures.tsx, tokens.css, app.css}
docs/design/2026-12-10-drill-screen.md   the design brief, the three directions, the review, the choice
```

---

### Task 1: Stop repeated questions

Stage 2a's open defect: 2 of 4 double-integral blocks were the same integral, and other blocks shared limits or integrals.

**Files:**
- Create: `server/src/drill/repeats.ts`
- Modify: `server/src/drill/produce.ts`, `server/src/drill/generate.ts`, `server/src/measure/gentest.ts`
- Test: `server/test/repeats.test.ts`, additions to `produce.test.ts`, `generate.test.ts`, `gentest.test.ts`

**Interfaces:**
- Produces: `fingerprint(block: Block): string[]` returns the block's maths: every `$…$` span in the setup, prompts, choices and answers, with all whitespace removed, lower-cased, de-duplicated; spans shorter than 4 characters are dropped.
- Produces: `similarity(a: string[], b: string[]): number` is the Jaccard index of the two sets (0 when both are empty).
- Produces: `isRepeat(block: Block, earlier: Block[]): { repeat: boolean; of: number | null; score: number }` is true when the similarity to any earlier block is at least `REPEAT_AT = 0.6`, or when the block has a value or expression part and its ordered list of value answers and expression answers equals an earlier block's and the similarity is at least `0.3`.
- `produceBlock` gains `earlier: Block[]` (blocks of the same question type already served to this student, newest first). After `checkBlock` passes and before any verify request, a repeat ends the attempt with a new outcome `"repeat"` and the reason `repeats an earlier block (similarity <score>)`. `MAX_ATTEMPTS` becomes 3.
- `generateBlock`'s `avoid` entries are now built by a new exported `summaryOf(block: Block): string`: the setup followed by each part's prompt, cut to 400 characters. The instructions' second bullet gains this sentence: `The list of questions already asked shows what this student has seen: use a different function, region, curve or set of numbers from every one of them, not the same one reworded.` `GENERATE_VERSION` becomes 2.
- `GentestReport.discards` gains `repeat: number`; gentest passes each type's earlier served blocks.

- [ ] **Step 1: Write failing tests:**

```ts
test("two blocks with the same integrals and different wording are a repeat", () => {});
test("the same shape with a different integrand and limits is not a repeat", () => {});
test("equal value answers with similarity 0.3 or more are a repeat; equal answers on unrelated maths are not", () => {});
test("spans shorter than 4 characters are ignored, so sharing $x$ and $y$ is not similarity", () => {});
test("a repeat ends the attempt before any verify request, and the next attempt is made", () => {});
test("three discarded attempts give no block", () => {});
test("avoid entries are the setup and prompts, cut to 400 characters", () => {});
test("gentest counts repeats and still satisfies attempts === served + sum of discards", () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: detect and avoid repeated questions`.

### Task 2: Storage for the drill

**Files:**
- Create: `server/src/db/migrations/001-drill.sql`
- Modify: `server/src/db/open.ts`, `server/src/db/records.ts`, `server/src/types.ts`
- Test: additions to `server/test/db.test.ts`

**Interfaces:**
- `openDb` applies `schema.sql` to an empty database, then every file in `migrations/` whose number is above `PRAGMA user_version`, in order, each in one transaction that also sets `user_version`. A database created by stage 1a (version 0, tables present) is migrated in place with its rows kept.
- New tables and columns:

| Table | Columns |
| --- | --- |
| `question` | `id`, `course_id`, `topic_id`, `type_id`, `figure_id` null, `difficulty`, `block_json`, `status` (`ready`, `served`, `committed`, `reported`), `created_at`, `served_at` null, `committed_at` null, `seconds_to_produce`, `answers_json` null, `result_json` null |
| `topic_level` | `course_id`, `topic_id`, `level` default 2, `streak_json` default `'[]'`; primary key (`course_id`, `topic_id`) |
| `figure` | + `excluded` default 0 |

- Produces in `records.ts`: `addQuestion(db, row): number`, `questionById(db, id): QuestionRow | null`, `currentQuestion(db, courseId): QuestionRow | null` (the one with status `served`), `readyQuestions(db, courseId): QuestionRow[]` (oldest first), `markServed(db, id, at: Date)`, `commitQuestion(db, id, answers, result, at: Date)` (only from `served`; returns false otherwise), `reportQuestion(db, id)`, `servedBlocksOfType(db, courseId, typeId): Block[]` (served, committed and reported, newest first), `lastTopics(db, courseId, n): number[]` (topic ids of the most recently served blocks, newest first), `levelsOf(db, courseId): Array<{ topicId: number; name: string; share: number; level: number; streak: Evidence[] }>` (every topic of the course, with the default level when no row exists), `setLevel(db, courseId, topicId, level, streak)`, `figuresForReview(db, courseId): Array<StoredFigure & { paper: string; question: string; excluded: boolean }>` (flagged verdicts first, then by id), `setFigureExcluded(db, figureId, excluded)`.
- `typeForGeneration` also leaves out excluded figures. `QuestionRow` and `Evidence = "correct" | "miss" | "neutral"` go in `types.ts`.

- [ ] **Step 1: Write failing tests:** a stage 1a database (built in the test by applying only `schema.sql` and inserting a course and a figure) is migrated on open, keeps its rows, and has `user_version` 1; opening again changes nothing; round trips for every new function; `commitQuestion` on a `ready` or already `committed` question returns false and changes nothing; `levelsOf` returns level 2 for a topic with no row; an excluded figure is not offered by `typeForGeneration`.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: migrations and storage for generated questions, levels and figure exclusion`.

### Task 3: Scheduling, levels and grading

**Files:**
- Create: `server/src/drill/schedule.ts`, `server/src/drill/level.ts`, `server/src/drill/grade.ts`
- Test: `server/test/schedule.test.ts`, `server/test/level.test.ts`, `server/test/grade.test.ts`

**Interfaces:**
- `difficultyFor(level: number): Difficulty` per Global Constraints.
- `chooseTopic(topics: Array<{ topicId: number; share: number; level: number; usable: boolean }>, lastTopicId: number | null): number | null`: among usable topics other than `lastTopicId` (unless it is the only usable one), the highest `share * (4 - min(level, 4))`; ties by lower topic id. If every score is zero, the usable topic served longest ago is not known here, so the lowest topic id other than `lastTopicId` is returned. `usable` means the topic has at least one question type that is not excluded and can be generated.
- `chooseType(types: Array<{ typeId: number; references: number; servedCount: number }>): number`: the type with the lowest `servedCount`; ties by more `references`, then lower id.
- `evidenceOf(partsRight: boolean[]): Evidence`: all right is `correct`; fewer than half right is `miss`; otherwise `neutral`.
- `applyEvidence(state: { level: number; streak: Array<{ evidence: Evidence; typeId: number; difficulty: Difficulty }> }, next: { evidence: Evidence; typeId: number; difficulty: Difficulty }): { level: number; streak: … }`:
  - Up one (to at most 5) when the streak, with `next` added, holds two `correct` blocks at `difficultyFor(level)` on different question types with no `miss` between them; the streak is then cleared.
  - Down one (to at least 0) when `next` is a `miss` and the entry before it, ignoring `neutral` entries, is also a `miss`; the streak is then cleared.
  - A `correct` ends a run of misses. `neutral` changes nothing but is kept. The streak keeps the last 6 entries.
- `parseNumber(text: string): number | null`: accepts an optional sign, digits with `.` or `,` as the decimal mark, scientific forms `1.2e-3` and `1.2 x 10^-3` (also `×` and `\times`), a simple fraction `a/b`, and surrounding spaces; a trailing unit word is ignored when the rest parses; anything else, and an empty string, is null.
- `gradeBlock(args: { block: Block; answers: Array<{ label: string; choice?: number; text?: string; selfMark?: boolean }>; courseId: number; ask: Ask }): Promise<{ parts: Array<{ label: string; right: boolean; reason: string }>; evidence: Evidence }>`: choice by index (0-based, as shown in original order); value by `parseNumber` and the part's tolerance (same formula as `compareBlock`); expression by `judgeEquivalent` with the setup, an empty answer being wrong without a request; self-marked by the student's `selfMark`. A missing answer is wrong. A judge error other than `OverCeiling` marks the part with `right: false` and the reason `could not be graded`, and the block's evidence is then `neutral`.

- [ ] **Step 1: Write failing tests.** For `parseNumber`:

```ts
test.each([["0.5", 0.5], [".5", 0.5], ["0,5", 0.5], ["1/2", 0.5], [" -3 ", -3], ["1.2e-3", 0.0012], ["1.2 x 10^-3", 0.0012], ["1.2 × 10^3", 1200], ["12 m", 12], ["3/0", null], ["", null], ["abc", null], ["1/2/3", null]])("%s", (text, want) => {});
```

  For the rest: the scheduler never picks the last topic when another is usable, picks it when it is the only one, and follows share × (4 − level); `chooseType` prefers the least served; `evidenceOf` for 3 of 3, 1 of 3, 2 of 3, 1 of 2 (neutral), 0 of 1; level goes up on two correct blocks on different types and not on the same type twice; a miss between them resets; two misses in a row go down and a neutral between them does not break the run; level stays within 0 to 5; grading for each kind including a missing answer, a fraction on a value part, an expression sent to the judge with the setup, and a judge failure giving `neutral`.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: topic choice, level rule and grading`.

### Task 4: The session: current block, buffer, commit, report

**Files:**
- Create: `server/src/drill/session.ts`
- Test: `server/test/session.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3, `produceBlock`, `typeForGeneration`, `questionTypesOf`.
- Produces:

```ts
type StudentBlock = { questionId: number; topic: string; type: string; difficulty: Difficulty; figure: { id: number } | null; setup: string;
  parts: Array<{ label: string; kind: Kind; prompt: string; choices: string[]; unit: string }> };   // nothing else from the block
type Feedback = { questionId: number; evidence: Evidence;
  parts: Array<{ label: string; right: boolean; reason: string; yourAnswer: string; correctAnswer: string; mistake: string | null; steps: string[]; decidingStep: string }>;
  level: { topic: string; before: number; after: number } };
type NextResult = { state: "block"; block: StudentBlock } | { state: "preparing"; topic: string; sinceSeconds: number } | { state: "failed"; reason: string } | { state: "over ceiling" };
function makeSession(db: Database, ask: Ask, now?: () => Date): {
  next(courseId: number): NextResult;                       // never awaits a model request
  commit(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | { error: "not current" }>;
  report(courseId: number, questionId: number): { ok: boolean };
  skipTopic(courseId: number): void;                        // after a failure: choose another topic for the block being prepared
  idle(): Promise<void>;                                    // resolves when no production is running; for tests
};
```

- Behaviour:
  - `next`: if a question has status `served`, it is returned again (Review Focus 1). Otherwise the oldest `ready` question is marked served and returned. Otherwise production is started if not running and `preparing` is returned; a production that ended with no block gives `failed` with its attempts' reasons until `next` or `skipTopic` is called again, which starts a new production.
  - Production picks the topic with `chooseTopic` (last topic = the most recently served or ready block's topic), the type with `chooseType`, the difficulty from the topic's level, the next usable figure of the type in rotation, and `earlier` from `servedBlocksOfType`; a served block is stored with status `ready`.
  - The buffer: whenever a block is marked served, and after every commit, production is started until 2 questions are `ready`. Only one production runs at a time per course. Because the same topic is never chosen twice in a row, the block being prepared never depends on the answer in progress; the level used is the one stored when production starts.
  - `commit`: only for the question with status `served`; otherwise, if that question is already committed, its stored feedback is returned unchanged (Review Focus 4), else `{ error: "not current" }`. It grades, stores answers and result, applies the evidence to the topic's level, and returns the feedback with each part's correct answer, the named mistake for a chosen wrong choice, and the steps.
  - `report`: a served or committed question becomes `reported`; if it was committed, its evidence is removed by recomputing the topic's level and streak from the topic's remaining committed questions in order, starting from level 2.
  - `OverCeiling` during production gives `over ceiling` from `next` until the month's spend allows a request again.
  - On start, a production that was interrupted by a restart leaves no row; `ready` and `served` rows are kept and used.

- [ ] **Step 1: Write failing tests** with a fake `ask` whose replies can be held back until released:

```ts
test("the first call says preparing, and the block appears once production finishes", async () => {});
test("a served block is returned again by next until it is committed, with no new generate request", async () => {});
test("a new session on the same database returns the same served block and keeps ready blocks", async () => {});
test("the student block has no key, steps, deciding step, mistakes or correct index", async () => {
  // serialise the StudentBlock and assert none of the block's key strings or the property names correct, answer, steps, decidingStep, mistakes, tolerance appear
});
test("while a block is being answered the buffer fills to two ready blocks on other topics, one production at a time", async () => {});
test("the same topic is never served twice in a row when another is usable", async () => {});
test("commit grades, stores, moves the level and returns the key and steps", async () => {});
test("a second commit of the same block returns the first feedback and does not move the level again", async () => {});
test("commit for a block that is not current returns not current", async () => {});
test("a production with no block gives failed with reasons, and skipTopic prepares another topic", async () => {});
test("over the ceiling, next says so and makes no request", async () => {});
test("reporting a committed block undoes its effect on the level", async () => {});
test("the earlier blocks of the type are passed to production, newest first", async () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: drill session with a buffer, commit and report`.

### Task 5: The HTTP API and `npm start`

**Files:**
- Create: `server/src/http/app.ts`, `server/src/http/serve.ts`
- Modify: `package.json` (scripts `start`: `tsx server/src/http/serve.ts`; `dev`: server and Vite together), `README.md`
- Test: `server/test/http.test.ts`

**Interfaces:**
- Produces: `makeApp(db: Database, ask: Ask, opts?: { webDir?: string }): Hono`. Tests call `app.request(...)`; no port is opened in tests.
- Routes, all JSON, all under `/api`:

| Route | Returns |
| --- | --- |
| `GET /courses` | `[{ id, name, topics, questions }]` |
| `GET /courses/:id/map` | `{ topics: [{ topicId, name, share, level }], spentThisMonth, ceiling }` |
| `POST /courses/:id/next` | `NextResult` |
| `POST /courses/:id/skip-topic` | `NextResult` |
| `POST /courses/:id/commit` body `{ questionId, answers }` | `Feedback`, or 409 `{ error: "not current" }` |
| `POST /courses/:id/report` body `{ questionId }` | `{ ok }` |
| `GET /figures/:id/image` | the PNG, only for a figure of a known course; 404 otherwise |
| `GET /courses/:id/figures` | figures for review, flagged first: `{ id, paper, question, verdict, excluded }` |
| `POST /figures/:id/excluded` body `{ excluded }` | `{ ok }` |

- A request body that does not match its shape gets 400 with `{ error }` naming the field; an unknown course gets 404; an unexpected error gets 500 with `{ error: "something went wrong" }` and the detail only in the server log. No error body contains block content.
- `serve.ts`: opens `data/exam-drill.sqlite` (or `--data <dir>`), makes one `makeAsk` and one session, serves `web/dist` for every other path when it exists, listens on `127.0.0.1:5175` (or `--port`), prints the address, and exits with a clear message when `ANTHROPIC_API_KEY` is not set.

- [ ] **Step 1: Write failing tests:** each route's happy path against an in-memory database and a fake `ask`; `next` before commit contains no key material (same assertion as Task 4, on the response text); commit twice returns identical bodies; bad bodies give 400; an unknown course and an unknown figure give 404; a figure image is served with `content-type: image/png`; an error thrown inside the session gives 500 with the fixed message.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: local HTTP API for the drill`.

### Task 6: Choose the visual design

Run by the controller with subagents. Ani asked for whichever direction is best reviewed.

- [ ] **Step 1: Write the brief** in `docs/design/2026-12-10-drill-screen.md`: the user (one engineering student revising for a multivariable calculus final, on a laptop, in sessions of an hour or more), the job of the screen (read a question with its figure, answer it, see what was wrong, keep going), the content (TeX-heavy text, one figure cropped from a real exam page on a white background, up to seven parts of four kinds, a feedback state with steps), the constraints (figures are black on white and must stay legible; waits of about 30 seconds must feel accounted for; works at phone width; light and dark), and what it must not be (a generic dashboard, a chat app).
- [ ] **Step 2: Three directions.** Dispatch three designer subagents in parallel, each loading the `frontend-design` skill and given the brief plus a different starting constraint (one led by typography, one by the figure, one by the feedback state). Each writes one self-contained static HTML file under `docs/design/directions/` showing the drill screen in three states (answering, waiting for the next block, feedback) with the same realistic made-up content, and a half-page rationale with its tokens (4 to 6 colours, typefaces, layout).
- [ ] **Step 3: Review.** A fresh reviewer on the most capable model, loading the `frontend-design` skill, opens the three files, scores each against the brief (legibility of maths and figure, clarity of the three states, distinctiveness, phone width, accessibility) and names one winner with the changes it still needs. The reviewer is not told which constraint produced which file.
- [ ] **Step 4: Record** the scores, the winner and the required changes in the design document. Commit `docs: drill screen design brief, three directions and the choice`.

### Task 7: The page

**Files:**
- Create: `web/index.html`, `web/vite.config.ts`, `web/src/main.tsx`, `web/src/api.ts`, `web/src/MathText.tsx`, `web/src/Drill.tsx`, `web/src/Feedback.tsx`, `web/src/SkillMap.tsx`, `web/src/Figures.tsx`, `web/src/tokens.css`, `web/src/app.css`
- Modify: `package.json` (scripts `build:web`, `dev`), `tsconfig.json` or a `web/tsconfig.json`, `vitest.config.ts` (a `jsdom` project for `web/`)
- Test: `web/test/MathText.test.tsx`, `web/test/Drill.test.tsx`, `web/test/Feedback.test.tsx`

**Interfaces:**
- Consumes: the Task 5 API, and the chosen direction's tokens and layout from Task 6. Load the `frontend-design` skill before writing any style.
- `MathText({ text })`: splits on unescaped `$`, renders the maths spans with KaTeX and the rest as text; a span KaTeX cannot render is shown as its raw text (Review Focus 5).
- Views:
  - **Course picker:** the courses, each with its topic and question counts; with one course it is skipped.
  - **Drill:** the block (topic, type and difficulty in one quiet line; setup; figure; parts). Choice parts are radio groups, value parts a text field with its unit beside it, expression parts a text field with a live `MathText` preview, self-marked parts a text area. One "Check answers" button commits the block; it is disabled until every choice and value part has an answer, and a confirm is asked if an expression or self-marked part is empty.
  - **Feedback:** each part marked right or wrong with the student's answer, the correct answer, "This answer can come from: …" for a wrong choice, and the steps; a self-marked part shows the model solution and "I had this right" (see below). Then the level change for the topic, "Next question", and "This question is wrong", which reports the block after a confirm.
  - **Waiting:** while `next` says `preparing`, the screen shows what is being prepared and for how long, polling once a second; `failed` shows the reason with "Try again" and "Another topic"; `over ceiling` shows the spend and ceiling.
  - **Skill map:** a strip with every topic, its level and exam share, always visible on the drill screen.
  - **Figures:** a separate view listing figures, flagged first, each with its image, paper and question, and an "Exclude" toggle.
- **Self-marked parts.** There is still one commit per block. The commit carries the student's text for a self-marked part with `selfMark: false`; the feedback then shows the model solution beside it and offers "I had this right". That calls a route this task adds, `POST /api/courses/:id/self-mark` with body `{ questionId, label, right }`, backed by a new session method `selfMark(courseId, questionId, label, right)`. It is allowed once per self-marked part of a committed block; it re-grades the block's evidence with that mark and recomputes the topic's level the way `report` does. Its tests go in `session.test.ts` and `http.test.ts`.

- [ ] **Step 1: Write failing tests:** `MathText` renders `$x^2$` as KaTeX and plain text as text, shows raw text for `$\badcommand{$`, and treats `\$5` as a dollar sign; text containing `<img onerror>` appears as text; the drill view disables "Check answers" until choice and value parts are answered; committing shows the feedback from a fake API with the named mistake; the waiting view shows the topic and offers both buttons on `failed`; a self-marked part offers "I had this right" after commit and calls the route once.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.** Follow the chosen direction; state in the report anything that had to differ from it.
- [ ] **Step 4: Run `npm test`, `npm run typecheck` and `npm run build:web`.** Expected: pass; `web/dist` is built and git-ignored.
- [ ] **Step 5: Commit** `feat: drill screen, feedback, skill map and figure review page`.

### Task 8: Audit, a real session, and the numbers

Run by the controller. Cap: $6. Set `spend_ceiling` to the month's spend so far plus $7.

- [ ] **Step 1: Audit the page** with the `web-design-guidelines` skill over `web/src`; have the Task 7 implementer fix what it finds; a scoped re-review.
- [ ] **Step 2: Start the server** on the real database and open the page in the preview browser. Check by eye, at desktop and phone width, in light and dark: a block with a figure, the waiting state, feedback, the skill map, the figures view. Save screenshots under `docs/design/screens/` only if they show no paper content (generated questions are fine; real figures are not: blur or leave them out).
- [ ] **Step 3: Run a 12-block session through the API** with a script that answers as a student who gets about two thirds right: record the wait before each block (the time from `next` first saying `preparing` to a block; zero when one was ready), repeats (`isRepeat` across the 12), levels before and after, discards and their reasons, and dollars. Stop the server after block 5, start it again, and confirm block 6 is the block that was current.
- [ ] **Step 4: Re-run the repeat check from stage 2a:** `npm run gentest -- --course "Math 241" --type-ids 34,33,32 --per-type 4` and have a reviewer say how many of the 12 blocks repeat another.
- [ ] **Step 5: Write a "Stage 2b" section in the design doc** with the numbers and how each was measured, what went wrong, and what Ani still has to judge. Commit `docs: stage 2b results`.

**Done when:**

| Check | Passes when |
| --- | --- |
| A session runs end to end | 12 blocks served, answered and graded through the API with no error |
| Resume | after a restart the current block and the ready blocks are still there, with no extra request for them |
| No answer leak | no API response before commit contains key material (unit tests, plus a search of the session's recorded responses) |
| Waiting | the wait before a block is zero for at least 8 of the 12 blocks; the longest wait is reported |
| Repeats | at most 1 of the 12 gentest blocks repeats another on the reviewer's reading (stage 2a: about 6 of 12 for these types) |
| Key accuracy | not re-measured; stage 2a's result stands for the unchanged verifier |

Ani then uses it for a real study session; exam likeness and whether the feedback helps are his to judge.
