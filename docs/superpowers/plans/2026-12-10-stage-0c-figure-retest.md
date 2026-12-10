# Stage 0c Figure-Cropping Retest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework figure cropping and answer pairing in the throwaway ingestion scripts and re-measure them on the same figures stage 0b measured.

**Architecture:** The stage 0b extraction is kept frozen: the same questions, the same figures and the same starting boxes, so the result compares like for like. For each figure, code finds the blank gaps around the box in the page image and draws them as numbered lines on a close-up. The model is shown the close-up and the current crop and picks which lines the edges should sit on; it never gives coordinates. It may also split a box or reject it as not a figure. A final manifest records what happened to every starting figure, so a dropped figure cannot improve the score. Pairing is changed to match on question content and re-measured on the 2010 Math paper.

**Tech Stack:** Python 3.9 (no `X | Y` types, no `match`), `spike/.venv` (anthropic, pymupdf, pytest). No new dependencies; pixel work uses `fitz.Pixmap.samples`.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (sections "Stage 0b: ingestion test", "What goes wrong with figures", "Other findings", "Solution copies", and stage 0c in "Build stages").

**Revision note.** This plan was rewritten on Dec 10 after a GPT-6.2 review of the first draft. The first draft let the model read coordinates off a ruler, snapped edges to the nearest blank line, re-ran extraction, and scored only crops produced. All four were dropped for the reasons in that review.

## As built (Dec 10)

Tasks 1 to 6 were carried out, but the protocol in Tasks 1 to 3 and 5 below was changed during the pilots. What the code does now:

- The model does not pick numbered lines. Code (`gaps.edge_moves`) measures whether each edge of the box passes through ink and where the next clean gap lies inward and outward. The model answers keep, tighten or extend per edge. `gaps.candidate_lines` and the line and label drawing in `pdf.close_up` are no longer used by the check.
- There is no `split` and no `.s<n>` keys. A crop holding two figures gets the verdict `two_figures` and stays one crop.
- Up to 4 rounds, not 3. Ink threshold 245, not 200. Close-up padding 0.15 and inset 12, not 0.10 and 4.
- The manifest has a `run_id` that the review file must carry, or nothing counts as reviewed. A run limited with `--only-file` never passes.
- Four pilots were run instead of one, all at low effort. The medium-effort pilot was skipped.
- The controller's spot check in Task 6 Step 4 was done on 4 crops, not the full set described.

Results and their limits are in the design doc, section "Stage 0c: figure-cropping retest".

## Global Constraints

- Stop rule, copied from the spec: "more than 1 in 5 figures is cropped or matched wrongly before review" fails. Stage 0c passes for a course when `(wrong crops + lost figures) * 5 <= (final crops + lost figures)`, every final crop and every rejection has a reviewer verdict, and the run finished without error.
- The figures measured are exactly the stage 0b reviewed set: every figure in `spike/out/ingest/phys212/papers.json` (4 papers, 42 crops) and the figures of `final-prac-2010`, `final-prac-2018` and `final-prac-2025` in `spike/out/ingest/math241/papers.json` (81 crops). The other five Math years stay unmeasured and the write-up says so.
- Nothing under `spike/out/ingest/` is changed or deleted. New outputs go to `spike/out/ingest2/`.
- `spike/ingest/extract.py`, `run.py`, `exam_map.py`, `score.py` and `sheets.py` are not modified.
- Papers, crops, references and outputs stay under git-ignored `papers/` and `spike/out/`. Never commit them.
- Model `claude-opus-5-5`. The stage may spend $15 in total across the pilot, reruns and the full run. Spend is carried between runs in `spike/out/ingest2/spent.json`.
- The API key is read only into the `ANTHROPIC_API_KEY` environment variable for a run command, from the secret file the controller holds. It is never written to the repo or put in a subagent prompt.
- No model request in unit tests: every function that calls the model takes `ask=llm.ask` and tests pass a fake.
- Run tests from the repo root: `spike/.venv/bin/python -m pytest spike/tests -q`. The 44 existing tests must still pass (two of them need the private files under `papers/`, which exist on this machine).
- Commit messages carry no `Co-Authored-By` trailer and no "Generated with" line.
- No code or prompt text is copied from LearnHarness (AGPL-3.0). Only the idea of showing the crop back to the model is used.

## Review Focus

