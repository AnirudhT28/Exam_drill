"""Re-check the frozen stage 0b figures with the refine loop and write a manifest."""
import argparse
import hashlib
import json
import os
import shutil
import sys

from spike.ingest import llm
from spike.ingest.pair import extract_answers
from spike.ingest.pdf import crop
from spike.ingest.refine import PROMPT_VERSION, refine_figure
from spike.ingest.run import _course_inputs, _safe, _stem, _write_json, say
from spike.ingest.sheets import crop_key, figures_of

OUT_ROOT = "spike/out/ingest2"
FROZEN_ROOT = "spike/out/ingest"
SPENT_PATH = "spike/out/ingest2/spent.json"
CONTEXT_CHARS = 1500


def figure_context(question):
    """The question's setup, then each part as "label: prompt", cut to CONTEXT_CHARS."""
    lines = [question["setup"]] + ["%s: %s" % (p["label"], p["prompt"]) for p in question["parts"]]
    return "\n".join(lines)[:CONTEXT_CHARS]


def _check_figure(fig):
    page, box = fig["page"], fig["box"]
    if (not isinstance(page, int) or isinstance(page, bool) or page < 1
            or not isinstance(box, list) or len(box) != 4
            or not all(isinstance(v, (int, float)) and 0 <= v <= 1 for v in box)
            or not (box[0] < box[2] and box[1] < box[3])):
        raise ValueError("bad figure %r" % (fig,))


def _refined(pdf_path, stem, fig, context, origin, out_dir, ask, ledger, effort):
    """The refine result for one figure, from the cache when its signature matches.

    Returns (result, asked) where asked says whether the model was asked."""
    path = os.path.join(out_dir, "cache", "refine-%s.json" % _safe(origin))
    signature = json.loads(json.dumps([stem, fig["page"], fig["box"], context, PROMPT_VERSION, effort]))
    stored = None
    if os.path.exists(path):
        try:
            with open(path) as f:
                stored = json.load(f)
        except ValueError:  # an unreadable cache file is a miss
            stored = None
        if isinstance(stored, dict) and stored.get("signature") == signature and "result" in stored:
            return stored["result"], False
    result = refine_figure(pdf_path, fig["page"], fig["box"], context, os.path.join(out_dir, "work"),
                           _safe(origin), ask=ask, ledger=ledger, effort=effort)
    if result["verdict"] != "unsettled":
        _write_json(path, {"signature": signature, "result": result})
    return result, True


def _entries(paper, question, fig, origin, result, out_dir, pdf_path):
    """Crop entries (or one rejection) for a refined figure; all files written or none kept."""
    common = {"origin": origin, "paper": paper, "question": question["id"], "page": fig["page"]}
    if result["verdict"] == "not_a_figure":
        return [], [dict(common, start=result["start"], reason=result["reason"])]
    boxes = result["boxes"]
    if not boxes:
        raise ValueError("no boxes for verdict %r" % result["verdict"])
    split = result["verdict"] == "split"
    if not split and len(boxes) != 1:
        raise ValueError("%d boxes for verdict %r" % (len(boxes), result["verdict"]))
    crops = []
    try:
        for n, box in enumerate(boxes, start=1):
            key = "%s.s%d" % (origin, n) if split else origin
            path = os.path.join(out_dir, "crops", _safe(key) + ".png")
            crops.append(dict(common, key=key, box=box, start=result["start"],
                              source="region" if fig.get("region_id") is not None else "model",
                              verdict=result["verdict"], rounds=result["rounds"],
                              reason=result["reason"], file=path))
            crop(pdf_path, fig["page"], box, path)
    except Exception:
        for c in crops:
            if os.path.exists(c["file"]):
                os.remove(c["file"])
        raise
    return crops, []


def run_id(manifest):
    """A short digest of what was cropped and rejected, so a review can be tied to this run."""
    items = sorted([["crop", c["key"], c["box"]] for c in manifest["crops"]]
                   + [["rejected", r["origin"], r["start"]] for r in manifest["rejected"]])
    return hashlib.sha256(json.dumps(items).encode("utf-8")).hexdigest()[:12]


