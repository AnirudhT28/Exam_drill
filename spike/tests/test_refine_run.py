import json
import os

from spike.ingest import llm
from spike.ingest import refine_run
from spike.ingest.refine_run import run
from spike.tests.fixtures import FakeAskSeq, make_structured_pdf, paper_of, srcq

# Around the structured page's rectangle drawing (72, 200)-(172, 280) on a 595x842 page.
START = [60 / 595.0, 190 / 842.0, 185 / 595.0, 290 / 842.0]


def edges(top=None, bottom=None, left=None, right=None):
    return {"top": top, "bottom": bottom, "left": left, "right": right}


def reply(verdict, children=(), reason="because", **moves):
    return {"verdict": verdict, "edges": edges(**moves), "children": list(children), "reason": reason}


def fig(box=START, page=1, region_id=None):
    return {"page": page, "box": list(box), "region_id": region_id}


def frozen(questions):
    return [dict(paper_of(questions), paper="structured")]


def one_figure(setup="s"):
    q = srcq("1", parts=1, figures=0, setup=setup)
    q["figures"] = [fig()]
    return frozen([q])


def go(tmp_path, papers, replies, **kw):
    pdf = make_structured_pdf(tmp_path)
    fake = FakeAskSeq(replies)
    result = run(papers, {"structured": pdf}, str(tmp_path / "out"), ask=fake, **kw)
    return result, fake


def test_every_start_figure_ends_in_crops_rejected_or_errors(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig(region_id=3), fig(), fig(box=[0.5, 0.5, 0.2, 0.6])]
    result, _ = go(tmp_path, frozen([q]), [reply("ok"), reply("not_a_figure")])
    assert [c["origin"] for c in result["crops"]] == ["structured:1:1"]
    assert result["crops"][0]["key"] == "structured:1:1"
    assert result["crops"][0]["source"] == "region" and result["crops"][0]["verdict"] == "ok"
    assert os.path.exists(result["crops"][0]["file"])
    assert [r["origin"] for r in result["rejected"]] == ["structured:1:2"]
    assert [e["origin"] for e in result["errors"]] == ["structured:1:3"]
    assert result["complete"] is True and result["requests"] == 2 and result["effort"] == "low"
    with open(str(tmp_path / "out" / "manifest.json")) as f:
        assert json.load(f) == result


def test_split_children_keep_the_origin_key(tmp_path):
    split = reply("split", children=[edges(right=2), edges(left=2)])
    result, _ = go(tmp_path, one_figure(), [split, reply("ok"), reply("ok")])
    assert [c["key"] for c in result["crops"]] == ["structured:1:1.s1", "structured:1:1.s2"]
    assert all(c["origin"] == "structured:1:1" and c["verdict"] == "split" for c in result["crops"])
    assert all(os.path.exists(c["file"]) for c in result["crops"])
    assert len({c["file"] for c in result["crops"]}) == 2


def test_part_figure_after_a_split_keeps_its_own_key(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig()]
    q["parts"][0]["figures"] = [fig()]
    split = reply("split", children=[edges(right=2), edges(left=2)])
    result, _ = go(tmp_path, frozen([q]), [split, reply("ok"), reply("ok"), reply("ok")])
    keys = [c["key"] for c in result["crops"]]
    assert keys == ["structured:1:1.s1", "structured:1:1.s2", "structured:1:2"]
    assert result["crops"][2]["origin"] == "structured:1:2"


def test_rerun_removes_stale_crop_files(tmp_path):
    first, _ = go(tmp_path, one_figure(), [reply("ok")])
    png = first["crops"][0]["file"]
    assert os.path.exists(png)
    # A changed setup misses the cache, so the figure is asked about again.
    second, _ = go(tmp_path, one_figure(setup="changed"), [reply("not_a_figure")])
    assert second["crops"] == [] and len(second["rejected"]) == 1
    assert not os.path.exists(png)
    assert os.listdir(str(tmp_path / "out" / "crops")) == []


