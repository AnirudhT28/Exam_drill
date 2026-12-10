from spike.ingest.gaps import candidate_lines
from spike.tests.fixtures import make_ink_png

_FIG_AND_TEXT = [(40, 40, 160, 100), (40, 110, 160, 120)]


def test_gap_between_figure_and_next_line_is_a_line(tmp_path):
    # figure rows 40-99, text line rows 110-119, both columns 40-159
    png = make_ink_png(tmp_path, _FIG_AND_TEXT)
    lines = candidate_lines(png, [0.20, 0.20, 0.80, 0.56])   # bottom edge cuts the text line
    px = [round(y * 200) for y in lines["h"]]
    assert 105 in px            # band rows 100-109 is under 2 * inset (24), so its middle
    assert all(not (110 <= y < 120) for y in px)


def test_label_left_of_figure_has_a_line_outside_it(tmp_path):
    # label columns 30-37, figure columns 50-159; box left edge at column 44 excludes the label
    png = make_ink_png(tmp_path, [(30, 60, 38, 80), (50, 40, 160, 100)])
    lines = candidate_lines(png, [0.22, 0.18, 0.82, 0.52])
    px = [round(x * 200) for x in lines["v"]]
    assert any(x < 30 for x in px)          # a line left of the label, so the label can be included
    assert any(38 <= x < 50 for x in px)    # and one between label and figure


def test_solid_ink_gives_no_lines(tmp_path):
    png = make_ink_png(tmp_path, [(0, 0, 200, 200)])
    lines = candidate_lines(png, [0.3, 0.3, 0.7, 0.7])
    assert lines["h"] == [] and lines["v"] == []


def test_window_is_clipped_to_the_page(tmp_path):
    png = make_ink_png(tmp_path, [(10, 10, 60, 60)])
    assert candidate_lines(png, [0.02, 0.02, 0.35, 0.35])["window"][:2] == [0.0, 0.0]


_WIDE = [(100, 40, 700, 100), (100, 110, 700, 120)]   # figure and text line, 600 px wide
_WIDE_BOX = [0.125, 0.20, 0.875, 0.56]                # box x-range is 600 px: allowance 1 px


def _gap_lines(lines):
    return [y * 200 for y in lines["h"] if 100 <= y * 200 < 110]


def test_one_stray_pixel_does_not_break_a_gap(tmp_path):
    png = make_ink_png(tmp_path, _WIDE + [(400, 105, 401, 106)], size=(800, 200))
    assert _gap_lines(candidate_lines(png, _WIDE_BOX)) == [105]   # middle of rows 100-109


def test_a_three_pixel_mark_splits_a_gap(tmp_path):
    png = make_ink_png(tmp_path, _WIDE + [(400, 105, 403, 106)], size=(800, 200))
    assert len(_gap_lines(candidate_lines(png, _WIDE_BOX))) == 2


def test_at_most_twelve_lines_per_axis(tmp_path):
    # twenty 2-px text rules 6 px apart above and below a figure, on a 400x400 page
    rules = [(100, 146 - 6 * k, 300, 148 - 6 * k) for k in range(1, 21)]
    rules += [(100, 252 + 6 * k, 300, 254 + 6 * k) for k in range(20)]
    png = make_ink_png(tmp_path, [(100, 150, 300, 250)] + rules, size=(400, 400))
    lines = candidate_lines(png, [0.25, 0.375, 0.75, 0.625], pad=0.45)
    assert len(lines["h"]) == 12
