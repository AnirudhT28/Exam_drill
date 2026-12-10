"""Check one figure crop with the model, letting it move edges onto numbered gap lines."""
import os

from spike.ingest import llm
from spike.ingest.gaps import candidate_lines
from spike.ingest.pdf import close_up, crop, render_page

PROMPT_VERSION = 2
REPLY_TOKENS = 2000

INSTRUCTIONS = """\
You are checking a figure cut out of an exam page. The cut-out will be shown to a student next to a new question, so it must be usable on its own.

The first image is a close-up of the page. The red outline in it is the current crop. The second image is exactly that crop.

A correct crop holds the whole figure and nothing else.
- Whole figure: its axis labels, tick labels, point labels, legend and any values printed as part of the figure. If any of these is cut off, the crop is wrong.
- Nothing else: no question text, no answer choices, no part of a neighbouring line of text. Even a sliver of a text line along an edge makes the crop wrong.
- When the figure is itself one of a set of pictured answer options, each option's picture with its own label is one figure; the other options are not part of it.

The first image also has numbered lines: blue horizontal lines H1, H2, ... counted from the top, and green vertical lines V1, V2, ... counted from the left. The labels sit in a column or row near the edge of the image, each joined to its own line by a short leader; follow the leader to see which line a label names.

The program places every numbered line in a strip that is completely free of ink: across the whole width of the current crop for an H line, and across its whole height for a V line. So a line never cuts a figure or a line of text, even when it looks very close to one; an edge put on that line cleanly separates what is on its two sides. The only question for each edge is which things should be inside the crop.

You can only move an edge by naming one of these lines: the top or bottom edge takes an H line, the left or right edge takes a V line. Give null for an edge you keep.
- To include something that is now outside the crop, such as a label or a block of values beside the figure, pick the first line beyond it.
- To exclude something, such as a line of question text, pick the line between it and the figure.
- If no line would put an edge in a better place than it is now, keep that edge.

Give one verdict:
- ok: the crop is correct as it is.
- adjust: the crop is wrong. Name the lines that fix it in edges. As a last resort, when the crop is wrong and there is truly no numbered line on the side an edge needs to move to, still answer adjust, with every edge null, and say in reason what is wrong. Never answer ok for a crop you can see is wrong.
- split: the outline holds two or more separate figures. Give one entry in children per figure, each with its four edges named as lines (null keeps the current crop's edge). Leave edges all null.
- not_a_figure: the outline holds a table of numbers or a block of text rather than a figure.

children is empty unless the verdict is split. In reason, say briefly what you saw.
"""

EDGES = {
    "type": "object",
    "properties": {side: {"anyOf": [{"type": "integer"}, {"type": "null"}]}
                   for side in ("top", "bottom", "left", "right")},
    "required": ["top", "bottom", "left", "right"],
    "additionalProperties": False,
}

SCHEMA = {
    "type": "object",
    "properties": {
        "verdict": {"type": "string", "enum": ["ok", "adjust", "split", "not_a_figure"]},
        "edges": EDGES,
        "children": {"type": "array", "items": EDGES},
        "reason": {"type": "string"},
    },
    "required": ["verdict", "edges", "children", "reason"],
    "additionalProperties": False,
}

# Box index each edge sets, and the line list it names.
_SIDES = {"left": (0, "v"), "top": (1, "h"), "right": (2, "v"), "bottom": (3, "h")}


def _moved(box, edges, lines):
    """`box` with each named edge on its line, or None if a number names no line."""
    new = list(box)
    for side, (index, axis) in _SIDES.items():
        n = edges[side]
        if n is None:
            continue
        if not 1 <= n <= len(lines[axis]):
            return None
        new[index] = lines[axis][n - 1]
    return new


def _area(box):
    return max(0.0, box[2] - box[0]) * max(0.0, box[3] - box[1])


def _overlap_too_much(a, b):
    inner = [max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])]
    return _area(inner) > 0.5 * min(_area(a), _area(b))


