"""Shared fixture PDF builders for the ingestion test suite."""
import copy
import os

import fitz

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
