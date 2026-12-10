# Stage 2a: Question Generation and Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app can produce a new exam-format block for a question type in the database, check it in code, verify it with an independent request, and this is measured on Math 241, including parts that are not multiple choice.

**Architecture:** New modules under `server/src/drill/`, each a pure step that takes the shared `ask` function: generate a block from a question type's real source questions and its figure; check it in code; have a second request solve it without the key; compare the two in code, with a small judging request only for typed formulas. `produceBlock` chains them with the retry rule. A measurement command runs this over chosen question types and writes the results to a git-ignored folder. Nothing is stored in the database yet and there is no screen; both come in stage 2b.

**Tech Stack:** As stage 1a: Node 24, TypeScript, `vitest`, `better-sqlite3`, `@anthropic-ai/sdk`, model `claude-opus-5-5`.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (sections Records, The drill loop steps 3 to 6, "Verifying parts that are not multiple choice", "Figure reuse rule", "Shortcut check", and "What has been measured").

**Scope.** This is the first half of the cut-down path to a usable drill. Math 241 is the priority course (Dec 10); a stats course follows once its papers are supplied. Left for later: hint rungs, confidence, mistake classes, retests, worked blocks, the buffer, storing questions, grading the student, every screen. The named mistake behind each wrong choice is kept, because it costs one field and the feedback needs it.

## Global Constraints

- Everything in stage 1a's Global Constraints still holds: no course-specific code in `server/src`; papers, `data/` and outputs stay local and git-ignored; the API key only from `ANTHROPIC_API_KEY`; no unit test makes a network request; maths is TeX between `$` signs; no attribution lines in commits; `npm test` passes before each commit.
- The verifying request never receives the key, the solution steps, the named mistakes or the generator's reply. It receives only what a student would see.
- A block is served only if every code check passes and the verifier agrees with the key on every part. Any disagreement, "none", "ambiguous", figure conflict or giveaway discards the whole block.
- Model and effort: `claude-opus-5-5`, medium effort for generating and verifying, low effort for judging.
- Likely cost set aside per request: `generate 0.08`, `verify 0.08`, `judge 0.01` dollars.
- A figure marked as having handwriting, or with check verdict `not_a_figure`, or with no image, is never used.
- Model replies are never trusted for structure beyond the JSON schema: a reply that names a part, choice or kind that does not exist discards the block; it never throws out of `produceBlock`.

## Review Focus

1. **The generator returns a part that does not fit its kind** (a choice part with one choice, a correct index out of range, a value part with no number): the block is discarded with a reason, not served and not a crash. Test in Task 2.
2. **The verifier writes the right answer in another form** (0.5 against a key of 1/2 on a value part; an integral with the order of integration swapped on an expression part): a value within tolerance agrees in code; an expression goes to the judge. Tests in Task 3.
3. **The verifier's reply leaves a part out, or labels it differently** ("Part a" for "a"): labels are matched with the forgiving rule from stage 1a, and a part still missing is a disagreement. Test in Task 3.
4. **A question type whose only figures are unusable** (marked, rejected, or missing): the type is skipped with a stated reason; a block is never generated without a figure for a type whose source questions have one. Test in Task 4.
5. **The spend ceiling is reached in the middle of the measurement run:** the run stops, and the results so far are written. Test in Task 4.

---

## File Structure

```
server/src/drill/
  block.ts      Block and part types, the generation reply schema, parseBlock
  generate.ts   generateBlock
  checks.ts     checkBlock
  verify.ts     verifyBlock, compareBlock
  judge.ts      judgeEquivalent
  produce.ts    produceBlock
server/src/measure/gentest.ts   the measurement run
server/src/db/records.ts        + typeForGeneration
server/src/llm/ask.ts           + three steps
server/src/cli.ts               + `npm run gentest`
```

---

### Task 1: Block types and generation

**Files:**
- Create: `server/src/drill/block.ts`, `server/src/drill/generate.ts`
- Modify: `server/src/llm/ask.ts` (steps `generate`, `verify`, `judge` with the likely costs above), `server/src/db/records.ts`
- Test: `server/test/block.test.ts`, `server/test/generate.test.ts`, additions to `server/test/db.test.ts` and `server/test/ask.test.ts`

**Interfaces:**
- Produces in `block.ts`:

