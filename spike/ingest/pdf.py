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


LABEL_GAP = 2
LEADER_REACH = 12  # how far past its label band a leader runs before meeting its line
MAX_LANES = 4


def _spread(centres, lengths, lo, hi):
    """Start positions for items wanting to centre on `centres`, in order, without overlap
    and inside [lo, hi]; None when they cannot all fit."""
    starts = []
    end = lo - LABEL_GAP
    for c, n in zip(centres, lengths):
        start = max(c - n / 2.0, lo, end + LABEL_GAP)
        starts.append(start)
        end = start + n
    limit = hi
    for i in range(len(starts) - 1, -1, -1):
        starts[i] = min(starts[i], limit - lengths[i])
        limit = starts[i] - LABEL_GAP
    if starts and starts[0] < lo - 1e-6:
        return None
    return starts


def _in_lanes(centres, lengths, lo, hi):
    """Use as few parallel lanes as fit; return [(lane, start)] per item and the lane count."""
    for lanes in range(1, MAX_LANES + 1):
        out = [None] * len(centres)
        ok = True
        for lane in range(lanes):
            idx = list(range(lane, len(centres), lanes))
            starts = _spread([centres[i] for i in idx], [lengths[i] for i in idx], lo, hi)
            if starts is None:
                ok = False
                break
            for i, st in zip(idx, starts):
                out[i] = (lane, st)
        if ok:
            return out, lanes
    # Cannot fit even in MAX_LANES lanes: keep every label on the canvas, overlap or not.
    out = []
    for i, (c, n) in enumerate(zip(centres, lengths)):
        out.append((i % MAX_LANES, min(max(c - n / 2.0, lo), max(lo, hi - n))))
    return out, MAX_LANES


def _displacement(place, centres, lengths):
    return max([abs(st + n / 2.0 - c) for (lane, st), c, n in zip(place, centres, lengths)] or [0])


def _h_items(idx, left, h_px, texts, widths, th, lo, hi, out_w):
    """Labels for the horizontal lines `idx`, in a column on one side; also the band width."""
    place, lanes = _in_lanes([h_px[i] for i in idx], [th] * len(idx), lo, hi)
    col_w = max(widths[i] for i in idx)
    band = lanes * (col_w + LABEL_GAP)
    items = []
    for i, (lane, start) in zip(idx, place):
        width = widths[i]
        if left:
            x0 = LABEL_INSET + lane * (col_w + LABEL_GAP)
            tail, reach = x0 + width, LABEL_INSET + band + LEADER_REACH
        else:
            x0 = out_w - LABEL_INSET - col_w - lane * (col_w + LABEL_GAP)
            tail, reach = x0, out_w - LABEL_INSET - band - LEADER_REACH
        items.append((i, {"text": texts[i], "kind": "h",
                          "rect": fitz.Rect(x0, start, x0 + width, start + th),
                          "leader": ((tail, start + th / 2.0), (reach, h_px[i]))}))
    return items, band


def _v_items(idx, top, v_px, texts, widths, th, out_w, out_h):
    """Labels for the vertical lines `idx`, in a row along one side; also the band height."""
    place, lanes = _in_lanes([v_px[i] for i in idx], [widths[i] for i in idx],
                             LABEL_INSET, out_w - LABEL_INSET)
    band = lanes * (th + LABEL_GAP)
    items = []
    for i, (lane, start) in zip(idx, place):
        if top:
            y0 = LABEL_INSET + lane * (th + LABEL_GAP)
            tail, reach = y0 + th, LABEL_INSET + band + LEADER_REACH
        else:
            y0 = out_h - LABEL_INSET - th - lane * (th + LABEL_GAP)
            tail, reach = y0, out_h - LABEL_INSET - band - LEADER_REACH
        items.append((i, {"text": texts[i], "kind": "v",
                          "rect": fitz.Rect(start, y0, start + widths[i], y0 + th),
                          "leader": ((start + widths[i] / 2.0, tail), (v_px[i], reach))}))
    return items, band


