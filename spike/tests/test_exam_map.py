from spike.ingest.exam_map import assigned_once, build_map, solve
from spike.tests.fixtures import FakeAsk, paper, question, topic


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
