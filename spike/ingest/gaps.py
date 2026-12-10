"""Blank gaps around a figure box, as candidate crop lines (all in page fractions)."""
import fitz

# A pixel darker than this in any channel is ink. High enough that the faint
# anti-aliased grey of a text line's edge at 200 dpi still counts.
INK_BELOW = 245


def _blank_runs(blank, lo, hi):
    """Maximal runs [a, b) of True in blank[lo:hi] (indexes are absolute)."""
    runs = []
    start = None
    for i in range(lo, hi):
        if blank[i - lo]:
            if start is None:
                start = i
        elif start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, hi))
    return runs


def _line_for(band, centre, inset):
    a, b = band
    if b - a < 2 * inset:
        return (a + b) / 2.0
    if a <= centre < b:
        return None
    return a + inset if centre < a else b - inset


def _lines(blank, lo, hi, centre, min_band, inset):
    out = []
    for band in _blank_runs(blank, lo, hi):
        if band[1] - band[0] < min_band:
            continue
        if band[0] <= centre < band[1]:
            continue
        line = _line_for(band, centre, inset)
        if line is not None:
            out.append(line)
    return out


def _cap(lines, low, high, keep):
    if len(lines) <= 2 * keep:
        return lines
    near_low = sorted(lines, key=lambda v: abs(v - low))[:keep]
    near_high = sorted(lines, key=lambda v: abs(v - high))[:keep]
    return sorted(set(near_low) | set(near_high))


def _scan(png_path, box, pad, ink_below, speckle):
    """Pixel box, window and blank flags around `box`.

    Returns (w, h, (bx0, by0, bx1, by1), (wx0, wy0, wx1, wy1), rows_blank, cols_blank), where
    rows_blank[i] says whether window row wy0 + i is blank over the box's columns and
    cols_blank[i] whether window column wx0 + i is blank over the box's rows. The flag lists
    are None when the box is empty in pixels."""
    pix = fitz.Pixmap(png_path)
    w, h, n = pix.width, pix.height, pix.n
    colour = n - 1 if pix.alpha else n
    stride = pix.stride
    data = pix.samples

    def ink_row(y, xa, xb):
        """Per-pixel ink flags of row y over columns [xa, xb)."""
        row = data[y * stride + xa * n:y * stride + xb * n]
        chans = [row[c::n] for c in range(colour)]
        return [any(v < ink_below for v in px) for px in zip(*chans)]

    bx0, by0 = int(round(box[0] * w)), int(round(box[1] * h))
    bx1, by1 = int(round(box[2] * w)), int(round(box[3] * h))
    px_pad, py_pad = int(round(pad * w)), int(round(pad * h))
    wx0, wy0 = max(0, bx0 - px_pad), max(0, by0 - py_pad)
    wx1, wy1 = min(w, bx1 + px_pad), min(h, by1 + py_pad)

    rows_blank = cols_blank = None
    if bx1 > bx0 and by1 > by0:
        limit_x = speckle * (bx1 - bx0)
        rows_blank = [sum(ink_row(y, bx0, bx1)) <= limit_x for y in range(wy0, wy1)]
        col_ink = [0] * (wx1 - wx0)
        for y in range(by0, by1):
            for i, flag in enumerate(ink_row(y, wx0, wx1)):
                if flag:
                    col_ink[i] += 1
        limit_y = speckle * (by1 - by0)
        cols_blank = [c <= limit_y for c in col_ink]
    return w, h, (bx0, by0, bx1, by1), (wx0, wy0, wx1, wy1), rows_blank, cols_blank


def candidate_lines(png_path, box, pad=0.15, min_band=3, inset=12, keep=6,
                    ink_below=INK_BELOW, speckle=0.002):
    """Lines (page fractions) where a crop edge may sit, around `box`."""
    w, h, (bx0, by0, bx1, by1), (wx0, wy0, wx1, wy1), rows_blank, cols_blank = _scan(
        png_path, box, pad, ink_below, speckle)
    h_lines, v_lines = [], []
    if rows_blank is not None:
        h_lines = _lines(rows_blank, wy0, wy1, (by0 + by1) / 2.0, min_band, inset)
        v_lines = _lines(cols_blank, wx0, wx1, (bx0 + bx1) / 2.0, min_band, inset)
        h_lines = _cap(h_lines, by0, by1, keep)
        v_lines = _cap(v_lines, bx0, bx1, keep)

    return {
        "window": [wx0 / float(w), wy0 / float(h), wx1 / float(w), wy1 / float(h)],
        "h": [y / float(h) for y in h_lines],
        "v": [x / float(w) for x in v_lines],
    }