- A box whose surroundings have no blank gap in range (a figure inside a framed panel, or a scan): no lines on that side. The model can only keep that edge, and the loop must still end. Test in Tasks 1 and 3.
- The model names a line number that does not exist, or a top line below the bottom line: the reply is ignored, the last shown box is returned as `unsettled`. Test in Task 3.
- The model answers `adjust` on its last round: the new box was never shown to it, so it is not used. Test in Task 3.
- A split whose children are the same box, or overlap almost fully: not accepted. Test in Task 3.
- A rerun in the same output folder after a figure was rejected or split differently: no stale crop file or cache entry may survive into the manifest. Test in Task 5.

---

### Task 1: Find the blank gaps around a box

**Files:**
- Create: `spike/ingest/gaps.py`
- Modify: `spike/ingest/pdf.py` (add `render_page`)
- Modify: `spike/tests/fixtures.py` (add `make_ink_png`)
- Test: `spike/tests/test_gaps.py`, `spike/tests/test_pdf.py`

**Interfaces:**
- Produces: `pdf.render_page(pdf_path, page, out_path, dpi=200) -> str` — renders one 1-based page; 200 dpi is the dpi `pdf.crop` uses, so gaps found on this image hold for the crop.
- Produces (fixtures): `make_ink_png(tmp_path, rects, size=(200, 200), name="ink.png") -> str` — a white PNG with the pixel rectangles `(x0, y0, x1, y1)` (half-open) filled black.
- Produces: `gaps.candidate_lines(png_path, box, pad=0.10, min_band=3, inset=4, keep=6, ink_below=200, speckle=0.002) -> dict`:

```python
{"window": [x0, y0, x1, y1],        # page fractions: the box grown by `pad` of the page on each side, clipped to the page
 "h": [y, ...],                     # page fractions, ascending: horizontal lines an edge may sit on
 "v": [x, ...]}                     # page fractions, ascending: vertical lines
```

Rules, all in pixels of the page image:
- A pixel is ink when any channel is below `ink_below`. A row is blank over an x-range when its ink pixels are at most `speckle` of the range; a column likewise over a y-range.
- Horizontal bands are maximal runs of rows, inside the window's y-range, that are blank over the **box's** x-range and at least `min_band` rows tall. Vertical bands are the same with rows and columns swapped, blank over the box's y-range.
- Each band gives one line: the band's edge nearest the box centre, moved `inset` pixels into the band, or the band's middle when the band is under `2 * inset` tall. A band that contains the box centre gives no line.
- When an axis has more than `2 * keep` lines, keep the `keep` nearest the box's low edge and the `keep` nearest its high edge, without repeats.

- [ ] **Step 1: Write the failing tests** on 200×200 images (`pad=0.10` is 20 px):

```python
def test_gap_between_figure_and_next_line_is_a_line(tmp_path):
    # figure rows 40-99, text line rows 110-119, both columns 40-159
    png = make_ink_png(tmp_path, [(40, 40, 160, 100), (40, 110, 160, 120)])
    lines = candidate_lines(png, [0.20, 0.20, 0.80, 0.56])   # bottom edge cuts the text line
    px = [round(y * 200) for y in lines["h"]]
    assert 104 in px            # band rows 100-109, edge nearest the centre is 100, inset 4
    assert all(not (110 <= y < 120) for y in px)

def test_label_left_of_figure_has_a_line_outside_it(tmp_path):
    # label columns 30-37, figure columns 50-159; box left edge at column 44 excludes the label
    png = make_ink_png(tmp_path, [(30, 60, 38, 80), (50, 40, 160, 100)])
    lines = candidate_lines(png, [0.22, 0.18, 0.82, 0.52])
    px = [round(x * 200) for x in lines["v"]]
    assert any(x < 30 for x in px)          # a line left of the label, so the label can be included
    assert any(38 <= x < 50 for x in px)    # and one between label and figure

def test_solid_ink_gives_no_lines(tmp_path):
    png = make_ink_png(tmp_path, [(0, 0, 200, 200)])
    lines = candidate_lines(png, [0.3, 0.3, 0.7, 0.7])
    assert lines["h"] == [] and lines["v"] == []

def test_window_is_clipped_to_the_page(tmp_path):
    png = make_ink_png(tmp_path, [(10, 10, 60, 60)])
    assert candidate_lines(png, [0.02, 0.02, 0.35, 0.35])["window"][:2] == [0.0, 0.0]

def test_a_few_stray_pixels_do_not_break_a_gap(tmp_path):
    # as the first test, plus one black pixel at (100, 105) inside the gap
    ...
    assert any(100 <= round(y * 200) < 110 for y in lines["h"])

def test_at_most_twelve_lines_per_axis(tmp_path):
    # twenty 2-px text rules 6 px apart above and below a figure
    ...
    assert len(lines["h"]) <= 12
```