def label_layout(box_px, h_px, v_px, out_w, out_h, size=LABEL_SIZE):
    """Where each line's label goes, all in output pixels.

    `box_px` is (x0, y0, x1, y1); `h_px` are the y positions of the horizontal lines and
    `v_px` the x positions of the vertical ones, in the order they are numbered. Returns
    one dict per line, H labels first: text, kind ("h" or "v"), rect (fitz.Rect, always
    inside the canvas, never overlapping another label) and leader ((x0, y0), (x1, y1)),
    a segment from the label to a point on its own line. H labels form a column on the
    left or right, V labels a row along the top or bottom, whichever side keeps them off
    the box. When a side is crowded (labels pushed far from their lines) the labels
    alternate between both sides if both are clear of the box, and extra lanes are added
    if they still do not fit."""
    th = size + 8
    box = fitz.Rect(*box_px)
    inset = LABEL_INSET
    texts_v = ["V%d" % (i + 1) for i in range(len(v_px))]
    widths_v = [fitz.get_text_length(t, fontsize=size) + 10 for t in texts_v]
    texts_h = ["H%d" % (i + 1) for i in range(len(h_px))]
    widths_h = [fitz.get_text_length(t, fontsize=size) + 10 for t in texts_h]
    all_v, all_h = list(range(len(v_px))), list(range(len(h_px)))

    # V rows first (they only need the canvas width), then H columns in what is left.
    v_top_band = v_bot_band = 0
    v_out = []
    if all_v:
        _, band = _v_items(all_v, True, v_px, texts_v, widths_v, th, out_w, out_h)
        top_ok = inset + band <= box.y0 - 4
        bot_ok = out_h - inset - band >= box.y1 + 4
        top = top_ok or not bot_ok
        place1, _ = _in_lanes([v_px[i] for i in all_v], [widths_v[i] for i in all_v],
                              inset, out_w - inset)
        crowded = _displacement(place1, [v_px[i] for i in all_v], [widths_v[i] for i in all_v]) > th
        if crowded and len(all_v) > 1 and top_ok and bot_ok:
            for k, flag in ((0, True), (1, False)):
                items, band_k = _v_items(all_v[k::2], flag, v_px, texts_v, widths_v, th, out_w, out_h)
                v_out += items
                if flag:
                    v_top_band = band_k
                else:
                    v_bot_band = band_k
        else:
            v_out, band = _v_items(all_v, top, v_px, texts_v, widths_v, th, out_w, out_h)
            if top:
                v_top_band = band
            else:
                v_bot_band = band

    lo, hi = inset + v_top_band, out_h - inset - v_bot_band
    h_out = []
    if all_h:
        _, band = _h_items(all_h, True, h_px, texts_h, widths_h, th, lo, hi, out_w)
        left_ok = inset + band <= box.x0 - 4
        right_ok = out_w - inset - band >= box.x1 + 4
        left = left_ok or not right_ok
        place1, _ = _in_lanes([h_px[i] for i in all_h], [th] * len(all_h), lo, hi)
        crowded = _displacement(place1, [h_px[i] for i in all_h], [th] * len(all_h)) > th
        if crowded and len(all_h) > 1 and left_ok and right_ok:
            h_out = (_h_items(all_h[0::2], True, h_px, texts_h, widths_h, th, lo, hi, out_w)[0]
                     + _h_items(all_h[1::2], False, h_px, texts_h, widths_h, th, lo, hi, out_w)[0])
        else:
            h_out = _h_items(all_h, left, h_px, texts_h, widths_h, th, lo, hi, out_w)[0]

    return [d for _, d in sorted(h_out, key=lambda t: t[0])] + [d for _, d in sorted(v_out, key=lambda t: t[0])]


def close_up(page_png, box, lines, out_path):
    """Write the window of the page image, long side 1400 px, with the box outlined in
    red, horizontal lines in blue (H1.. from the top) and vertical ones in green (V1.. from
    the left). `box` and `lines` are page fractions, as from gaps.candidate_lines; the
    lists in `lines` are used in the order given (ascending)."""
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
    hs = [px(0, y)[1] for y in lines["h"]]
    vs = [px(x, 0)[0] for x in lines["v"]]
    for y in hs:
        page.draw_line((0, y), (out_w, y), color=blue, width=3)
    for x in vs:
        page.draw_line((x, 0), (x, out_h), color=green, width=3)
    labels = label_layout((x0, y0, x1, y1), hs, vs, out_w, out_h)
    for item in labels:
        colour = blue if item["kind"] == "h" else green
        page.draw_line(item["leader"][0], item["leader"][1], color=colour, width=2)
    for item in labels:
        rect, colour = item["rect"], blue if item["kind"] == "h" else green
        page.draw_rect(rect, color=colour, fill=(1, 1, 1), width=1.5)
        page.insert_text((rect.x0 + 5, rect.y1 - 6), item["text"], fontsize=LABEL_SIZE, color=colour)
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
