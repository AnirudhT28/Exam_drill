"""Score a figure retest manifest against a reviewer's verdicts and the stage 0b baseline."""
import argparse
import json
import os
import sys

from spike.ingest.refine_run import FROZEN_ROOT, OUT_ROOT

CROP_VERDICTS = ("ok", "wrong crop")
REJECTION_VERDICTS = ("not a figure", "lost figure")


def _tally(crops, verdicts, field, names):
    counts = {name: [0, 0] for name in names}
    for c in crops:
        counts[c[field]][1] += 1
        if verdicts.get(c["key"]) == "wrong crop":
            counts[c[field]][0] += 1
    return counts


def score(manifest, review, baseline):
    crops, rejected = manifest["crops"], manifest["rejected"]
    matches = review.get("run_id") == manifest["run_id"]
    # Verdicts written for another run say nothing about this run's crops.
    verdicts = (review.get("verdicts") or {}) if matches else {}
    rejections = (review.get("rejections") or {}) if matches else {}
    pilot = manifest.get("only") is not None

    unreviewed = [c["key"] for c in crops if verdicts.get(c["key"]) not in CROP_VERDICTS]
    unreviewed += [r["origin"] for r in rejected if rejections.get(r["origin"]) not in REJECTION_VERDICTS]
    wrong = sum(1 for c in crops if verdicts.get(c["key"]) == "wrong crop")
    lost = sum(1 for r in rejected if rejections.get(r["origin"]) == "lost figure")
    correct = sum(1 for r in rejected if rejections.get(r["origin"]) == "not a figure")

    by_origin = {}
    for c in crops:
        by_origin.setdefault(c["origin"], []).append(verdicts.get(c["key"]))
    lost_origins = {r["origin"] for r in rejected if rejections.get(r["origin"]) == "lost figure"}
    fixed = sum(1 for origin, before in baseline.items()
                if before == "wrong crop" and by_origin.get(origin)
                and all(v == "ok" for v in by_origin[origin]))
    broken = sum(1 for origin, before in baseline.items()
                 if before == "ok" and ("wrong crop" in by_origin.get(origin, [])
                                        or origin in lost_origins))

    denominator = len(crops) + lost
    passes = (manifest["complete"] is True and matches and not pilot and not manifest["errors"] and not unreviewed
              and denominator > 0 and (wrong + lost) * 5 <= denominator)
    return {
        "crops": len(crops), "wrong": wrong, "lost": lost, "correct_rejections": correct,
        "unreviewed": unreviewed,
        "rate": [wrong + lost, denominator],
        "by_source": _tally(crops, verdicts, "source", ("region", "model")),
        "by_verdict": _tally(crops, verdicts, "verdict", sorted({c["verdict"] for c in crops})),
        "baseline": [sum(1 for v in baseline.values() if v == "wrong crop"), len(baseline)],
        "fixed": fixed, "broken": broken,
        "run_id": manifest["run_id"], "review_matches_run": matches,
        "pilot": pilot, "only": manifest.get("only"), "papers": manifest.get("papers"),
        "passes": passes,
    }


def _load(path, default=None):
    if default is not None and not os.path.exists(path):
        return default
    with open(path) as f:
        return json.load(f)


def main(argv, frozen_root=FROZEN_ROOT):
    parser = argparse.ArgumentParser(prog="python -m spike.ingest.figure_score")
    parser.add_argument("course", choices=["phys212", "math241"])
    parser.add_argument("--out-root", default=OUT_ROOT)
    args = parser.parse_args(argv)
    out_dir = os.path.join(args.out_root, args.course)
    manifest = _load(os.path.join(out_dir, "manifest.json"))
    review = _load(os.path.join(out_dir, "figure-review.json"), {"verdicts": {}, "rejections": {}})
    before = _load(os.path.join(frozen_root, args.course, "figure-review.json"))["verdicts"]
    present = ({c["origin"] for c in manifest["crops"]} | {r["origin"] for r in manifest["rejected"]}
               | {e["origin"] for e in manifest["errors"]})
    baseline = {origin: v for origin, v in before.items() if origin in present}
    result = score(manifest, review, baseline)
    print(json.dumps(result, indent=2), flush=True)
    return 0 if result["passes"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
