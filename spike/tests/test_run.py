import json
import os

from spike.ingest.llm import OverBudget, StoppedEarly
from spike.ingest.run import run_course
from spike.ingest.sheets import write_sheet
from spike.tests.fixtures import (
    FakeAsk,
    canned_paper,
    fail_on_first_call_then,
    paper_of,
    pdf_a,
    pdf_b,
    raising,
    srcq,
)


def test_sheet_escapes_model_text(tmp_path):
    out = tmp_path / "s.html"
    write_sheet([paper_of([srcq("1", parts=1, figures=0, setup="<script>x</script>")])], {}, str(out))
    assert "<script>x" not in out.read_text() and "&lt;script&gt;" in out.read_text()


def test_sheet_shows_each_crop_with_its_key(tmp_path):
    out = tmp_path / "s.html"
    png = tmp_path / "crops" / "blank_1_1.png"
    png.parent.mkdir()
    png.write_bytes(b"x")
    write_sheet([paper_of([srcq("1", parts=1, figures=1)])], {"blank:1:1": str(png)}, str(out))
    text = out.read_text()
    assert "blank:1:1" in text and "crops/blank_1_1.png" in text


def test_run_continues_after_a_failed_paper(tmp_path):          # Review Focus 5
    ask = fail_on_first_call_then(FakeAsk(returning=canned_paper()))
    result = run_course("c", [pdf_a(tmp_path), pdf_b(tmp_path)], {}, str(tmp_path / "out"), ask=ask)
    assert [bool(p["error"]) for p in result["papers"]] == [True, False]
    assert (tmp_path / "out" / "papers.json").exists()


def test_run_stops_cleanly_when_over_budget(tmp_path):
    result = run_course("c", [pdf_a(tmp_path)], {}, str(tmp_path / "out"), ask=raising(OverBudget()))
    assert result["stopped"] == "over budget" and (tmp_path / "out" / "papers.json").exists()


def test_run_writes_crops_and_outputs(tmp_path):
    out = tmp_path / "out"
    result = run_course("c", [pdf_a(tmp_path)], {}, str(out), ask=FakeAsk(returning=canned_paper()))
    key = "structured:1:1"
    assert os.path.exists(result["crops"][key])
    assert os.path.dirname(result["crops"][key]) == str(out / "crops")
    assert result["crop_errors"] == [] and result["stopped"] is None
    assert list(result["solved"]) == ["structured:1"]
    for name in ("papers", "answers", "map", "solved"):
        assert (out / (name + ".json")).exists()
    assert (out / "sheet.html").exists()


def test_a_bad_crop_is_skipped_and_recorded(tmp_path):
    reply = canned_paper()
    q = reply["questions"][0]
    q["figures"] = [
        {"page": 99, "box": [0.1, 0.1, 0.5, 0.5], "region_id": None},
        {"page": 0, "box": [0.1, 0.1, 0.5, 0.5], "region_id": None},
        {"page": 1, "box": [0.1, 0.1], "region_id": None},
        {"page": 1, "box": [0.5, 0.5, 0.5, 0.5], "region_id": None},
    ]
    q["parts"][0]["figures"] = [{"page": 1, "box": [0.1, 0.1, 0.5, 0.3], "region_id": None}]
    result = run_course("c", [pdf_a(tmp_path)], {}, str(tmp_path / "out"), ask=FakeAsk(returning=reply))
    assert result["crop_errors"] == ["structured:1:%d" % n for n in (1, 2, 3, 4)]
    assert list(result["crops"]) == ["structured:1:5"]


def test_a_second_run_uses_the_cache(tmp_path):
    out = str(tmp_path / "out")
    first = run_course("c", [pdf_a(tmp_path)], {}, out, ask=FakeAsk(returning=canned_paper()))

    def no_calls(content, schema, ledger, effort="medium"):
        raise AssertionError("ask was called")

    second = run_course("c", [pdf_a(tmp_path)], {}, out, ask=no_calls)
    assert second["papers"] == first["papers"] and second["solved"] == first["solved"]
    assert second["map"] == first["map"]


def test_papers_with_errors_are_not_cached(tmp_path):
    out = tmp_path / "out"
    run_course("c", [pdf_a(tmp_path)], {}, str(out),
               ask=fail_on_first_call_then(FakeAsk(returning=canned_paper())))
    assert not (out / "cache" / "paper-structured.json").exists()


def test_solutions_are_paired_with_their_blank_paper(tmp_path):
    reply = {"answers": []}

    def ask(content, schema, ledger, effort="medium"):
        return canned_paper() if "questions" in schema["properties"] else FakeAsk(reply)(content, schema, ledger)

    result = run_course("c", [pdf_a(tmp_path)], {"structured": pdf_b(tmp_path)}, str(tmp_path / "out"), ask=ask)
    assert result["answers"]["structured"]["error"] is None
    assert (tmp_path / "out" / "cache" / "answers-structured.json").exists()
    assert json.load(open(str(tmp_path / "out" / "answers.json")))["structured"]["unmatched"] == ["1/1"]


def _scripted_ask(map_calls, fail_first=False):
    """An ask that serves papers, maps (numbered by call) and solves by schema."""
    state = {"calls": 0}

    def ask(content, schema, ledger, effort="medium"):
        state["calls"] += 1
        props = schema["properties"]
        if "questions" in props:
            if fail_first and state["calls"] == 1:
                raise StoppedEarly("max_tokens")
            return canned_paper()
        if "topics" in props:
            map_calls.append(1)
            return {"topics": [], "call": len(map_calls)}
        return {"answers": []}

    return ask


def test_the_map_is_rebuilt_when_a_failed_paper_succeeds_on_rerun(tmp_path):
    out = str(tmp_path / "out")
    pdfs = [pdf_a(tmp_path), pdf_b(tmp_path)]
    calls = []
    first = run_course("c", pdfs, {}, out, ask=_scripted_ask(calls, fail_first=True))
    assert first["papers"][0]["error"] and first["map"]["call"] == 1
    second = run_course("c", pdfs, {}, out, ask=_scripted_ask(calls))
    assert [p["error"] for p in second["papers"]] == [None, None]
    assert len(calls) == 2 and second["map"]["call"] == 2


def test_an_old_format_cache_file_is_a_miss(tmp_path):
    out = tmp_path / "out"
    (out / "cache").mkdir(parents=True)
    (out / "cache" / "map.json").write_text(json.dumps({"topics": [], "call": 0}))
    calls = []
    result = run_course("c", [pdf_a(tmp_path)], {}, str(out), ask=_scripted_ask(calls))
    assert len(calls) == 1 and result["map"]["call"] == 1