def test_cache_is_missed_when_context_or_effort_changes(tmp_path):
    first, fake = go(tmp_path, one_figure(), [reply("ok")])
    assert len(fake.contents) == 1 and first["requests"] == 1
    again, fake = go(tmp_path, one_figure(), [])
    assert len(fake.contents) == 0 and again["requests"] == 0
    assert again["crops"][0]["box"] == first["crops"][0]["box"]
    assert os.path.exists(again["crops"][0]["file"])
    _, fake = go(tmp_path, one_figure(setup="other"), [reply("ok")])
    assert len(fake.contents) == 1
    _, fake = go(tmp_path, one_figure(setup="other"), [reply("ok")], effort="medium")
    assert len(fake.contents) == 1 and fake.calls[0]["effort"] == "medium"


def test_unsettled_is_not_cached(tmp_path):
    unfixable = reply("adjust")  # every edge null: no move, so unsettled
    first, _ = go(tmp_path, one_figure(), [unfixable])
    assert first["crops"][0]["verdict"] == "unsettled"
    second, fake = go(tmp_path, one_figure(), [reply("ok")])
    assert len(fake.contents) == 1 and second["crops"][0]["verdict"] == "ok"


def test_over_budget_writes_an_incomplete_manifest(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig(), fig()]
    calls = []

    def ask(content, schema, ledger, effort="medium", max_tokens=0):
        calls.append(1)
        if len(calls) == 2:
            raise llm.OverBudget("no more")
        return reply("ok")

    pdf = make_structured_pdf(tmp_path)
    result = run(frozen([q]), {"structured": pdf}, str(tmp_path / "out"), ask=ask)
    assert result["complete"] is False
    assert [c["origin"] for c in result["crops"]] == ["structured:1:1"]
    with open(str(tmp_path / "out" / "manifest.json")) as f:
        assert json.load(f)["complete"] is False


def test_only_limits_the_run(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig(), fig()]
    result, fake = go(tmp_path, frozen([q]), [reply("ok")], only={"structured:1:2"})
    assert [c["origin"] for c in result["crops"]] == ["structured:1:2"]
    assert len(fake.contents) == 1


def test_papers_with_an_error_are_skipped(tmp_path):
    papers = one_figure() + [{"paper": "broken", "questions": [], "error": "bad"}]
    result, _ = go(tmp_path, papers, [reply("ok")])
    assert [c["paper"] for c in result["crops"]] == ["structured"]


def test_context_lists_setup_then_parts(tmp_path):
    q = srcq("1", parts=2, figures=0, setup="Setup text")
    q["parts"][0]["prompt"] = "first prompt"
    q["parts"][1]["prompt"] = "second prompt"
    q["figures"] = [fig()]
    _, fake = go(tmp_path, frozen([q]), [reply("ok")])
    text = fake.contents[0][2]["text"]
    assert "Setup text\n1: first prompt\n2: second prompt" in text
    assert refine_run.figure_context({"setup": "x" * 2000, "parts": []}) == "x" * 1500


def test_cli_reads_and_writes_the_spend_and_exits_on_errors(tmp_path, monkeypatch):
    pdf = make_structured_pdf(tmp_path)
    frozen_root = tmp_path / "frozen"
    (frozen_root / "phys212").mkdir(parents=True)
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig(), fig(box=[0.5, 0.5, 0.2, 0.6])]
    other = dict(frozen([srcq("1", parts=1, figures=1)])[0], paper="other")
    with open(str(frozen_root / "phys212" / "papers.json"), "w") as f:
        json.dump(frozen([q]) + [other], f)
    spent = tmp_path / "spent.json"
    spent.write_text(json.dumps({"dollars": 1.5}))
    monkeypatch.setattr(refine_run, "_course_inputs", lambda course: ([pdf], {}))
    seen = []

    def ask(content, schema, ledger, effort="medium", max_tokens=0):
        seen.append(ledger.spent())
        return reply("ok")

    out_root = tmp_path / "out2"
    code = refine_run.main(["--course", "phys212", "--papers", "structured",
                            "--frozen-root", str(frozen_root), "--out-root", str(out_root)],
                           ask=ask, spent_path=str(spent))
    assert code == 1  # the bad box is an error
    assert seen == [1.5]
    assert json.loads(spent.read_text()) == {"dollars": 1.5}
    with open(str(out_root / "phys212" / "manifest.json")) as f:
        manifest = json.load(f)
    assert [c["origin"] for c in manifest["crops"]] == ["structured:1:1"]
    assert [e["origin"] for e in manifest["errors"]] == ["structured:1:2"]
    assert manifest["papers"] == ["structured"] and manifest["only"] is None


