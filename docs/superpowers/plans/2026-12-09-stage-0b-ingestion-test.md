# Stage 0b Ingestion Test Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure whether Claude can turn the supplied PHYS 212 and Math 241 PDFs into source questions, figure crops, paired answers and a draft exam map well enough to build the real ingestion pipeline on.

**Architecture:** A throwaway Python script set in `spike/ingest/`. MuPDF renders pages and proposes figure regions from the PDF's structure; Claude reads each paper as page images with those regions numbered and returns structured source questions; pure functions score the result against hand-built references. Nothing here is product code: stage 1 is planned from the numbers this produces.

**Tech Stack:** Python 3.9 (the existing `spike/.venv`), `anthropic` 0.125, `pymupdf`, `pytest`. Model `claude-opus-5-5` with structured output.

**Spec:** `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (stage 0b row, its stop rule, and the Ingestion section).

**Scope:** This plan covers stage 0b only. Stages 1 to 4 each get their own plan, written after this one's results, because the stop rule can rework ingestion and the results decide open builder choices (whole paper or page by page; how figure regions are found). The app is TypeScript; this test is Python because the environment and both libraries are already installed, and the prompts, schemas and MuPDF calls carry over.

## Global Constraints

- Papers, page images, figure crops, references and all output stay under `papers/` or `spike/out/`, both git-ignored. Never commit them.
- The API key is read from the `ANTHROPIC_API_KEY` environment variable only. Never write it to a file in the repo.
- Model is `claude-opus-5-5`; price constants $4.00 input and $20.00 output per million tokens.
- Total API spend for this stage must not exceed $15. The runner stops before a request that would cross it.
- Model output is data. Never execute it or place it as markup.
- Python 3.9: no `X | Y` type syntax, no `match`.
- Stop rule (verbatim from the spec): "If fewer than 9 in 10 questions are extracted correctly, or more than 1 in 5 figures is cropped or matched wrongly before review, ingestion is reworked before any screen is built."
- Work on branch `stage-0b-ingestion-test`, not `main`.

## Review Focus

1. **A scanned page with no PDF structure** (Math 241 solution copies are full-page images): region detection returns nothing useful; the extractor must still be able to return a figure as a box in page fractions. Test in Task 2 and Task 3.
2. **A block that continues onto the next page, or repeats its figure** (PHYS 15SP questions 14 to 18 say "Figure repeated"): must come back as one source question with one figure, not two. Test in Task 3.
3. **A figure that belongs to one part, not the block** (PHYS 18SP question 5 has its own circuit): must be attached to that part. Test in Task 3.
4. **Blank and solution copies with different page counts** (Math 241 2010: 5 pages and 9 pages): pairing must go by question number. Test in Task 4.
5. **A request that ends early** (`stop_reason` of `max_tokens` or `refusal`): must be recorded as a failed paper with the reason, and the run must continue with the next paper. Test in Task 3 and Task 6.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `spike/ingest/pdf.py` | Render pages, propose figure regions, crop |
| `spike/ingest/llm.py` | One function that makes a structured request and tracks time and cost |
| `spike/ingest/extract.py` | Paper to source questions |
| `spike/ingest/pair.py` | Solution copy to answers, by question number |
| `spike/ingest/exam_map.py` | Source questions to draft exam map, plus the solving pass |
| `spike/ingest/score.py` | Compare extraction with a reference; apply the stop rule |
| `spike/ingest/sheets.py` | HTML contact sheet of crops for hand review |
| `spike/ingest/run.py` | Run everything on both courses, write output, print the report |
| `spike/tests/test_*.py` | One test file per module above |
| `papers/<course>/reference.json` | Hand-built reference (git-ignored) |

Shared data shapes, used by every task:

```python
# Box: [x0, y0, x1, y1] as fractions of the page, 0 to 1, origin top-left.
# FigureRef: {"page": int (1-based), "box": Box, "region_id": int or None}
# Part: {"label": str, "prompt": str, "kind": "choice"|"value"|"expression"|"self_marked",
#        "choices": [str], "points": float or None, "figures": [FigureRef]}
# SourceQuestion: {"id": str, "first_number": int, "setup": str,
#                  "parts": [Part], "figures": [FigureRef]}
# Paper: {"paper": str, "questions": [SourceQuestion], "error": str or None}
```

`id` is the printed question number or range, for example `"3-5"` for a PHYS block or `"4"` for a Math question with parts (a) to (c).

---

### Task 1: Branch, references and validator

**Files:**
- Create: `papers/phys212/reference.json`, `papers/math241/reference.json`, `spike/ingest/__init__.py`, `spike/ingest/score.py`, `spike/tests/test_score.py`, `spike/tests/__init__.py`

**Interfaces:**
- Produces: `load_reference(path: str) -> dict` returning `{"papers": {paper_name: [RefQuestion]}}` where `RefQuestion` is `{"id": str, "parts": int, "kinds": [str], "figures": int, "topic": str}`; `reference_totals(reference: dict) -> dict` returning `{paper_name: {"questions": int, "parts": int, "figures": int}}`.

- [ ] **Step 1: Branch and commit what exists**

```bash
git checkout -b stage-0b-ingestion-test
git add .gitignore docs spike/.gitignore spike/stage0.py spike/planted.py
git commit -m "docs: design and stage 0 test script"
spike/.venv/bin/pip install -q pytest
```

- [ ] **Step 2: Build the PHYS 212 reference by hand**

Render each PDF in `papers/phys212/` to images and read every page. Write one `RefQuestion` per block or standalone question. `parts` is the number of numbered questions in the block. `figures` counts distinct figures (a repeated figure counts once). `topic` uses the nine names in `papers/phys212/hand-count.md`. Paper names: `HE2-14SP`, `HE2-15SP`, `HE2-16SP`, `HE2-18SP`.

- [ ] **Step 3: Build the Math 241 reference by hand for three papers**

Use the blank copies `final-prac-2010`, `final-prac-2018`, `final-prac-2025` in `papers/math241/blank/`. One `RefQuestion` per numbered question; `parts` counts lettered parts (1 if none); `kinds` lists one kind per part; `topic` is a short name you choose and reuse consistently. The other five years are ingested but not scored.

- [ ] **Step 4: Write the failing tests**

```python
from spike.ingest.score import load_reference, reference_totals

