# Stage 0c Figure-Cropping Retest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework figure cropping and answer pairing in the throwaway ingestion scripts, then re-measure on the same papers against the stage 0b figure rule.

**Architecture:** Each figure box from extraction goes through a check loop: snap its edges to blank rows and columns of the page image, show the model the page with the box drawn plus the crop itself, and let it accept, move the box, split it, or reject it as not a figure, for at most three rounds. Extraction instructions change so a grid of pictured options is one figure and a table is text. Pairing sends each question's text so answers are matched on content. A new run writes to its own output folder so the stage 0b outputs stay for comparison.

**Tech Stack:** Python 3.9 (no `X | Y` types, no `match`), `spike/.venv` (anthropic, pymupdf, pytest). No new dependencies; pixel work uses `fitz.Pixmap.samples`.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (sections "Stage 0b: ingestion test", "What goes wrong with figures", "Solution copies", and stage 0c in "Build stages").

## Global Constraints

- Stop rule, copied from the spec: "more than 1 in 5 figures is cropped or matched wrongly before review" fails. Stage 0c passes when at most 1 in 5 crops is wrong for each course, judged the same way as stage 0b: a fresh reviewer views every crop against its page, strictly.
- Papers, crops, references and outputs stay under git-ignored `papers/` and `spike/out/`. Never commit them.
- New outputs go to `spike/out/ingest2/`. Nothing under `spike/out/ingest/` is changed or deleted.
- Model `claude-opus-5-5`; budget cap `llm.BUDGET = 15.0` dollars for the whole run. Expected spend is about $9.
- The API key is read only into the `ANTHROPIC_API_KEY` environment variable for the run command, from the secret file the controller holds. It is never written to the repo or put in a subagent prompt.
- No model request in unit tests: every function that calls the model takes `ask=llm.ask` and tests pass a fake.
- Run tests from the repo root: `spike/.venv/bin/python -m pytest spike/tests -q`. All 44 existing tests must still pass.
- Commit messages carry no `Co-Authored-By` trailer and no "Generated with" line.
- No code or prompt text is copied from LearnHarness (AGPL-3.0). Only the idea of looking at the crop is used.

## Review Focus

- A scanned page with no blank rows near an edge (grey background): `snap_box` must return the box unchanged, not shrink it to nothing. Test in Task 1.
- The model returns a box outside 0..1, inverted, or with the wrong length: the loop must keep the last good box and record `unsettled`, not crash. Test in Task 2.
- The model says `adjust` every round: the loop must stop after three rounds with `unsettled`. Test in Task 2.
- A `split` that returns one box or none: treated as `unsettled` with the original box kept. Test in Task 2.
- A rerun after a partial run: a figure whose starting box changed must be refined again, not read from cache. Test in Task 4.

---

### Task 1: Snap box edges to blank rows and columns

**Files:**
- Create: `spike/ingest/snap.py`
- Test: `spike/tests/test_snap.py`
- Modify: `spike/tests/fixtures.py` (add `make_ink_png`)

**Interfaces:**
- Produces: `snap_box(png_path, box, max_shift=0.02, white=240) -> list` — `box` and the result are `[x0, y0, x1, y1]` page fractions. Each edge moves to the nearest row (top, bottom) or column (left, right) that is blank across the box's own span, searching up to `max_shift` of the page size in both directions. A row or column is blank when every pixel in the span has all channels `>= white`. An edge already on a blank line stays. If no blank line is in range the edge stays. On a tie the edge moves outward. If the result would have `x0 >= x1` or `y0 >= y1`, return the input box.
- Produces (fixtures): `make_ink_png(tmp_path, rects, size=(200, 200)) -> str` — a white PNG with the given pixel rectangles `(x0, y0, x1, y1)` filled black.

- [ ] **Step 1: Write the failing tests** in `spike/tests/test_snap.py`, each on a 200×200 image:

