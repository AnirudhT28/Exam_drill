from spike.ingest.score import load_reference, reference_totals, score_paper, stop_rule
from spike.tests.fixtures import paper_of, refq, srcq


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


def test_score_counts_found_correct_missing_extra():
    ref = [refq("1-2", parts=2, figures=1), refq("3", parts=1, figures=0), refq("4", parts=1, figures=0)]
    paper = paper_of([srcq("1-2", parts=2, figures=1), srcq("3", parts=2, figures=0), srcq("9", parts=1, figures=0)])
    s = score_paper(paper, ref)
    assert (s["reference"], s["found"], s["correct"]) == (3, 2, 1)
    assert s["missing"] == ["4"] and s["extra"] == ["9"] and s["wrong"][0]["id"] == "3"


def test_part_level_figures_count_toward_the_total():
    s = score_paper(paper_of([srcq("5", parts=1, figures=0, part_figures=1)]), [refq("5", parts=1, figures=1)])
    assert s["correct"] == 1


def test_a_different_kind_makes_a_question_wrong():
    ref = [refq("1", parts=2, figures=0, kinds=["choice", "value"])]
    s = score_paper(paper_of([srcq("1", parts=2, figures=0)]), ref)
    assert s["correct"] == 0 and s["wrong"][0]["id"] == "1" and "kind" in s["wrong"][0]["why"]


def test_stop_rule_thresholds():
    assert stop_rule(90, 100, 20, 100)["passed"] is True
    assert stop_rule(89, 100, 0, 100)["questions_ok"] is False
    assert stop_rule(100, 100, 21, 100)["figures_ok"] is False
    assert stop_rule(10, 10, 0, 0)["passed"] is True
