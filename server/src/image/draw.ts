import sharp from "sharp";
import type { Box } from "../types.js";
import { roundHalfEven } from "./ink.js";

export const CLOSE_UP_SIDE = 1400;

const RED = "#ff0000";

function overlay(width: number, height: number, shapes: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes}</svg>`,
  );
}

/** Draw each box in red with its 0-based index at its top left; the output keeps the input's pixel size. */
export async function annotatePage(pngPath: string, boxes: Box[], outPath: string): Promise<void> {
  const { width, height } = await sharp(pngPath).metadata();
  if (!width || !height) throw new Error(`${pngPath} has no pixel size`);
  const unit = width / 935; // pixels that are 1 px at 935 px wide
  const shapes = boxes
    .map((b, i) => {
      const x0 = b[0] * width;
      const y0 = b[1] * height;
      const rect = `<rect x="${x0}" y="${y0}" width="${(b[2] - b[0]) * width}" height="${(b[3] - b[1]) * height}" fill="none" stroke="${RED}" stroke-width="${2 * unit}"/>`;
      const label = `<text x="${x0 + 3 * unit}" y="${y0 + 20 * unit}" font-family="sans-serif" font-size="${20 * unit}" fill="${RED}">${i}</text>`;
      return rect + label;
    })
    .join("");
  await sharp(pngPath)
    .composite([{ input: overlay(width, height, shapes) }])
    .png()
    .toFile(outPath);
}

/** Write `window` of the page image, long side 1400 px, with `box` outlined in red, 3 px. Both are page fractions. */
export async function closeUp(pagePng: string, box: Box, window: Box, outPath: string): Promise<void> {
  const { width: pw, height: ph } = await sharp(pagePng).metadata();
  if (!pw || !ph) throw new Error(`${pagePng} has no pixel size`);
  const left = roundHalfEven(window[0] * pw);
  const top = roundHalfEven(window[1] * ph);
  const clipW = roundHalfEven(window[2] * pw) - left;
  const clipH = roundHalfEven(window[3] * ph) - top;
  if (clipW < 1 || clipH < 1) throw new RangeError("the window is empty in pixels");
  const scale = CLOSE_UP_SIDE / Math.max(clipW, clipH);
  const outW = clipW >= clipH ? CLOSE_UP_SIDE : Math.max(1, Math.round(clipW * scale));
  const outH = clipH > clipW ? CLOSE_UP_SIDE : Math.max(1, Math.round(clipH * scale));

  const x = (frac: number) => ((frac - window[0]) / (window[2] - window[0])) * outW;
  const y = (frac: number) => ((frac - window[1]) / (window[3] - window[1])) * outH;
  const rect = `<rect x="${x(box[0])}" y="${y(box[1])}" width="${x(box[2]) - x(box[0])}" height="${y(box[3]) - y(box[1])}" fill="none" stroke="${RED}" stroke-width="3"/>`;

  const cropped = await sharp(pagePng)
    .removeAlpha()
    .extract({ left, top, width: clipW, height: clipH })
    .resize(outW, outH, { fit: "fill" })
    .png()
    .toBuffer();
  await sharp(cropped)
    .composite([{ input: overlay(outW, outH, rect) }])
    .png()
    .toFile(outPath);
}