def _text(context, lines):
    if lines["h"] or lines["v"]:
        named = "This close-up has %d H lines and %d V lines." % (len(lines["h"]), len(lines["v"]))
    else:
        named = "This close-up has no numbered lines, so every edge must be kept."
    return "%s\nThe question the figure belongs to:\n%s\n\n%s" % (INSTRUCTIONS, context, named)


def refine_figure(pdf_path, page, box, context, work_dir, key,
                  ask=llm.ask, ledger=None, effort="low", rounds=3):
    if rounds < 1:
        raise ValueError("rounds must be at least 1, got %r" % (rounds,))
    ledger = ledger if ledger is not None else llm.Ledger()
    start = list(box)
    stem = os.path.splitext(os.path.basename(pdf_path))[0]
    page_png = os.path.join(work_dir, "%s-p%d-200.png" % (stem, page))
    if not os.path.exists(page_png):
        render_page(pdf_path, page, page_png)
    asked = [0]

    def check(shown):
        """Show `shown` to the model; return the lines it saw and its reply."""
        asked[0] += 1
        lines = candidate_lines(page_png, shown)
        base = os.path.join(work_dir, "%s-r%d" % (key, asked[0]))
        close_up(page_png, shown, lines, base + "-view.png")
        crop(pdf_path, page, shown, base + "-crop.png")
        content = [llm.image_block(base + "-view.png"), llm.image_block(base + "-crop.png"),
                   {"type": "text", "text": _text(context, lines)}]
        return lines, ask(content, SCHEMA, ledger, effort=effort, max_tokens=REPLY_TOKENS)

    def result(boxes, verdict, reason):
        return {"boxes": boxes, "verdict": verdict, "rounds": asked[0], "start": start, "reason": reason}

    current = start
    shown = []
    for n in range(1, rounds + 1):
        shown.append(current)
        try:
            lines, reply = check(current)
        except llm.StoppedEarly as error:
            return result([current], "unsettled", "model stopped early: %s" % error.reason)
        verdict, reason = reply["verdict"], reply["reason"]
        if verdict == "ok":
            return result([current], "ok", reason)
        if verdict == "not_a_figure":
            return result([], "not_a_figure", reason)
        if verdict == "split":
            return _check_split(current, reply, lines, check, result)
        if n == rounds:
            return result([current], "unsettled", "still adjusting after %d rounds: %s" % (rounds, reason))
        new = _moved(current, reply["edges"], lines)
        if new is None:
            return result([current], "unsettled", "named a line that is not shown: %s" % reason)
        if new[0] >= new[2] or new[1] >= new[3]:
            return result([current], "unsettled", "edges cross: %s" % reason)
        if new in shown:
            return result([current], "unsettled", "returned to a crop already shown: %s" % reason)
        current = new


def _check_split(current, reply, lines, check, result):
    """Accept a split only if its children are sound and each one passes its own check."""
    children = [_moved(current, edges, lines) for edges in reply["children"]]
    if len(children) < 2:
        return result([current], "unsettled", "split into fewer than two figures: %s" % reply["reason"])
    if any(c is None or c[0] >= c[2] or c[1] >= c[3] for c in children):
        return result([current], "unsettled", "split names a missing line or crossed edges: %s"
                      % reply["reason"])
    for i, a in enumerate(children):
        if any(_overlap_too_much(a, b) for b in children[i + 1:]):
            return result([current], "unsettled", "split figures overlap: %s" % reply["reason"])
    reason = reply["reason"]
    for child in children:
        try:
            _, child_reply = check(child)
        except llm.StoppedEarly as error:
            return result([current], "unsettled", "model stopped early on a split part: %s" % error.reason)
        reason = child_reply["reason"]
        if child_reply["verdict"] != "ok":
            return result([current], "unsettled", "a split part was not ok: %s" % reason)
    return result(children, "split", reason)
