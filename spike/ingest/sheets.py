"""A contact sheet: every question with its figure crops, for checking by eye."""
import html
import os

STYLE = """
body { font-family: sans-serif; margin: 1rem; }
.q { border-top: 1px solid #999; padding: 0.5rem 0; }
.setup { white-space: pre-wrap; }
figure { display: inline-block; margin: 0.5rem; }
figure img { max-width: 40rem; border: 1px solid #ccc; }
figcaption { font-family: monospace; font-size: 0.8rem; }
"""


def figures_of(question):
    """The figures of a question in crop-key order: question level, then each part's."""
    figures = list(question["figures"])
    for p in question["parts"]:
        figures.extend(p["figures"])
    return figures


def crop_key(paper_name, question_id, n):
    return "%s:%s:%d" % (paper_name, question_id, n)


def write_sheet(papers, crops, out_html):
    base = os.path.dirname(os.path.abspath(out_html))
    lines = ["<!doctype html>", "<meta charset='utf-8'>", "<title>Contact sheet</title>",
             "<style>%s</style>" % STYLE]
    for p in papers:
        lines.append("<h2>%s</h2>" % html.escape(p["paper"]))
        if p["error"]:
            lines.append("<p>error: %s</p>" % html.escape(p["error"]))
        for q in p["questions"]:
            lines.append("<div class='q'><h3>%s</h3>" % html.escape(q["id"]))
            lines.append("<div class='setup'>%s</div>" % html.escape(q["setup"]))
            for n in range(1, len(figures_of(q)) + 1):
                key = crop_key(p["paper"], q["id"], n)
                if key in crops:
                    src = os.path.relpath(os.path.abspath(crops[key]), base)
                    lines.append("<figure><img src='%s'><figcaption>%s</figcaption></figure>"
                                 % (html.escape(src, quote=True), html.escape(key)))
            lines.append("</div>")
    with open(out_html, "w") as f:
        f.write("\n".join(lines) + "\n")
