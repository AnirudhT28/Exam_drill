"""Blank gaps around a figure box, as candidate crop lines (all in page fractions)."""
import fitz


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


def candidate_lines(png_path, box, pad=0.15, min_band=3, inset=12, keep=6,
                    ink_below=200, speckle=0.002):
    """Lines (page fractions) where a crop edge may sit, around `box`."""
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

    h_lines, v_lines = [], []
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
        h_lines = _lines(rows_blank, wy0, wy1, (by0 + by1) / 2.0, min_band, inset)
        v_lines = _lines(cols_blank, wx0, wx1, (bx0 + bx1) / 2.0, min_band, inset)
        h_lines = _cap(h_lines, by0, by1, keep)
        v_lines = _cap(v_lines, bx0, bx1, keep)

    return {
        "window": [wx0 / float(w), wy0 / float(h), wx1 / float(w), wy1 / float(h)],
        "h": [y / float(h) for y in h_lines],
        "v": [x / float(w) for x in v_lines],
    }