def test_phys_reference_matches_hand_count():
    totals = reference_totals(load_reference("papers/phys212/reference.json"))
    assert {k: v["parts"] for k, v in totals.items()} == {
        "HE2-14SP": 22, "HE2-15SP": 25, "HE2-16SP": 27, "HE2-18SP": 25}
    assert sum(v["parts"] for v in totals.values()) == 99

def test_kinds_length_equals_parts():
    for course in ("phys212", "math241"):
        ref = load_reference("papers/%s/reference.json" % course)
        for questions in ref["papers"].values():
            for q in questions:
                assert len(q["kinds"]) == q["parts"]
                assert set(q["kinds"]) <= {"choice", "value", "expression", "self_marked"}
```

- [ ] **Step 5: Run to verify failure**

Run: `spike/.venv/bin/python -m pytest spike/tests/test_score.py -v`
Expected: FAIL with an import error for `spike.ingest.score`.

- [ ] **Step 6: Implement `load_reference` and `reference_totals` in `spike/ingest/score.py`**

- [ ] **Step 7: Run to verify pass, fixing the reference files if the totals disagree with the hand count**

Run: `spike/.venv/bin/python -m pytest spike/tests/test_score.py -v`
Expected: 2 passed.

- [ ] **Step 8: Commit**

```bash
git add spike/ingest spike/tests
git commit -m "test: reference loader for the ingestion test"
```

---

### Task 2: PDF rendering and figure regions

**Files:**
- Create: `spike/ingest/pdf.py`, `spike/tests/test_pdf.py`

**Interfaces:**
- Produces:
  - `render_pages(pdf_path: str, out_dir: str, dpi: int = 110) -> list` of PNG paths, one per page, named `<stem>-<page:02d>.png`.
  - `candidate_regions(pdf_path: str) -> list` with one list of `Box` per page.
  - `annotate_page(png_path: str, boxes: list, out_path: str) -> None` draws each box in red with its index (0-based) in the corner.
  - `crop(pdf_path: str, page: int, box: list, out_path: str, dpi: int = 200) -> None`.

Region rules: take the bounding boxes of embedded images and of vector drawings on the page; merge boxes closer than 12 points; drop any merged box smaller than 40 by 40 points or covering more than 80% of the page; pad each survivor by 6 points, clipped to the page.

- [ ] **Step 1: Write the failing tests**

Build the fixture PDFs inside the tests with `fitz`: one page of text plus a 100 by 80 point rectangle drawing and a separate 120 by 120 point embedded image; and one page that is a single full-page image.

```python
def test_finds_drawing_and_image_as_two_regions(tmp_path):
    regions = candidate_regions(make_structured_pdf(tmp_path))
    assert len(regions) == 1 and len(regions[0]) == 2
    for box in regions[0]:
        assert 0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1

