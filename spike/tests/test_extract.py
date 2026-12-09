from spike.ingest.extract import extract_paper
from spike.ingest.llm import StoppedEarly
from spike.tests.fixtures import (
    FakeAsk,
    make_scanned_pdf,
    make_structured_pdf,
    make_two_page_pdf,
    part,
    question,
    raising,
)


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


def test_model_box_is_kept_when_no_region_fits(tmp_path):
    given = [0.2, 0.3, 0.6, 0.7]
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": None, "box": given}])]})
    paper = extract_paper(make_scanned_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["figures"][0]["box"] == given


def test_part_level_figure_survives(tmp_path):
    p = part(label="5", figures=[{"page": 1, "region_id": 1, "box": None}])
    fake = FakeAsk(returning={"questions": [question(parts=[p])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["parts"][0]["figures"][0]["box"] is not None


def test_instructions_cover_continued_blocks(tmp_path):
    fake = FakeAsk(returning={"questions": []})
    extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    text = fake.content[-1]["text"]
    assert "continues" in text and "repeat" in text and "once" in text


def test_early_stop_becomes_paper_error(tmp_path):
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=raising(StoppedEarly("max_tokens")))
    assert paper["questions"] == [] and "max_tokens" in paper["error"]


def test_out_of_range_region_id_drops_to_no_box(tmp_path):
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": 9, "box": None}])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    assert paper["questions"][0]["figures"] == []


def test_out_of_range_region_id_keeps_given_box(tmp_path):
    given = [0.1, 0.1, 0.5, 0.5]
    fake = FakeAsk(returning={"questions": [question(figures=[{"page": 1, "region_id": 9, "box": given}])]})
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=fake)
    fig = paper["questions"][0]["figures"][0]
    assert fig["box"] == given and fig["region_id"] is None


def test_paper_name_is_the_pdf_stem(tmp_path):
    paper = extract_paper(make_structured_pdf(tmp_path), str(tmp_path), ask=FakeAsk(returning={"questions": []}))
    assert paper["paper"] == "structured" and paper["error"] is None