```python
def test_bottom_edge_inside_next_line_moves_up(tmp_path):
    # figure ink rows 40-99, next text line rows 110-119; box bottom cuts the line at row 112
    png = make_ink_png(tmp_path, [(40, 40, 160, 100), (40, 110, 160, 120)])
    box = snap_box(png, [0.15, 0.15, 0.85, 0.56])
    assert 0.50 <= box[3] <= 0.55  # between the figure and the line

def test_edge_on_blank_row_is_unchanged(tmp_path):
    png = make_ink_png(tmp_path, [(40, 40, 160, 100)])
    assert snap_box(png, [0.15, 0.15, 0.85, 0.55]) == [0.15, 0.15, 0.85, 0.55]

def test_edge_cutting_ink_far_from_blank_is_unchanged(tmp_path):
    png = make_ink_png(tmp_path, [(0, 0, 200, 200)])
    assert snap_box(png, [0.2, 0.2, 0.8, 0.8]) == [0.2, 0.2, 0.8, 0.8]

def test_left_edge_inside_label_moves_to_nearest_blank_column(tmp_path):
    # label ink columns 30-37, box left edge at column 34: nearest blank is column 29 or 38
    png = make_ink_png(tmp_path, [(30, 60, 38, 80), (50, 40, 160, 100)])
    box = snap_box(png, [0.17, 0.15, 0.85, 0.55])
    assert box[0] <= 0.15 or 0.19 <= box[0] <= 0.25

def test_tie_moves_outward(tmp_path):
    # ink rows 100-104, bottom edge at row 102: blank rows 99 and 105 are equally near
    png = make_ink_png(tmp_path, [(40, 100, 160, 105)])
    box = snap_box(png, [0.15, 0.15, 0.85, 0.51])
    assert box[3] > 0.51
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_snap.py -q`. Expected: fails on import.
- [ ] **Step 3: Implement** `make_ink_png` and `snap_box`. Read pixels with `fitz.Pixmap(png_path)`, using `.samples`, `.width`, `.height`, `.n`.
- [ ] **Step 4: Run** the same command. Expected: 5 passed. Then the full suite: 49 passed.
- [ ] **Step 5: Commit** `feat: snap figure box edges to blank rows and columns`.

### Task 2: The check loop for one figure

**Files:**
- Create: `spike/ingest/refine.py`
- Modify: `spike/ingest/pdf.py` (add `ruler_page`)
- Modify: `spike/tests/fixtures.py` (add `FakeAskSeq`)
- Test: `spike/tests/test_refine.py`, `spike/tests/test_pdf.py`

**Interfaces:**
- Consumes: `snap_box` (Task 1); `pdf.crop(pdf_path, page, box, out_path, dpi=200)`; `llm.ask(content, schema, ledger, effort="medium")`; `llm.image_block(png_path)`.
- Produces: `pdf.ruler_page(png_path, box, out_path)` — copies the page image at the same pixel size, draws `box` in red, and prints tick labels `0.1` to `0.9` along the top and left edges.
- Produces (fixtures): `FakeAskSeq(replies)` — callable like `llm.ask`; returns a deep copy of the next reply each call, records every `content` in `.contents`, and raises `AssertionError` if called more times than it has replies.
- Produces: `refine_figure(pdf_path, page, box, context, page_png, work_dir, key, ask=llm.ask, ledger=None, rounds=3) -> dict` returning

```python
{"boxes": [[x0, y0, x1, y1], ...],   # one box normally, several after a split, [] if rejected
 "verdict": "ok" | "split" | "not_a_figure" | "unsettled",
 "rounds": int,                       # model requests made
 "start": [x0, y0, x1, y1]}           # the box passed in
```

`context` is the question's setup and part prompts as plain text. `key` names the working files `<work_dir>/<key>-r<round>-page.png` and `-crop.png`.

The loop: snap the box; each round, write the ruler page and the crop, send both with `context` and the instructions, at `effort="low"`. The reply schema:

```python
{"verdict": "ok" | "adjust" | "split" | "not_a_figure",
 "boxes": [[number x4], ...],   # one for adjust, two or more for split, empty otherwise
 "reason": string}
```

- `ok`: return the current box, verdict `ok`.
- `adjust` with one valid box: snap it, make it current, next round.
- `split` with two or more valid boxes: snap each, return them, verdict `split`. The split boxes are not checked again.
- `not_a_figure`: return `boxes: []`.
- Anything else (invalid box, `adjust` without exactly one box, `split` with fewer than two), or rounds used up, or `llm.StoppedEarly`: return the last good box with verdict `unsettled`. `llm.OverBudget` is not caught.
- A box is valid when it has four numbers with `0 <= x0 < x1 <= 1` and `0 <= y0 < y1 <= 1`.

The instructions must tell the model, in our own words: the red box on the page is the current crop and the second image is that crop; a correct crop holds the whole figure with its axis labels, tick labels, point labels, legends and any block of given values printed as part of the figure, and nothing else (no question text, no answer choices, no part of the next line); a grid of pictured answer options is one figure; a table of values or a block of text is `not_a_figure`; two separate figures in one box is `split`; new boxes are page fractions read off the ruler ticks.