def run(frozen_papers, pdf_of, out_dir, ask=llm.ask, ledger=None, effort="low", only=None,
        papers_filter=None):
    only = set(only) if only is not None else None
    manifest_path = os.path.join(out_dir, "manifest.json")
    if os.path.exists(manifest_path):
        os.remove(manifest_path)
    ledger = ledger if ledger is not None else llm.Ledger()
    start_spent = ledger.spent()
    crops_dir = os.path.join(out_dir, "crops")
    shutil.rmtree(crops_dir, ignore_errors=True)
    for sub in ("crops", "cache", "work"):
        os.makedirs(os.path.join(out_dir, sub), exist_ok=True)
    manifest = {"complete": True, "effort": effort, "crops": [], "rejected": [], "errors": [],
                "requests": 0, "dollars": 0.0,
                "only": sorted(only) if only is not None else None,
                "papers": list(papers_filter) if papers_filter is not None else None}
    reached = set()
    seen = set()  # safe origins: they name the cache and crop files, so they must be unique
    try:
        for paper in frozen_papers:
            if paper.get("error"):
                continue
            stem = paper["paper"]
            for q in paper["questions"]:
                for n, fig in enumerate(figures_of(q), start=1):
                    origin = crop_key(stem, q["id"], n)
                    if only is not None and origin not in only:
                        continue
                    reached.add(origin)
                    try:
                        context = figure_context(q)
                        if _safe(origin) in seen:
                            raise ValueError("key %r repeats an earlier figure's file name" % origin)
                        seen.add(_safe(origin))
                        _check_figure(fig)
                        pdf_path = pdf_of[stem]
                        result, asked = _refined(pdf_path, stem, fig, context, origin, out_dir,
                                                 ask, ledger, effort)
                        if asked:
                            manifest["requests"] += result["rounds"]
                        crops, rejected = _entries(stem, q, fig, origin, result, out_dir, pdf_path)
                    except llm.OverBudget:
                        raise
                    except Exception as error:  # one bad figure must not stop the run
                        manifest["errors"].append({"origin": origin,
                                                   "error": "%s: %s" % (type(error).__name__, error)})
                        say("%s error: %s" % (origin, error))
                        continue
                    manifest["crops"].extend(crops)
                    manifest["rejected"].extend(rejected)
                    say("%s %s rounds=%d%s $%.2f" % (origin, result["verdict"], result["rounds"],
                                                     "" if asked else " (cached)",
                                                     ledger.spent() - start_spent))
        for key in sorted((only or set()) - reached):
            manifest["errors"].append({"origin": key, "error": "not found"})
            say("%s error: not found" % key)
    except llm.OverBudget as error:
        manifest["complete"] = False
        say("stopped: over budget: %s" % error)
    manifest["dollars"] = ledger.spent() - start_spent
    manifest["run_id"] = run_id(manifest)
    _write_json(manifest_path, manifest)
    return manifest


def _read_spent(path):
    if not os.path.exists(path):
        return 0.0
    with open(path) as f:
        return float(json.load(f)["dollars"])


def main(argv, ask=llm.ask, spent_path=SPENT_PATH):
    parser = argparse.ArgumentParser(prog="python -m spike.ingest.refine_run")
    parser.add_argument("--course", required=True, choices=["phys212", "math241"])
    parser.add_argument("--papers", help="comma-separated paper stems to keep")
    parser.add_argument("--effort", default="low", choices=["low", "medium"])
    parser.add_argument("--only-file", help="JSON list of stage 0b crop keys")
    parser.add_argument("--pair", action="store_true")
    parser.add_argument("--out-root", default=OUT_ROOT)
    parser.add_argument("--frozen-root", default=FROZEN_ROOT)
    args = parser.parse_args(argv)

    with open(os.path.join(args.frozen_root, args.course, "papers.json")) as f:
        papers = json.load(f)
    if args.papers:
        wanted = [s for s in args.papers.split(",") if s]
        missing = sorted(set(wanted) - {p["paper"] for p in papers})
        if missing:
            say("unknown papers: %s" % ", ".join(missing))
            return 2
        papers = [p for p in papers if p["paper"] in wanted]
    else:
        wanted = None
    only = None
    if args.only_file:
        with open(args.only_file) as f:
            only = set(json.load(f))
    blanks, sols = _course_inputs(args.course)
    pdf_of = {_stem(b): b for b in blanks}
    out_dir = os.path.join(args.out_root, args.course)

    ledger = llm.Ledger(start=_read_spent(spent_path))
    paired_ok = True
    try:
        manifest = run(papers, pdf_of, out_dir, ask=ask, ledger=ledger, effort=args.effort, only=only,
                       papers_filter=wanted)
        if args.pair and manifest["complete"]:
            answers = {}
            try:
                for paper in papers:
                    if paper.get("error") or paper["paper"] not in sols:
                        continue
                    say("reading answers for %s" % paper["paper"])
                    answers[paper["paper"]] = extract_answers(
                        sols[paper["paper"]], paper, os.path.join(out_dir, "work"),
                        ask=ask, ledger=ledger)
            except llm.OverBudget as error:
                paired_ok = False
                say("pairing stopped: over budget: %s" % error)
            _write_json(os.path.join(out_dir, "answers.json"), answers)
    finally:
        _write_json(spent_path, {"dollars": ledger.spent()})
    say("crops %d, rejected %d, errors %d, requests %d, $%.2f this run, $%.2f in all"
        % (len(manifest["crops"]), len(manifest["rejected"]), len(manifest["errors"]),
           manifest["requests"], manifest["dollars"], ledger.spent()))
    if not manifest["complete"] or manifest["errors"] or not paired_ok:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
