import fitz

from spike.ingest.gaps import candidate_lines
from spike.ingest.pdf import annotate_page, candidate_regions, close_up, crop, label_layout, render_page, render_pages
from spike.tests.fixtures import (
    make_adjacent_pdf,
    make_background_pdf,
    make_scanned_pdf,
    make_structured_pdf,
    make_two_page_pdf,
)


def test_finds_drawing_and_image_as_two_regions(tmp_path):
    regions = candidate_regions(make_structured_pdf(tmp_path))
    assert len(regions) == 1 and len(regions[0]) == 2
    for box in regions[0]:
        assert 0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1


def test_full_page_scan_yields_no_regions(tmp_path):
    assert candidate_regions(make_scanned_pdf(tmp_path)) == [[]]


def test_nearby_shapes_merge(tmp_path):
    # two rectangles 8 points apart
    assert len(candidate_regions(make_adjacent_pdf(tmp_path))[0]) == 1


def test_render_and_crop_write_files(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    pages = render_pages(pdf, str(tmp_path))
    assert len(pages) == 1 and pages[0].endswith("-01.png")
    crop(pdf, 1, [0.1, 0.1, 0.5, 0.5], str(tmp_path / "c.png"))
    assert (tmp_path / "c.png").stat().st_size > 0


def test_multi_page_regions_and_render_names(tmp_path):
    pdf = make_two_page_pdf(tmp_path)
    regions = candidate_regions(pdf)
    assert [len(r) for r in regions] == [2, 2]
    pages = render_pages(pdf, str(tmp_path))
    assert [p.rsplit("-", 1)[1] for p in pages] == ["01.png", "02.png"]


def test_annotate_page_writes_file(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    png = render_pages(pdf, str(tmp_path))[0]
    out = tmp_path / "ann.png"
    annotate_page(png, candidate_regions(pdf)[0], str(out))
    assert out.stat().st_size > 0


def test_page_sized_background_does_not_swallow_figures(tmp_path):
    regions = candidate_regions(make_background_pdf(tmp_path))
    assert len(regions) == 1 and len(regions[0]) == 2


def test_annotate_page_keeps_resolution(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    png = render_pages(pdf, str(tmp_path), dpi=110)[0]
    out = str(tmp_path / "ann.png")
    annotate_page(png, candidate_regions(pdf)[0], out)
    before, after = fitz.Pixmap(png), fitz.Pixmap(out)
    assert (after.width, after.height) == (before.width, before.height)


def test_render_page_is_200_dpi(tmp_path):
    out = render_page(make_structured_pdf(tmp_path), 1, str(tmp_path / "p.png"))
    assert fitz.Pixmap(out).width == round(595 * 200 / 72)


def _close_up_inputs(tmp_path):
    pdf = make_structured_pdf(tmp_path)
    png = render_page(pdf, 1, str(tmp_path / "page.png"))
    box = [72 / 595.0, 200 / 842.0, 172 / 595.0, 280 / 842.0]
    return png, box, candidate_lines(png, box)


def test_close_up_long_side_is_1400(tmp_path):
    png, box, lines = _close_up_inputs(tmp_path)
    out = str(tmp_path / "close.png")
    close_up(png, box, lines, out)
    pix = fitz.Pixmap(out)
    assert max(pix.width, pix.height) == 1400


def _is_blue(px):
    return px[2] > 200 and px[0] < 80 and px[1] < 80


def _row_has_blue(pix, y, xs):
    return any(_is_blue(pix.pixel(x, y)) for x in xs)


def test_close_up_draws_each_line(tmp_path):
    png, box, lines = _close_up_inputs(tmp_path)
    assert lines["h"]
    y_frac = lines["h"][0]
    wx0, wy0, wx1, wy1 = lines["window"]

    with_line = str(tmp_path / "with.png")
    close_up(png, box, {"window": lines["window"], "h": [y_frac], "v": []}, with_line)
    pix = fitz.Pixmap(with_line)
    y = int(round((y_frac - wy0) / (wy1 - wy0) * pix.height))
    rows = [y - 1, y, y + 1]
    assert any(_row_has_blue(pix, r, range(0, 6)) for r in rows)
    assert any(_row_has_blue(pix, r, range(pix.width - 6, pix.width)) for r in rows)

    without = str(tmp_path / "without.png")
    close_up(png, box, {"window": lines["window"], "h": [], "v": []}, without)
    pix = fitz.Pixmap(without)
    assert not any(_is_blue(pix.pixel(x, y)) for x in range(pix.width))


def _assert_layout_ok(items, out_w, out_h, lines_by_kind):
    canvas = fitz.Rect(0, 0, out_w, out_h)
    for i, a in enumerate(items):
        assert a["rect"] in canvas, a
        for b in items[i + 1:]:
            assert not a["rect"].intersects(b["rect"]), (a["text"], b["text"])
        (sx, sy), (ex, ey) = a["leader"]
        grown = fitz.Rect(a["rect"].x0 - 1, a["rect"].y0 - 1, a["rect"].x1 + 1, a["rect"].y1 + 1)
        assert grown.contains(fitz.Point(sx, sy))
        want = lines_by_kind[a["kind"]][int(a["text"][1:]) - 1]
        assert abs((ey if a["kind"] == "h" else ex) - want) < 0.5


def test_label_layout_crowded_lines_stay_attached_and_inside():
    box = (600, 600, 1000, 900)
    hs = [100 + 20 * i for i in range(6)]
    vs = [100 + 20 * i for i in range(6)]
    items = label_layout(box, hs, vs, 1234, 1400)
    assert [i["text"] for i in items] == ["H%d" % k for k in range(1, 7)] + ["V%d" % k for k in range(1, 7)]
    _assert_layout_ok(items, 1234, 1400, {"h": hs, "v": vs})
    for item in items:
        assert not item["rect"].intersects(fitz.Rect(*box))
        (sx, sy), (ex, ey) = item["leader"]
        assert ((sx - ex) ** 2 + (sy - ey) ** 2) ** 0.5 < 150


def test_label_layout_moves_to_the_far_side_when_box_is_near_the_edge():
    box = (10, 10, 600, 400)
    items = label_layout(box, [200, 300], [300, 500], 1234, 1400)
    _assert_layout_ok(items, 1234, 1400, {"h": [200, 300], "v": [300, 500]})
    for item in items:
        assert not item["rect"].intersects(fitz.Rect(*box))


def test_label_layout_lines_at_the_canvas_edge_stay_inside():
    hs = [1395, 1398]
    vs = [1, 3]
    items = label_layout((300, 300, 900, 900), hs, vs, 1234, 1400)
    _assert_layout_ok(items, 1234, 1400, {"h": hs, "v": vs})


def test_close_up_draws_vertical_lines_in_green(tmp_path):
    png, box, lines = _close_up_inputs(tmp_path)
    assert lines["v"]
    out = str(tmp_path / "v.png")
    close_up(png, box, {"window": lines["window"], "h": [], "v": [lines["v"][0]]}, out)
    pix = fitz.Pixmap(out)
    wx0, _, wx1, _ = lines["window"]
    x = int(round((lines["v"][0] - wx0) / (wx1 - wx0) * pix.width))
    y = pix.height - 5

    def green(p):
        return p[1] > 120 and p[0] < 80 and p[2] < 80

    assert any(green(pix.pixel(c, y)) for c in (x - 1, x, x + 1))
    assert not any(green(pix.pixel(c, 5)) for c in range(pix.width) if abs(c - x) > 40)