- [ ] **Step 1: Write the failing tests.** In `test_pdf.py`: `test_ruler_page_keeps_pixel_size` (output width and height equal the input's). In `test_refine.py`, all using `make_structured_pdf` and its rendered page 1:

```python
def test_ok_first_round_keeps_snapped_box       # one request; verdict "ok"; rounds == 1; len(boxes) == 1
def test_adjust_then_ok_uses_the_new_box        # replies adjust [0.1,0.2,0.4,0.4] then ok; rounds == 2; boxes[0] within 0.03 of the adjusted box on every edge
def test_sends_page_then_crop_then_text         # content block types == ["image", "image", "text"]; context string is in the text
def test_split_returns_every_box                # split with two boxes -> verdict "split", len(boxes) == 2, rounds == 1
def test_not_a_figure_returns_no_boxes          # boxes == []
def test_three_adjusts_is_unsettled             # FakeAskSeq with exactly 3 adjust replies; verdict "unsettled"; rounds == 3
def test_invalid_box_is_unsettled_with_last_good_box   # adjust [0.5,0.5,0.2,1.4] -> "unsettled", boxes == [snapped start box]
def test_split_with_one_box_is_unsettled
def test_stopped_early_is_unsettled             # ask raises StoppedEarly("max_tokens")
def test_start_is_the_box_passed_in
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_refine.py spike/tests/test_pdf.py -q`. Expected: new tests fail on import.
- [ ] **Step 3: Implement** `ruler_page`, `FakeAskSeq` and `refine_figure`.
- [ ] **Step 4: Run** the full suite. Expected: 60 passed.
- [ ] **Step 5: Commit** `feat: check each figure crop by showing it back to the model`.

### Task 3: Extraction instructions and content pairing

**Files:**
- Modify: `spike/ingest/extract.py` (`INSTRUCTIONS` only)
- Modify: `spike/ingest/pair.py`
- Test: `spike/tests/test_extract.py`, `spike/tests/test_pair.py`

**Interfaces:**
- `extract_paper` and `extract_answers` keep their signatures and return shapes.

Changes:
- `extract.py` `INSTRUCTIONS`, Figures section, add two rules: a grid or row of pictured answer options is one figure covering every option and its labels, attached to the part; a table of values is not a figure and is copied into the setup or prompt as text.
- `pair.py`: the list sent to the model becomes one entry per part with `id`, `label` and `text` (the question's setup followed by the part's prompt, cut to 300 characters). The instructions change to: match each listed part to the place in the solution copy where the same question content appears; the printed number is only a hint, because the solution copy may number questions differently; never match by page position. The filtering of returned ids and the `unmatched` list are unchanged.

- [ ] **Step 1: Write the failing tests.**

```python
# test_extract.py
def test_instructions_cover_grids_and_tables      # last text block contains "grid" and "one figure", and "table"
# test_pair.py
def test_parts_are_sent_with_their_text           # question setup "SETUP-XYZ", prompt "PROMPT-ABC": both appear in the last text block
def test_long_text_is_cut_to_300_characters       # setup of 1000 "a": the JSON entry's text has length 300
def test_instructions_say_number_is_a_hint        # last text block contains "hint" and "content", and not "Match by the printed question number"
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_extract.py spike/tests/test_pair.py -q`. Expected: the four new tests fail.
- [ ] **Step 3: Implement** the changes.
- [ ] **Step 4: Run** the full suite. Expected: 64 passed.
- [ ] **Step 5: Commit** `feat: grids as one figure, tables as text, pair answers on content`.

### Task 4: Wire the loop into the runner and add the figure score

**Files:**
- Modify: `spike/ingest/run.py`
- Create: `spike/ingest/figure_score.py`
- Test: `spike/tests/test_run.py`, `spike/tests/test_figure_score.py`

**Interfaces:**
- Consumes: `refine_figure` (Task 2).
- `run_course(name, blank_pdfs, solution_pdfs, out_dir, ask=llm.ask, ledger=None, refine=False, passes=("answers", "map", "solve"))`. With `refine=False` and the default `passes` it behaves exactly as now.
- With `refine=True`, between extraction and cropping, every figure of every good paper is refined. The figure's `box` is replaced by the first returned box; extra boxes from a split are appended as new figures in the same list, directly after it; a rejected figure is removed. Each kept figure gains `"refine": {"verdict", "rounds", "start"}`. Results are cached with `_cached_for(<cache>/refine-<safe key>.json, signature=[page, start box], ...)`, where the key is `crop_key(paper, question id, n)` from the pre-refine numbering. The result dict gains `"refined": {key: refine result}` and `out_dir/refined.json` is written.
- `main(argv)` accepts `--out DIR` (default `spike/out/ingest`), `--refine`, `--skip-map`, `--skip-solve`, and `--math-papers A,B,C` (blank-copy stems to keep; default all). `OUT_ROOT` is replaced by the `--out` value.
- Produces: `figure_score.score_figures(papers, verdicts) -> dict`, where `papers` is the list in `papers.json` and `verdicts` maps crop key to `"ok"` or `"wrong crop"`:

```python
{"crops": int, "wrong": int, "unreviewed": [keys],
 "by_source": {"region": [wrong, total], "model": [wrong, total]},   # region_id not None vs None
 "by_refine": {"ok": [wrong, total], "split": [...], "unsettled": [...], "none": [...]},
 "passes": bool}   # wrong * 5 <= crops and no unreviewed
```

- `python -m spike.ingest.figure_score <course out dir>` reads `papers.json` and `figure-review.json` (key `verdicts`) and prints the dict as JSON.

- [ ] **Step 1: Write the failing tests.**

```python
# test_run.py, each with a fake ask that answers extraction with canned_paper() and refine requests as stated
def test_refine_off_makes_no_extra_requests       # request count equals the count before this task for the same inputs
def test_refine_replaces_the_box                  # refine replies adjust then ok -> papers.json figure box differs from extraction's; figure["refine"]["verdict"] == "ok"
def test_split_adds_a_figure                      # one figure in, split with two boxes -> two figures, two crop files
def test_rejected_figure_is_removed               # not_a_figure -> question has no figures, no crop file
def test_refine_is_cached_on_the_start_box        # second run_course with the same inputs makes no refine request; after editing the cached paper's box, it makes one
def test_passes_can_skip_map_and_solve            # passes=("answers",) -> result["map"]["topics"] == [] and result["solved"] == {} with no such request made
# test_figure_score.py
def test_counts_wrong_by_source_and_refine
def test_unreviewed_crop_fails                    # a figure with no verdict -> listed in "unreviewed", passes False
def test_one_in_five_passes_and_more_fails        # 1 wrong of 5 -> True; 2 wrong of 9 -> False
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_run.py spike/tests/test_figure_score.py -q`. Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: 73 passed.
- [ ] **Step 5: Commit** `feat: refine pass in the runner and a figure score`.

### Task 5: Run, review and record

This task spends money and is run by the controller, not a subagent, because it needs the API key.

**Files:**
- Outputs (git-ignored): `spike/out/ingest2/<course>/{papers,answers,refined}.json`, `crops/`, `sheet.html`, `figure-review.json`, `answer-review.json`, `run.log`
- Modify: `docs/superpowers/specs/2026-12-09-exam-drill-design.md`

- [ ] **Step 1: Smoke test on one paper.** With the key in the environment as in Step 2, call `run_course("smoke", ["papers/phys212/HE2-18SP.pdf"], {}, "spike/out/ingest2/smoke", refine=True, passes=())` from a one-line `python -c`. Expected: no error, about 11 questions, every figure has a `refine` verdict, cost under $1. Open three crops and compare with the stage 0b crops of the same keys.
- [ ] **Step 2: Full run.**

```bash
ANTHROPIC_API_KEY="$(cat <secret file>)" spike/.venv/bin/python -m spike.ingest.run \
  --out spike/out/ingest2 --refine --skip-map --skip-solve \
  --math-papers final-prac-2010,final-prac-2018,final-prac-2025 2>&1 | tee spike/out/ingest2/run.log
```

Expected: exit 0, no paper errors, total under $15. If it stops over budget, report the numbers reached and do not raise the cap without asking Ani.
- [ ] **Step 3: Check questions did not regress.** The report's `score` for each course must show every reference block found (38 of 38, 52 of 52). A drop is recorded as a finding, not fixed here.
- [ ] **Step 4: Figure review.** One fresh reviewer agent per course views every crop in `spike/out/ingest2/<course>/crops/` against its page image, with the stage 0b standard: wrong if any part of the figure or its labels is cut off, if it holds text or another figure that is not part of it, or if it is not a figure. It writes `figure-review.json` as `{"verdicts": {key: "ok" | "wrong crop"}, "notes": {key: reason}}`. The reviewer is not shown the stage 0b verdicts or the refine verdicts. The controller checks five flagged and five passed crops per course by eye.
- [ ] **Step 5: Pairing review.** One fresh reviewer compares every stored 2010 answer in `spike/out/ingest2/math241/answers.json` with the 2010 solution copy and counts answers attached to the wrong question and answers that exist but were not found (stage 0b: 7 and 4). It also samples 10 answers each from 2018 and 2025.
- [ ] **Step 6: Score.** Run `spike/.venv/bin/python -m spike.ingest.figure_score spike/out/ingest2/phys212` and the same for `math241`.
- [ ] **Step 7: Record.** Add a section "Stage 0c: figure-cropping retest" after the stage 0b section of the design doc: a table with the stage 0b and stage 0c figure numbers side by side per course (crops, wrong, by source, by refine verdict), the pairing counts, time and cost, how each number was measured, whether the stop rule passes, and what still goes wrong. State plainly if it fails. Mark stage 0c done in the Build stages table only if it passes.
- [ ] **Step 8: Commit** `docs: stage 0c figure retest results`.