```ts
type Difficulty = "easy" | "exam" | "stretch";
type PartBase = { label: string; prompt: string; steps: string[]; decidingStep: string };
type ChoicePart = PartBase & { kind: "choice"; choices: string[]; correct: number; mistakes: Array<string | null> }; // correct is 0-based; mistakes[i] is null at the correct index
type ValuePart = PartBase & { kind: "value"; answer: number; unit: string; tolerance: number }; // tolerance is relative
type ExpressionPart = PartBase & { kind: "expression"; answer: string };
type SelfMarkedPart = PartBase & { kind: "self_marked"; answer: string };
type Part = ChoicePart | ValuePart | ExpressionPart | SelfMarkedPart;
type Block = { setup: string; parts: Part[] };
const BLOCK_SCHEMA: object;
function parseBlock(reply: unknown): { block: Block } | { problems: string[] };
```

- The model-facing reply is flat, because the structured-output schema cannot branch on kind: `{ setup, parts: [{ label, prompt, kind, choices: string[], correct_choice: integer | null (1-based), mistakes: string[] (one per choice, empty string at the correct one), value: number | null, unit: string, tolerance: number | null, answer_text: string, steps: string[], deciding_step: string }] }`. `parseBlock` turns it into a `Block` or lists why it cannot (Review Focus 1). A missing tolerance on a value part becomes `0.02`.
- Produces in `records.ts`: `typeForGeneration(db, typeId): GenerationSource | null` where

```ts
type GenerationSource = {
  typeId: number; typeName: string; topicName: string; toolkit: string[]; usualMistakes: string[];
  kinds: Kind[];                      // every part kind seen in the type's source questions
  references: StoredQuestion[];       // source questions on papers that are not excluded and have no error, most recent paper first
  figures: StoredFigure[];            // usable figures of those questions: image present, not marked, verdict not "not_a_figure"
  needsFigure: boolean;               // true when any reference has a figure row, usable or not
};
```

