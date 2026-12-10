import fitz
import pytest

from spike.ingest import llm, refine
from spike.ingest.gaps import edge_moves
from spike.ingest.pdf import render_page
from spike.ingest.refine import refine_figure
from spike.tests.fixtures import FakeAskSeq, make_scanned_pdf

CONTEXT = "Find the area of the shaded rectangle."
SIDES = ("top", "bottom", "left", "right")


def reply(verdict, reason="because", **moves):
    edges = {side: moves.get(side, "keep") for side in SIDES}
    return {"verdict": verdict, "edges": edges, "reason": reason}


def make_figure_and_lines_pdf(tmp_path):
    """A 100x80 rectangle drawing with three short lines of question text below it."""
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.draw_rect(fitz.Rect(72, 200, 172, 280), color=(0, 0, 0), width=1)
    for baseline in (312, 336, 360):
        page.insert_text((72, baseline), "2. Next.", fontsize=12)
    path = str(tmp_path / "lines.pdf")
    doc.save(path)
    doc.close()
    return path


# Around the rectangle, with the bottom edge through the third text line.
START = [60 / 595.0, 190 / 842.0, 185 / 595.0, 357 / 842.0]


def moves_for(pdf, box, tmp_path):
    """What edge_moves measures for `box` (on a page image rendered apart from the loop's)."""
    png = str(tmp_path / "probe.png")
    render_page(pdf, 1, png)
    return edge_moves(png, box)


def run(tmp_path, replies, pdf=None, box=START, **kw):
    pdf = pdf or make_figure_and_lines_pdf(tmp_path)
    fake = FakeAskSeq(replies)
    result = refine_figure(pdf, 1, box, CONTEXT, str(tmp_path), "q1", ask=fake, **kw)
    return result, fake


def tightened(pdf, box, tmp_path, *sides):
    """`box` after tightening each of `sides` (top/bottom only) one round after another."""
    for side in sides:
        box = list(box)
        box[{"top": 1, "bottom": 3}[side]] = moves_for(pdf, box, tmp_path)["tighten"][side]
    return box


def test_ok_first_round_returns_the_start_box(tmp_path):
    result, _ = run(tmp_path, [reply("ok", reason="all there")])
    assert result["verdict"] == "ok" and result["rounds"] == 1
    assert result["boxes"] == [START] and result["start"] == START
    assert result["reason"] == "all there"
    assert result["cuts"] == {"top": False, "bottom": True, "left": False, "right": False}
    assert (tmp_path / "q1-r1-view.png").exists() and (tmp_path / "q1-r1-crop.png").exists()
    assert (tmp_path / "lines-p1-200.png").exists()


def test_sends_close_up_then_crop_then_text(tmp_path):
    _, fake = run(tmp_path, [reply("ok")])
    content = fake.contents[0]
    assert [block["type"] for block in content] == ["image", "image", "text"]
    assert CONTEXT in content[2]["text"]
    assert fake.calls[0]["max_tokens"] == 2000 and fake.calls[0]["effort"] == "low"


def test_close_up_has_no_numbered_lines(tmp_path, monkeypatch):
    seen = []
    real = refine.close_up
    monkeypatch.setattr(refine, "close_up", lambda png, box, lines, out: (seen.append(lines),
                                                                          real(png, box, lines, out)))
    run(tmp_path, [reply("ok")])
    assert seen[0]["h"] == [] and seen[0]["v"] == [] and len(seen[0]["window"]) == 4


def test_facts_block_reflects_cuts_and_availability(tmp_path):
    _, fake = run(tmp_path, [reply("ok")])
    text = fake.contents[0][2]["text"]
    assert ("bottom edge: passes through ink (something is cut here). "
            "tighten: available. extend: available.") in text
    assert "top edge: clean. tighten: available. extend: not available." in text


