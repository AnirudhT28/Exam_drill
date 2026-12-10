import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import sharp from "sharp";
import { makePdf, tmpDir } from "./fixtures.js";
import { UnreadablePdf, cropFigure, renderPage, renderPages } from "../src/pdf/render.js";
import { candidateRegions } from "../src/pdf/regions.js";

// Page geometry in these fixtures is US Letter, 612 x 792 points; content streams use a bottom-left origin.
const RECT = "0 0 0 RG 1 w 72 512 100 80 re S"; // a 100 x 80 outline, 200 pt from the top
const IMAGE = "q 120 0 0 120 300 472 cm BI /W 1 /H 1 /CS /G /BPC 8 ID A EI Q"; // a 120 x 120 image beside it
const STRUCTURED = `${RECT}\n${IMAGE}`;

function write(bytes: Uint8Array, name = "doc.pdf"): string {
  const path = join(tmpDir(), name);
  writeFileSync(path, bytes);
  return path;
}

function writeText(name: string, text: string): string {
  const path = join(tmpDir(), name);
  writeFileSync(path, text);
  return path;
}

test("finds the drawing and the image as two regions", () => {
  const regions = candidateRegions(write(makePdf([STRUCTURED])));
  expect(regions).toHaveLength(1);
  expect(regions[0]).toHaveLength(2);
  for (const box of regions[0]!) {
    expect(box[0]).toBeGreaterThanOrEqual(0);
    expect(box[0]).toBeLessThan(box[2]);
    expect(box[2]).toBeLessThanOrEqual(1);
    expect(box[1]).toBeGreaterThanOrEqual(0);
    expect(box[1]).toBeLessThan(box[3]);
    expect(box[3]).toBeLessThanOrEqual(1);
  }
});

test("a drawing region is its bounds plus 6 points of padding, as page fractions", () => {
  const [box] = candidateRegions(write(makePdf([RECT])))[0]!;
  expect(box![0]).toBeCloseTo(66 / 612, 6);
  expect(box![1]).toBeCloseTo(194 / 792, 6);
  expect(box![2]).toBeCloseTo(178 / 612, 6);
  expect(box![3]).toBeCloseTo(286 / 792, 6);
});

test("a full-page scan yields no regions", () => {
  const scan = "q 612 0 0 792 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID A EI Q";
  expect(candidateRegions(write(makePdf([scan])))).toEqual([[]]);
});

test("a page with nothing drawn has no regions", () => {
  expect(candidateRegions(write(makePdf([""])))).toEqual([[]]);
});

test("nearby shapes merge", () => {
  // two 60 x 60 rectangles 8 points apart
  const pdf = makePdf(["0 0 0 RG 1 w 100 532 60 60 re S 168 532 60 60 re S"]);
  expect(candidateRegions(write(pdf))[0]).toHaveLength(1);
});

test("a straight line does not widen the box of a rectangle beside it", () => {
  // a 200 pt horizontal line 10 pt above a 60 x 60 rectangle
  const pdf = makePdf(["0 0 0 RG 1 w 100 492 m 300 492 l S 100 432 60 60 re S"]);
  const [box] = candidateRegions(write(pdf))[0]!;
  expect(candidateRegions(write(pdf))[0]).toHaveLength(1);
  expect(box![0]).toBeCloseTo(94 / 612, 6);
  expect(box![2]).toBeCloseTo(166 / 612, 6);
});

/** One page whose only mark is the letter A in a Type3 font whose glyph is a filled 1000 x 1000 square. */
function makeType3Pdf(): Uint8Array {
  const content = "BT /F1 60 Tf 100 600 Td (A) Tj ET";
  const glyph = "1000 0 0 0 1000 1000 d1 0 0 1000 1000 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /sq 6 0 R >> " +
      "/Encoding << /Type /Encoding /Differences [65 /sq] >> /FirstChar 65 /LastChar 65 /Widths [1000] >>",
    `<< /Length ${glyph.length} >>\nstream\n${glyph}\nendstream`,
  ];
  // The cross-reference table is left for MuPDF to rebuild.
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("");
  return new Uint8Array(Buffer.from(`%PDF-1.4\n${body}trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF\n`, "latin1"));
}

test("a Type3 glyph counts as a drawn shape, as PyMuPDF reports it", () => {
  const [box] = candidateRegions(write(makeType3Pdf()))[0]!;
  // the glyph is the square x 100..160, y 132..192 from the top, plus 6 points of padding
  expect(box![0]).toBeCloseTo(94 / 612, 4);
  expect(box![1]).toBeCloseTo(126 / 792, 4);
  expect(box![2]).toBeCloseTo(166 / 612, 4);
  expect(box![3]).toBeCloseTo(198 / 792, 4);
});

