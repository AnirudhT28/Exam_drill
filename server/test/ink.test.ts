import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import sharp from "sharp";
import { makePng, tmpDir } from "./fixtures.js";
import { edgeMoves, roundHalfEven, type Side } from "../src/image/ink.js";
import { renderPage } from "../src/pdf/render.js";
import type { Box } from "../src/types.js";

async function write(width: number, height: number, ink: Array<[number, number, number, number, number?]>): Promise<string> {
  const path = join(tmpDir(), "page.png");
  writeFileSync(path, await makePng(width, height, ink));
  return path;
}

// A 400x400 page, padding 60 px. Along the moving axis: a figure at 100-219 and a text line at 250-261;
// the box runs 90-254, so its far edge cuts the line.
const S = 400;
type Rect = [number, number, number, number];
const CUT_RECTS: Rect[] = [[100, 100, 300, 220], [100, 250, 300, 262]];
const CUT_BOX: Rect = [90, 90, 310, 255];
const OPPOSITE: Record<Side, Side> = { bottom: "top", top: "bottom", right: "left", left: "right" };

/** Turn a rectangle of the "bottom" layout to put it on another side. */
function orient([x0, y0, x1, y1]: Rect, how: Side): Rect {
  if (how === "right" || how === "left") [x0, y0, x1, y1] = [y0, x0, y1, x1];
  if (how === "top") [y0, y1] = [S - y1, S - y0];
  if (how === "left") [x0, x1] = [S - x1, S - x0];
  return [x0, y0, x1, y1];
}

test.each<Side>(["bottom", "top", "right", "left"])("an edge cutting a text line: %s", async (side) => {
  const png = await write(S, S, CUT_RECTS.map((r) => orient(r, side)));
  const box = orient(CUT_BOX, side).map((v) => v / S) as Box;
  const moves = await edgeMoves(png, box);
  const at = (px: number) => (side === "bottom" || side === "right" ? px : S - px) / S;
  const far = side;
  const near = OPPOSITE[side];
  expect(moves.cuts[far]).toBe(true);
  expect(moves.cuts[near]).toBe(false);
  // tighten: into the gap 220-249 (30 px), 12 px from its side toward the box centre
  expect(moves.tighten[far]).toBe(at(220 + 12));
  // extend: past the line, into the blank 262-314, 12 px from its near side
  expect(moves.extend[far]).toBe(at(262 + 12));
  // the clean edge can drop the figure (keeping the line) but has nothing beyond it
  expect(moves.tighten[near]).toBe(at(250 - 12));
  expect(moves.extend[near]).toBeNull();
});

test("a faint grey text line is ink", async () => {
  const png = await write(S, S, [CUT_RECTS[0]!, [...CUT_RECTS[1]!, 230]]);
  const moves = await edgeMoves(png, CUT_BOX.map((v) => v / S) as Box);
  expect(moves.cuts.bottom).toBe(true);
  expect(moves.tighten.bottom).toBe((220 + 12) / S); // in the gap above the line
});

test("a very light smudge is not ink", async () => {
  const png = await write(S, S, [CUT_RECTS[0]!, [...CUT_RECTS[1]!, 250]]);
  const moves = await edgeMoves(png, CUT_BOX.map((v) => v / S) as Box);
  expect(moves.cuts.bottom).toBe(false);
  expect(moves.tighten.bottom).toBeNull();
});

test("ink in any colour channel counts", async () => {
  // a pure red line: its luma is dark too, so use light yellow (blue channel 200) whose grey level is above 245
  const pixels = Buffer.alloc(S * S * 3, 255);
  for (let y = 250; y < 262; y++) for (let x = 100; x < 300; x++) pixels[(y * S + x) * 3 + 2] = 200;
  for (let y = 100; y < 220; y++) for (let x = 100; x < 300; x++) pixels.fill(0, (y * S + x) * 3, (y * S + x) * 3 + 3);
  const path = join(tmpDir(), "colour.png");
  await sharp(pixels, { raw: { width: S, height: S, channels: 3 } }).png().toFile(path);
  const moves = await edgeMoves(path, CUT_BOX.map((v) => v / S) as Box);
  expect(moves.cuts.bottom).toBe(true);
});

test("a clean edge can take in a label beyond it", async () => {
  // label rows 60-75, gap 76-99, figure rows 100-219; box rows 80-240 (window 20-300)
  const png = await write(S, S, [[150, 60, 250, 76], [100, 100, 300, 220]]);
  const moves = await edgeMoves(png, [0.225, 0.2, 0.775, 0.6]);
  expect(moves.cuts).toEqual({ top: false, bottom: false, left: false, right: false });
  expect(moves.extend.top).toBe(48 / 400); // blank 20-59 above the label, 12 px above it
  // one run of content inside: dropping it from either side would empty the box
  expect(moves.tighten.top).toBeNull();
  expect(moves.tighten.bottom).toBeNull();
  expect(moves.extend.bottom).toBeNull(); // blank to the window edge
});

test("solid ink cuts everywhere and cannot move", async () => {
  const png = await write(200, 200, [[0, 0, 200, 200]]);
  const moves = await edgeMoves(png, [0.3, 0.3, 0.7, 0.7]);
  expect(Object.values(moves.cuts).every(Boolean)).toBe(true);
  expect([...Object.values(moves.tighten), ...Object.values(moves.extend)].every((v) => v === null)).toBe(true);
});

test("the window is clipped and content past it is ignored", async () => {
  // figure at 10-59 near the page corner; a text line at rows 150-159, outside the window
  const png = await write(200, 200, [[10, 10, 60, 60], [10, 150, 60, 160]]);
  const moves = await edgeMoves(png, [0.02, 0.02, 0.35, 0.35]);
  expect(moves.window.slice(0, 2)).toEqual([0, 0]);
  expect(moves.cuts.top).toBe(false);
  expect(moves.extend.top).toBeNull();
  expect(moves.cuts.bottom).toBe(false);
  expect(moves.extend.bottom).toBeNull();
});

test("rounding halves go to the even integer, as in Python", () => {
  expect([0.5, 1.5, 2.5, 3.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, 4, 2, 3]);
});

// Values from the Python spike's edge_moves on page 2 of the same paper rendered at 200 dpi.
const PAPER = "papers/phys212/HE2-14SP.pdf";
test.skipIf(!existsSync(PAPER))("matches the spike's measurements on a real page", async () => {
  const png = join(tmpDir(), "page2.png");
  await renderPage(PAPER, 2, png, 200);
  const moves = await edgeMoves(png, [0.687, 0.059, 0.952, 0.19]);
  expect(moves.cuts).toEqual({ top: false, bottom: false, left: false, right: false });
  const near = (actual: number | null, expected: number | null) =>
    expected === null ? expect(actual).toBeNull() : expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(0.002);
  const expected = {
    tighten: { top: null, bottom: null, left: 0.7158823529411765, right: 0.7158823529411765 },
    extend: { top: null, bottom: null, left: null, right: null },
    window: [0.5370588235294118, 0.0, 1.0, 0.34],
  };
  for (const side of ["top", "bottom", "left", "right"] as const) {
    near(moves.tighten[side], expected.tighten[side]);
    near(moves.extend[side], expected.extend[side]);
  }
  moves.window.forEach((v, i) => near(v, expected.window[i]!));
});
