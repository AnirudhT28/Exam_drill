"""PDF page rendering and figure-region candidates (boxes are page fractions)."""
import os

import fitz

MERGE_GAP = 12
MIN_SIZE = 40
MAX_PAGE_FRACTION = 0.8
PAD = 6


def render_pages(pdf_path, out_dir, dpi=110):
    """Render every page to <out_dir>/<stem>-<page:02d>.png; return the paths."""
    stem = os.path.splitext(os.path.basename(pdf_path))[0]
    os.makedirs(out_dir, exist_ok=True)
    paths = []
    with fitz.open(pdf_path) as doc:
        for i, page in enumerate(doc, start=1):
            path = os.path.join(out_dir, "%s-%02d.png" % (stem, i))
            page.get_pixmap(dpi=dpi).save(path)
            paths.append(path)
    return paths


def render_page(pdf_path, page, out_path, dpi=200):
    """Render one 1-based page to `out_path` (200 dpi matches `crop`); return the path."""
    with fitz.open(pdf_path) as doc:
        doc[page - 1].get_pixmap(dpi=dpi).save(out_path)
    return out_path


def _merge(rects, gap):
    """Union rects that are closer than `gap` points, until stable."""
    half = gap / 2.0
    rects = list(rects)
    merged = True
    while merged:
        merged = False
        out = []
        for r in rects:
            for i, o in enumerate(out):
                a = fitz.Rect(r.x0 - half, r.y0 - half, r.x1 + half, r.y1 + half)
                b = fitz.Rect(o.x0 - half, o.y0 - half, o.x1 + half, o.y1 + half)
                if a.intersects(b):
                    out[i] = o | r
                    merged = True
                    break
            else:
                out.append(fitz.Rect(r))
        rects = out
    return rects


def _page_regions(page):
    rects = [fitz.Rect(info["bbox"]) for info in page.get_image_info()]
    rects += [fitz.Rect(d["rect"]) for d in page.get_drawings()]
    bounds = page.rect
    page_area = bounds.width * bounds.height
    # Drop degenerate boxes and page-sized backgrounds before merging, so they
    # cannot swallow the real figures.
    rects = [
        r for r in rects
        if r.width > 0 and r.height > 0
        and r.width * r.height <= MAX_PAGE_FRACTION * page_area
    ]
    boxes = []
    for r in _merge(rects, MERGE_GAP):
        if r.width < MIN_SIZE or r.height < MIN_SIZE:
            continue
        if r.width * r.height > MAX_PAGE_FRACTION * page_area:
            continue
        r = fitz.Rect(r.x0 - PAD, r.y0 - PAD, r.x1 + PAD, r.y1 + PAD) & bounds
        boxes.append([
            (r.x0 - bounds.x0) / bounds.width,
            (r.y0 - bounds.y0) / bounds.height,
            (r.x1 - bounds.x0) / bounds.width,
            (r.y1 - bounds.y0) / bounds.height,
        ])
    return boxes


def candidate_regions(pdf_path):
    """One list of Box ([x0, y0, x1, y1] page fractions) per page."""
    with fitz.open(pdf_path) as doc:
        return [_page_regions(page) for page in doc]


def annotate_page(png_path, boxes, out_path):
    """Draw each box in red with its 0-based index; output keeps the input's pixel size."""
    source = fitz.Pixmap(png_path)
    pixel_w, pixel_h = source.width, source.height
    with fitz.open(png_path) as img:
        pdf = fitz.open("pdf", img.convert_to_pdf())
    with pdf:
        page = pdf[0]
        w, h = page.rect.width, page.rect.height
        scale = pixel_w / w  # output pixels per PDF point
        unit = (pixel_w / 935.0) / scale  # points that are 1 px at 935 px wide
        red = (1, 0, 0)
        for i, b in enumerate(boxes):
            r = fitz.Rect(b[0] * w, b[1] * h, b[2] * w, b[3] * h)
            page.draw_rect(r, color=red, width=2 * unit)
            page.insert_text((r.x0 + 3 * unit, r.y0 + 20 * unit), str(i), fontsize=20 * unit, color=red)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale))
        if (pix.width, pix.height) != (round(pixel_w), round(pixel_h)):
            pix = page.get_pixmap(matrix=fitz.Matrix(round(pixel_w) / w, round(pixel_h) / h))
        pix.save(out_path)


CLOSE_UP_SIDE = 1400
LABEL_SIZE = 28  # label text height in output pixels
LABEL_INSET = 14  # labels stay clear of the edge so line ends remain visible