test("an out-of-range page is a range error", async () => {
  await expect(renderPage(write(makePdf([STRUCTURED])), 2, join(tmpDir(), "p.png"))).rejects.toThrow(RangeError);
});

test("a page-sized background does not swallow the figures", () => {
  const pdf = makePdf([`0.95 g 0 0 612 792 re f\n${STRUCTURED}`]);
  const regions = candidateRegions(write(pdf));
  expect(regions).toHaveLength(1);
  expect(regions[0]).toHaveLength(2);
});

test("every page gets its own list of regions", () => {
  const regions = candidateRegions(write(makePdf([STRUCTURED, STRUCTURED])));
  expect(regions.map((r) => r.length)).toEqual([2, 2]);
});

test("text is ignored", () => {
  const text = "BT /F1 12 Tf 72 700 Td (hello) Tj ET";
  expect(candidateRegions(write(makePdf([text])))).toEqual([[]]);
});

test("a file that is not a PDF is reported as unreadable, with its name", () => {
  expect(() => candidateRegions(writeText("notes.pdf", "hello"))).toThrow(UnreadablePdf);
  expect(() => candidateRegions(writeText("notes.pdf", "hello"))).toThrow(/notes\.pdf/);
});

test("a PDF with no pages is reported as unreadable", async () => {
  const path = write(makePdf([]), "empty.pdf");
  expect(() => candidateRegions(path)).toThrow(UnreadablePdf);
  await expect(renderPages(path, tmpDir())).rejects.toThrow(/empty\.pdf/);
});

test("a missing file is reported as unreadable", () => {
  expect(() => candidateRegions(join(tmpDir(), "gone.pdf"))).toThrow(/gone\.pdf/);
});

test("renderPages and cropFigure write files", async () => {
  const pdf = write(makePdf([STRUCTURED]));
  const dir = tmpDir();
  const pages = await renderPages(pdf, dir);
  expect(pages).toHaveLength(1);
  expect(pages[0]!.endsWith("-01.png")).toBe(true);
  expect(basename(pages[0]!)).toBe("doc-01.png");
  const out = join(dir, "c.png");
  await cropFigure(pdf, 1, [0.1, 0.1, 0.5, 0.5], out);
  expect(statSync(out).size).toBeGreaterThan(0);
});

test("renderPages names pages with two digits and creates the output directory", async () => {
  const pdf = write(makePdf([STRUCTURED, STRUCTURED]));
  const dir = join(tmpDir(), "nested", "pages");
  const pages = await renderPages(pdf, dir);
  expect(pages.map((p) => p.split("-").pop())).toEqual(["01.png", "02.png"]);
  expect(pages.every((p) => existsSync(p))).toBe(true);
});

test("renderPages renders at 110 dpi by default", async () => {
  const [page] = await renderPages(write(makePdf([STRUCTURED])), tmpDir());
  expect((await sharp(page!).metadata()).width).toBe(Math.round((612 * 110) / 72));
});

test("renderPage is 200 dpi", async () => {
  const out = await renderPage(write(makePdf([STRUCTURED])), 1, join(tmpDir(), "p.png"));
  const meta = await sharp(out).metadata();
  expect([meta.width, meta.height]).toEqual([1700, 2200]);
});

test("cropFigure renders just the box, and the ink is where the box says", async () => {
  const pdf = write(makePdf(["0 g 100 592 100 100 re f"])); // black square, x 100..200, y 100..200 from the top
  const out = await cropFigure(pdf, 1, [100 / 612, 100 / 792, 200 / 612, 200 / 792], join(tmpDir(), "c.png"));
  const { data, info } = await sharp(out).greyscale().raw().toBuffer({ resolveWithObject: true });
  expect(Math.abs(info.width - (100 * 200) / 72)).toBeLessThanOrEqual(2);
  expect(Math.abs(info.height - (100 * 200) / 72)).toBeLessThanOrEqual(2);
  const middle = Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2);
  expect(data[middle]).toBe(0);
  expect(data[3 * info.width + 3]).toBe(0); // inside the corner, clear of the rounded-out edge
});

const parityFile = join(process.cwd(), "papers", "phys212", "regions-spike.json");

test.skipIf(!existsSync(parityFile))("regions match the Python spike on the local PHYS 212 papers", () => {
  const expected = JSON.parse(readFileSync(parityFile, "utf8")) as Record<string, number[][][]>;
  const names = Object.keys(expected);
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) {
    const actual = candidateRegions(join(process.cwd(), "papers", "phys212", name));
    const want = expected[name]!;
    expect(actual.map((r) => r.length), `${name}: regions per page`).toEqual(want.map((r) => r.length));
    want.forEach((boxes, page) => {
      boxes.forEach((box, i) => {
        box.forEach((v, k) => {
          expect(Math.abs(actual[page]![i]![k]! - v), `${name} page ${page + 1} box ${i}`).toBeLessThan(0.005);
        });
      });
    });
  }
});
