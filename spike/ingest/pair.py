"""Pair a solution copy with its blank copy by question id and part label."""
import json

from spike.ingest import llm
from spike.ingest.pdf import render_pages

INSTRUCTIONS = """\
Above are the pages of a solution copy: the same exam paper with handwritten answers. Below is the list of question ids and part labels printed on the blank paper.

For every id and label in the list, find the handwritten final answer and any handwritten working steps.

- Match by the printed question number and part label on the page, never by page position. Page counts and layouts may differ from the blank paper.
- Give id and label exactly as listed.
- answer is the final answer as written, with maths as TeX between $ signs. steps is the working, one entry per line or step, empty if there is none.
- Set legible to false if you could not read the answer with confidence.
- Leave out any id and label that has no handwritten answer. Do not invent answers, and do not return ids or labels that are not in the list.

Question ids and part labels:
"""

SCHEMA = {
    "type": "object",
    "properties": {
        "answers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "label": {"type": "string"},
                    "answer": {"type": "string"},
                    "steps": {"type": "array", "items": {"type": "string"}},
                    "legible": {"type": "boolean"},
                },
                "required": ["id", "label", "answer", "steps", "legible"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["answers"],
    "additionalProperties": False,
}


def extract_answers(solution_pdf, paper, work_dir, ask=llm.ask, ledger=None):
    ledger = ledger if ledger is not None else llm.Ledger()
    parts = [{"id": q["id"], "label": p["label"]} for q in paper["questions"] for p in q["parts"]]
    keys = ["%s/%s" % (p["id"], p["label"]) for p in parts]
    content = []
    for n, png in enumerate(render_pages(solution_pdf, work_dir), start=1):
        content.append({"type": "text", "text": "Page %d" % n})
        content.append(llm.image_block(png))
    content.append({"type": "text", "text": INSTRUCTIONS + json.dumps(parts)})
    try:
        reply = ask(content, SCHEMA, ledger)
    except llm.StoppedEarly as error:
        return {"answers": [], "unmatched": keys,
                "error": "%s: %s" % (type(error).__name__, error)}
    wanted = set(keys)
    seen = set()
    answers = []
    for a in reply["answers"]:
        key = "%s/%s" % (a["id"], a["label"])
        if key in wanted and key not in seen:
            seen.add(key)
            answers.append(a)
    return {"answers": answers, "unmatched": [k for k in keys if k not in seen], "error": None}