`test_pdf.py`: `test_render_page_is_200_dpi` — a 595-point-wide fixture page renders `round(595 * 200 / 72)` pixels wide.

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_gaps.py spike/tests/test_pdf.py -q`. Expected: new tests fail on import.
- [ ] **Step 3: Implement** `render_page`, `make_ink_png` and `candidate_lines`.
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat: find blank gaps around a figure box`.

### Task 2: Draw the close-up

**Files:**
- Modify: `spike/ingest/pdf.py` (add `close_up`)
- Test: `spike/tests/test_pdf.py`

**Interfaces:**
- Consumes: the dict from `candidate_lines`.
- Produces: `pdf.close_up(page_png, box, lines, out_path) -> None` — writes the window of the page image, scaled so its long side is 1400 px, with the current box outlined in red, every horizontal line drawn in blue across the full width and labelled `H1`, `H2`, ... from the top, every vertical line in green and labelled `V1`, `V2`, ... from the left. Labels sit just outside the box area where there is room and never on top of each other.

- [ ] **Step 1: Write the failing tests:** `test_close_up_long_side_is_1400`; `test_close_up_draws_each_line` (with one horizontal line, the output row at that line's position has blue pixels at both the left and right ends; with `lines["h"] == []` it has none).
- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_pdf.py -q`. Expected: the two new tests fail.
- [ ] **Step 3: Implement** `close_up`, following the drawing approach of the existing `annotate_page`.
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat: close-up of a figure with numbered gap lines`.

### Task 3: The check loop for one figure

**Files:**
- Create: `spike/ingest/refine.py`
- Modify: `spike/ingest/llm.py`
- Modify: `spike/tests/fixtures.py` (add `FakeAskSeq`)
- Test: `spike/tests/test_refine.py`, `spike/tests/test_llm.py`

**Interfaces:**
- `llm.ask(content, schema, ledger, effort="medium", max_tokens=MAX_TOKENS)` — the new argument is passed to the request. Before sending, `ask` raises `OverBudget` when `ledger.spent() + max_tokens / 1e6 * PRICE_OUT > BUDGET`, so the last request cannot run past the cap.
- `llm.Ledger(start=0.0)` — `spent()` starts at `start`.
- Produces (fixtures): `FakeAskSeq(replies)` — callable with `ask`'s signature including `max_tokens`; returns a deep copy of the next reply, records each call's `content` in `.contents` and keyword arguments in `.calls`, raises `AssertionError` when called more times than it has replies.
- Produces: `refine.PROMPT_VERSION = 1` and

```python
refine_figure(pdf_path, page, box, context, work_dir, key,
              ask=llm.ask, ledger=None, effort="low", rounds=3) -> dict
# {"boxes": [[x0, y0, x1, y1], ...],  one normally; several after a split; [] when rejected
#  "verdict": "ok" | "split" | "not_a_figure" | "unsettled",
#  "rounds": int,            requests made
#  "start": [x0, y0, x1, y1],
#  "reason": str}            the model's last reason, or why it is unsettled
```

`ledger=None` makes a fresh `Ledger`. `context` is the question's setup and part prompts as plain text. Working images are written as `<work_dir>/<key>-r<n>-view.png` and `-crop.png`; the page image is rendered to `<work_dir>/<stem>-p<page>-200.png` when that file is missing.

Each round: build `candidate_lines` for the current box, write the close-up and the crop, send `[close-up image, crop image, text]` with `max_tokens=2000`. Reply schema:

```python
{"verdict": "ok" | "adjust" | "split" | "not_a_figure",
 "edges": {"top": int|null, "bottom": int|null, "left": int|null, "right": int|null},   # H/V line numbers; null keeps that edge
 "children": [{"top": ..., "bottom": ..., "left": ..., "right": ...}, ...],            # for split only
 "reason": str}
```

- `ok`: return the current box.
- `adjust` on round 1 or 2: move the named edges to their lines; the new box becomes current and is shown next round. If the new box equals a box already shown, stop: `unsettled` with the current box.
- `adjust` on the last round: not applied. Return the box the model last saw, `unsettled`.
- `split`: each child is a box built from its four edges (null keeps the current box's edge). Accepted only when there are two or more children, each valid, and no two overlap by more than 0.5 of the smaller one's area. Each child then gets one request of its own (close-up and crop of the child, same schema): `ok` keeps it; anything else makes the whole result `unsettled` with the pre-split box. These requests count in `rounds`.
- `not_a_figure`: `boxes: []`.
- A line number outside the lists, a box with `x0 >= x1` or `y0 >= y1`, or `llm.StoppedEarly`: `unsettled` with the box the model last saw. `llm.OverBudget` is not caught.

The instructions, written in our own words, must say: the red outline in the first image is the current crop and the second image is that crop; a correct crop holds the whole figure with its axis labels, tick labels, point labels, legend and any values printed as part of the figure, and nothing else: no question text, no answer choices, no part of a neighbouring line; when the figure is itself a set of pictured answer options, each option's picture with its own label is one figure and the others are not part of it; a table of numbers or a block of text is `not_a_figure`; two separate figures inside the outline is `split`; edges are moved only by naming one of the numbered lines; if no line fits better than the current edge, keep it.

- [ ] **Step 1: Write the failing tests.** `test_llm.py`: `test_max_tokens_is_passed_to_the_request`; `test_request_that_could_pass_the_cap_is_refused` (ledger started at `BUDGET - 0.01`, `max_tokens=2000` → `OverBudget`, no request made); `test_ledger_starts_at_given_spend`. `test_refine.py`, on `make_structured_pdf` with the box around its rectangle drawing:

```python
def test_ok_first_round_returns_the_start_box          # rounds == 1, verdict "ok", boxes == [start]
def test_sends_close_up_then_crop_then_text            # block types ["image", "image", "text"]; context is in the text; max_tokens == 2000 and effort == "low" in .calls[0]
def test_adjust_moves_only_the_named_edge              # reply adjust bottom=1 then ok: boxes[0][3] changed, the other three equal start
def test_adjust_on_last_round_is_not_applied           # three adjust replies: verdict "unsettled", boxes[0] is the box shown in round 3
def test_repeated_box_stops_early                      # adjust to line A, then adjust back to the start box: "unsettled" after 2 requests
def test_unknown_line_number_is_unsettled              # bottom=99
def test_inverted_box_is_unsettled                     # top line below bottom line
def test_split_checks_each_child                       # split with 2 children, then ok, ok: verdict "split", 2 boxes, rounds == 3
def test_split_child_not_ok_is_unsettled               # split, then ok, adjust: "unsettled", boxes == [pre-split box]
def test_split_with_overlapping_children_is_unsettled  # two identical children: no child request made
def test_not_a_figure_returns_no_boxes
def test_stopped_early_is_unsettled
def test_no_lines_still_ends                           # box on make_scanned_pdf (grey page): reply ok works; reply adjust with all null edges -> "unsettled" (repeated box)
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_refine.py spike/tests/test_llm.py -q`. Expected: new tests fail.
- [ ] **Step 3: Implement.** Update any existing `test_llm.py` expectation that the reserve rule changes, and say which in the commit body.
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat: check each figure crop by letting the model pick gap lines`.

### Task 4: Pair answers on content

**Files:**
- Modify: `spike/ingest/pair.py`
- Test: `spike/tests/test_pair.py`

**Interfaces:**
- `extract_answers(solution_pdf, paper, work_dir, ask=llm.ask, ledger=None)` keeps its signature and return shape. `pair.PROMPT_VERSION = 2` is added.

Changes: the list sent to the model becomes one entry per question, `{"id", "setup", "parts": [{"label", "prompt"}]}`, with the setup cut to 400 characters and each prompt to 200. The instructions change to: for each listed part, find the place in the solution copy where the same question content appears and read the handwritten answer there; the printed number is only a hint, because the solution copy may number questions differently; never match by page position. The filtering of returned ids and the `unmatched` list are unchanged.

- [ ] **Step 1: Write the failing tests:**

```python
def test_setup_is_sent_once_and_each_prompt_separately   # a question with a 1000-character setup and parts "PROMPT-ONE", "PROMPT-TWO": both prompts appear in the last text block; the setup's first 400 characters appear exactly once
def test_prompt_is_cut_to_200_characters
def test_instructions_say_number_is_a_hint               # last text block contains "hint" and "content", and not "Match by the printed question number"
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_pair.py -q`. Expected: three fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat: pair solution answers on question content`.

### Task 5: The retest runner and the score

**Files:**
- Create: `spike/ingest/refine_run.py`, `spike/ingest/figure_score.py`
- Test: `spike/tests/test_refine_run.py`, `spike/tests/test_figure_score.py`

**Interfaces:**
- Consumes: `refine_figure`, `refine.PROMPT_VERSION` (Task 3); `sheets.figures_of(question)` and `sheets.crop_key(paper, question_id, n)` for the stage 0b keys; `pdf.crop`; `llm.Ledger(start=...)`.
- Produces: `refine_run.run(frozen_papers, pdf_of, out_dir, ask=llm.ask, ledger=None, effort="low", only=None) -> dict` where `frozen_papers` is the list from a stage 0b `papers.json`, `pdf_of` maps paper stem to PDF path, and `only` is an optional set of stage 0b crop keys to limit the run to. It writes `out_dir/manifest.json` and returns the same dict:

```python
{"complete": bool,                      # False when the run stopped over budget
 "effort": str,
 "crops": [{"key": str,                 # the stage 0b key, or "<stage 0b key>.s<n>" for the n-th child of a split
            "origin": str,              # the stage 0b key
            "paper": str, "question": str, "page": int,
            "box": [...], "start": [...],
            "source": "region" | "model",        # region_id not None in the frozen extraction, or None
            "verdict": "ok" | "split" | "unsettled",
            "rounds": int, "file": str}],
 "rejected": [{"origin": str, "paper": str, "question": str, "page": int, "start": [...], "reason": str}],
 "errors": [{"origin": str, "error": str}],
 "requests": int, "dollars": float}
```

- Behaviour: the `out_dir/crops` folder is emptied at the start of every run. Each figure's result is cached at `out_dir/cache/refine-<safe origin>.json` with signature `[paper stem, page, start box, context, PROMPT_VERSION, effort]`; an `unsettled` result is never cached. A figure with a bad page or box, or any exception other than `OverBudget` while refining or cropping it, goes in `errors` and the run continues. On `OverBudget` the run stops and writes the manifest with `complete: False`.
- `python -m spike.ingest.refine_run --course phys212|math241 [--papers A,B] [--effort low|medium] [--only-file keys.json] [--pair]` reads `spike/out/ingest/<course>/papers.json`, finds PDFs as `run._course_inputs` does, writes to `spike/out/ingest2/<course>/`, starts the ledger from `spike/out/ingest2/spent.json` and writes the new total back at the end, including when it stops early. With `--pair` it also runs `extract_answers` for each selected paper that has a solution copy and writes `answers.json`. It exits 1 when the manifest is incomplete or has errors.
- Produces: `figure_score.score(manifest, review, baseline) -> dict`. `review` is `{"verdicts": {crop key: "ok" | "wrong crop"}, "rejections": {origin: "not a figure" | "lost figure"}}`. `baseline` is the stage 0b `{origin: "ok" | "wrong crop"}` for the same papers.

```python
{"crops": int, "wrong": int, "lost": int, "correct_rejections": int,
 "unreviewed": [keys and origins with no verdict],
 "rate": [wrong + lost, crops + lost],
 "by_source": {"region": [wrong, total], "model": [wrong, total]},
 "by_verdict": {"ok": [wrong, total], "split": [wrong, total], "unsettled": [wrong, total]},
 "baseline": [wrong, total],
 "fixed": int,      # origins wrong in stage 0b whose crops are all ok now
 "broken": int,     # origins ok in stage 0b with a wrong crop or a lost figure now
 "passes": bool}    # complete, no errors, no unreviewed, and (wrong + lost) * 5 <= crops + lost; False when crops + lost == 0
```

- `python -m spike.ingest.figure_score <course>` reads the manifest and `figure-review.json` from `spike/out/ingest2/<course>/` and the baseline from `spike/out/ingest/<course>/figure-review.json`, and prints the dict as JSON.

- [ ] **Step 1: Write the failing tests.**

```python
# test_refine_run.py — frozen papers built with fixtures.srcq / paper_of, PDFs from make_structured_pdf
def test_every_start_figure_ends_in_crops_rejected_or_errors   # 3 figures: ok, not_a_figure, bad box -> one in each list
def test_split_children_keep_the_origin_key                    # keys "<k>.s1", "<k>.s2"; both files exist
def test_part_figure_after_a_split_keeps_its_own_key           # question figure splits, a part figure follows: the part figure's key is its stage 0b key
def test_rerun_removes_stale_crop_files                        # first run ok, second run rejects the same figure: its PNG is gone
def test_cache_is_missed_when_context_or_effort_changes        # same figure, changed setup text -> a new request; changed effort -> a new request
def test_unsettled_is_not_cached                               # second run asks again
def test_over_budget_writes_an_incomplete_manifest             # ask raises OverBudget on the 2nd figure: complete False, first figure present
def test_only_limits_the_run
# test_figure_score.py
def test_lost_figure_counts_as_wrong_and_in_the_denominator    # 4 ok crops + 1 lost -> rate [1, 5], passes True; 3 ok + 1 wrong + 1 lost -> [2, 5], False
def test_correct_rejection_leaves_the_rate_alone
def test_unreviewed_crop_or_rejection_fails
def test_empty_run_fails
def test_incomplete_or_errored_manifest_fails
def test_fixed_and_broken_against_the_baseline                 # split origin counts fixed only when every child is ok
```

- [ ] **Step 2: Run** `spike/.venv/bin/python -m pytest spike/tests/test_refine_run.py spike/tests/test_figure_score.py -q`. Expected: fail on import.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat: figure retest runner with a manifest and score`.

### Task 6: Pilot, run, review and record

This task spends money and is run by the controller, not a subagent, because it needs the API key. Every run command starts with `set -o pipefail`, puts the key in `ANTHROPIC_API_KEY` from the secret file, and pipes through `tee -a spike/out/ingest2/run.log`.

**Files:**
- Outputs (git-ignored): `spike/out/ingest2/<course>/{manifest.json, crops/, figure-review.json, answers.json, answer-review.json}`, `spike/out/ingest2/pilot-{low,medium}/`, `spike/out/ingest2/spent.json`, `run.log`
- Modify: `docs/superpowers/specs/2026-12-09-exam-drill-design.md`

- [ ] **Step 1: Pilot.** Take 20 PHYS figures: the 10 marked wrong in stage 0b and 10 marked ok. Run them at `--effort low` and at `--effort medium` into the two pilot folders. For each effort record requests, input and output tokens, dollars, how many of the 10 known-wrong crops changed, and how many of the 10 known-ok crops changed. The controller views all 40 resulting crops. Pick the cheaper effort unless it fixes at least two fewer of the known-wrong crops or damages more known-ok ones. Forecast the full run as dollars per figure × 123 plus $1 for pairing; if the forecast plus spend so far is over $13, stop and ask Ani.
- [ ] **Step 2: If the pilot shows the approach does not work** (fewer than half of the known-wrong crops fixed at either effort, or known-ok crops damaged), stop. Record the pilot numbers in the design doc and report to Ani; do not run the full set.
- [ ] **Step 3: Full run** at the chosen effort: `--course phys212`, then `--course math241 --papers final-prac-2010,final-prac-2018,final-prac-2025 --pair`. Expected: exit 0, both manifests complete with no errors. If it stops over budget, report the numbers reached and do not raise the cap without asking Ani.
- [ ] **Step 4: Figure review.** One fresh reviewer agent per course. It is given the final crops, the page images and the manifest's `rejected` list, and is not shown the stage 0b verdicts, the manifest verdicts or which effort was used. Standard, same as stage 0b: a crop is wrong if any part of the figure or its labels is cut off, if it holds text or another figure that is not part of it, or if it is not a figure. For each rejection it looks at the start box on the page and answers "not a figure" or "lost figure". It writes `figure-review.json`. The controller then checks by eye five crops marked wrong, five marked ok, every `unsettled` crop and every rejection, per course.
- [ ] **Step 5: Pairing review.** One fresh reviewer first lists, from the 2010 solution copy alone, every handwritten answer and which blank-copy part it belongs to by content. Only then is it given `spike/out/ingest2/math241/answers.json`, and it counts answers attached to the wrong part and answers that exist but were not stored (stage 0b: 7 and 4). It also checks 10 stored answers each from 2018 and 2025.
- [ ] **Step 6: Score.** Run `python -m spike.ingest.figure_score phys212` and `math241`.
- [ ] **Step 7: Record.** Add "Stage 0c: figure-cropping retest" after the stage 0b section of the design doc: the pilot table; per course, stage 0b and stage 0c side by side (crops, wrong, lost, correct rejections, fixed, broken, by source, by verdict); the pairing counts; requests, time and cost; how each number was measured and by whom; whether the rule passes for each course; what still goes wrong. Say plainly that the five other Math years, grids of pictured options as one figure, and the text of rejected tables are not covered. State a failure as a failure. Mark stage 0c done in the Build stages table only if both courses pass.
- [ ] **Step 8: Commit** `docs: stage 0c figure retest results`.
