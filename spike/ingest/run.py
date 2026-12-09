"""Run the ingestion test over one course, or over both courses."""
import json
import os
import re
import sys
import time

from spike.ingest import llm
from spike.ingest.exam_map import assigned_once, build_map, solve
from spike.ingest.extract import extract_paper
from spike.ingest.pair import extract_answers
from spike.ingest.pdf import crop
from spike.ingest.score import load_reference, score_paper
from spike.ingest.sheets import crop_key, figures_of, write_sheet

OUT_ROOT = "spike/out/ingest"
PAPERS_ROOT = "papers"
OVER_BUDGET = "over budget"


def say(text):
    print(text, flush=True)


def _safe(name):
    return re.sub(r"[^A-Za-z0-9._-]", "_", name)


def _write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(value, f, indent=2)


def _cached(path, compute):
    """Load `path` if present; otherwise compute and save it unless it carries an error."""
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    value = compute()
    if not value.get("error"):
        _write_json(path, value)
    return value


def _cached_for(path, signature, compute):
    """Like _cached, but the file also records what the result was built from.

    A file with a different signature, or in the old unwrapped format, is a miss."""
    signature = json.loads(json.dumps(signature))
    if os.path.exists(path):
        with open(path) as f:
            stored = json.load(f)
        if isinstance(stored, dict) and stored.get("signature") == signature and "result" in stored:
            return stored["result"]
    value = compute()
    if not value.get("error"):
        _write_json(path, {"signature": signature, "result": value})
    return value


def _stem(pdf_path):
    return os.path.splitext(os.path.basename(pdf_path))[0]


def _crop_figures(paper, out_dir):
    """Crop every figure of the paper; return (crops, crop_errors)."""
    crops, errors = {}, []
    pdf_path = paper["pdf"]
    for q in paper["questions"]:
        for n, fig in enumerate(figures_of(q), start=1):
            key = crop_key(paper["paper"], q["id"], n)
            path = os.path.join(out_dir, "crops", _safe(key) + ".png")
            try:
                box = fig["box"]
                if (fig["page"] < 1 or len(box) != 4
                        or not (box[0] < box[2] and box[1] < box[3])):
                    raise ValueError("bad figure %r" % (fig,))
                os.makedirs(os.path.dirname(path), exist_ok=True)
                crop(pdf_path, fig["page"], box, path)
            except Exception as error:  # a bad figure must not stop the run
                say("  crop failed %s: %s" % (key, error))
                errors.append(key)
                continue
            crops[key] = path
    return crops, errors


def _error_text(error):
    return "%s: %s" % (type(error).__name__, error)


def run_course(name, blank_pdfs, solution_pdfs, out_dir, ask=llm.ask, ledger=None):
    ledger = ledger if ledger is not None else llm.Ledger()
    cache = os.path.join(out_dir, "cache")
    work = os.path.join(out_dir, "work")
    os.makedirs(work, exist_ok=True)
    result = {"papers": [], "answers": {}, "map": {"topics": [], "error": None},
              "solved": {}, "crops": {}, "crop_errors": [], "stopped": None}
    pdf_of = {}
    try:
        for pdf in blank_pdfs:
            stem = _stem(pdf)
            say("[%s] extracting %s" % (name, stem))
            paper = _cached(os.path.join(cache, "paper-%s.json" % stem),
                            lambda: extract_paper(pdf, work, ask=ask, ledger=ledger))
            pdf_of[paper["paper"]] = pdf
            result["papers"].append(paper)
            if paper["error"]:
                say("[%s]   %s failed: %s" % (name, stem, paper["error"]))
        good = [p for p in result["papers"] if not p["error"]]

        for paper in good:
            say("[%s] cropping %s" % (name, paper["paper"]))
            crops, errors = _crop_figures(dict(paper, pdf=pdf_of[paper["paper"]]), out_dir)
            result["crops"].update(crops)
            result["crop_errors"].extend(errors)

        for stem, solution in solution_pdfs.items():
            paper = next((p for p in good if p["paper"] == stem), None)
            if paper is None:
                continue
            say("[%s] reading answers for %s" % (name, stem))
            parts = ["%s/%s" % (q["id"], p["label"]) for q in paper["questions"] for p in q["parts"]]
            result["answers"][stem] = _cached_for(
                os.path.join(cache, "answers-%s.json" % stem), parts,
                lambda: extract_answers(solution, paper, work, ask=ask, ledger=ledger))

        say("[%s] building the exam map" % name)
        try:
            keys = sorted("%s:%s" % (p["paper"], q["id"]) for p in good for q in p["questions"])
            result["map"] = _cached_for(os.path.join(cache, "map.json"), keys,
                                        lambda: build_map(good, ask=ask, ledger=ledger))
        except llm.StoppedEarly as error:
            result["map"] = {"topics": [], "error": _error_text(error)}

        for paper in good:
            for q in paper["questions"]:
                if not q["parts"] or any(p["kind"] != "choice" for p in q["parts"]):
                    continue
                key = "%s:%s" % (paper["paper"], q["id"])
                say("[%s] solving %s" % (name, key))
                pngs = [result["crops"][crop_key(paper["paper"], q["id"], n)]
                        for n in range(1, len(figures_of(q)) + 1)
                        if crop_key(paper["paper"], q["id"], n) in result["crops"]]
                try:
                    shape = [[p["label"], p["choices"]] for p in q["parts"]]
                    result["solved"][key] = _cached_for(
                        os.path.join(cache, "solve-%s.json" % _safe(key)), shape,
                        lambda: solve(q, pngs, ask=ask, ledger=ledger))
                except llm.StoppedEarly as error:
                    result["solved"][key] = {"error": _error_text(error)}
    except llm.OverBudget:
        result["stopped"] = OVER_BUDGET
        say("[%s] stopped: over budget" % name)

    _write_json(os.path.join(out_dir, "papers.json"), result["papers"])
    _write_json(os.path.join(out_dir, "answers.json"), result["answers"])
    _write_json(os.path.join(out_dir, "map.json"), result["map"])
    _write_json(os.path.join(out_dir, "solved.json"), result["solved"])
    write_sheet(result["papers"], result["crops"], os.path.join(out_dir, "sheet.html"))
    return result


