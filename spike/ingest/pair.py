"""Pair a solution copy with its blank copy on question content."""
import json

from spike.ingest import llm
from spike.ingest.pdf import render_pages

PROMPT_VERSION = 2

INSTRUCTIONS = """\
Above are the pages of a solution copy: the same exam paper with handwritten answers. Below is a list of the questions on the blank paper. Each has an id, an optional setup (the shared text or data), and parts, each with a label and the start of its prompt.

For every part in the list, find the place in the solution copy where the same question content appears, and read the handwritten final answer and working steps there.

- Match on content: compare the setup and prompt text with what is printed in the solution copy. The question number is only a hint, because the solution copy may number its questions differently from the blank paper. Never match by page position either; page counts and layouts may differ.
- Give id and label exactly as listed, even if the solution copy prints a different number.
- answer is the final answer as written, with maths as TeX between $ signs. steps is the working, one entry per line or step, empty if there is none.
- Set legible to false if you could not read the answer with confidence.
- Leave out any part that has no handwritten answer. Do not invent answers, and do not return ids or labels that are not in the list.

Questions:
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
    listing = [{"id": q["id"], "setup": q["setup"][:400],
                "parts": [{"label": p["label"], "prompt": p["prompt"][:200]} for p in q["parts"]]}
               for q in paper["questions"]]
    keys = ["%s/%s" % (q["id"], p["label"]) for q in paper["questions"] for p in q["parts"]]
    content = []
    for n, png in enumerate(render_pages(solution_pdf, work_dir), start=1):
        content.append({"type": "text", "text": "Page %d" % n})
        content.append(llm.image_block(png))
    content.append({"type": "text", "text": INSTRUCTIONS + json.dumps(listing)})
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
