import pytest

from spike.ingest.gaps import candidate_lines, edge_moves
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


# edge_moves on a 400x400 page, padding 60 px. Along the moving axis: a figure at
# 100-219 and a text line at 250-261; the box runs 90-255, so its far edge cuts the line.
_S = 400
_CUT_RECTS = [(100, 100, 300, 220), (100, 250, 300, 262)]
_CUT_BOX = (90, 90, 310, 255)


def _orient(rect, how):
    """Turn an (x0, y0, x1, y1) pixel rectangle of the 'bottom' layout to put it on another side."""
    x0, y0, x1, y1 = rect
    if how in ("right", "left"):
        x0, y0, x1, y1 = y0, x0, y1, x1
    if how == "top":
        y0, y1 = _S - y1, _S - y0
    if how == "left":
        x0, x1 = _S - x1, _S - x0
    return (x0, y0, x1, y1)


_OPPOSITE = {"bottom": "top", "top": "bottom", "right": "left", "left": "right"}


@pytest.mark.parametrize("side", ["bottom", "top", "right", "left"])
def test_an_edge_cutting_a_text_line(tmp_path, side):
    png = make_ink_png(tmp_path, [_orient(r, side) for r in _CUT_RECTS], size=(_S, _S))
    moves = edge_moves(png, [v / float(_S) for v in _orient(_CUT_BOX, side)])

    def at(px):  # a pixel position along the moving axis, turned like the page
        return (px if side in ("bottom", "right") else _S - px) / float(_S)

    far, near = side, _OPPOSITE[side]
    assert moves["cuts"][far] is True and moves["cuts"][near] is False
    # tighten: into the gap 220-249 (30 px), 12 px from its side toward the box centre
    assert moves["tighten"][far] == at(220 + 12)
    # extend: past the line, into the blank 262-314, 12 px from its near side
    assert moves["extend"][far] == at(262 + 12)
    # the clean edge can drop the figure (keeping the line) but has nothing beyond it
    assert moves["tighten"][near] == at(250 - 12)
    assert moves["extend"][near] is None


def test_a_clean_edge_can_take_in_a_label_beyond_it(tmp_path):
    # label rows 60-75, gap 76-99, figure rows 100-219; box rows 80-240 (window 20-300)
    png = make_ink_png(tmp_path, [(150, 60, 250, 76), (100, 100, 300, 220)], size=(_S, _S))
    moves = edge_moves(png, [0.225, 0.2, 0.775, 0.6])
    assert moves["cuts"] == {"top": False, "bottom": False, "left": False, "right": False}
    assert moves["extend"]["top"] == 48 / 400.0   # blank 20-59 above the label, 12 px above it
    # one run of content inside: dropping it from either side would empty the box
    assert moves["tighten"]["top"] is None and moves["tighten"]["bottom"] is None
    assert moves["extend"]["bottom"] is None       # blank to the window edge


def test_solid_ink_cuts_everywhere_and_cannot_move(tmp_path):
    png = make_ink_png(tmp_path, [(0, 0, 200, 200)])
    moves = edge_moves(png, [0.3, 0.3, 0.7, 0.7])
    assert all(moves["cuts"].values())
    assert all(v is None for v in list(moves["tighten"].values()) + list(moves["extend"].values()))


def test_edge_moves_window_is_clipped_and_content_past_it_is_ignored(tmp_path):
    # figure at 10-59 near the page corner; a text line at rows 150-159, outside the window
    png = make_ink_png(tmp_path, [(10, 10, 60, 60), (10, 150, 60, 160)])
    moves = edge_moves(png, [0.02, 0.02, 0.35, 0.35])
    assert moves["window"][:2] == [0.0, 0.0]
    assert moves["cuts"]["top"] is False and moves["extend"]["top"] is None
    assert moves["cuts"]["bottom"] is False and moves["extend"]["bottom"] is None


def test_a_faint_grey_text_line_is_ink(tmp_path):
    # the cut layout, with the text line in anti-aliased grey (230) instead of black
    png = make_ink_png(tmp_path, [_CUT_RECTS[0], _CUT_RECTS[1] + (230,)], size=(_S, _S))
    moves = edge_moves(png, [v / float(_S) for v in _CUT_BOX])
    assert moves["cuts"]["bottom"] is True
    assert moves["tighten"]["bottom"] == (220 + 12) / float(_S)   # in the gap above the line


def test_a_very_light_smudge_is_not_ink(tmp_path):
    png = make_ink_png(tmp_path, [_CUT_RECTS[0], _CUT_RECTS[1] + (250,)], size=(_S, _S))
    moves = edge_moves(png, [v / float(_S) for v in _CUT_BOX])
    assert moves["cuts"]["bottom"] is False and moves["tighten"]["bottom"] is None
