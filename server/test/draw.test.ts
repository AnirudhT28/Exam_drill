import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import sharp from "sharp";
import { makePng, tmpDir } from "./fixtures.js";
import { annotatePage, closeUp } from "../src/image/draw.js";

async function page(width: number, height: number): Promise<string> {
  const path = join(tmpDir(), "page.png");
  writeFileSync(path, await makePng(width, height, []));
  return path;
}

async function pixels(path: string) {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [data[(y * info.width + x) * 3]!, data[(y * info.width + x) * 3 + 1]!, data[(y * info.width + x) * 3 + 2]!];
  return { width: info.width, height: info.height, at };
}

const isRed = ([r = 0, g = 255, b = 255]: number[]) => r > 200 && g < 80 && b < 80;

test("annotatePage keeps the pixel size and draws the box in red", async () => {
  const png = await page(935, 1210);
  const out = join(tmpDir(), "ann.png");
  await annotatePage(png, [[0.2, 0.3, 0.6, 0.5], [0.1, 0.7, 0.4, 0.9]], out);
  const img = await pixels(out);
  expect([img.width, img.height]).toEqual([935, 1210]);
  // the first box's left edge at x = 187, midway down it
  expect([185, 186, 187, 188].some((x) => isRed(img.at(x, 424)))).toBe(true);
  // the inside is still white
  expect(img.at(400, 424)).toEqual([255, 255, 255]);
});

test("closeUp makes the window's long side 1400 px and outlines the box in red", async () => {
  const png = await page(1000, 1400);
  const out = join(tmpDir(), "close.png");
  const window = [0.1, 0.1, 0.6, 0.4] as const;
  await closeUp(png, [0.2, 0.2, 0.5, 0.3], [...window], out);
  const img = await pixels(out);
  expect(Math.max(img.width, img.height)).toBe(1400);
  expect(img.width).toBe(1400); // the window is 500 x 420 px, wider than tall
  expect(img.height).toBe(1176);
  // the box's left edge sits 0.2 of the way across the window
  const x = Math.round(((0.2 - 0.1) / 0.5) * img.width);
  const y = Math.round(((0.25 - 0.1) / 0.3) * img.height);
  expect([x - 1, x, x + 1].some((px) => isRed(img.at(px, y)))).toBe(true);
  expect(img.at(x + 20, y)).toEqual([255, 255, 255]);
});

test("annotatePage draws the box number inside the box, near its top left", async () => {
  const png = await page(935, 1210);
  const out = join(tmpDir(), "ann.png");
  await annotatePage(png, [[0.2, 0.3, 0.6, 0.5]], out);
  const img = await pixels(out);
  // box top left is (187, 363); the label sits 3..20 px right of it and 2..22 px below, clear of the 2 px outline
  let red = 0;
  for (let y = 366; y < 386; y++) for (let x = 192; x < 207; x++) if (isRed(img.at(x, y))) red++;
  expect(red).toBeGreaterThan(5);
});