def _place_labels(wanted, size, taken, along_y):
    """Slide each (position, text) along its axis past earlier labels; return rects.

    `wanted` is [(centre, text)] in ascending order; `taken` collects every placed
    rect (shared between both axes) so no two labels overlap."""
    placed = []
    for centre, text in wanted:
        tw = fitz.get_text_length(text, fontsize=size) + 10
        th = size + 8
        if along_y:
            r = fitz.Rect(LABEL_INSET, centre - th / 2.0, LABEL_INSET + tw, centre + th / 2.0)
        else:
            r = fitz.Rect(centre - tw / 2.0, LABEL_INSET, centre + tw / 2.0, LABEL_INSET + th)
        moved = True
        while moved:
            moved = False
            for o in taken:
                if r.intersects(o):
                    if along_y:
                        r = fitz.Rect(r.x0, o.y1 + 2, r.x1, o.y1 + 2 + th)
                    else:
                        r = fitz.Rect(o.x1 + 2, r.y0, o.x1 + 2 + tw, r.y1)
                    moved = True
        taken.append(r)
        placed.append((r, text))
    return placed


def close_up(page_png, box, lines, out_path):
    """Write the window of the page image, long side 1400 px, with the box outlined in
    red, horizontal lines in blue (H1.. from the top) and vertical ones in green (V1.. from
    the left). `box` and `lines` are page fractions, as from gaps.candidate_lines."""
    source = fitz.Pixmap(page_png)
    if source.alpha:
        source = fitz.Pixmap(source, 0)
    pw, ph = source.width, source.height
    wx0, wy0, wx1, wy1 = lines["window"]
    clip = fitz.IRect(int(round(wx0 * pw)), int(round(wy0 * ph)),
                      int(round(wx1 * pw)), int(round(wy1 * ph)))
    scale = CLOSE_UP_SIDE / float(max(clip.width, clip.height))
    out_w = CLOSE_UP_SIDE if clip.width >= clip.height else int(round(clip.width * scale))
    out_h = CLOSE_UP_SIDE if clip.height > clip.width else int(round(clip.height * scale))

    def px(x_frac, y_frac):
        return ((x_frac - wx0) / (wx1 - wx0) * out_w, (y_frac - wy0) / (wy1 - wy0) * out_h)

    red, blue, green = (1, 0, 0), (0, 0, 1), (0, 0.63, 0)
    doc = fitz.open()
    page = doc.new_page(width=out_w, height=out_h)
    # Place the whole page image so the window fills the sheet; the rest falls off it.
    page.insert_image(
        fitz.Rect(-clip.x0 * scale, -clip.y0 * scale, (pw - clip.x0) * scale, (ph - clip.y0) * scale),
        pixmap=source,
    )
    x0, y0 = px(box[0], box[1])
    x1, y1 = px(box[2], box[3])
    page.draw_rect(fitz.Rect(x0, y0, x1, y1), color=red, width=3)
    hs = sorted(px(0, y)[1] for y in lines["h"])
    vs = sorted(px(x, 0)[0] for x in lines["v"])
    for y in hs:
        page.draw_line((0, y), (out_w, y), color=blue, width=3)
    for x in vs:
        page.draw_line((x, 0), (x, out_h), color=green, width=3)
    taken = []
    labels = _place_labels([(y, "H%d" % (i + 1)) for i, y in enumerate(hs)], LABEL_SIZE, taken, True)
    labels += _place_labels([(x, "V%d" % (i + 1)) for i, x in enumerate(vs)], LABEL_SIZE, taken, False)
    for rect, text in labels:
        colour = blue if text[0] == "H" else green
        page.draw_rect(rect, color=colour, fill=(1, 1, 1), width=1.5)
        page.insert_text((rect.x0 + 5, rect.y1 - 6), text, fontsize=LABEL_SIZE, color=colour)
    pix = page.get_pixmap(matrix=fitz.Matrix(1, 1))
    doc.close()
    pix.save(out_path)


def crop(pdf_path, page, box, out_path, dpi=200):
    """Render the box of the 1-based page to a PNG."""
    with fitz.open(pdf_path) as doc:
        p = doc[page - 1]
        r = p.rect
        clip = fitz.Rect(
            r.x0 + box[0] * r.width, r.y0 + box[1] * r.height,
            r.x0 + box[2] * r.width, r.y0 + box[3] * r.height,
        )
        p.get_pixmap(dpi=dpi, clip=clip).save(out_path)
