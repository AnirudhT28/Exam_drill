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
