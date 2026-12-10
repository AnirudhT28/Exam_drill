# Stage 1a: Ingestion Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command takes a course's past-paper PDFs to a draft exam map, source questions and checked figure crops in a local SQLite database.

**Architecture:** A TypeScript Node package at the repository root. `server/src` holds small modules (database, PDF, image, model wrapper, one file per ingestion step) and a pipeline that runs the steps per paper, records each finished step, and skips it on a rerun. Every model request goes through one wrapper that records its cost and enforces the spend ceiling. The Python spike in `spike/ingest/` is the reference: prompts, constants and tests are ported from it, not reinvented.

**Tech Stack:** Node 24 LTS, TypeScript (ESM, strict), `tsx`, `vitest`, `better-sqlite3`, `mupdf` (MuPDF's official WASM build), `sharp`, `@anthropic-ai/sdk`. Model `claude-opus-5-5`.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (sections Records, Ingestion, Platform, Stage 0b, Stage 0c).

**Scope.** Stage 1 of the spec is split in two. This plan (1a) is the pipeline and database, driven from a command. Stage 1b is the review screen and the HTTP server, planned after 1a is measured, because its screens depend on what this stage stores. Not in 1a: the review screen, formula sheets, papers that exist only as a solution copy (no blank), the drill loop.

## Global Constraints

- Python spike code under `spike/` is not changed. It stays runnable.
- No course-specific code: no course name, paper name or question number appears in `server/src`.
- Past papers stay local. `papers/`, `data/` and `spike/out/` are git-ignored. No test committed to the repository contains paper text or images; tests that need real papers skip when `papers/` is absent.
- The API key is read only from the `ANTHROPIC_API_KEY` environment variable. It is never written to a file, logged, or placed in a test.
- No unit test makes a network request. Every step takes its `ask` function as a parameter and tests pass a fake.
- A box is `[x0, y0, x1, y1]` in fractions of the page, origin top left.
- Maths in stored text is TeX between `$` signs.
- Model, prices and effort: `claude-opus-5-5`, $4 per million input tokens, $20 per million output tokens, medium effort for extraction, map, pairing and solving, low effort for the figure check and figure description.
- Spend ceiling: default $20 per calendar month, with $1 held back (the pipeline stops at $19).
- Commits carry no `Co-Authored-By` trailer and no "Generated with" line.
- Run tests with `npm test`. All tests pass before each commit.

## Review Focus

1. **A file that is not a readable PDF** (wrong type, truncated, password-protected): that paper is marked failed with a message naming the file, and the other papers finish. Test in Task 10.
2. **A run that is interrupted and started again**, or the same PDF added twice: no duplicate papers, questions or figures, and no model request is paid for twice. Test in Task 10.
3. **A model reply that points at a page or numbered box that does not exist, or gives an empty or inverted box:** that figure is dropped and counted; the question is kept. Test in Task 6.
4. **The spend ceiling is reached mid-run:** the run stops before the next request, reports what is left, and a later run with a higher ceiling continues from there. Tests in Tasks 5 and 10.
5. **A page with no candidate regions, and a scanned paper with no text layer:** extraction still runs and returns questions with no figures or with model-drawn boxes. Tests in Tasks 3 and 6.

---

## File Structure

```
package.json  tsconfig.json  vitest.config.ts
server/src/
  types.ts            Box, Kind, Effort and the record types shared across modules
  db/schema.sql       all tables
  db/open.ts          openDb(path)
  db/records.ts       typed read and write functions; the only file with SQL
  pdf/render.ts       renderPages, renderPage, cropFigure
  pdf/regions.ts      candidateRegions
  image/draw.ts       annotatePage, closeUp
  image/ink.ts        edgeMoves
  llm/ask.ts          makeAsk: one structured request, cost recorded, ceiling enforced
  ingest/extract.ts   extractPaper
  ingest/check.ts     checkFigure
  ingest/describe.ts  describeFigure
  ingest/map.ts       buildMap, repairMap, topicShares
  ingest/solve.ts     solveQuestion
  ingest/pair.ts      extractAnswers
  ingest/pipeline.ts  ingestCourse
  ingest/export.ts    exportSpikeShape
  cli.ts              `npm run ingest`, `npm run export`
server/test/          one test file per source file, plus fixtures.ts
data/                 git-ignored: exam-drill.sqlite, courses/<id>/{papers,pages,figures,work}
```

---

### Task 1: Toolchain and project skeleton

Node is not installed on this machine and there is no Homebrew.

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `server/src/types.ts`, `server/test/smoke.test.ts`, `server/test/fixtures.ts`
- Modify: `.gitignore` (add `node_modules/`, `data/`), `README.md` (a "Run it" section: install Node, `npm install`, `npm test`)

**Interfaces:**
- Produces: `npm test` (runs `vitest run`), `npm run typecheck` (`tsc --noEmit`).
- Produces in `server/test/fixtures.ts`:
  - `makePdf(pages: string[]): Uint8Array` builds a PDF with one US Letter page (612 by 792 points) per entry; each entry is a PDF content stream, for example `"0 0 0 rg 100 500 200 150 re f"`.
  - `makePng(width: number, height: number, ink: Array<[x0: number, y0: number, x1: number, y1: number]>): Promise<Buffer>` builds a white greyscale PNG with black rectangles (the port of `make_ink_png` in `spike/tests/fixtures.py`).
  - `tmpDir(): string` returns a fresh temporary directory removed after the test.
- Produces in `server/src/types.ts`: `type Box = [number, number, number, number]`, `type Kind = "choice" | "value" | "expression" | "self_marked"`, `type Effort = "low" | "medium"`.

- [ ] **Step 1: Install Node 24 LTS for the user, without sudo.** Download the `darwin-arm64` tarball named in `https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt`, check its SHA-256 against that file, unpack it to `~/.local/node`, and add `export PATH="$HOME/.local/node/bin:$PATH"` to `~/.zshrc` if that line is not already there. Verify: `node -v` prints `v24.` and `npm -v` prints a version.
- [ ] **Step 2: Create the package.** `"type": "module"`, `"private": true`, scripts `test`, `typecheck`, `ingest` (`tsx server/src/cli.ts ingest`), `export` (`tsx server/src/cli.ts export`). TypeScript `strict`, `module` and `moduleResolution` `NodeNext`, `noUncheckedIndexedAccess` on. Install the Tech Stack packages at their current versions and commit `package-lock.json`.
- [ ] **Step 3: Write the failing smoke tests** in `server/test/smoke.test.ts`. They pin the three native or WASM libraries on this machine and the MuPDF calls Task 3 depends on:

```ts
test("mupdf opens a generated PDF and reports its pages", () => {
  const doc = mupdf.Document.openDocument(makePdf(["", ""]), "application/pdf");
  expect(doc.countPages()).toBe(2);
});
test("a mupdf Device sees a filled rectangle with its bounds", () => {
  // page.run(new mupdf.Device({ fillPath(path, evenOdd, ctm) { ... } }), mupdf.Matrix.identity)
  // 100 500 200 150 re: x 100..300, and y 142..292 from the top of a 792-point page
  expect(seen).toHaveLength(1);
  expect(seen[0].map(Math.round)).toEqual([100, 142, 300, 292]);
});
test("sharp reads back the ink placed by makePng", async () => {
  const { data, info } = await sharp(await makePng(40, 30, [[10, 5, 20, 15]])).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([40, 30]);
  expect(data[5 * 40 * info.channels + 10 * info.channels]).toBe(0);
  expect(data[0]).toBe(255);
});
test("better-sqlite3 opens an in-memory database", () => {
  expect(new Database(":memory:").prepare("select 1 as n").get()).toEqual({ n: 1 });
});
```

- [ ] **Step 4: Run `npm test`.** Expected: fails because the fixtures do not exist.
- [ ] **Step 5: Implement the fixtures** until the smoke tests pass. If the MuPDF `Device` callback names or the bounds call differ from the test comment, read the `mupdf` package's type definitions and adjust the test's wiring, keeping its two assertions. If MuPDF's WASM build cannot report path bounds at all, stop and report: Task 3 depends on it.
- [ ] **Step 6: Run `npm test` and `npm run typecheck`.** Expected: 4 passed; no type errors. `spike/.venv/bin/python -m pytest spike/tests -q` still passes (120).
- [ ] **Step 7: Commit** `chore: TypeScript project skeleton with library smoke tests`.

### Task 2: Database

**Files:**
- Create: `server/src/db/schema.sql`, `server/src/db/open.ts`, `server/src/db/records.ts`
- Test: `server/test/db.test.ts`

**Interfaces:**
- Produces: `openDb(path: string): Database` creates the file and its folder if missing, applies `schema.sql` when the database is empty, sets `foreign_keys = ON` and `journal_mode = WAL`. `":memory:"` is accepted.
- Tables and columns (ids are integer primary keys; `*_json` columns hold JSON text; every child row is deleted with its parent):

| Table | Columns |
| --- | --- |
| `setting` | `key` primary key, `value` |
| `course` | `id`, `name` unique, `created_at` |
| `paper` | `id`, `course_id`, `stem`, `kind` (`blank` or `solution`), `blank_id` (the blank paper a solution copy belongs to, else null), `sha256`, `pdf_path`, `page_count`, `weight` real default 1, `excluded` default 0, `facts_json`, `error`; unique (`course_id`, `sha256`) |
| `page` | `paper_id`, `number` (1-based), `image_path`, `regions_json`; primary key (`paper_id`, `number`) |
| `source_question` | `id`, `paper_id`, `position`, `ref` (such as `3-5`), `first_number`, `setup`, `type_id` null |
| `source_part` | `id`, `question_id`, `position`, `label`, `prompt`, `kind`, `choices_json`, `points`, `official_answer`, `official_steps_json`, `answer_legible`, `unofficial_answer`, `mistakes_json` |
| `figure` | `id`, `question_id`, `part_id` null, `position`, `page`, `box_json`, `start_box_json`, `source` (`region` or `model`), `slots_json`, `verdict` (null, `ok`, `two_figures`, `unsettled`, `not_a_figure`), `reason`, `image_path`, `printed_json`, `description`, `marked` default 0 |
| `topic` | `id`, `course_id`, `name`, `toolkit_json`, `usual_mistakes_json` |
| `question_type` | `id`, `topic_id`, `name`, `excluded` default 0 |
| `spend` | `id`, `at` (ISO time), `course_id` null, `step`, `tokens_in`, `tokens_out`, `dollars` |
| `step_done` | `course_id`, `scope`, `step`, `signature`; primary key (`course_id`, `scope`, `step`) |

- Produces in `records.ts` (each takes the database first): `createCourse(name)`, `courseByName(name)`, `addPaper({courseId, stem, kind, blankId, sha256, pdfPath})` returning the existing row when the hash is already in the course, `papersOf(courseId)`, `setPaperError(paperId, error | null)`, `setPages(paperId, pages)`, `pagesOf(paperId)`, `replaceQuestions(paperId, questions: ExtractedQuestion[]): void` (deletes the paper's questions, parts and figures, then inserts), `questionsOf(paperId): StoredQuestion[]` (with parts and figures, in position order), `updateFigure(figureId, fields)`, `setPartAnswers(partId, fields)`, `replaceMap(courseId, map: ExamMap): void`, `mapOf(courseId)`, `stepDone(courseId, scope, step, signature): boolean`, `markStep(courseId, scope, step, signature)`, `addSpend(row)`, `spentThisMonth(now: Date): number`, `getSetting(key, fallback)`, `setSetting(key, value)`.
- `ExtractedQuestion`, `ExamMap` and `StoredQuestion` are defined in `types.ts` by this task, matching the shapes in Tasks 6 and 8.

- [ ] **Step 1: Write failing tests** `server/test/db.test.ts`: a round trip for each write function; `addPaper` twice with one hash returns the same id and leaves one row; `replaceQuestions` twice leaves one set of rows; deleting a course leaves every other table empty; `stepDone` is false for a different signature and true for the same one; `spentThisMonth(new Date("2027-01-15"))` ignores a row dated `2026-12-31` and sums two rows dated in January 2027.
- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: SQLite schema and record functions`.

### Task 3: PDF rendering, candidate regions and crops

Port of `render_pages`, `render_page`, `candidate_regions` and `crop` in `spike/ingest/pdf.py`, with the same constants: `MERGE_GAP = 12`, `MIN_SIZE = 40`, `MAX_PAGE_FRACTION = 0.8`, `PAD = 6` (PDF points); pages at 110 dpi for the model, 200 dpi for measuring and cropping.

**Files:**
- Create: `server/src/pdf/render.ts`, `server/src/pdf/regions.ts`
- Test: `server/test/pdf.test.ts`

**Interfaces:**
- Produces: `class UnreadablePdf extends Error` (thrown for a file MuPDF cannot open, one that needs a password, and one with no pages; the message names the file).
- Produces: `renderPages(pdfPath: string, outDir: string, dpi = 110): Promise<string[]>` writing `<stem>-<page, two digits>.png`; `renderPage(pdfPath, page, outPath, dpi = 200): Promise<string>`; `cropFigure(pdfPath, page, box: Box, outPath, dpi = 200): Promise<string>`; `candidateRegions(pdfPath: string): Box[][]` (one list per page).
- Regions come from the bounds of every filled path, stroked path and image the page draws, collected with a MuPDF `Device`; text is ignored. Filtering, merging and padding follow `_page_regions` and `_merge` exactly.

- [ ] **Step 1: Write failing tests.** Port every `candidate_regions`, `render_pages`, `render_page` and `crop` test from `spike/tests/test_pdf.py` with the same numbers, using `makePdf`. Add:

```ts
test("a page with nothing drawn has no regions", () => {
  expect(candidateRegions(write(makePdf([""])))).toEqual([[]]);
});
test("a file that is not a PDF is reported as unreadable, with its name", () => {
  expect(() => candidateRegions(writeText("notes.pdf", "hello"))).toThrow(UnreadablePdf);
  expect(() => candidateRegions(writeText("notes.pdf", "hello"))).toThrow(/notes\.pdf/);
});
test("regions match the Python spike on the local PHYS 212 papers", () => {
  // skipped unless papers/phys212/regions-spike.json exists
  // same number of regions per page; every coordinate within 0.005
});
```

- [ ] **Step 2: Make the parity file** (git-ignored, local only): run from the repository root

```bash
spike/.venv/bin/python -c "
import glob, json, os
from spike.ingest.pdf import candidate_regions
out = {os.path.basename(p): candidate_regions(p) for p in sorted(glob.glob('papers/phys212/HE2-*.pdf'))}
json.dump(out, open('papers/phys212/regions-spike.json', 'w'))"
```

- [ ] **Step 3: Run `npm test`.** Expected: the new tests fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run `npm test`.** Expected: pass, with the parity test running (not skipped) on this machine. If parity fails on count for a page, compare what the Device reports with `page.get_drawings()` for that page and fix the collection, not the tolerance.
- [ ] **Step 6: Commit** `feat: render pages, find figure regions and crop with MuPDF`.

### Task 4: Image helpers: numbered boxes, close-up, edge measurement

Port of `annotate_page` and `close_up` in `spike/ingest/pdf.py` and of `edge_moves` in `spike/ingest/gaps.py`. Not ported: `candidate_lines`, `label_layout` and the line and label drawing in `close_up`, which the final stage 0c protocol does not use.

**Files:**
- Create: `server/src/image/draw.ts`, `server/src/image/ink.ts`
- Test: `server/test/draw.test.ts`, `server/test/ink.test.ts`

**Interfaces:**
- Produces: `annotatePage(pngPath, boxes: Box[], outPath): Promise<void>` draws each box in red with its 0-based index at its top left; the output has the input's pixel size.
- Produces: `closeUp(pagePng, box: Box, window: Box, outPath): Promise<void>` writes the window of the page, long side 1400 px, with the box outlined in red, 3 px.
- Produces: `edgeMoves(pagePng, box: Box, opts?): Promise<EdgeMoves>` where `EdgeMoves = { cuts: Record<Side, boolean>; tighten: Record<Side, number | null>; extend: Record<Side, number | null>; window: Box }`, `Side = "top" | "bottom" | "left" | "right"`. Defaults: `pad 0.15`, `minBand 3`, `inset 12`, `inkBelow 245`, `speckle 0.002`.

- [ ] **Step 1: Write failing tests.** Port the three `edge_moves` tests in `spike/tests/test_gaps.py` (`test_an_edge_cutting_a_text_line` for all four sides, `test_a_clean_edge_can_take_in_a_label_beyond_it`, `test_edge_moves_window_is_clipped_and_content_past_it_is_ignored`) and the pixel-size and outline tests for `annotate_page` and `close_up` in `spike/tests/test_pdf.py`, with the same numbers. Add one parity test, skipped unless `papers/phys212/HE2-14SP.pdf` exists: for the page-2 box `[0.687, 0.059, 0.952, 0.19]`, `edgeMoves` on the 200 dpi render equals the Python `edge_moves` result within 0.002 per value (compute the Python value once and paste it into the test as numbers).
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.** Read pixels with `sharp(...).greyscale().raw()`. Draw with an SVG overlay through `sharp().composite()`.
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: numbered page boxes, figure close-up and edge measurement`.

### Task 5: Model wrapper with the spend ceiling

Port of `spike/ingest/llm.py`. Before writing it, load the `claude-api` skill and check the TypeScript SDK's parameter names for streaming and structured output against the Python call in `spike/ingest/llm.py`.

**Files:**
- Create: `server/src/llm/ask.ts`
- Test: `server/test/ask.test.ts`

**Interfaces:**
- Produces:

```ts
type Step = "extract" | "check" | "describe" | "map" | "solve" | "pair";
type Content = Array<{ type: "text"; text: string } | { type: "image"; path: string }>;
type AskRequest = { step: Step; courseId: number | null; content: Content; schema: object; effort?: Effort; maxTokens?: number };
type Ask = (request: AskRequest) => Promise<unknown>;
class OverCeiling extends Error {}
class StoppedEarly extends Error { reason: string }
function makeAsk(db: Database, send?: Send, now?: () => Date): Ask;
```

- `Send` is the one function that touches the network: `(body) => Promise<{ text: string; stopReason: string; tokensIn: number; tokensOut: number }>`. The default streams with `@anthropic-ai/sdk`; tests pass a fake.
- Likely cost per step, set aside before the request and released after: `extract 0.60`, `pair 0.40`, `map 0.60`, `solve 0.05`, `check 0.04`, `describe 0.03` dollars.
- Rule: the request is refused with `OverCeiling` when `spentThisMonth + amounts set aside by requests in flight + this step's likely cost > ceiling - 1`, where the ceiling is `getSetting("spend_ceiling", "20")`. Every reply, including one that stopped early, is recorded with `addSpend`.
- Defaults: `effort "medium"`, `maxTokens 64000`. A reply whose stop reason is not `end_turn` throws `StoppedEarly`. Images are sent as base64 PNG.

- [ ] **Step 1: Write failing tests** with a fake `Send`:

```ts
test("records the cost of a reply at $4 and $20 per million tokens", async () => {
  // fake returns tokensIn 1_000_000, tokensOut 100_000
  expect(spentThisMonth(db, now)).toBeCloseTo(6.0);
});
test("refuses a request that could pass the ceiling less the $1 held back", async () => {
  setSetting(db, "spend_ceiling", "1.50");
  await expect(ask({ step: "extract", ...rest })).rejects.toThrow(OverCeiling); // 0 + 0.60 > 0.50
  expect(sent).toBe(0);
});
test("requests in flight count against the ceiling together", async () => {
  setSetting(db, "spend_ceiling", "2.50"); // room for two extracts (1.20), not three (1.80)
  const results = await Promise.allSettled([1, 2, 3].map(() => ask({ step: "extract", ...rest })));
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
});
test("a reply that stopped early is paid for and raises StoppedEarly", async () => { /* stopReason "max_tokens" */ });
test("the reply text is parsed as JSON and returned", async () => { /* '{"a":1}' -> { a: 1 } */ });
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: model wrapper with recorded cost and a spend ceiling`.

### Task 6: Extraction

Port of `spike/ingest/extract.py`: one request per paper holding every page image with numbered red boxes. Three changes to the reply, all from "Not covered" in the spec's stage 0c section. None has been measured; Task 11 measures them.

**Files:**
- Create: `server/src/ingest/extract.ts`
- Test: `server/test/extract.test.ts`

**Interfaces:**
- Consumes: `renderPages`, `candidateRegions` (Task 3), `annotatePage` (Task 4), `Ask` (Task 5).
- Produces: `extractPaper(args: { pdfPath: string; workDir: string; courseId: number; ask: Ask }): Promise<{ pages: Array<{ number: number; imagePath: string; regions: Box[] }>; questions: ExtractedQuestion[]; facts: PaperFacts; dropped: number }>`, `EXTRACT_VERSION = 1`.

```ts
type ExtractedFigure = { page: number; box: Box; source: "region" | "model"; slots: string[] };
type ExtractedPart = { label: string; prompt: string; kind: Kind; choices: string[]; points: number | null; figures: ExtractedFigure[] };
type ExtractedQuestion = { ref: string; firstNumber: number; setup: string; parts: ExtractedPart[]; figures: ExtractedFigure[] };
type PaperFacts = { format: string; timeLimitMinutes: number | null; allowedAids: string };
```

- Reply schema: the spike's, with `id` and `first_number` kept as the model-facing names, plus a top-level `facts` object (`format`, `time_limit_minutes`, `allowed_aids`), and each figure as `{ page, region_ids: integer[], box: number[] | null, slots: string[] }`.
- Instructions: the spike's text, with the Figures section replaced by:

```
Figures:
- Attach a figure to a part when only that part uses it. Otherwise attach it to the question.
- Give page as the 1-based page number. In region_ids, list every numbered red box that holds part of the figure, including a box around values or labels printed beside it. The program joins them into one crop. Set box to null.
- Only if no numbered box covers the figure, leave region_ids empty and give box as [x0, y0, x1, y1] in fractions of the page (0 to 1, origin top left).
- When the answer options of a part are pictures, return the whole set of pictures as one figure: list every option's box in region_ids, and give the option labels in slots, in reading order. The part's choices are those labels. For any other figure, slots is empty.
- A table of numbers is not a figure. Copy it into the setup or prompt as a TeX array, and do not list it as a figure.

Exam facts:
- In facts, give format (one line on how the paper is answered, such as "multiple choice, 5 options, machine graded"), time_limit_minutes (null if not printed) and allowed_aids (what the cover page allows, empty if not stated).
```

- Resolving a figure in code: ids outside the page's regions are discarded; the box is the union of the remaining regions and `source` is `region`; with none remaining, the model's box is used and `source` is `model`. A figure is dropped, and `dropped` incremented, when its page is not in the paper, when it has neither a valid region nor a box, or when its box is not four numbers with `x0 < x1`, `y0 < y1` inside 0 to 1 after clamping.

- [ ] **Step 1: Write failing tests** with a fake `ask` and a `makePdf` paper of two pages, the first with two drawn rectangles:

```ts
test("joins every listed region into one box", async () => { /* region_ids [0, 1] -> union of both regions, source "region" */ });
test("uses the model's box when no region is listed", async () => { /* source "model" */ });
test("drops a figure on a page that does not exist, and keeps the question", async () => { /* page 9 -> dropped 1, questions 1 */ });
test("drops a figure with an unknown region and no box", async () => { /* region_ids [7], box null */ });
test("drops an inverted or empty box", async () => { /* box [0.5, 0.5, 0.2, 0.9] */ });
test("a paper with no drawn regions still sends one request with every page", async () => { /* makePdf(["", ""]) -> 2 images in content */ });
test("returns the exam facts and keeps slots", async () => {});
test("a reply that stopped early propagates StoppedEarly", async () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: extract source questions and figures from a paper`.

### Task 7: Figure check and figure description

`checkFigure` is the port of `refine_figure` in `spike/ingest/refine.py` (protocol version 3): up to 4 rounds, low effort, `maxTokens 2000`, the same instructions, schema, `_facts`, `_moved` and stopping rules. `describeFigure` is new (spec, Ingestion step 5).

**Files:**
- Create: `server/src/ingest/check.ts`, `server/src/ingest/describe.ts`
- Test: `server/test/check.test.ts`, `server/test/describe.test.ts`

**Interfaces:**
- Consumes: `renderPage`, `cropFigure` (Task 3), `closeUp`, `edgeMoves` (Task 4), `Ask` (Task 5).
- Produces: `checkFigure(args: { pdfPath; page; box: Box; slots: string[]; context: string; workDir; key: string; courseId; ask: Ask; rounds?: number }): Promise<{ box: Box | null; verdict: "ok" | "two_figures" | "not_a_figure" | "unsettled"; rounds: number; reason: string }>`, `CHECK_VERSION = 1`. `box` is null only for `not_a_figure`.
- Produces: `figureContext(question: ExtractedQuestion): string`, the port of `figure_context` in `spike/ingest/refine_run.py` (cut to 1,500 characters).
- One change from the spike: when `slots` is not empty, the bullet beginning "When the figure is one of a set of pictured answer options" is replaced by: `This figure is a set of pictured answer options labelled <slots joined by ", ">. The whole set, every option with its label, is one figure. Do not answer two_figures for it.`
- Produces: `describeFigure(args: { imagePath; context: string; courseId; ask: Ask }): Promise<{ printed: string[]; description: string; handwriting: boolean }>`, low effort, `maxTokens 2000`, `DESCRIBE_VERSION = 1`. Instructions:

```
This is a figure cut out of an exam page, with the question it belongs to below.
- printed: every label and value printed on the figure, each as its own entry, copied exactly, with maths as TeX between $ signs. Empty if nothing is printed.
- description: two or three sentences saying what the figure shows, written so that someone who cannot see it could follow the question.
- handwriting: true if anything on the figure is written by hand.
```

- [ ] **Step 1: Write failing tests.** Port every test in `spike/tests/test_refine.py` to `checkFigure` with the same scripted replies and expected results (the port of `FakeAskSeq` goes in `fixtures.ts`). Add: a figure with `slots ["A", "B"]` sends the replacement sentence and not the original bullet; `describeFigure` sends one image and returns the parsed reply.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: check each figure crop and describe it`.

### Task 8: Exam map and the solving pass

Port of `spike/ingest/exam_map.py`, with a repair step so the stored map is always valid, and a solving pass that has no limit on the number of choices (stage 0b found the spike dropped choices past the tenth).

**Files:**
- Create: `server/src/ingest/map.ts`, `server/src/ingest/solve.ts`
- Test: `server/test/map.test.ts`, `server/test/solve.test.ts`

**Interfaces:**
- Consumes: `Ask` (Task 5), record types (Task 2).
- Produces:

```ts
type ExamMap = { topics: Array<{ name: string; toolkit: string[]; usualMistakes: string[]; types: Array<{ name: string; questionKeys: string[] }> }> };
function buildMap(args: { questions: Array<{ key: string; question: ExtractedQuestion }>; courseId: number; ask: Ask }): Promise<ExamMap>;
function repairMap(map: ExamMap, keys: string[]): { map: ExamMap; moved: string[] };
function topicShares(db: Database, courseId: number): Array<{ topicId: number; name: string; share: number }>;
```

- A key is `<paper stem>:<question ref>`. `buildMap` sends the spike's instructions and schema and returns `repairMap(...).map`.
- `repairMap`: a key that appears more than once keeps its first place; an unknown key is removed; a key in no type goes to a topic named `Unsorted` with one type named `Unsorted` (created only when needed); empty types and topics are removed. `moved` lists every key it touched.
- `topicShares`: for each topic, the sum of `paper.weight` over its questions on papers that are not excluded and have no error, divided by the same sum over all topics. Shares sum to 1; with no questions the result is empty.
- Produces: `solveQuestion(args: { question: StoredQuestion; figurePaths: string[]; courseId; ask: Ask }): Promise<Array<{ label: string; answer: string | null; mistakes: Array<{ choice: string; mistake: string }> }>>`, `SOLVE_VERSION = 1`. Choices are listed as `(1)`, `(2)`, … with no upper limit. Reply schema: `{ parts: [{ label, choice: integer, mistakes: [{ choice: integer, mistake: string }] }] }` with 1-based numbers. Instructions: the spike's first sentence adapted to numbers, plus `For every other choice, name in a few words the mistake that leads to it.` A part whose chosen number is out of range gets `answer: null`; mistake entries with a number out of range, or equal to the chosen one, are discarded.

- [ ] **Step 1: Write failing tests:**

```ts
test("a key listed twice keeps its first place", () => {});
test("a key the model left out goes to Unsorted", () => {
  const { map, moved } = repairMap({ topics: [topic("Circuits", ["A:1"])] }, ["A:1", "A:2"]);
  expect(map.topics.map((t) => t.name)).toEqual(["Circuits", "Unsorted"]);
  expect(moved).toEqual(["A:2"]);
});
test("an invented key is removed, and a topic left empty is removed", () => {});
test("a valid map is returned unchanged with nothing moved", () => {});
test("shares follow paper weights and skip excluded papers", () => {
  // paper A weight 1: 3 questions in T1, 1 in T2; paper B weight 2: 1 in T2; paper C excluded: 5 in T1
  expect(shares).toEqual([{ topicId: t1, name: "T1", share: 0.5 }, { topicId: t2, name: "T2", share: 0.5 }]);
});
test("thirteen choices are all listed, and choice 13 can be the answer", async () => {});
test("an out-of-range choice gives a null answer and no crash", async () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: draft exam map with repair, topic shares and the solving pass`.

### Task 9: Pairing a solution copy

Port of `spike/ingest/pair.py` as measured in stage 0c (matching on content).

**Files:**
- Create: `server/src/ingest/pair.ts`
- Test: `server/test/pair.test.ts`

**Interfaces:**
- Consumes: `renderPages` (Task 3), `Ask` (Task 5).
- Produces: `extractAnswers(args: { solutionPdf: string; questions: StoredQuestion[]; workDir; courseId; ask: Ask }): Promise<{ answers: Array<{ partId: number; answer: string; steps: string[]; legible: boolean }>; unmatched: number[] }>`, `PAIR_VERSION = 1`. Same instructions, schema, listing (`setup` cut to 400 characters, `prompt` to 200) and reply filter as the spike. `unmatched` holds the ids of parts with no answer.

- [ ] **Step 1: Write failing tests.** Port every test in `spike/tests/test_pair.py` with the same inputs, mapping `id/label` to part ids.
- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat: read official answers from a solution copy`.

### Task 10: Pipeline, command and export

**Files:**
- Create: `server/src/ingest/pipeline.ts`, `server/src/ingest/export.ts`, `server/src/cli.ts`
- Test: `server/test/pipeline.test.ts`, `server/test/export.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces:

```ts
type IngestInput = { courseName: string; blanks: string[]; solutions: Array<{ blank: string; solution: string }>; dataDir: string };
type IngestReport = { courseId: number; papers: Array<{ stem: string; questions: number; figures: number; dropped: number; error: string | null }>; figuresByVerdict: Record<string, number>; mapMoved: number; requests: number; dollars: number; seconds: number; stopped: "over ceiling" | null };
function ingestCourse(db: Database, input: IngestInput, ask: Ask, log?: (line: string) => void): Promise<IngestReport>;
function exportSpikeShape(db: Database, courseId: number): Array<{ paper: string; questions: unknown[]; error: string | null }>;
```

- Steps, each recorded with `markStep` and skipped when `stepDone` holds for its signature:

| Scope | Step | Signature | Does |
| --- | --- | --- | --- |
| paper | `store` | file hash | copies the PDF to `courses/<id>/papers/`, `addPaper` |
| paper | `extract` | hash, `EXTRACT_VERSION` | `extractPaper`, `setPages`, `replaceQuestions`, facts |
| figure | `check` | start box, `CHECK_VERSION` | `checkFigure`; stores box, verdict, reason; crops to `figures/<figure id>.png` unless `not_a_figure` |
| figure | `describe` | final box, `DESCRIBE_VERSION` | `describeFigure`; stores printed, description, marked |
| paper | `pair` | part ids, solution hash, `PAIR_VERSION` | `extractAnswers`, `setPartAnswers` |
| course | `map` | sorted question keys | `buildMap`, `replaceMap` |
| question | `solve` | labels and choices, `SOLVE_VERSION` | `solveQuestion`, for questions whose parts are all `choice` |

- Papers run 4 at a time and figures 6 at a time. Re-extracting a paper removes the `step_done` rows of its old figures and questions.
- A paper whose step throws `UnreadablePdf` or `StoppedEarly` gets that message in `paper.error`; the others continue, and the map is built from papers without an error. `OverCeiling` stops the run: no new request starts, requests in flight finish, and the report has `stopped: "over ceiling"`. Any other error is not caught.
- A figure with verdict `not_a_figure` keeps its row and has no image.
- Command: `npm run ingest -- --course "<name>" <blank.pdf>... [--pair <blank.pdf>=<solution.pdf>]... [--data <dir>]` (default `data`), printing one line per step and the report as JSON, exit code 1 when stopped or when any paper has an error. `npm run export -- --course "<name>" --out <file>` writes `exportSpikeShape` as JSON.
- `exportSpikeShape` returns the shape of `spike/out/ingest/<course>/papers.json` (`paper`, `error`, and per question `id`, `first_number`, `setup`, `parts`, `figures` with `page`, `box`, `region_id: null`), so `spike/ingest/score.py` can score it. Figures with verdict `not_a_figure` are left out.

- [ ] **Step 1: Write failing tests** with `makePdf` papers and a fake `ask` that answers by step and counts its calls:

```ts
test("two papers end as questions, checked figures, crops on disk and a map", async () => {});
test("running again makes no model request and changes no row counts", async () => {
  const first = await ingestCourse(db, input, ask);
  const calls = asked.length;
  const second = await ingestCourse(db, input, ask);
  expect(asked.length).toBe(calls);
  expect(counts(db)).toEqual(before);
  expect(second.dollars).toBe(0);
});
test("the same PDF listed twice is stored once", async () => {});
test("a file that is not a PDF fails alone and names itself", async () => {
  const report = await ingestCourse(db, { ...input, blanks: [good, notPdf] }, ask);
  expect(report.papers.map((p) => p.error === null)).toEqual([true, false]);
  expect(report.papers[1].error).toMatch(/notes\.pdf/);
  expect(mapOf(db, report.courseId).topics.length).toBeGreaterThan(0);
});
test("a run stopped at the ceiling continues after the ceiling is raised", async () => {
  // ceiling allows one extract; first run: stopped "over ceiling", one paper extracted
  // raise the ceiling; second run: both extracted, and the first paper was not asked again
});
test("an interrupted run leaves no half-written paper", async () => {
  // ask throws a plain Error on the second paper's extract; rerun with a working ask completes with no duplicates
});
test("a figure judged not a figure has a row and no image, and is left out of the export", async () => {});
test("the export has the spike's field names", () => {});
```

- [ ] **Step 2: Run `npm test`.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and `npm run typecheck`.** Expected: pass. `grep -rn -i -E "phys|math241|HE2" server/src` prints nothing.
- [ ] **Step 5: Commit** `feat: ingestion pipeline with resumable steps, a command and an export`.

### Task 11: Run on the real papers and record the numbers

Run by the controller, not a subagent, because it needs the API key and spends money. Cap for this task: $12. Before starting, set `spend_ceiling` so that the month's spend plus $12 is the limit.

- [ ] **Step 1: PHYS 212.** `time npm run ingest -- --course "PHYS 212" papers/phys212/HE2-*.pdf`. Record seconds, dollars, requests, figures by verdict, dropped figures, `mapMoved`.
- [ ] **Step 2: Score the questions.** `npm run export -- --course "PHYS 212" --out data/export/phys212.json`, then score each paper with `score_paper` from `spike/ingest/score.py` against `papers/phys212/reference.json`. Stage 0b got 38 of 38 found and 37 exact.
- [ ] **Step 3: Rerun the same command.** Expected: no requests, $0.
- [ ] **Step 4: Math 241, two years.** `npm run ingest -- --course "Math 241" papers/math241/blank/final-prac-2018.pdf papers/math241/blank/final-prac-2025.pdf --pair <2018 blank>=papers/math241/final-sols-2018.pdf --pair <2025 blank>=papers/math241/final-sols-2025.pdf`. Record the same numbers, and count: tables returned as figures (stage 0c: 3 on three papers), pictured-option sets returned as one figure with slots, and how many of those the check accepted.
- [ ] **Step 5: Review the figures.** A fresh reviewer agent per course views every crop against its page with the stage 0b standard, without seeing the check's verdicts. Record wrong of total.
- [ ] **Step 6: Write a "Stage 1a" section in the design doc** under "What has been measured" with a table of these numbers, each with how it was measured, and anything that went wrong. Update the Build stages table. Commit `docs: stage 1a results`.

**Done when:**

| Check | Passes when |
| --- | --- |
| PHYS 212 pipeline | all 4 papers without error, in under 8 minutes and under $4.50 (stage 0b and 0c together cost $2.36 for these papers; describing 42 figures adds about $1.30) |
| PHYS 212 questions | 38 of 38 found, at least 36 matching the reference exactly |
| Rerun | no model requests |
| Figures, each course | at most 1 in 5 wrong on the reviewer's reading, counting dropped figures as wrong |
| Generality | Math 241 ran with no change to `server/src` |

If the figure check or the question score fails, stop and report before any fix: the extraction changes in Task 6 are the first suspect, and reverting one of them is a decision for Ani.
