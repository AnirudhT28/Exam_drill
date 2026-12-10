import * as mupdf from "mupdf";
import type { Box } from "../types.js";
import { openPdf } from "./render.js";

/** PDF points. */
export const MERGE_GAP = 12;
export const MIN_SIZE = 40;
export const MAX_PAGE_FRACTION = 0.8;
export const PAD = 6;

// A straight stroked line has bounds of about GEOMETRY's width on one side; PyMuPDF reports zero, so such lines are dropped.
const DEGENERATE = 0.001;

type Rect = [number, number, number, number];

const width = (r: Rect) => r[2] - r[0];
const height = (r: Rect) => r[3] - r[1];

/** True when the rectangles share some area; touching edges do not count. */
function intersects(a: Rect, b: Rect): boolean {
  return Math.max(a[0], b[0]) < Math.min(a[2], b[2]) && Math.max(a[1], b[1]) < Math.min(a[3], b[3]);
}

function union(a: Rect, b: Rect): Rect {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Union rects that are closer than `gap` points, until stable. */
function merge(input: Rect[], gap: number): Rect[] {
  const half = gap / 2;
  const grow = (r: Rect): Rect => [r[0] - half, r[1] - half, r[2] + half, r[3] + half];
  let rects = input;
  let merged = true;
  while (merged) {
    merged = false;
    const out: Rect[] = [];
    for (const r of rects) {
      const i = out.findIndex((o) => intersects(grow(r), grow(o)));
      if (i >= 0) {
        out[i] = union(out[i]!, r);
        merged = true;
      } else {
        out.push([...r]);
      }
    }
    rects = out;
  }
  return rects;
}

// Path.getBounds needs a StrokeState. Width 0 is drawn as a one-point hairline and would widen the bounds by half a
// point each side, so use a negligible width to get the path's own geometric bounds (what PyMuPDF reports).
const GEOMETRY = new mupdf.StrokeState({ lineCap: "Butt", lineJoin: "Miter", lineWidth: 0.0001, miterLimit: 10 });

function imageBounds(ctm: mupdf.Matrix): Rect {
  return mupdf.Rect.transform([0, 0, 1, 1], ctm) as Rect;
}

const SCRATCH_SIDE = 1000;
// A page's own matrix flips y about its height; undoing it lets a glyph be run under the matrix it has on the real page.
const SCRATCH_FLIP: mupdf.Matrix = [1, 0, 0, -1, 0, SCRATCH_SIDE];

/**
 * MuPDF hands a Device Type3 text as text, without its glyph shapes, but PyMuPDF reports each glyph's paths as
 * drawings. To match it, each Type3 glyph's procedure is run as a scratch page under the glyph's own matrix.
 */
class Type3Glyphs {
  private readonly pages = new Map<string, mupdf.PDFPage | null>();

  constructor(private readonly doc: mupdf.PDFDocument) {}

  run(text: mupdf.Text, ctm: mupdf.Matrix, device: mupdf.Device): void {
    text.walk({
      showGlyph: (font, trm, code) => {
        const found = /^Type3 \((\d+) 0 R\)$/.exec(font.getName());
        if (!found) return;
        const glyph = this.glyphPage(Number(found[1]), code);
        if (!glyph) return;
        const toPage = mupdf.Matrix.concat(mupdf.Matrix.concat(glyph.fontMatrix, trm), ctm);
        glyph.page.run(device, mupdf.Matrix.concat(SCRATCH_FLIP, toPage));
      },
    });
  }

  private glyphPage(fontNumber: number, code: number): { page: mupdf.PDFPage; fontMatrix: mupdf.Matrix } | null {
    const font = this.doc.newIndirect(fontNumber).resolve();
    const key = `${fontNumber}/${code}`;
    let page = this.pages.get(key);
    if (page === undefined) {
      page = this.loadGlyph(font, code);
      this.pages.set(key, page);
    }
    if (!page) return null;
    const m = font.get("FontMatrix");
    const fontMatrix: mupdf.Matrix = m.isArray()
      ? [0, 1, 2, 3, 4, 5].map((i) => m.get(i).asNumber()) as mupdf.Matrix
      : [0.001, 0, 0, 0.001, 0, 0];
    return { page, fontMatrix };
  }

  private loadGlyph(font: mupdf.PDFObject, code: number): mupdf.PDFPage | null {
    const encoding = font.get("Encoding");
    const differences = encoding.isDictionary() ? encoding.get("Differences") : null;
    // Type3 fonts without an Encoding Differences array are skipped.
    if (!differences?.isArray()) return null;
    let at = 0;
    let name: string | null = null;
    differences.forEach((entry) => {
      if (entry.isNumber()) at = entry.asNumber();
      else {
        if (at === code) name = entry.asName();
        at++;
      }
    });
    if (name === null) return null;
    const proc = font.get("CharProcs").get(name);
    if (!proc.isStream()) return null;
    const resources = font.get("Resources");
    const obj = this.doc.addPage(
      [0, 0, SCRATCH_SIDE, SCRATCH_SIDE],
      0,
      resources.isDictionary() ? resources : this.doc.newDictionary(),
      proc.readStream(),
    );
    this.doc.insertPage(-1, obj);
    return this.doc.loadPage(this.doc.countPages() - 1);
  }
}

/** The bounds of every filled path, stroked path and image the page draws, in points from the top left. */
function drawnRects(page: mupdf.Page, type3: Type3Glyphs | null): Rect[] {
  const rects: Rect[] = [];
  const device: mupdf.Device = new mupdf.Device({
    fillPath: (path, _evenOdd, ctm) => void rects.push(path.getBounds(GEOMETRY, ctm) as Rect),
    strokePath: (path, _stroke, ctm) => void rects.push(path.getBounds(GEOMETRY, ctm) as Rect),
    fillImage: (_image, ctm) => void rects.push(imageBounds(ctm)),
    fillImageMask: (_image, ctm) => void rects.push(imageBounds(ctm)),
    fillText: (text, ctm) => type3?.run(text, ctm, device),
  });
  page.run(device, mupdf.Matrix.identity);
  return rects;
}

function pageRegions(page: mupdf.Page, type3: Type3Glyphs | null): Box[] {
  const bounds = page.getBounds() as Rect;
  const [bx0, by0] = bounds;
  const bw = width(bounds);
  const bh = height(bounds);
  const pageArea = bw * bh;
  // Drop degenerate boxes and page-sized backgrounds before merging, so they cannot swallow the real figures.
  const rects = drawnRects(page, type3).filter(
    (r) => width(r) > DEGENERATE && height(r) > DEGENERATE && width(r) * height(r) <= MAX_PAGE_FRACTION * pageArea,
  );
  const boxes: Box[] = [];
  for (const r of merge(rects, MERGE_GAP)) {
    if (width(r) < MIN_SIZE || height(r) < MIN_SIZE) continue;
    if (width(r) * height(r) > MAX_PAGE_FRACTION * pageArea) continue;
    const x0 = Math.max(r[0] - PAD, bounds[0]);
    const y0 = Math.max(r[1] - PAD, bounds[1]);
    const x1 = Math.min(r[2] + PAD, bounds[2]);
    const y1 = Math.min(r[3] + PAD, bounds[3]);
    boxes.push([(x0 - bx0) / bw, (y0 - by0) / bh, (x1 - bx0) / bw, (y1 - by0) / bh]);
  }
  return boxes;
}

/** One list of boxes (page fractions) per page, from the drawn paths and images. */
export function candidateRegions(pdfPath: string): Box[][] {
  const doc = openPdf(pdfPath);
  const count = doc.countPages(); // before any scratch glyph pages are added
  const pdf = doc.asPDF();
  const type3 = pdf ? new Type3Glyphs(pdf) : null;
  const regions: Box[][] = [];
  for (let i = 0; i < count; i++) regions.push(pageRegions(doc.loadPage(i), type3));
  return regions;
}
