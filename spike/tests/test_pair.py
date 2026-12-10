from spike.ingest import llm
from spike.ingest import pair
from spike.ingest.pair import extract_answers
from spike.tests.fixtures import (FakeAsk, answer, make_two_page_pdf, paper_with, part, question,
                                  raising)


def test_request_lists_ids_from_the_blank_copy(tmp_path):
    fake = FakeAsk(returning={"answers": []})
    extract_answers(make_two_page_pdf(tmp_path), paper_with(ids=["1", "2"]), str(tmp_path), ask=fake)
    assert '"1"' in fake.content[-1]["text"] and '"2"' in fake.content[-1]["text"]


def test_reply_filter_keeps_listed_parts_when_page_counts_differ(tmp_path):     # Review Focus 4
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


def _ask_text(tmp_path, paper):
    fake = FakeAsk(returning={"answers": []})
    extract_answers(make_two_page_pdf(tmp_path), paper, str(tmp_path), ask=fake)
    return fake.content[-1]["text"]


def test_setup_is_sent_once_and_each_prompt_separately(tmp_path):
    setup = "".join(chr(65 + i % 26) for i in range(1000))
    q = question(id="3", setup=setup,
                 parts=[part("a", prompt="PROMPT-ONE"), part("b", prompt="PROMPT-TWO")])
    text = _ask_text(tmp_path, {"paper": "blank", "questions": [q], "error": None})
    assert "PROMPT-ONE" in text and "PROMPT-TWO" in text
    assert text.count(setup[:400]) == 1
    assert setup[:401] not in text


def test_prompt_is_cut_to_200_characters(tmp_path):
    q = question(id="1", parts=[part("a", prompt="x" * 150 + "y" * 150)])
    text = _ask_text(tmp_path, {"paper": "blank", "questions": [q], "error": None})
    assert "x" * 150 + "y" * 50 in text
    assert "y" * 51 not in text


def test_instructions_say_number_is_a_hint(tmp_path):
    text = _ask_text(tmp_path, paper_with(ids=["1"]))
    assert "hint" in text and "content" in text
    assert "Match by the printed question number" not in text
    assert pair.PROMPT_VERSION == 2
