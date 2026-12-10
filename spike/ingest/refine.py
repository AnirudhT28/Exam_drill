"""Check one figure crop with the model, which picks per edge whether to tighten or extend."""
import os

from spike.ingest import llm
from spike.ingest.gaps import edge_moves
from spike.ingest.pdf import close_up, crop, render_page

PROMPT_VERSION = 3
REPLY_TOKENS = 2000
ROUNDS = 4

INSTRUCTIONS = """\
You are checking a figure cut out of an exam page. The cut-out will be shown to a student next to a new question, so it must be usable on its own.

The first image is a close-up of the page around the figure. The red outline in it is the current crop. The second image is exactly that crop.

A correct crop holds the whole figure and nothing else.
- Whole figure: its axis labels, tick labels, point labels, legend and any values printed as part of the figure. If any of these is cut off or left outside, the crop is wrong.
- Nothing else: no question text, no answer choices, not even a sliver of a neighbouring line of text.
- When the figure is one of a set of pictured answer options, one option's picture with its own label is one figure; the other options are not part of it.

You do not place edges yourself. For each edge you choose one of:
- keep: leave the edge where it is.
- tighten: the program moves the edge inward to the nearest clean gap, dropping the outermost thing on that side.
- extend: the program moves the edge outward to the next clean gap, taking in the next thing on that side whole.
More than one step may be needed. Each result is shown to you again in the next round.

Below the question you get measured facts for this crop: for each edge, whether it passes through ink and whether tighten and extend are available. The program measures these from the page pixels and they are reliable. An edge that passes through ink is always wrong: it either cuts the figure (extend it) or cuts something that is not part of the figure (tighten it). Look at the images to decide which.

Give one verdict:
- ok: the figure is whole and nothing else is inside. Only then.
- adjust: the crop is wrong. Give tighten or extend for each edge that must move and keep for the others. If the crop is wrong but the move it needs is not available, answer adjust with every edge keep and say in reason what is wrong.
- two_figures: the crop holds two separate figures. First try tightening to keep only the one this question needs. Answer two_figures only if the question needs both, or they cannot be separated.
- not_a_figure: the crop holds a table of numbers or a block of text rather than a figure.

In reason, say briefly what you saw.
"""

SIDES = ("top", "bottom", "left", "right")

SCHEMA = {
    "type": "object",
    "properties": {
        "verdict": {"type": "string", "enum": ["ok", "adjust", "two_figures", "not_a_figure"]},
        "edges": {
            "type": "object",
            "properties": {side: {"type": "string", "enum": ["keep", "tighten", "extend"]}
                           for side in SIDES},
            "required": list(SIDES),
            "additionalProperties": False,
        },
        "reason": {"type": "string"},
    },
    "required": ["verdict", "edges", "reason"],
    "additionalProperties": False,
}

_INDEX = {"left": 0, "top": 1, "right": 2, "bottom": 3}


def _facts(moves):
    """One line per edge: whether it passes through ink and which moves are available."""
    out = []
    for side in SIDES:
        state = "passes through ink (something is cut here)" if moves["cuts"][side] else "clean"
        out.append("%s edge: %s. tighten: %s. extend: %s." % (
            side, state,
            "available" if moves["tighten"][side] is not None else "not available",
            "available" if moves["extend"][side] is not None else "not available"))
    return "\n".join(out)


def _text(context, moves):
    return "%s\nThe question the figure belongs to:\n%s\n\nMeasured for this crop:\n%s" % (
        INSTRUCTIONS, context, _facts(moves))


def _moved(box, edges, moves):
    """`box` with each requested move that is available applied; others are ignored."""
    new = list(box)
    for side in SIDES:
        choice = edges[side]
        if choice in ("tighten", "extend") and moves[choice][side] is not None:
            new[_INDEX[side]] = moves[choice][side]
    return new


def refine_figure(pdf_path, page, box, context, work_dir, key,
                  ask=llm.ask, ledger=None, effort="low", rounds=ROUNDS):
    if rounds < 1:
        raise ValueError("rounds must be at least 1, got %r" % (rounds,))
    ledger = ledger if ledger is not None else llm.Ledger()
    start = list(box)
    stem = os.path.splitext(os.path.basename(pdf_path))[0]
    page_png = os.path.join(work_dir, "%s-p%d-200.png" % (stem, page))
    if not os.path.exists(page_png):
        render_page(pdf_path, page, page_png)

    def result(boxes, verdict, reason, cuts):
        return {"boxes": boxes, "verdict": verdict, "rounds": len(shown), "start": start,
                "reason": reason, "cuts": cuts}

    current = start
    shown = []
    for n in range(1, rounds + 1):
        shown.append(current)
        moves = edge_moves(page_png, current)
        base = os.path.join(work_dir, "%s-r%d" % (key, n))
        close_up(page_png, current, {"window": moves["window"], "h": [], "v": []}, base + "-view.png")
        crop(pdf_path, page, current, base + "-crop.png")
        content = [llm.image_block(base + "-view.png"), llm.image_block(base + "-crop.png"),
                   {"type": "text", "text": _text(context, moves)}]
        cuts = moves["cuts"]
        try:
            reply = ask(content, SCHEMA, ledger, effort=effort, max_tokens=REPLY_TOKENS)
        except llm.StoppedEarly as error:
            return result([current], "unsettled", "model stopped early: %s" % error.reason, cuts)
        verdict, reason = reply["verdict"], reply["reason"]
        if verdict in ("ok", "two_figures"):
            return result([current], verdict, reason, cuts)
        if verdict == "not_a_figure":
            return result([], "not_a_figure", reason, None)
        if n == rounds:
            return result([current], "unsettled", "still adjusting after %d rounds: %s" % (rounds, reason),
                          cuts)
        new = _moved(current, reply["edges"], moves)
        if new[0] >= new[2] or new[1] >= new[3]:
            return result([current], "unsettled", "the moves would empty the crop: %s" % reason, cuts)
        if new in shown:
            return result([current], "unsettled", "no new crop to show: %s" % reason, cuts)
        current = new