def _in_band(band, inset):
    """Where an edge goes inside `band` (a, b), whose side toward the box is a."""
    a, b = band
    return (a + b) / 2.0 if b - a < 2 * inset else a + inset


def _far_edge_moves(bands, runs, edge, opposite, inset):
    """(cuts, tighten, extend) for an edge at `edge` whose opposite edge is at `opposite`,
    with `edge` > `opposite` (a bottom or right edge). Bands and content runs are
    half-open (a, b) pixel intervals, sorted, alternating across the window."""
    clean = [band for band in bands if band[0] <= edge <= band[1]]
    if clean:
        # The content just inside the edge's band, and the content just beyond it.
        drop = next((r for r in runs if r[1] == clean[0][0]), None)
        take = next((r for r in runs if r[0] == clean[0][1]), None)
    else:
        # The edge passes through this content run.
        drop = take = next(r for r in runs if r[0] <= edge <= r[1])
    tighten = extend = None
    if drop is not None:
        before = [band for band in bands if band[1] == drop[0]]
        if before and opposite < before[0][0] and before[0][1] < edge:
            spot = _in_band(before[0], inset)
            tighten = spot if spot > opposite else None
    if take is not None:
        after = [band for band in bands if band[0] == take[1]]
        if after:
            extend = _in_band(after[0], inset)
    return not clean, tighten, extend


def _mirror(intervals):
    return sorted((-b, -a) for a, b in intervals)


def _axis_moves(blank, lo, hi, low_edge, high_edge, min_band, inset):
    """{"low": (cuts, tighten, extend), "high": (...)} in pixels along one axis."""
    bands = [r for r in _blank_runs(blank, lo, hi) if r[1] - r[0] >= min_band]
    runs, start = [], lo
    for a, b in bands:
        if a > start:
            runs.append((start, a))
        start = b
    if start < hi:
        runs.append((start, hi))
    high = _far_edge_moves(bands, runs, high_edge, low_edge, inset)
    cuts, tighten, extend = _far_edge_moves(_mirror(bands), _mirror(runs), -low_edge, -high_edge, inset)
    low = (cuts, None if tighten is None else -tighten, None if extend is None else -extend)
    return {"low": low, "high": high}


def edge_moves(png_path, box, pad=0.15, min_band=3, inset=12, ink_below=INK_BELOW,
               speckle=0.002):
    """For each edge of `box`: whether it passes through ink, and where it would go to
    drop the outermost content on that side (tighten) or take in the next content beyond
    it whole (extend). Positions are page fractions; None when the move is not possible.

    Pixel rules are those of candidate_lines: rows are judged blank over the box's
    columns, columns over the box's rows, and a band is a blank run of at least
    `min_band` inside the window (the box grown by `pad`, clipped to the page). Also
    returns that window."""
    w, h, (bx0, by0, bx1, by1), (wx0, wy0, wx1, wy1), rows_blank, cols_blank = _scan(
        png_path, box, pad, ink_below, speckle)
    if rows_blank is None:
        rows_blank, cols_blank = [False] * (wy1 - wy0), [False] * (wx1 - wx0)
    rows = _axis_moves(rows_blank, wy0, wy1, by0, by1, min_band, inset)
    cols = _axis_moves(cols_blank, wx0, wx1, bx0, bx1, min_band, inset)
    per_edge = {"top": (rows["low"], h), "bottom": (rows["high"], h),
                "left": (cols["low"], w), "right": (cols["high"], w)}
    out = {"cuts": {}, "tighten": {}, "extend": {},
           "window": [wx0 / float(w), wy0 / float(h), wx1 / float(w), wy1 / float(h)]}
    for side, ((cuts, tighten, extend), size) in per_edge.items():
        out["cuts"][side] = cuts
        out["tighten"][side] = None if tighten is None else tighten / float(size)
        out["extend"][side] = None if extend is None else extend / float(size)
    return out
