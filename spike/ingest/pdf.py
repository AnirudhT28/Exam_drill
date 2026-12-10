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
