import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import sharp from "sharp";
import type { Ask, AskRequest, Content } from "../src/llm/ask.js";

/** A PDF with one US Letter page (612 by 792 points) per entry; each entry is a content stream. */
export function makePdf(pages: string[]): Uint8Array {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${3 + 2 * i} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((content, i) => {
    const contentId = 4 + 2 * i;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << >> >>`);
    objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  });

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** A white greyscale PNG with pixel rectangles [x0, y0, x1, y1, grey = 0], half-open (x1 and y1 excluded). */
export async function makePng(
  width: number,
  height: number,
  ink: Array<[x0: number, y0: number, x1: number, y1: number, grey?: number]>,
): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height, 255);
  for (const [x0, y0, x1, y1, grey = 0] of ink) {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) pixels[y * width + x] = grey;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer();
}

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fresh temporary directory, removed after the test. */
export function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "exam-harness-"));
  made.push(dir);
  return dir;
}

/** A stand-in for `Ask` that returns a copy of the next scripted reply on each call and records each request. */
export class FakeAskSeq {
  requests: AskRequest[] = [];
  private replies: unknown[];
  constructor(replies: unknown[]) {
    this.replies = replies;
  }
  get contents(): Content[] {
    return this.requests.map((r) => r.content);
  }
  ask: Ask = async (request) => {
    if (this.requests.length >= this.replies.length) {
      throw new Error(`called ${this.requests.length + 1} times with only ${this.replies.length} replies`);
    }
    this.requests.push(request);
    return structuredClone(this.replies[this.requests.length - 1]);
  };
}
