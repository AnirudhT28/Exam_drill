import { expect, test } from "vitest";
import * as mupdf from "mupdf";
import sharp from "sharp";
import Database from "better-sqlite3";
import { makePdf, makePng } from "./fixtures.js";

test("mupdf opens a generated PDF and reports its pages", () => {
  const doc = mupdf.Document.openDocument(makePdf(["", ""]), "application/pdf");
  expect(doc.countPages()).toBe(2);
});

test("a mupdf Device sees a filled rectangle with its bounds", () => {
  const doc = mupdf.Document.openDocument(makePdf(["0 0 0 rg 100 500 200 150 re f"]), "application/pdf");
  const page = doc.loadPage(0);
  const seen: number[][] = [];
  // Path.getBounds requires a StrokeState (null is rejected). Width 0 is drawn as a one-point hairline and
  // widens the bounds by half a point each side, so use a negligible width to get the fill's own bounds.
  const fillStroke = new mupdf.StrokeState({ lineCap: "Butt", lineJoin: "Miter", lineWidth: 0.0001, miterLimit: 10 });
  page.run(
    new mupdf.Device({
      fillPath(path, _evenOdd, ctm) {
        seen.push(path.getBounds(fillStroke, ctm));
      },
    }),
    mupdf.Matrix.identity,
  );
  expect(seen).toHaveLength(1);
  expect(seen[0]!.map(Math.round)).toEqual([100, 142, 300, 292]);
});

test("sharp reads back the ink placed by makePng", async () => {
  const { data, info } = await sharp(await makePng(40, 30, [[10, 5, 20, 15]]))
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([40, 30]);
  expect(data[5 * 40 * info.channels + 10 * info.channels]).toBe(0);
  expect(data[0]).toBe(255);
});

test("better-sqlite3 opens an in-memory database", () => {
  expect(new Database(":memory:").prepare("select 1 as n").get()).toEqual({ n: 1 });
});
