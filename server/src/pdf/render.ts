import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import * as mupdf from "mupdf";
import type { Box } from "../types.js";

/** The file cannot be used as a PDF: MuPDF cannot open it, it needs a password, or it has no pages. */
export class UnreadablePdf extends Error {
  constructor(pdfPath: string, reason: string) {
    super(`${basename(pdfPath)} cannot be read as a PDF: ${reason}`);
    this.name = "UnreadablePdf";
  }
}

export function openPdf(pdfPath: string): mupdf.Document {
  let doc: mupdf.Document;
  try {
    doc = mupdf.Document.openDocument(readFileSync(pdfPath), "application/pdf");
  } catch (error) {
    throw new UnreadablePdf(pdfPath, error instanceof Error ? error.message : String(error));
  }
  if (doc.needsPassword()) throw new UnreadablePdf(pdfPath, "it needs a password");
  if (doc.countPages() === 0) throw new UnreadablePdf(pdfPath, "it has no pages");
  return doc;
}

function loadPage(doc: mupdf.Document, pdfPath: string, page: number): mupdf.Page {
  if (!Number.isInteger(page) || page < 1 || page > doc.countPages()) {
    throw new RangeError(`${basename(pdfPath)} has no page ${page}`);
  }
  return doc.loadPage(page - 1);
}

function scale(dpi: number): mupdf.Matrix {
  return mupdf.Matrix.scale(dpi / 72, dpi / 72);
}

function renderToFile(page: mupdf.Page, dpi: number, outPath: string): void {
  const pixmap = page.toPixmap(scale(dpi), mupdf.ColorSpace.DeviceRGB, false, true);
  writeFileSync(outPath, pixmap.asPNG());
}

/** Render every page to <outDir>/<stem>-<page, two digits>.png and return the paths. */
export async function renderPages(pdfPath: string, outDir: string, dpi = 110): Promise<string[]> {
  const doc = openPdf(pdfPath);
  const stem = basename(pdfPath, extname(pdfPath));
  mkdirSync(outDir, { recursive: true });
  const paths: string[] = [];
  for (let i = 1; i <= doc.countPages(); i++) {
    const path = join(outDir, `${stem}-${String(i).padStart(2, "0")}.png`);
    renderToFile(doc.loadPage(i - 1), dpi, path);
    paths.push(path);
  }
  return paths;
}

/** Render one 1-based page to `outPath` (200 dpi matches `cropFigure`) and return the path. */
export async function renderPage(pdfPath: string, page: number, outPath: string, dpi = 200): Promise<string> {
  const doc = openPdf(pdfPath);
  renderToFile(loadPage(doc, pdfPath, page), dpi, outPath);
  return outPath;
}

/** Render the box of the 1-based page to a PNG. */
export async function cropFigure(pdfPath: string, page: number, box: Box, outPath: string, dpi = 200): Promise<string> {
  const doc = openPdf(pdfPath);
  const p = loadPage(doc, pdfPath, page);
  const [bx0, by0, bx1, by1] = p.getBounds();
  const w = bx1 - bx0;
  const h = by1 - by0;
  const matrix = scale(dpi);
  const clip = mupdf.Rect.transform(
    [bx0 + box[0] * w, by0 + box[1] * h, bx0 + box[2] * w, by0 + box[3] * h],
    matrix,
  );
  const bbox: mupdf.Rect = [Math.floor(clip[0]), Math.floor(clip[1]), Math.ceil(clip[2]), Math.ceil(clip[3])];
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false);
  pixmap.clear(255);
  const device = new mupdf.DrawDevice(matrix, pixmap);
  p.run(device, mupdf.Matrix.identity);
  device.close();
  writeFileSync(outPath, pixmap.asPNG());
  return outPath;
}