def test_a_repeated_key_is_an_error_not_a_second_crop(tmp_path):
    a = srcq("1", parts=1, figures=0)
    a["figures"] = [fig()]
    b = srcq("1", parts=1, figures=0)
    b["figures"] = [fig()]
    result, _ = go(tmp_path, frozen([a, b]), [reply("ok")])
    assert [c["origin"] for c in result["crops"]] == ["structured:1:1"]
    assert [e["origin"] for e in result["errors"]] == ["structured:1:1"]


def test_an_unreadable_cache_file_is_a_miss(tmp_path):
    go(tmp_path, one_figure(), [reply("ok")])
    (tmp_path / "out" / "cache" / "refine-structured_1_1.json").write_text("{not json")
    result, fake = go(tmp_path, one_figure(), [reply("ok")])
    assert len(fake.contents) == 1 and result["errors"] == []


def test_run_id_follows_the_boxes_not_the_rerun(tmp_path):
    first, _ = go(tmp_path, one_figure(), [reply("ok")])
    again, fake = go(tmp_path, one_figure(), [])
    assert len(fake.contents) == 0
    assert len(first["run_id"]) == 12 and again["run_id"] == first["run_id"]
    moved = one_figure()
    moved[0]["questions"][0]["figures"][0]["box"] = [START[0], START[1] + 0.01] + START[2:]
    changed, _ = go(tmp_path, moved, [reply("ok")])
    assert changed["run_id"] != first["run_id"]


def test_only_and_papers_are_recorded_and_unknown_keys_are_errors(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig(), fig()]
    result, _ = go(tmp_path, frozen([q]), [reply("ok")],
                   only={"structured:1:2", "structured:9:1"}, papers_filter=["structured"])
    assert result["only"] == ["structured:1:2", "structured:9:1"]
    assert result["papers"] == ["structured"]
    assert [c["origin"] for c in result["crops"]] == ["structured:1:2"]
    assert result["errors"] == [{"origin": "structured:9:1", "error": "not found"}]
    full, _ = go(tmp_path, frozen([q]), [reply("ok")])
    assert full["only"] is None and full["papers"] is None and full["errors"] == []


def test_a_crash_leaves_no_old_manifest(tmp_path):
    go(tmp_path, one_figure(), [reply("ok")])
    assert (tmp_path / "out" / "manifest.json").exists()

    def boom(*args, **kwargs):
        raise KeyboardInterrupt

    pdf = make_structured_pdf(tmp_path)
    try:
        run(one_figure(setup="new"), {"structured": pdf}, str(tmp_path / "out"), ask=boom)
    except KeyboardInterrupt:
        pass
    assert not (tmp_path / "out" / "manifest.json").exists()


def test_a_question_that_breaks_the_context_is_an_error(tmp_path):
    q = srcq("1", parts=1, figures=0)
    q["figures"] = [fig()]
    del q["setup"]
    result, _ = go(tmp_path, frozen([q]), [])
    assert [e["origin"] for e in result["errors"]] == ["structured:1:1"]


def test_crop_entries_keep_the_model_reason_outside_the_run_id(tmp_path):
    first, _ = go(tmp_path, one_figure(), [reply("ok", reason="axis labels all inside")])
    assert first["crops"][0]["reason"] == "axis labels all inside"
    (tmp_path / "out" / "cache" / "refine-structured_1_1.json").unlink()
    again, _ = go(tmp_path, one_figure(), [reply("ok", reason="worded differently")])
    assert again["crops"][0]["reason"] == "worded differently"
    assert again["run_id"] == first["run_id"]
