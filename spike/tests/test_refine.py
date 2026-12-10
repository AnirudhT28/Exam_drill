import os

import fitz
import pytest

from spike.ingest import llm
from spike.ingest.gaps import candidate_lines
from spike.ingest.pdf import render_page
from spike.ingest.refine import refine_figure
from spike.tests.fixtures import FakeAskSeq, make_scanned_pdf, make_structured_pdf

# Around the structured page's rectangle drawing (72, 200)-(172, 280) on a 595x842 page.
START = [60 / 595.0, 190 / 842.0, 185 / 595.0, 290 / 842.0]
CONTEXT = "Find the area of the shaded rectangle."


def edges(top=None, bottom=None, left=None, right=None):
    return {"top": top, "bottom": bottom, "left": left, "right": right}


def reply(verdict, children=(), reason="because", **moves):
    return {"verdict": verdict, "edges": edges(**moves), "children": list(children), "reason": reason}


def run(tmp_path, replies, pdf=None, box=START):
    pdf = pdf or make_structured_pdf(tmp_path)
    fake = FakeAskSeq(replies)
    result = refine_figure(pdf, 1, box, CONTEXT, str(tmp_path), "q1", ask=fake)
    return result, fake


def lines_for(pdf, box, tmp_path):
    """The lines the model is shown for `box` (rendered apart from the loop's own page image)."""
    png = str(tmp_path / "probe.png")
    if not os.path.exists(png):
        render_page(pdf, 1, png)
    return candidate_lines(png, box)


def make_figure_then_text_pdf(tmp_path):
    """The structured page's rectangle with a line of question text just below it."""
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.draw_rect(fitz.Rect(72, 200, 172, 280), color=(0, 0, 0), width=1)
    page.insert_text((72, 312), "2. Next question text.", fontsize=12)
    path = str(tmp_path / "figure_then_text.pdf")
    doc.save(path)
    doc.close()
    return path


def test_ok_first_round_returns_the_start_box(tmp_path):
    result, _ = run(tmp_path, [reply("ok")])
    assert result["rounds"] == 1 and result["verdict"] == "ok"
    assert result["boxes"] == [START] and result["start"] == START
    assert (tmp_path / "q1-r1-view.png").exists() and (tmp_path / "q1-r1-crop.png").exists()
    assert (tmp_path / "structured-p1-200.png").exists()


def test_sends_close_up_then_crop_then_text(tmp_path):
    _, fake = run(tmp_path, [reply("ok")])
    content = fake.contents[0]
    assert [block["type"] for block in content] == ["image", "image", "text"]
    assert CONTEXT in content[2]["text"]
    assert fake.calls[0]["max_tokens"] == 2000 and fake.calls[0]["effort"] == "low"


def test_adjust_moves_only_the_named_edge(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    # H lines here: above the question text, just above the rectangle, just below it
    result, _ = run(tmp_path, [reply("adjust", bottom=3), reply("ok")], pdf=pdf)
    moved = result["boxes"][0]
    assert result["verdict"] == "ok" and result["rounds"] == 2
    assert moved[3] == lines_for(pdf, START, tmp_path)["h"][2] != START[3]
    assert moved[:3] == START[:3]


def test_adjust_on_last_round_is_not_applied(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    replies = [reply("adjust", bottom=3), reply("adjust", top=2), reply("adjust", left=1)]
    result, _ = run(tmp_path, replies, pdf=pdf)
    first = lines_for(pdf, START, tmp_path)
    second_box = START[:3] + [first["h"][2]]
    third_box = [START[0], lines_for(pdf, second_box, tmp_path)["h"][1]] + second_box[2:]
    assert result["verdict"] == "unsettled" and result["rounds"] == 3
    assert result["boxes"] == [third_box]


def test_repeated_box_stops_early(tmp_path):
    pdf = make_figure_then_text_pdf(tmp_path)
    rough = [60 / 595.0, 190 / 842.0, 185 / 595.0, 330 / 842.0]
    below_text = lines_for(pdf, rough, tmp_path)["h"][2]
    start = rough[:3] + [below_text]  # bottom edge sits on H3, under the text line
    assert lines_for(pdf, start, tmp_path)["h"][2] == below_text
    result, fake = run(tmp_path, [reply("adjust", bottom=2), reply("adjust", bottom=3)], pdf=pdf, box=start)
    assert result["verdict"] == "unsettled" and len(fake.contents) == 2
    assert result["boxes"] == [start[:3] + [lines_for(pdf, start, tmp_path)["h"][1]]]


def test_unknown_line_number_is_unsettled(tmp_path):
    result, _ = run(tmp_path, [reply("adjust", bottom=99)])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START] and result["rounds"] == 1


def test_inverted_box_is_unsettled(tmp_path):
    result, _ = run(tmp_path, [reply("adjust", top=2, bottom=1)])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]


