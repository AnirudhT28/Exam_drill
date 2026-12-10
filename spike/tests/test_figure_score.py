import json

from spike.ingest import figure_score
from spike.ingest.figure_score import score


def crop(key, origin=None, source="model", verdict="ok"):
    return {"key": key, "origin": origin or key, "paper": "p", "question": "1", "page": 1,
            "box": [0, 0, 1, 1], "start": [0, 0, 1, 1], "source": source,
            "verdict": verdict, "rounds": 1, "file": "x.png"}


def rejection(origin):
    return {"origin": origin, "paper": "p", "question": "1", "page": 1,
            "start": [0, 0, 1, 1], "reason": "r"}


RUN = "abc123def456"


def manifest(crops=(), rejected=(), errors=(), complete=True, only=None, papers=None):
    return {"complete": complete, "effort": "low", "crops": list(crops),
            "rejected": list(rejected), "errors": list(errors), "requests": 0, "dollars": 0.0,
            "only": only, "papers": papers, "run_id": RUN}


def review(verdicts=None, rejections=None, run_id=RUN):
    return {"run_id": run_id, "verdicts": verdicts or {}, "rejections": rejections or {}}


def test_lost_figure_counts_as_wrong_and_in_the_denominator():
    crops = [crop("k%d" % i) for i in range(4)]
    verdicts = {c["key"]: "ok" for c in crops}
    s = score(manifest(crops, [rejection("lost")]),
              review(verdicts, {"lost": "lost figure"}), {})
    assert s["rate"] == [1, 5] and s["lost"] == 1 and s["wrong"] == 0 and s["passes"] is True
    verdicts["k3"] = "wrong crop"
    s = score(manifest(crops, [rejection("lost")]),
              review(verdicts, {"lost": "lost figure"}), {})
    assert s["rate"] == [2, 5] and s["wrong"] == 1 and s["passes"] is False


def test_correct_rejection_leaves_the_rate_alone():
    crops = [crop("k%d" % i) for i in range(4)]
    s = score(manifest(crops, [rejection("table")]),
              review({c["key"]: "ok" for c in crops}, {"table": "not a figure"}), {})
    assert s["rate"] == [0, 4] and s["correct_rejections"] == 1 and s["passes"] is True


def test_unreviewed_crop_or_rejection_fails():
    crops = [crop("a"), crop("b")]
    s = score(manifest(crops), review({"a": "ok"}), {})
    assert s["unreviewed"] == ["b"] and s["passes"] is False
    s = score(manifest(crops, [rejection("r")]), review({"a": "ok", "b": "ok"}), {})
    assert s["unreviewed"] == ["r"] and s["passes"] is False
    s = score(manifest(crops), review({"a": "ok", "b": "maybe"}), {})
    assert s["unreviewed"] == ["b"] and s["passes"] is False


def test_empty_run_fails():
    s = score(manifest(), review(), {})
    assert s["rate"] == [0, 0] and s["passes"] is False
    s = score(manifest(rejected=[rejection("t")]), review(rejections={"t": "not a figure"}), {})
    assert s["rate"] == [0, 0] and s["passes"] is False


def test_incomplete_or_errored_manifest_fails():
    crops = [crop("a")]
    ok = review({"a": "ok"})
    assert score(manifest(crops), ok, {})["passes"] is True
    assert score(manifest(crops, complete=False), ok, {})["passes"] is False
    assert score(manifest(crops, errors=[{"origin": "e", "error": "x"}]), ok, {})["passes"] is False


def test_fixed_and_broken_against_the_baseline():
    crops = [crop("w1", verdict="two_figures"), crop("w2"),
             crop("ok1", source="region"), crop("ok2", verdict="unsettled"), crop("new")]
    verdicts = {"w1": "ok", "w2": "wrong crop", "ok1": "ok", "ok2": "wrong crop", "new": "ok"}
    baseline = {"w1": "wrong crop", "w2": "wrong crop", "ok1": "ok", "ok2": "ok", "ok3": "ok"}
    s = score(manifest(crops, [rejection("ok3")]),
              review(verdicts, {"ok3": "lost figure"}), baseline)
    assert s["fixed"] == 1 and s["broken"] == 2
    assert s["baseline"] == [2, 5]
    assert s["by_source"] == {"region": [0, 1], "model": [2, 4]}
    assert s["by_verdict"] == {"ok": [1, 3], "two_figures": [0, 1], "unsettled": [1, 1]}
    assert s["crops"] == 5 and s["wrong"] == 2 and s["lost"] == 1


def test_by_verdict_counts_whatever_verdicts_appear():
    crops = [crop("a", verdict="some_new_verdict"), crop("b", verdict="some_new_verdict")]
    s = score(manifest(crops), review({"a": "wrong crop", "b": "ok"}), {})
    assert s["by_verdict"] == {"some_new_verdict": [1, 2]}


def test_cli_scores_the_manifest_against_a_restricted_baseline(tmp_path, capsys):
    out = tmp_path / "out2" / "phys212"
    out.mkdir(parents=True)
    (out / "manifest.json").write_text(json.dumps(manifest([crop("a")])))
    (out / "figure-review.json").write_text(json.dumps(review({"a": "ok"})))  # carries RUN
    frozen = tmp_path / "out" / "phys212"
    frozen.mkdir(parents=True)
    (frozen / "figure-review.json").write_text(json.dumps(
        {"verdicts": {"a": "wrong crop", "elsewhere": "wrong crop"}}))
    code = figure_score.main(["phys212", "--out-root", str(tmp_path / "out2")],
                             frozen_root=str(tmp_path / "out"))
    printed = json.loads(capsys.readouterr().out)
    assert printed["baseline"] == [1, 1] and printed["fixed"] == 1 and printed["passes"] is True
    assert code == 0


def test_a_review_from_another_run_marks_nothing_reviewed():
    crops = [crop("a")]
    good = score(manifest(crops, [rejection("r")]), review({"a": "ok"}, {"r": "not a figure"}), {})
    assert good["review_matches_run"] is True and good["run_id"] == RUN and good["passes"] is True
    for other in (None, "000000000000"):
        s = score(manifest(crops, [rejection("r")]),
                  review({"a": "ok"}, {"r": "not a figure"}, run_id=other), {})
        assert s["review_matches_run"] is False and s["passes"] is False
        assert s["unreviewed"] == ["a", "r"] and s["wrong"] == 0
    no_id = {"verdicts": {"a": "ok"}, "rejections": {}}
    assert score(manifest(crops), no_id, {})["passes"] is False


def test_a_hand_picked_subset_never_passes():
    crops = [crop("a")]
    s = score(manifest(crops, only=["a"]), review({"a": "ok"}), {})
    assert s["pilot"] is True and s["only"] == ["a"] and s["passes"] is False


def test_a_papers_filter_is_shown_but_does_not_fail():
    s = score(manifest([crop("a")], papers=["p"]), review({"a": "ok"}), {})
    assert s["papers"] == ["p"] and s["pilot"] is False and s["passes"] is True


def test_null_or_missing_review_lists_are_empty():
    crops = [crop("a")]
    for r in ({"run_id": RUN, "verdicts": None, "rejections": None}, {"run_id": RUN}):
        s = score(manifest(crops), r, {})
        assert s["unreviewed"] == ["a"] and s["passes"] is False