def _course_inputs(course):
    root = os.path.join(PAPERS_ROOT, course)
    if course == "phys212":
        blanks = sorted(os.path.join(root, f) for f in os.listdir(root)
                        if f.startswith("HE2-") and f.endswith(".pdf"))
        return blanks, {}
    blank_dir = os.path.join(root, "blank")
    blanks = sorted(os.path.join(blank_dir, f) for f in os.listdir(blank_dir) if f.endswith(".pdf"))
    sols = {}
    for pdf in blanks:
        year = _stem(pdf).rsplit("-", 1)[-1]  # final-prac-<year>
        sols[_stem(pdf)] = os.path.join(root, "final-sols-%s.pdf" % year)
    return blanks, sols


def _report(course, result, seconds, dollars):
    papers = result["papers"]
    reference = load_reference(os.path.join(PAPERS_ROOT, course, "reference.json"))["papers"]
    totals = {"reference": 0, "found": 0, "correct": 0}
    per_paper = {}
    for p in papers:
        if p["paper"] in reference:
            s = score_paper(p, reference[p["paper"]])
            for k in totals:
                totals[k] += s[k]
            per_paper[p["paper"]] = {k: s[k] for k in ("missing", "extra", "wrong")}
    # Reference papers never reached (the run stopped early) still count toward the total.
    ran = {p["paper"] for p in papers}
    not_run = sorted(set(reference) - ran)
    for stem in not_run:
        totals["reference"] += len(reference[stem])
    once = assigned_once(result["map"], [p for p in papers if not p["error"]])
    return {
        "papers": len(papers),
        "questions": sum(len(p["questions"]) for p in papers),
        "parts": sum(len(q["parts"]) for p in papers for q in p["questions"]),
        "figures": len(result["crops"]),
        "crop_errors": result["crop_errors"],
        "seconds": round(seconds, 1),
        "dollars": round(dollars, 2),
        "score": totals,
        "score_by_paper": per_paper,
        "not_run": not_run,
        "map_error": result["map"].get("error"),
        "assigned_once": {"count": len(once), "keys": once},
        "stopped": result["stopped"],
    }


def main(argv):
    ledger = llm.Ledger()
    report = {}
    stopped = False
    for course in ("phys212", "math241"):
        blanks, sols = _course_inputs(course)
        say("== %s: %d papers" % (course, len(blanks)))
        t0, d0 = time.time(), ledger.spent()
        result = run_course(course, blanks, sols, os.path.join(OUT_ROOT, course), ledger=ledger)
        report[course] = _report(course, result, time.time() - t0, ledger.spent() - d0)
        say(json.dumps(report[course], indent=2))
        if result["stopped"]:
            stopped = True
            break
    report["total_dollars"] = round(ledger.spent(), 2)
    _write_json(os.path.join(OUT_ROOT, "report.json"), report)
    say("total spent: $%.2f" % ledger.spent())
    return 1 if stopped else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