def test_split_checks_each_child(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    split = reply("split", children=[edges(right=2), edges(left=2)])
    result, fake = run(tmp_path, [split, reply("ok"), reply("ok")], pdf=pdf)
    gap = lines_for(pdf, START, tmp_path)["v"][1]
    assert result["verdict"] == "split" and result["rounds"] == 3
    assert result["boxes"] == [START[:2] + [gap, START[3]], [gap] + START[1:]]
    assert (tmp_path / "q1-r3-crop.png").exists()


def test_split_child_not_ok_is_unsettled(tmp_path):
    split = reply("split", children=[edges(right=2), edges(left=2)])
    result, _ = run(tmp_path, [split, reply("ok"), reply("adjust", top=1)])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START] and result["rounds"] == 3


def test_split_with_overlapping_children_is_unsettled(tmp_path):
    split = reply("split", children=[edges(right=2), edges(right=2)])
    result, fake = run(tmp_path, [split])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]
    assert len(fake.contents) == 1


def test_split_with_one_child_is_unsettled(tmp_path):
    result, fake = run(tmp_path, [reply("split", children=[edges(right=2)])])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]
    assert len(fake.contents) == 1


def test_not_a_figure_returns_no_boxes(tmp_path):
    result, _ = run(tmp_path, [reply("not_a_figure", reason="a table of values")])
    assert result["verdict"] == "not_a_figure" and result["boxes"] == []
    assert result["reason"] == "a table of values"


def test_stopped_early_is_unsettled(tmp_path):
    def stops(content, schema, ledger, effort="medium", max_tokens=llm.MAX_TOKENS):
        raise llm.StoppedEarly("max_tokens")

    result = refine_figure(make_structured_pdf(tmp_path), 1, START, CONTEXT, str(tmp_path), "q1", ask=stops)
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]
    assert "max_tokens" in result["reason"]


def test_over_budget_is_not_caught(tmp_path):
    def over(content, schema, ledger, effort="medium", max_tokens=llm.MAX_TOKENS):
        raise llm.OverBudget("spent")

    with pytest.raises(llm.OverBudget):
        refine_figure(make_structured_pdf(tmp_path), 1, START, CONTEXT, str(tmp_path), "q1", ask=over)


def test_no_lines_still_ends(tmp_path):
    pdf = make_scanned_pdf(tmp_path)
    box = [0.3, 0.3, 0.6, 0.6]
    assert lines_for(pdf, box, tmp_path)["h"] == [] and lines_for(pdf, box, tmp_path)["v"] == []
    ok, _ = run(tmp_path, [reply("ok")], pdf=pdf, box=box)
    assert ok["verdict"] == "ok" and ok["boxes"] == [box]
    same, _ = run(tmp_path, [reply("adjust")], pdf=pdf, box=box)
    assert same["verdict"] == "unsettled" and same["boxes"] == [box] and same["rounds"] == 1


def test_unfixable_crop_is_unsettled_with_the_model_reason(tmp_path):
    result, fake = run(tmp_path, [reply("adjust", reason="tick labels cut off on the left")])
    assert result["verdict"] == "unsettled" and result["boxes"] == [START]
    assert len(fake.contents) == 1 and result["rounds"] == 1
    assert "tick labels cut off on the left" in result["reason"]


def test_instructions_say_lines_are_ink_free_and_keep_the_last_resort():
    from spike.ingest.refine import INSTRUCTIONS, PROMPT_VERSION
    assert PROMPT_VERSION == 2
    assert "free of ink" in INSTRUCTIONS and "first line beyond it" in INSTRUCTIONS
    assert "last resort" in INSTRUCTIONS and "every edge null" in INSTRUCTIONS


def test_rounds_below_one_is_refused(tmp_path):
    with pytest.raises(ValueError):
        refine_figure(make_structured_pdf(tmp_path), 1, START, CONTEXT, str(tmp_path), "q1",
                      ask=FakeAskSeq([]), rounds=0)


def test_stopped_early_on_a_split_child_is_unsettled(tmp_path):
    split = reply("split", children=[edges(right=2), edges(left=2)])
    replies = iter([split, reply("ok")])

    def ask(content, schema, ledger, effort="medium", max_tokens=llm.MAX_TOKENS):
        try:
            return next(replies)
        except StopIteration:
            raise llm.StoppedEarly("max_tokens")

    result = refine_figure(make_structured_pdf(tmp_path), 1, START, CONTEXT, str(tmp_path), "q1", ask=ask)
    assert result["verdict"] == "unsettled" and result["boxes"] == [START] and result["rounds"] == 3
