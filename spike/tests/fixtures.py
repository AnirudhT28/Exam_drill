"""Shared fixture PDF builders for the ingestion test suite."""
import copy
import os

import fitz

from spike.ingest.llm import MAX_TOKENS, StoppedEarly

PAGE_W, PAGE_H = 595, 842


def _gray_pixmap(w, h):
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, w, h), False)
    pix.clear_with(180)
    return pix


def _structured_page(doc):
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    page.insert_text((72, 80), "1. Consider the figure below.", fontsize=12)
    page.draw_rect(fitz.Rect(72, 200, 172, 280), color=(0, 0, 0), width=1)
    page.insert_image(fitz.Rect(300, 200, 420, 320), pixmap=_gray_pixmap(120, 120))
    page.insert_text((72, 500), "2. Find the answer.", fontsize=12)


def make_ink_png(tmp_path, rects, size=(200, 200), name="ink.png"):
    """A white PNG with the pixel rectangles (x0, y0, x1, y1), half-open, filled black.

    A rectangle given as (x0, y0, x1, y1, grey) is filled with that grey value instead."""
    w, h = size
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, w, h), False)
    pix.clear_with(255)
    for rect in rects:
        x0, y0, x1, y1 = rect[:4]
        grey = rect[4] if len(rect) > 4 else 0
        for y in range(y0, y1):
            for x in range(x0, x1):
                pix.set_pixel(x, y, (grey, grey, grey))
    path = os.path.join(str(tmp_path), name)
    pix.save(path)
    return path


def _save(doc, tmp_path, name):
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def make_structured_pdf(tmp_path):
    """One page: text, a 100x80 rectangle drawing, a separate 120x120 image."""
    doc = fitz.open()
    _structured_page(doc)
    return _save(doc, tmp_path, "structured.pdf")


def make_background_pdf(tmp_path):
    """Like the structured page, with a full-page filled rectangle drawn first."""
    doc = fitz.open()
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    page.draw_rect(page.rect, color=None, fill=(0.95, 0.95, 0.95))
    page.insert_text((72, 80), "1. Consider the figure below.", fontsize=12)
    page.draw_rect(fitz.Rect(72, 200, 172, 280), color=(0, 0, 0), width=1)
    page.insert_image(fitz.Rect(300, 200, 420, 320), pixmap=_gray_pixmap(120, 120))
    return _save(doc, tmp_path, "background.pdf")


def make_two_page_pdf(tmp_path):
    """Two pages, each like the structured page."""
    doc = fitz.open()
    _structured_page(doc)
    _structured_page(doc)
    return _save(doc, tmp_path, "two_page.pdf")


def make_scanned_pdf(tmp_path):
    """One page that is a single full-page image."""
    doc = fitz.open()
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    page.insert_image(page.rect, pixmap=_gray_pixmap(200, 280))
    return _save(doc, tmp_path, "scanned.pdf")


def make_adjacent_pdf(tmp_path):
    """One page with two 60x60 rectangles 8 points apart."""
    doc = fitz.open()
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    page.draw_rect(fitz.Rect(100, 200, 160, 260), color=(0, 0, 0), width=1)
    page.draw_rect(fitz.Rect(168, 200, 228, 260), color=(0, 0, 0), width=1)
    return _save(doc, tmp_path, "adjacent.pdf")


class FakeAsk:
    """Stand-in for llm.ask: records the content, returns a copy of `returning`."""

    def __init__(self, returning):
        self.returning = returning
        self.content = None

    def __call__(self, content, schema, ledger, effort="medium"):
        self.content = content
        return copy.deepcopy(self.returning)


class FakeAskSeq:
    """Stand-in for llm.ask that returns a copy of the next reply on each call.

    Records each call's content in `.contents` and keyword arguments in `.calls`."""

    def __init__(self, replies):
        self.replies = list(replies)
        self.contents = []
        self.calls = []

    def __call__(self, content, schema, ledger, effort="medium", max_tokens=MAX_TOKENS):
        if len(self.contents) >= len(self.replies):
            raise AssertionError("called %d times with only %d replies"
                                 % (len(self.contents) + 1, len(self.replies)))
        self.contents.append(content)
        self.calls.append({"effort": effort, "max_tokens": max_tokens})
        return copy.deepcopy(self.replies[len(self.contents) - 1])


def raising(exc):
    def _ask(content, schema, ledger, effort="medium"):
        raise exc

    return _ask


def part(label="1", **overrides):
    base = {"label": label, "prompt": "p", "kind": "choice", "choices": ["a", "b"],
            "points": None, "figures": []}
    base.update(overrides)
    return base


def question(**overrides):
    base = {"id": "1", "first_number": 1, "setup": "", "parts": [part()], "figures": []}
    base.update(overrides)
    return base


def paper_with(ids):
    """A Paper whose questions each have one part labelled "a"."""
    return {"paper": "blank",
            "questions": [question(id=i, parts=[part("a")]) for i in ids],
            "error": None}


def answer(id, label, answer_text):
    return {"id": id, "label": label, "answer": answer_text, "steps": [], "legible": True}


def paper(name, ids):
    """A Paper called `name` whose questions have the given ids."""
    return dict(paper_with(ids), paper=name)


def topic(name, question_ids):
    return {"name": name, "question_ids": question_ids, "types": [],
            "toolkit": [], "usual_mistakes": []}


def refq(id, parts, figures, kinds=None):
    """A reference question; kinds default to all "choice"."""
    return {"id": id, "parts": parts, "kinds": kinds or ["choice"] * parts,
            "figures": figures, "topic": "t"}


def _figure(box=(0.1, 0.1, 0.5, 0.3)):
    return {"page": 1, "box": list(box), "region_id": None}


def srcq(id, parts, figures, part_figures=0, setup="s", kinds=None):
    """A SourceQuestion with `parts` parts and `figures` question-level figures.

    `part_figures` extra figures sit on the first part."""
    kinds = kinds or ["choice"] * parts
    built = [part(str(i + 1), kind=kinds[i]) for i in range(parts)]
    if built:
        built[0]["figures"] = [_figure() for _ in range(part_figures)]
    return question(id=id, setup=setup, parts=built, figures=[_figure() for _ in range(figures)])


def paper_of(questions):
    return {"paper": "blank", "questions": questions, "error": None}


def canned_paper():
    """A model reply: one choice question with one figure given as a box."""
    return {"questions": [srcq("1", parts=1, figures=1)]}


def pdf_a(tmp_path):
    return make_structured_pdf(tmp_path)


def pdf_b(tmp_path):
    return make_two_page_pdf(tmp_path)


def fail_on_first_call_then(fake):
    """An ask that raises StoppedEarly("max_tokens") once, then delegates to `fake`."""
    state = {"calls": 0}

    def _ask(content, schema, ledger, effort="medium"):
        state["calls"] += 1
        if state["calls"] == 1:
            raise StoppedEarly("max_tokens")
        return fake(content, schema, ledger, effort)

    return _ask
