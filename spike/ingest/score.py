"""Reference loading and totals for the ingestion test."""
import json


def load_reference(path):
    with open(path) as f:
        return json.load(f)


def reference_totals(reference):
    totals = {}
    for name, questions in reference["papers"].items():
        totals[name] = {
            "questions": len(questions),
            "parts": sum(q["parts"] for q in questions),
            "figures": sum(q["figures"] for q in questions),
        }
    return totals


def _figure_count(question):
    return len(question["figures"]) + sum(len(p["figures"]) for p in question["parts"])


def _difference(source, ref):
    """Why a found question does not match its reference, or None."""
    if len(source["parts"]) != ref["parts"]:
        return "parts %d, expected %d" % (len(source["parts"]), ref["parts"])
    kinds = [p["kind"] for p in source["parts"]]
    if kinds != ref["kinds"]:
        return "kinds %s, expected %s" % (kinds, ref["kinds"])
    if _figure_count(source) != ref["figures"]:
        return "figures %d, expected %d" % (_figure_count(source), ref["figures"])
    return None


def score_paper(paper, ref_questions):
    by_id = {}
    for q in paper["questions"]:
        by_id.setdefault(q["id"], q)
    ref_ids = {r["id"] for r in ref_questions}
    result = {"reference": len(ref_questions), "found": 0, "correct": 0,
              "missing": [], "extra": [], "wrong": []}
    for ref in ref_questions:
        source = by_id.get(ref["id"])
        if source is None:
            result["missing"].append(ref["id"])
            continue
        result["found"] += 1
        why = _difference(source, ref)
        if why is None:
            result["correct"] += 1
        else:
            result["wrong"].append({"id": ref["id"], "why": why})
    result["extra"] = [i for i in by_id if i not in ref_ids]
    return result


def stop_rule(correct, reference, figures_wrong, figures_total):
    # Integer forms of correct / reference >= 0.9 and figures_wrong / figures_total <= 0.2.
    questions_ok = correct * 10 >= reference * 9
    figures_ok = figures_wrong * 5 <= figures_total
    return {"questions_ok": questions_ok, "figures_ok": figures_ok,
            "passed": questions_ok and figures_ok}