def test_full_page_scan_yields_no_regions(tmp_path):
    assert candidate_regions(make_scanned_pdf(tmp_path)) == [[]]

def test_nearby_shapes_merge(tmp_path):
    # two rectangles 8 points apart
    assert len(candidate_regions(make_adjacent_pdf(tmp_path))[0]) == 1

def test_render_and_crop_write_files(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    pages = render_pages(pdf, str(tmp_path))
    assert len(pages) == 1 and pages[0].endswith("-01.png")
    crop(pdf, 1, [0.1, 0.1, 0.5, 0.5], str(tmp_path / "c.png"))
    assert (tmp_path / "c.png").stat().st_size > 0
```

- [ ] **Step 2: Run to verify failure**

Run: `spike/.venv/bin/python -m pytest spike/tests/test_pdf.py -v`
Expected: FAIL with an import error.

- [ ] **Step 3: Implement the four functions in `spike/ingest/pdf.py`** using `page.get_image_info()`, `page.get_drawings()`, `page.get_pixmap()` and `fitz.Rect`.

- [ ] **Step 4: Run to verify pass**

Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add spike/ingest/pdf.py spike/tests/test_pdf.py
git commit -m "feat: page rendering and figure region candidates"
```

---

### Task 3: Claude request helper and paper extraction

**Files:**
- Create: `spike/ingest/llm.py`, `spike/ingest/extract.py`, `spike/tests/test_extract.py`

**Interfaces:**
- Consumes: `render_pages`, `candidate_regions`, `annotate_page` from Task 2.
- Produces:
  - `llm.Ledger`: object with `spent() -> float`, `seconds() -> float`, `record(usage_in: int, usage_out: int, seconds: float) -> None`.
  - `llm.ask(content: list, schema: dict, ledger: Ledger, effort: str = "medium") -> dict`. Raises `llm.StoppedEarly(reason: str)` when `stop_reason` is not `end_turn`, and `llm.OverBudget` when `ledger.spent()` is already at or above `BUDGET = 15.0`.
  - `llm.image_block(png_path: str) -> dict` returning a base64 image content block.
  - `extract.extract_paper(pdf_path: str, work_dir: str, ask=llm.ask, ledger=None) -> Paper`.

`ask` uses `client.messages.stream(model="claude-opus-5-5", max_tokens=64000, output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}}, messages=[{"role": "user", "content": content}])` and `stream.get_final_message()`. The stage 0 script (`spike/stage0.py`, function `call`) shows the non-streaming form of the same request.

`extract_paper` sends one request per paper: for each page, the text `Page N` followed by the annotated page image, then the instructions. The instructions must say: return every question in order; a block introduced by "The next N questions pertain to" is one question whose parts are the numbered questions; a block that continues on a later page or repeats its figure is still one question and the figure is listed once; attach a figure to a part when only that part uses it, otherwise to the question; refer to a figure by `region_id` when a numbered red box contains the whole figure and nothing else, otherwise give `box` in page fractions and `region_id` null; copy maths as TeX between `$` signs; ignore handwriting. After the call, fill each `FigureRef.box` from the candidate region when `region_id` is set.

- [ ] **Step 1: Write the failing tests**

Use a fake `ask` that records the content it was given and returns a canned `Paper`. Reuse the fixture builders from `spike/tests/test_pdf.py`.

```python
def test_sends_every_page_then_instructions(tmp_path):
    fake = FakeAsk(returning={"questions": []})
    extract_paper(make_two_page_pdf(tmp_path), str(tmp_path), ask=fake)
    kinds = [block["type"] for block in fake.content]
    assert kinds == ["text", "image", "text", "image", "text"]

def test_region_id_is_resolved_to_a_box(tmp_path):
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": 0, "box": None}])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    box = paper["questions"][0]["figures"][0]["box"]
    assert len(box) == 4 and box[0] < box[2]

def test_model_box_is_kept_when_no_region_fits(tmp_path):      # Review Focus 1
    given = [0.2, 0.3, 0.6, 0.7]
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": None, "box": given}])]})
    paper = extract_paper(make_scanned_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["figures"][0]["box"] == given

def test_part_level_figure_survives(tmp_path):                  # Review Focus 3
    part = {"label": "5", "prompt": "p", "kind": "choice", "choices": ["a"], "points": None,
            "figures": [{"page": 1, "region_id": 1, "box": None}]}
    fake = FakeAsk(returning={"questions": [question(parts=[part])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["parts"][0]["figures"][0]["box"] is not None

def test_instructions_cover_continued_blocks(tmp_path):         # Review Focus 2
    fake = FakeAsk(returning={"questions": []})
    extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    text = fake.content[-1]["text"]
    assert "continues" in text and "repeat" in text and "once" in text

def test_early_stop_becomes_paper_error(tmp_path):              # Review Focus 5
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=raising(StoppedEarly("max_tokens")))
    assert paper["questions"] == [] and "max_tokens" in paper["error"]

def test_out_of_range_region_id_drops_to_no_box(tmp_path):
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": 9, "box": None}])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["figures"] == []
```

- [ ] **Step 2: Run to verify failure**

Run: `spike/.venv/bin/python -m pytest spike/tests/test_extract.py -v`
Expected: FAIL with an import error.

- [ ] **Step 3: Implement `llm.py`** (`Ledger`, `ask`, `image_block`, `StoppedEarly`, `OverBudget`).

- [ ] **Step 4: Implement `extract.py`** with the JSON schema for `Paper` built from the shared shapes (every object `additionalProperties: False`, all fields required, nullable fields as `anyOf` with null).

- [ ] **Step 5: Run to verify pass**

Expected: 7 passed.

- [ ] **Step 6: Smoke test against the API on one paper**

Run: `ANTHROPIC_API_KEY=... spike/.venv/bin/python -c "from spike.ingest.extract import extract_paper; from spike.ingest.llm import Ledger; l=Ledger(); p=extract_paper('papers/phys212/HE2-18SP.pdf','spike/out/ingest/smoke',ledger=l); print(len(p['questions']), sum(len(q['parts']) for q in p['questions']), p['error'], round(l.spent(),2), round(l.seconds()))"`
Expected: about 11 questions and 25 parts, error `None`, cost under $1. If the schema is rejected, fix the schema and rerun; do not continue to Task 4 until one real paper returns.

- [ ] **Step 7: Commit**

```bash
git add spike/ingest/llm.py spike/ingest/extract.py spike/tests/test_extract.py
git commit -m "feat: extract source questions from a paper"
```

---

### Task 4: Pairing solution copies

**Files:**
- Create: `spike/ingest/pair.py`, `spike/tests/test_pair.py`

**Interfaces:**
- Consumes: `llm.ask`, `llm.image_block`, `render_pages`; a `Paper` from Task 3.
- Produces: `pair.extract_answers(solution_pdf: str, paper: dict, work_dir: str, ask=llm.ask, ledger=None) -> dict` returning `{"answers": [{"id": str, "label": str, "answer": str, "steps": [str], "legible": bool}], "unmatched": [str], "error": str or None}`. `unmatched` lists `"<id>/<label>"` for every part of `paper` with no answer returned.

The request sends the solution copy's page images (not annotated) followed by the list of question ids and part labels from the blank copy, and asks for the handwritten final answer and steps for each, matched by printed question number and part label, never by page position.

- [ ] **Step 1: Write the failing tests**

```python
def test_request_lists_ids_from_the_blank_copy(tmp_path):
    fake = FakeAsk(returning={"answers": []})
    extract_answers(make_two_page_pdf(tmp_path), paper_with(ids=["1", "2"]), str(tmp_path), ask=fake)
    assert '"1"' in fake.content[-1]["text"] and '"2"' in fake.content[-1]["text"]

def test_pairs_by_number_when_page_counts_differ(tmp_path):     # Review Focus 4
    paper = paper_with(ids=["1", "2"])                           # blank copy had 1 page
    fake = FakeAsk(returning={"answers": [answer("2", "a", "11"), answer("1", "a", "7")]})
    result = extract_answers(make_two_page_pdf(tmp_path), paper, str(tmp_path), ask=fake)
    assert {a["id"]: a["answer"] for a in result["answers"]} == {"1": "7", "2": "11"}
    assert result["unmatched"] == []

def test_missing_and_unknown_answers_are_reported(tmp_path):
    fake = FakeAsk(returning={"answers": [answer("1", "a", "7"), answer("9", "a", "x")]})
    result = extract_answers(make_two_page_pdf(tmp_path), paper_with(ids=["1", "2"]), str(tmp_path), ask=fake)
    assert result["unmatched"] == ["2/a"]
    assert [a["id"] for a in result["answers"]] == ["1"]
```

- [ ] **Step 2: Run to verify failure**, **Step 3: Implement `extract_answers`**, **Step 4: Run to verify pass** (3 passed).

Run: `spike/.venv/bin/python -m pytest spike/tests/test_pair.py -v`

- [ ] **Step 5: Commit**

```bash
git add spike/ingest/pair.py spike/tests/test_pair.py
git commit -m "feat: pair solution copies by question number"
```

---

### Task 5: Draft exam map and solving pass

**Files:**
- Create: `spike/ingest/exam_map.py`, `spike/tests/test_exam_map.py`

**Interfaces:**
- Consumes: `llm.ask`; a list of `Paper`.
- Produces:
  - `exam_map.build_map(papers: list, ask=llm.ask, ledger=None) -> dict` returning `{"topics": [{"name": str, "question_ids": [str], "types": [{"name": str, "question_ids": [str]}], "toolkit": [str], "usual_mistakes": [str]}]}`. Question ids are written `"<paper>:<id>"`. This request is text only.
  - `exam_map.assigned_once(exam_map: dict, papers: list) -> list` of `"<paper>:<id>"` strings that appear in no topic or in more than one.
  - `exam_map.solve(question: dict, figure_pngs: list, ask=llm.ask, ledger=None) -> dict` returning `{"answers": [{"label": str, "answer": str}]}`; used for multiple-choice questions only.

- [ ] **Step 1: Write the failing tests**

```python
def test_every_question_is_sent_with_its_paper_prefix():
    fake = FakeAsk(returning={"topics": []})
    build_map([paper("HE2-18SP", ids=["1-2", "3-5"])], ask=fake)
    assert "HE2-18SP:1-2" in fake.content[-1]["text"] and "HE2-18SP:3-5" in fake.content[-1]["text"]

def test_assigned_once_reports_missing_and_duplicated():
    papers = [paper("P", ids=["1", "2", "3"])]
    m = {"topics": [topic("A", ["P:1", "P:2"]), topic("B", ["P:2"])]}
    assert sorted(assigned_once(m, papers)) == ["P:2", "P:3"]

def test_solve_sends_figures_before_the_question():
    fake = FakeAsk(returning={"answers": []})
    solve(question(), ["a.png"], ask=fake, image_block=lambda p: {"type": "image", "path": p})
    assert [b["type"] for b in fake.content] == ["image", "text"]
```

`solve` takes `image_block` as an optional keyword defaulting to `llm.image_block` so the test needs no file.

- [ ] **Step 2: Run to verify failure**, **Step 3: Implement the three functions**, **Step 4: Run to verify pass** (3 passed).

Run: `spike/.venv/bin/python -m pytest spike/tests/test_exam_map.py -v`

- [ ] **Step 5: Commit**

```bash
git add spike/ingest/exam_map.py spike/tests/test_exam_map.py
git commit -m "feat: draft exam map and solving pass"
```

---

### Task 6: Scoring, contact sheet and the runner

**Files:**
- Modify: `spike/ingest/score.py`, `spike/tests/test_score.py`
- Create: `spike/ingest/sheets.py`, `spike/ingest/run.py`, `spike/tests/test_run.py`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `score.score_paper(paper: dict, ref_questions: list) -> dict` returning `{"reference": int, "found": int, "correct": int, "missing": [str], "extra": [str], "wrong": [{"id": str, "why": str}]}`. A reference question is found when a source question has the same `id`. It is correct when found and the part count, the kind of every part in order, and the total figure count (question level plus part level) all match.
  - `score.stop_rule(correct: int, reference: int, figures_wrong: int, figures_total: int) -> dict` returning `{"questions_ok": bool, "figures_ok": bool, "passed": bool}` with `questions_ok = correct / reference >= 0.9` and `figures_ok = figures_wrong / figures_total <= 0.2` (true when `figures_total` is 0).
  - `sheets.write_sheet(papers: list, crops: dict, out_html: str) -> None`. `crops` maps `"<paper>:<id>:<n>"` to a PNG path. The page shows, per question, its id, setup text (escaped as text) and its crops, each with its key printed under it.
  - `run.main(argv: list) -> int`. `run.run_course(name: str, blank_pdfs: list, solution_pdfs: dict, out_dir: str, ask=llm.ask, ledger=None) -> dict` where `solution_pdfs` maps a blank paper name to its solution PDF path.

`run_course` extracts every blank paper, crops every figure, pairs solutions where given, builds the map, runs `solve` on every question whose parts are all `choice`, and writes `papers.json`, `answers.json`, `map.json`, `solved.json`, `crops/` and `sheet.html` under `out_dir`. A paper that returns an error is written with its error and the run continues. `OverBudget` stops the run after writing what exists. `main` runs `phys212` (four papers, no solutions) and `math241` (eight blank papers, each paired with `final-sols-<year>.pdf`), then prints per course: papers, questions, parts, figures, seconds, dollars, `score_paper` totals for the referenced papers, and `assigned_once` count.

- [ ] **Step 1: Write the failing tests**

```python
def test_score_counts_found_correct_missing_extra():
    ref = [refq("1-2", parts=2, figures=1), refq("3", parts=1, figures=0), refq("4", parts=1, figures=0)]
    paper = paper_of([srcq("1-2", parts=2, figures=1), srcq("3", parts=2, figures=0), srcq("9", parts=1, figures=0)])
    s = score_paper(paper, ref)
    assert (s["reference"], s["found"], s["correct"]) == (3, 2, 1)
    assert s["missing"] == ["4"] and s["extra"] == ["9"] and s["wrong"][0]["id"] == "3"

def test_part_level_figures_count_toward_the_total():
    s = score_paper(paper_of([srcq("5", parts=1, figures=0, part_figures=1)]), [refq("5", parts=1, figures=1)])
    assert s["correct"] == 1

def test_stop_rule_thresholds():
    assert stop_rule(90, 100, 20, 100)["passed"] is True
    assert stop_rule(89, 100, 0, 100)["questions_ok"] is False
    assert stop_rule(100, 100, 21, 100)["figures_ok"] is False
    assert stop_rule(10, 10, 0, 0)["passed"] is True

def test_sheet_escapes_model_text(tmp_path):
    out = tmp_path / "s.html"
    write_sheet([paper_of([srcq("1", parts=1, figures=0, setup="<script>x</script>")])], {}, str(out))
    assert "<script>x" not in out.read_text() and "&lt;script&gt;" in out.read_text()

def test_run_continues_after_a_failed_paper(tmp_path):          # Review Focus 5
    ask = fail_on_first_call_then(FakeAsk(returning=canned_paper()))
    result = run_course("c", [pdf_a(tmp_path), pdf_b(tmp_path)], {}, str(tmp_path / "out"), ask=ask)
    assert [bool(p["error"]) for p in result["papers"]] == [True, False]
    assert (tmp_path / "out" / "papers.json").exists()

def test_run_stops_cleanly_when_over_budget(tmp_path):
    result = run_course("c", [pdf_a(tmp_path)], {}, str(tmp_path / "out"), ask=raising(OverBudget()))
    assert result["stopped"] == "over budget" and (tmp_path / "out" / "papers.json").exists()
```

- [ ] **Step 2: Run to verify failure**

Run: `spike/.venv/bin/python -m pytest spike/tests -v`
Expected: the six new tests fail; earlier tests pass.

- [ ] **Step 3: Implement `score_paper` and `stop_rule`**, **Step 4: Implement `sheets.py`** (use `html.escape`; no script tags), **Step 5: Implement `run.py`**.

- [ ] **Step 6: Run to verify pass**

Run: `spike/.venv/bin/python -m pytest spike/tests -v`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add spike/ingest spike/tests
git commit -m "feat: scoring, contact sheet and runner for the ingestion test"
```

---

### Task 7: Run the measurement and record the result

**Files:**
- Create: `spike/out/ingest/phys212/figure-review.json`, `spike/out/ingest/math241/figure-review.json` (git-ignored)
- Modify: `docs/superpowers/specs/2026-12-09-exam-drill-design.md` (section "What has been measured")

- [ ] **Step 1: Run both courses**

Run: `ANTHROPIC_API_KEY=... spike/.venv/bin/python -m spike.ingest.run`
Expected: a report for `phys212` and `math241`, total spend under $15, no paper with an error. If a paper errors with `max_tokens`, record it; do not raise the budget.

- [ ] **Step 2: Review every crop for the referenced papers**

Open `sheet.html` for each course. For each crop of the four PHYS papers and the three referenced Math papers, record a verdict in `figure-review.json` as `{"<paper>:<id>:<n>": "ok" | "wrong crop" | "wrong question"}`. A crop is `ok` when it holds the whole figure, nothing from another question, and no question text beyond the figure's own labels. Add `"<paper>:<id>:missing"` entries for figures in the reference that have no crop; these count as wrong.

- [ ] **Step 3: Check text fidelity and answers on a sample**

For 20 questions per course chosen by `random.Random(0).sample`, compare the extracted setup and parts with the page. For the three referenced Math papers, compare 20 paired answers with the solution copy. Count how many are faithful.

- [ ] **Step 4: Apply the stop rule**

Compute `stop_rule(correct, reference, figures_wrong, figures_total)` per course from the scores and the review files.

- [ ] **Step 5: Record the results in the design doc**

Add a table under "What has been measured" with, per course: questions correct of reference, figures wrong of total, sampled text fidelity, paired answers correct of sample, questions not assigned to exactly one topic, PHYS topic counts beside the hand count, seconds and dollars per paper, and whether the stop rule passed. State plainly which numbers came from hand review and how many items were reviewed.

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-09-exam-drill-design.md
git commit -m "docs: stage 0b ingestion test results"
```

- [ ] **Step 7: Report to Ani** with the table, the stop-rule outcome for each course, and what it implies for the stage 1 plan (whole paper or page by page; whether structural regions were worth having; what the review screen must make easy to fix).
