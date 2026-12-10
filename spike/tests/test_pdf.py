import fitz

from spike.ingest.pdf import annotate_page, candidate_regions, crop, render_page, render_pages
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
