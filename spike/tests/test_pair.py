from spike.ingest import llm
from spike.ingest.pair import extract_answers
from spike.tests.fixtures import FakeAsk, answer, make_two_page_pdf, paper_with, raising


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


def test_stopped_early_marks_every_part_unmatched(tmp_path):
    result = extract_answers(make_two_page_pdf(tmp_path), paper_with(ids=["1", "2"]), str(tmp_path),
                             ask=raising(llm.StoppedEarly("cut off")))
    assert result["answers"] == []
    assert result["unmatched"] == ["1/a", "2/a"]
    assert result["error"].startswith("StoppedEarly")


def test_pages_are_sent_unannotated_with_page_labels(tmp_path):
    fake = FakeAsk(returning={"answers": []})
    extract_answers(make_two_page_pdf(tmp_path), paper_with(ids=["1"]), str(tmp_path), ask=fake)
    assert [b["type"] for b in fake.content] == ["text", "image", "text", "image", "text"]
    assert fake.content[0]["text"] == "Page 1" and fake.content[2]["text"] == "Page 2"
