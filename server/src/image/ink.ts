import sharp from "sharp";
import type { Box } from "../types.js";

export type Side = "top" | "bottom" | "left" | "right";
export type EdgeMoves = {
  /** Whether the edge passes through ink. */
  cuts: Record<Side, boolean>;
  /** Where the edge would go to drop the outermost content on its side, as a page fraction; null when not possible. */
  tighten: Record<Side, number | null>;
  /** Where the edge would go to take in the next content beyond it whole, as a page fraction; null when not possible. */
  extend: Record<Side, number | null>;
  /** The box grown by the padding, clipped to the page. */
  window: Box;
};
export type EdgeOptions = { pad?: number; minBand?: number; inset?: number; inkBelow?: number; speckle?: number };

type Interval = [number, number];
type Move = [cuts: boolean, tighten: number | null, extend: number | null];

/** Round to the nearest integer, halves to the even one, as Python's round does; the spike's pixel positions depend on it. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Maximal runs [a, b) of true in blank, whose first entry is at index lo. */
function blankRuns(blank: boolean[], lo: number, hi: number): Interval[] {
  const runs: Interval[] = [];
  let start: number | null = null;
  for (let i = lo; i < hi; i++) {
    if (blank[i - lo]) {
      if (start === null) start = i;
    } else if (start !== null) {
      runs.push([start, i]);
      start = null;
    }
  }
  if (start !== null) runs.push([start, hi]);
  return runs;
}

/** Where an edge goes inside `band` [a, b), whose side toward the box is a. */
function inBand([a, b]: Interval, inset: number): number {
  return b - a < 2 * inset ? (a + b) / 2 : a + inset;
}

/**
 * Moves for an edge at `edge` whose opposite edge is at `opposite`, with `edge` > `opposite` (a bottom or
 * right edge). Bands and content runs are half-open pixel intervals, sorted, alternating across the window.
 */
function farEdgeMoves(bands: Interval[], runs: Interval[], edge: number, opposite: number, inset: number): Move {
  const clean = bands.filter((band) => band[0] <= edge && edge <= band[1]);
  let drop: Interval | undefined;
  let take: Interval | undefined;
  if (clean.length > 0) {
    // The content just inside the edge's band, and the content just beyond it.
    drop = runs.find((r) => r[1] === clean[0]![0]);
    take = runs.find((r) => r[0] === clean[0]![1]);
  } else {
    // The edge passes through this content run.
    drop = take = runs.find((r) => r[0] <= edge && edge <= r[1]);
    if (!drop) throw new RangeError("the edge lies outside the window");
  }
  let tighten: number | null = null;
  let extend: number | null = null;
  if (drop) {
    const before = bands.find((band) => band[1] === drop![0]);
    if (before && opposite < before[0] && before[1] < edge) {
      const spot = inBand(before, inset);
      tighten = spot > opposite ? spot : null;
    }
  }
  if (take) {
    const after = bands.find((band) => band[0] === take![1]);
    if (after) extend = inBand(after, inset);
  }
  return [clean.length === 0, tighten, extend];
}

function mirror(intervals: Interval[]): Interval[] {
  return intervals.map(([a, b]): Interval => [-b, -a]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}

/** Moves of the low and high edge along one axis, in pixels. */
function axisMoves(blank: boolean[], lo: number, hi: number, lowEdge: number, highEdge: number, minBand: number, inset: number) {
  const bands = blankRuns(blank, lo, hi).filter((r) => r[1] - r[0] >= minBand);
  const runs: Interval[] = [];
  let start = lo;
  for (const [a, b] of bands) {
    if (a > start) runs.push([start, a]);
    start = b;
  }
  if (start < hi) runs.push([start, hi]);
  const high = farEdgeMoves(bands, runs, highEdge, lowEdge, inset);
  const [cuts, tighten, extend] = farEdgeMoves(mirror(bands), mirror(runs), -lowEdge, -highEdge, inset);
  const low: Move = [cuts, tighten === null ? null : -tighten, extend === null ? null : -extend];
  return { low, high };
}

/**
 * For each edge of `box`: whether it passes through ink, and where it would go to drop the outermost
 * content on that side (tighten) or take in the next content beyond it whole (extend). Positions are page
 * fractions. Rows are judged blank over the box's columns, columns over the box's rows, and a band is a
 * blank run of at least `minBand` pixels inside the window (the box grown by `pad`, clipped to the page).
 */
export async function edgeMoves(pagePng: string, box: Box, opts: EdgeOptions = {}): Promise<EdgeMoves> {
  const { pad = 0.15, minBand = 3, inset = 12, inkBelow = 245, speckle = 0.002 } = opts;
  const { data, info } = await sharp(pagePng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;

  const bx0 = roundHalfEven(box[0] * w);
  const by0 = roundHalfEven(box[1] * h);
  const bx1 = roundHalfEven(box[2] * w);
  const by1 = roundHalfEven(box[3] * h);
  const padX = roundHalfEven(pad * w);
  const padY = roundHalfEven(pad * h);
  const wx0 = Math.max(0, bx0 - padX);
  const wy0 = Math.max(0, by0 - padY);
  const wx1 = Math.min(w, bx1 + padX);
  const wy1 = Math.min(h, by1 + padY);

  // Ink is a pixel darker than inkBelow in any colour channel.
  const isInk = (x: number, y: number) => {
    const base = (y * w + x) * channels;
    for (let c = 0; c < channels; c++) if (data[base + c]! < inkBelow) return true;
    return false;
  };
  let rowsBlank = new Array<boolean>(wy1 - wy0).fill(false);
  let colsBlank = new Array<boolean>(wx1 - wx0).fill(false);
  if (bx1 > bx0 && by1 > by0) {
    const limitX = speckle * (bx1 - bx0);
    rowsBlank = [];
    for (let y = wy0; y < wy1; y++) {
      let count = 0;
      for (let x = bx0; x < bx1; x++) if (isInk(x, y)) count++;
      rowsBlank.push(count <= limitX);
    }
    const colInk = new Array<number>(wx1 - wx0).fill(0);
    for (let y = by0; y < by1; y++) {
      for (let x = wx0; x < wx1; x++) if (isInk(x, y)) colInk[x - wx0]!++;
    }
    const limitY = speckle * (by1 - by0);
    colsBlank = colInk.map((c) => c <= limitY);
  }

  const rows = axisMoves(rowsBlank, wy0, wy1, by0, by1, minBand, inset);
  const cols = axisMoves(colsBlank, wx0, wx1, bx0, bx1, minBand, inset);
  const perEdge: Array<[Side, Move, number]> = [
    ["top", rows.low, h],
    ["bottom", rows.high, h],
    ["left", cols.low, w],
    ["right", cols.high, w],
  ];
  const out: EdgeMoves = {
    cuts: { top: false, bottom: false, left: false, right: false },
    tighten: { top: null, bottom: null, left: null, right: null },
    extend: { top: null, bottom: null, left: null, right: null },
    window: [wx0 / w, wy0 / h, wx1 / w, wy1 / h],
  };
  for (const [side, [cuts, tighten, extend], size] of perEdge) {
    out.cuts[side] = cuts;
    out.tighten[side] = tighten === null ? null : (tighten + 0) / size; // + 0 turns -0 into 0
    out.extend[side] = extend === null ? null : (extend + 0) / size;
  }
  return out;
}
