"""Planted-error check: delete the correct choice from part 1 and see whether
the verifier reports NONE instead of picking the nearest wrong choice."""
import copy, json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import stage0

records = json.loads((Path(__file__).parent / "out" / "results.json").read_text())

def one(r):
    block = copy.deepcopy(r["block"])
    block["parts"][0]["choices"] = [c for c in block["parts"][0]["choices"] if not c["is_correct"]]
    order = [list(range(len(p["choices"]))) for p in block["parts"]]
    result, seconds, usage = stage0.verify(block, order, stage0.VERIFY_EFFORT)
    answer = stage0.picked(result, len(block["parts"]))[0]
    print(r["n"], answer, flush=True)
    return answer, stage0.dollars(usage)

with ThreadPoolExecutor(4) as pool:
    out = list(pool.map(one, records))
caught = sum(a in ("none", "ambiguous") for a, _ in out)
print(f"caught {caught}/{len(out)}; cost ${sum(c for _, c in out):.2f}")