- Produces in `generate.ts`: `generateBlock(args: { source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty; avoid: string[]; courseId: number; ask: Ask }): Promise<unknown>` (the raw reply, for `parseBlock`), `GENERATE_VERSION = 1`. The request holds the figure image if there is one, then one text block. Up to 3 references are shown in full with their official answers where stored.
- Instructions (the text block starts with this, followed by the topic, toolkit, usual mistakes, references, the figure's printed labels and description, the difficulty and the avoid list):

```
Write one new exam question block of the question type described below, for a student preparing for this exam.

- Match the reference questions from real past papers: the same format, length, notation and kinds of parts. Use only the kinds of parts the references use.
- It must be a new question: change the numbers, functions or what is asked. Do not copy a reference, and do not repeat anything in the list of questions already asked.
- Every part has exactly one correct answer that follows from the setup, the figure and the toolkit rules. Solve every part yourself before writing its answer.
- A choice part has the same number of choices as the references. Give correct_choice as the 1-based position of the correct one. Each wrong choice comes from one specific mistake a student would make; name that mistake in mistakes, in the same order as the choices, with an empty string for the correct choice. Do not list the choices inside the prompt text.
- A value part has one number as its answer, in the unit you state, and a relative tolerance (0.02 unless the question needs another).
- An expression part has a formula or short answer in answer_text. A self_marked part has the model solution in answer_text.
- steps is the worked solution, one step per entry. deciding_step is the one step that settles the answer.
- Write maths as TeX between $ signs, and write every number the same way throughout.
- Difficulty: easy means one rule applied directly; exam means the level of the references; stretch means one step beyond them.
```

- With a figure, this paragraph is added: `The figure shown above will be shown to the student with your question, exactly as it is. You may change only quantities stated in your text. Labels and values printed on the figure are fixed, and your text must agree with them. Refer to it as "the figure".` With slots: `The figure is a set of pictured options labelled <slots>. A matching part is a choice part whose choices are exactly those labels.` Without a figure: `There is no figure. Do not refer to one.`

- [ ] **Step 1: Write failing tests.**

```ts
test("a well-formed reply becomes a Block with a 0-based correct index and a null mistake at it", () => {});
test("a value part with no tolerance gets 0.02", () => {});
test.each([
  ["choice part with one choice"], ["correct_choice 0"], ["correct_choice past the last choice"], ["correct_choice null on a choice part"],
  ["mistakes shorter than choices"], ["value part with value null"], ["value part with a non-finite value"],
  ["expression part with empty answer_text"], ["no parts"], ["two parts with the same label"], ["empty prompt"],
])("%s is reported as a problem and no block is returned", () => {});
test("typeForGeneration returns usable figures only and says whether the type needs one", () => {
  // three figures on the type's questions: one ok, one marked, one not_a_figure -> figures has 1, needsFigure true
});
test("typeForGeneration leaves out questions on excluded or failed papers, newest paper first", () => {});
test("the request shows the figure image first, at most 3 references, and their official answers", () => {});
test("without a figure the request says there is none; with slots it lists them", () => {});
test("the avoid list and the difficulty are in the request", () => {});
test("generate, verify and judge set aside 0.08, 0.08 and 0.01", () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: block types and question generation from a question type`.

### Task 2: Code checks

**Files:**
- Create: `server/src/drill/checks.ts`
- Test: `server/test/checks.test.ts`

**Interfaces:**
- Consumes: `Block`, `GenerationSource` (Task 1).
- Produces: `checkBlock(block: Block, context: { kinds: Kind[]; hasFigure: boolean; slots: string[] }): string[]`, the list of problems; empty means the block passes.
- Rules, each producing one problem line naming the part:
  1. A choice part has at least 2 choices, and no two are equal after trimming and collapsing spaces.
  2. A choice part's prompt does not contain its own choices: a problem if two or more of its choice texts appear in the prompt, or the prompt has two or more markers of the form `(a)`, `(b)`, `A)`, `B.` at the start of a line or after a space.
  3. Every part's kind is in `context.kinds`.
  4. No number in scientific e-notation in any text (`6.0e-6`, `3E8`): numbers are written as TeX. Pattern: a digit, then `e` or `E`, an optional sign, then a digit, outside words.
  5. `$` signs are balanced in every text field (an even count, ignoring `\$`).
  6. With `hasFigure` false, no text contains "figure", "shown", "pictured", "diagram", "graph above" or "plot above" (case-insensitive, whole words).
  7. With `slots` not empty, every choice part whose choices are all slot labels uses exactly the slot labels, each once.
  8. A value part's tolerance is greater than 0 and at most 0.2.

- [ ] **Step 1: Write failing tests:** one passing block; one test per rule with a block that breaks only that rule, asserting exactly one problem that names the part's label; "shown" inside "is shown in the figure" passes when `hasFigure` is true.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: code checks for a generated block`.

### Task 3: Verification, comparison and the judge

**Files:**
- Create: `server/src/drill/verify.ts`, `server/src/drill/judge.ts`
- Test: `server/test/verify.test.ts`, `server/test/judge.test.ts`

**Interfaces:**
- Consumes: `Block` (Task 1), `normalLabel` in `server/src/ingest/labels.ts`, `Ask`.
- Produces:

```ts
type Solved = { label: string; status: "answered" | "none" | "ambiguous"; ownAnswer: string; choice: number | null; value: number | null; answerText: string; rule: string; giveaway: boolean };
type Verification = { parts: Solved[]; figureConflict: string; order: number[][] }; // order[i] is the shown order of part i's choices, as original indexes
function verifyBlock(args: { block: Block; figurePath: string | null; seed: number; courseId: number; ask: Ask }): Promise<Verification>;
function compareBlock(args: { block: Block; verification: Verification; courseId: number; ask: Ask }): Promise<{ agrees: boolean; reasons: string[] }>;
function judgeEquivalent(args: { prompt: string; key: string; answer: string; courseId: number; ask: Ask }): Promise<boolean>;
const VERIFY_VERSION = 1;
```

- `verifyBlock` sends the figure image if any and the setup and parts, with each choice part's choices shuffled by a seeded shuffle and numbered from 1. Nothing else from the block is sent. Instructions:

```
Solve the exam question below. You are checking it before it is given to a student, and it may be faulty.

For each part:
- First work out your own answer without looking at any choices, and write it in own_answer.
- For a choice part, then give choice as the number of the choice that matches your answer. If no choice matches, set status to "none". If more than one is correct, or the question cannot be answered as written, set status to "ambiguous". Otherwise status is "answered".
- For a value part, give value as a number in the unit the part asks for.
- For any other part, give your final answer in answer_text, with maths as TeX between $ signs.
- rule is the rule or method you used, in a few words.
- giveaway is true if the part can be answered without solving it: by units, sign or size alone, or because only one choice is plausible, when the part is meant to be a calculation. Reasoning by units, sign or size that the question intends is not a giveaway.
- Give each label exactly as it is written.

In figure_conflict, describe any disagreement between the text and the figure; leave it empty if there is none or there is no figure.
```

- `compareBlock`, per part, in the block's order; the block agrees only if every part does:
  - The verifier's part is found by `normalLabel`; a part with no reply is a disagreement (`"part <label>: no answer from the verifier"`).
  - status `none` or `ambiguous`, or `giveaway` true, is a disagreement.
  - choice: the chosen number, mapped back through `order`, equals `correct`.
  - value: `value` is a finite number and `|value - answer| <= tolerance * max(|answer|, 1e-9)`.
  - expression and self_marked: `judgeEquivalent` with the part's prompt, the key and the verifier's `answerText` returns true. The judge is called only for these kinds.
  - A non-empty `figureConflict` is a disagreement.
- `judgeEquivalent`: step `judge`, low effort, `maxTokens 2000`, reply `{ equivalent: boolean, reason: string }`. Instructions: `Two answers to the same exam question part are given below. Decide whether they are the same answer: mathematically equal, or stating the same result, allowing for different but equal forms, ordering and notation. They are not the same if one is more specific than the other in a way the question asks about, or if they differ in value, sign, limits or units.`

- [ ] **Step 1: Write failing tests** with a fake `ask`:

```ts
test("the verifier's request contains no key, steps, deciding step or mistake text", () => {
  // build a block whose key texts are unique marker strings; assert none appears in the request
});
test("choices are shown shuffled by the seed, and the chosen number maps back to the original index", () => {});
test("the same seed gives the same order", () => {});
test("a value of 0.5 agrees with a key of 0.5 at tolerance 0.02; 0.52 does not; a key of 0 is compared against 1e-9", () => {});
test("an expression part is sent to the judge with the key and the verifier's answer, and its verdict decides", () => {});
test("a choice or value part never calls the judge", () => {});
test.each([["none"], ["ambiguous"]])("status %s is a disagreement", () => {});
test("a giveaway on one part discards the block", () => {});
test("a figure conflict is a disagreement", () => {});
test("a reply labelled 'Part a' matches part 'a'; a part with no reply is a disagreement, not an error", () => {});
test("a choice number out of range is a disagreement, not an error", () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: verify a block without its key and compare the answers`.

### Task 4: Producing a block, and the measurement command

**Files:**
- Create: `server/src/drill/produce.ts`, `server/src/measure/gentest.ts`
- Modify: `server/src/cli.ts`, `package.json` (script `gentest`), `README.md` (one line for the command)
- Test: `server/test/produce.test.ts`, `server/test/gentest.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3, `OverCeiling`, `StoppedEarly`.
- Produces:

```ts
type Attempt = { outcome: "served" | "unparsable" | "failed checks" | "disagreed" | "stopped early"; reasons: string[]; block: Block | null; verification: Verification | null; seconds: number; dollars: number };
type Produced = { served: Block | null; figureId: number | null; attempts: Attempt[] };
function produceBlock(args: { db: Database; source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty; avoid: string[]; seed: number; courseId: number; ask: Ask }): Promise<Produced>;
```

- `produceBlock` makes at most 2 attempts (spec step 6: after two discards, give up on the type for now). Each attempt is generate, `parseBlock`, `checkBlock`, `verifyBlock`, `compareBlock`, stopping at the first failure. A `StoppedEarly` from any request ends that attempt as `stopped early`. `OverCeiling` is not caught. Dollars per attempt come from the spend rows added during it.
- Produces: `runGentest(db, args: { courseName: string; typeIds: number[] | null; types: number; perType: number; plant: boolean; outDir: string }, ask, log?): Promise<GentestReport>`.
  - With `typeIds` null, it takes the `types` question types of the course with the most reference questions (ties by id), skipping excluded types.
  - A type with `needsFigure` true and no usable figure is skipped and listed with the reason `no usable figure` (Review Focus 4).
  - For each type it produces `perType` blocks one after another at difficulty `exam`, rotating through the type's usable figures, and passing the setups of that type's earlier served blocks as `avoid`. Types run 3 at a time.
  - With `plant` true, for every served block and every choice part with at least 3 choices, the correct choice is deleted and `verifyBlock` is run on the altered block; the part passes the plant test if the verifier's status for it is `none` or `ambiguous`.
  - `OverCeiling` stops the run; what has been produced so far is still written, with `stopped: "over ceiling"` (Review Focus 5).
  - It writes `<outDir>/run.json` (everything, including every attempt, for the reviewer and the write-up) and `<outDir>/blocks.md` (each served block as a student would see it, with the figure's file path, followed by its key and steps under a "Key" heading).

```ts
type GentestReport = {
  types: Array<{ typeId: number; name: string; kinds: Kind[]; skipped: string | null; produced: number; served: number }>;
  blocks: number; served: number; attempts: number;
  discards: { unparsable: number; failedChecks: number; disagreed: number; stoppedEarly: number };
  plant: { parts: number; caught: number } | null;
  secondsPerServedBlock: { median: number; max: number };
  dollars: number; dollarsPerServedBlock: number; stopped: "over ceiling" | null;
};
```

- Command: `npm run gentest -- --course "<name>" [--types 6] [--per-type 4] [--type-ids 3,7,9] [--plant] [--out <dir>]` (default out `data/gentest/<course name with spaces as dashes>`), printing the report as JSON.

- [ ] **Step 1: Write failing tests** with a fake `ask` that answers by step:

```ts
test("a block that passes is served on the first attempt", () => {});
test("an unparsable reply, then a good one, is served on the second attempt with both attempts recorded", () => {});
test("two disagreements give no block and exactly two attempts", () => {});
test("a failed code check stops the attempt before any verify request", () => {});
test("a generate reply that stopped early is an attempt, not an error", () => {});
test("a type that needs a figure and has none usable is skipped with its reason and no request", () => {});
test("figures rotate and earlier served setups are passed as avoid", () => {});
test("the plant run deletes the correct choice and counts a 'none' as caught", () => {});
test("reaching the ceiling stops the run and still writes run.json with stopped set", () => {});
test("blocks.md shows the question before the key and never inside the question", () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass. `grep -rn -i -E "phys|math241|HE2" server/src` prints nothing.
- [ ] **Step 5: Commit** `feat: produce a verified block, and a command that measures it`.

### Task 5: Measure on Math 241

Run by the controller, because it needs the API key and spends money. Cap: $8. Set `spend_ceiling` to the month's spend so far plus $9.

- [ ] **Step 1: Choose 6 question types** from the Math 241 course in the database so that every part kind is covered: at least two types with `value` or `expression` parts, one whose figure is a set of pictured options, one with no figure, and the rest the types with the most reference questions. Record the ids and why.
- [ ] **Step 2: Run** `time npm run gentest -- --course "Math 241" --type-ids <ids> --per-type 4 --plant`. Record the report.
- [ ] **Step 3: Review the keys.** A fresh reviewer agent on the most capable model solves every served block from `blocks.md` and its figure, writing its own answers before reading the "Key" section, then marks each part's key right or wrong, each block as contradicting its figure or not, and each judged expression part's verdict as right or wrong. A second fresh reviewer re-solves every part the first marked wrong.
- [ ] **Step 4: Read 5 served blocks yourself** beside their reference questions, and note anything that does not look like the real paper.
- [ ] **Step 5: Write a "Stage 2a" section in the design doc** with a table of these numbers, each with how it was measured, what went wrong, and what was not measured. Commit `docs: stage 2a results`.

**Done when:**

| Check | Passes when |
| --- | --- |
| Key accuracy | at most 1 served block in 20 has a wrong key on any part (spec's stop rule), confirmed by the second reviewer |
| Figure match | no served block contradicts its figure |
| Planted errors | the verifier answers "none" or "ambiguous" for at least 19 in 20 parts whose correct choice was deleted |
| Not multiple choice | the marks above hold on the value and expression parts counted alone, with their count stated |
| Yield | at least half of the blocks asked for are served; the discard reasons are counted |
| Speed and cost | reported: median and max seconds, and dollars, per served block |

If key accuracy or figure match fails, stop and report before any fix. Exam likeness is for Ani to judge from `blocks.md`; the reviewers' opinion of it is reported but is not a mark.