def test_tighten_then_ok_returns_the_tightened_box(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    result, _ = run(tmp_path, [reply("adjust", bottom="tighten"), reply("ok")], pdf=pdf)
    assert result["verdict"] == "ok" and result["rounds"] == 2
    assert result["boxes"] == [tightened(pdf, START, tmp_path, "bottom")]
    assert result["cuts"]["bottom"] is False


def test_unavailable_move_is_ignored(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    assert moves_for(pdf, START, tmp_path)["extend"]["top"] is None
    result, _ = run(tmp_path, [reply("adjust", top="extend", bottom="tighten"), reply("ok")], pdf=pdf)
    assert result["boxes"] == [tightened(pdf, START, tmp_path, "bottom")]


def test_keep_everywhere_is_unsettled_with_the_model_reason(tmp_path):
    result, fake = run(tmp_path, [reply("adjust", reason="the legend is cut and cannot be reached")])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]
    assert len(fake.contents) == 1 and result["rounds"] == 1
    assert "the legend is cut and cannot be reached" in result["reason"]


def test_repeated_box_stops_early(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    start = START[:3] + [moves_for(pdf, START, tmp_path)["extend"]["bottom"]]  # under the third line
    result, fake = run(tmp_path, [reply("adjust", bottom="tighten"), reply("adjust", bottom="extend")],
                       pdf=pdf, box=start)
    assert result["verdict"] == "unsettled" and len(fake.contents) == 2
    assert result["boxes"] == [tightened(pdf, start, tmp_path, "bottom")]


def test_adjust_on_last_round_is_not_applied(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    result, _ = run(tmp_path, [reply("adjust", bottom="tighten")] * 4, pdf=pdf)  # default: 4 rounds
    assert result["verdict"] == "unsettled" and result["rounds"] == 4
    assert result["boxes"] == [tightened(pdf, START, tmp_path, "bottom", "bottom", "bottom")]


def test_moves_that_empty_the_crop_are_unsettled(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    box = tightened(pdf, START, tmp_path, "bottom", "bottom")  # the rectangle and the first line
    result, fake = run(tmp_path, [reply("adjust", top="tighten", bottom="tighten")], pdf=pdf, box=box)
    assert result["verdict"] == "unsettled" and result["boxes"] == [box] and len(fake.contents) == 1


def test_two_figures_returns_the_current_box(tmp_path):
    result, _ = run(tmp_path, [reply("two_figures", reason="both graphs are needed")])
    assert result["verdict"] == "two_figures" and result["boxes"] == [START]
    assert result["reason"] == "both graphs are needed" and result["cuts"]["bottom"] is True


def test_not_a_figure_returns_no_boxes(tmp_path):
    result, _ = run(tmp_path, [reply("not_a_figure", reason="a table of values")])
    assert result["verdict"] == "not_a_figure" and result["boxes"] == []
    assert result["reason"] == "a table of values" and result["cuts"] is None


def test_stopped_early_is_unsettled_with_the_box_last_shown(tmp_path):
    pdf = make_figure_and_lines_pdf(tmp_path)
    replies = iter([reply("adjust", bottom="tighten")])

    def ask(content, schema, ledger, effort="medium", max_tokens=llm.MAX_TOKENS):
        try:
            return next(replies)
        except StopIteration:
            raise llm.StoppedEarly("max_tokens")

    result = refine_figure(pdf, 1, START, CONTEXT, str(tmp_path), "q1", ask=ask)
    assert result["verdict"] == "unsettled" and result["rounds"] == 2
    assert result["boxes"] == [tightened(pdf, START, tmp_path, "bottom")]
    assert "max_tokens" in result["reason"]


def test_over_budget_is_not_caught(tmp_path):
    def over(content, schema, ledger, effort="medium", max_tokens=llm.MAX_TOKENS):
        raise llm.OverBudget("spent")

    with pytest.raises(llm.OverBudget):
        refine_figure(make_figure_and_lines_pdf(tmp_path), 1, START, CONTEXT, str(tmp_path), "q1", ask=over)


def test_rounds_below_one_is_refused(tmp_path):
    with pytest.raises(ValueError):
        run(tmp_path, [], rounds=0)


def test_solid_page_offers_no_moves_and_still_ends(tmp_path):
    pdf = make_scanned_pdf(tmp_path)
    box = [0.3, 0.3, 0.6, 0.6]
    result, fake = run(tmp_path, [reply("adjust", top="tighten", bottom="extend")], pdf=pdf, box=box)
    assert "left edge: passes through ink (something is cut here). tighten: not available. " \
           "extend: not available." in fake.contents[0][2]["text"]
    assert result["verdict"] == "unsettled" and result["boxes"] == [box] and result["rounds"] == 1


def test_instructions_cover_the_protocol():
    assert refine.PROMPT_VERSION == 3
    text = refine.INSTRUCTIONS
    for words in ("tighten", "extend", "keep", "reliable", "two_figures", "not_a_figure",
                  "not available", "sliver"):
        assert words in text
