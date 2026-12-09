"""Extract source questions from one exam PDF with a single model request."""
import os

from spike.ingest import llm
from spike.ingest.pdf import annotate_page, candidate_regions, render_pages

INSTRUCTIONS = """\
Above are the pages of one exam paper. Each page image has numbered red boxes (starting at 0) drawn over candidate figure regions.

Return every question in the paper, in order.

Questions:
- A block introduced by "The next N questions pertain to" is one question. Its parts are the numbered questions that follow. Give it an id that is the range of printed numbers, such as "3-5". A single question has its printed number as id, such as "4". first_number is the first printed number.
- A block that continues on a later page, or that repeats its figure on a later page, is still one question. List its figure once.
- Put the shared introduction in setup. Each part has a label (its printed number), its prompt, its kind (choice, value, expression or self_marked), its choices (empty unless kind is choice) and its points (null if not printed).

Figures:
- Attach a figure to a part when only that part uses it. Otherwise attach it to the question.
- Give page as the 1-based page number. If a numbered red box contains the whole figure and nothing else, give that box number as region_id and set box to null. Otherwise give box as [x0, y0, x1, y1] in fractions of the page (0 to 1, origin top left) and set region_id to null.

Text:
- Copy maths as TeX between $ signs.
- Ignore handwriting.
"""

FIGURE = {
    "type": "object",
    "properties": {
        "page": {"type": "integer"},
        "box": {"anyOf": [{"type": "array", "items": {"type": "number"}}, {"type": "null"}]},
        "region_id": {"anyOf": [{"type": "integer"}, {"type": "null"}]},
    },
    "required": ["page", "box", "region_id"],
    "additionalProperties": False,
}

PART = {
    "type": "object",
    "properties": {
        "label": {"type": "string"},
        "prompt": {"type": "string"},
        "kind": {"type": "string", "enum": ["choice", "value", "expression", "self_marked"]},
        "choices": {"type": "array", "items": {"type": "string"}},
        "points": {"anyOf": [{"type": "number"}, {"type": "null"}]},
        "figures": {"type": "array", "items": FIGURE},
    },
    "required": ["label", "prompt", "kind", "choices", "points", "figures"],
    "additionalProperties": False,
}

QUESTION = {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "first_number": {"type": "integer"},
        "setup": {"type": "string"},
        "parts": {"type": "array", "items": PART},
        "figures": {"type": "array", "items": FIGURE},
    },
    "required": ["id", "first_number", "setup", "parts", "figures"],
    "additionalProperties": False,
}

SCHEMA = {
    "type": "object",
    "properties": {"questions": {"type": "array", "items": QUESTION}},
    "required": ["questions"],
    "additionalProperties": False,
}


def _resolve(figures, regions):
    """Fill boxes from region ids; drop figures that point nowhere."""
    kept = []
    for fig in figures:
        page_regions = regions[fig["page"] - 1] if 1 <= fig["page"] <= len(regions) else []
        rid = fig["region_id"]
        if rid is not None and 0 <= rid < len(page_regions):
            fig["box"] = list(page_regions[rid])
        else:
            fig["region_id"] = None
        if fig["box"] is not None:
            kept.append(fig)
    return kept


def extract_paper(pdf_path, work_dir, ask=llm.ask, ledger=None):
    ledger = ledger if ledger is not None else llm.Ledger()
    stem = os.path.splitext(os.path.basename(pdf_path))[0]
    paper = {"paper": stem, "questions": [], "error": None}
    regions = candidate_regions(pdf_path)
    content = []
    for n, (png, boxes) in enumerate(zip(render_pages(pdf_path, work_dir), regions), start=1):
        annotated = os.path.join(work_dir, "%s-%02d-boxes.png" % (stem, n))
        annotate_page(png, boxes, annotated)
        content.append({"type": "text", "text": "Page %d" % n})
        content.append(llm.image_block(annotated))
    content.append({"type": "text", "text": INSTRUCTIONS})
    try:
        reply = ask(content, SCHEMA, ledger)
    except llm.StoppedEarly as error:
        paper["error"] = "%s: %s" % (type(error).__name__, error)
        return paper
    for q in reply["questions"]:
        q["figures"] = _resolve(q["figures"], regions)
        for p in q["parts"]:
            p["figures"] = _resolve(p["figures"], regions)
    paper["questions"] = reply["questions"]
    return paper
