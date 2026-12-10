import { basename, extname, join } from "node:path";
import { annotatePage } from "../image/draw.js";
import type { Ask, Content } from "../llm/ask.js";
import { candidateRegions } from "../pdf/regions.js";
import { renderPages } from "../pdf/render.js";
import type { Box, ExtractedFigure, ExtractedPart, ExtractedQuestion, Kind, PaperFacts } from "../types.js";

/** Bump when the instructions or schema change in a way that should redo stored extractions. */
export const EXTRACT_VERSION = 1;

const INSTRUCTIONS = `\
Above are the pages of one exam paper. Each page image has numbered red boxes (starting at 0) drawn over candidate figure regions.

Return every question in the paper, in order.

Questions:
- A block introduced by "The next N questions pertain to" is one question. Its parts are the numbered questions that follow. Give it an id that is the range of printed numbers, such as "3-5". A single question has its printed number as id, such as "4". first_number is the first printed number.
- A block that continues on a later page, or that repeats its figure on a later page, is still one question. List its figure once.
- Put the shared introduction in setup. Each part has a label (its printed number), its prompt, its kind (choice, value, expression or self_marked), its choices (empty unless kind is choice) and its points (null if not printed).

Figures:
- Attach a figure to a part when only that part uses it. Otherwise attach it to the question.
- Give page as the 1-based page number. In region_ids, list every numbered red box that holds part of the figure, including a box around values or labels printed beside it. The program joins them into one crop. Set box to null.
- Only if no numbered box covers the figure, leave region_ids empty and give box as [x0, y0, x1, y1] in fractions of the page (0 to 1, origin top left).
- When the answer options of a part are pictures, return the whole set of pictures as one figure: list every option's box in region_ids, and give the option labels in slots, in reading order. The part's choices are those labels. For any other figure, slots is empty.
- A table of numbers is not a figure. Copy it into the setup or prompt as a TeX array, and do not list it as a figure.

Exam facts:
- In facts, give format (one line on how the paper is answered, such as "multiple choice, 5 options, machine graded"), time_limit_minutes (null if not printed) and allowed_aids (what the cover page allows, empty if not stated).

Text:
- Copy maths as TeX between $ signs.
- Ignore handwriting.
`;

const KINDS: Kind[] = ["choice", "value", "expression", "self_marked"];

const FIGURE = {
  type: "object",
  properties: {
    page: { type: "integer" },
    region_ids: { type: "array", items: { type: "integer" } },
    box: { anyOf: [{ type: "array", items: { type: "number" } }, { type: "null" }] },
    slots: { type: "array", items: { type: "string" } },
  },
  required: ["page", "region_ids", "box", "slots"],
  additionalProperties: false,
};

const PART = {
  type: "object",
  properties: {
    label: { type: "string" },
    prompt: { type: "string" },
    kind: { type: "string", enum: KINDS },
    choices: { type: "array", items: { type: "string" } },
    points: { anyOf: [{ type: "number" }, { type: "null" }] },
    figures: { type: "array", items: FIGURE },
  },
  required: ["label", "prompt", "kind", "choices", "points", "figures"],
  additionalProperties: false,
};

const QUESTION = {
  type: "object",
  properties: {
    id: { type: "string" },
    first_number: { type: "integer" },
    setup: { type: "string" },
    parts: { type: "array", items: PART },
    figures: { type: "array", items: FIGURE },
  },
  required: ["id", "first_number", "setup", "parts", "figures"],
  additionalProperties: false,
};

const FACTS = {
  type: "object",
  properties: {
    format: { type: "string" },
    time_limit_minutes: { anyOf: [{ type: "number" }, { type: "null" }] },
    allowed_aids: { type: "string" },
  },
  required: ["format", "time_limit_minutes", "allowed_aids"],
  additionalProperties: false,
};

const SCHEMA = {
  type: "object",
  properties: { facts: FACTS, questions: { type: "array", items: QUESTION } },
  required: ["facts", "questions"],
  additionalProperties: false,
};

type ReplyFigure = { page: number; region_ids: number[]; box: number[] | null; slots: string[] };
type ReplyPart = Omit<ExtractedPart, "figures"> & { figures: ReplyFigure[] };
type Reply = {
  facts: { format: string; time_limit_minutes: number | null; allowed_aids: string };
  questions: Array<{ id: string; first_number: number; setup: string; parts: ReplyPart[]; figures: ReplyFigure[] }>;
};

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** The model's own box, clamped to the page; null unless four numbers with positive width and height remain. */
function validBox(box: number[] | null): Box | null {
  if (!box || box.length !== 4 || !box.every((n) => Number.isFinite(n))) return null;
  const [x0, y0, x1, y1] = box.map(clamp) as Box;
  return x0 < x1 && y0 < y1 ? [x0, y0, x1, y1] : null;
}

/**
 * Turn region ids into one box; a figure that points nowhere is left out of the result. `ignored` counts the
 * unknown region ids on the figures that were kept.
 */
function resolve(figures: ReplyFigure[], regions: Box[][]): { kept: ExtractedFigure[]; dropped: number; ignored: number } {
  const kept: ExtractedFigure[] = [];
  let dropped = 0;
  let ignored = 0;
  for (const f of figures) {
    const pageRegions = regions[f.page - 1];
    if (!pageRegions) {
      dropped++;
      continue;
    }
    const ids = [...new Set(f.region_ids)];
    const boxes = ids.flatMap((id) => (Number.isInteger(id) && pageRegions[id] ? [pageRegions[id]!] : []));
    const unknown = ids.length - boxes.length;
    if (boxes.length > 0) {
      ignored += unknown;
      const union: Box = [
        Math.min(...boxes.map((b) => b[0])),
        Math.min(...boxes.map((b) => b[1])),
        Math.max(...boxes.map((b) => b[2])),
        Math.max(...boxes.map((b) => b[3])),
      ];
      kept.push({ page: f.page, box: union, source: "region", slots: f.slots });
      continue;
    }
    const box = validBox(f.box);
    if (box) {
      kept.push({ page: f.page, box, source: "model", slots: f.slots });
      ignored += unknown;
    } else {
      dropped++;
    }
  }
  return { kept, dropped, ignored };
}

export async function extractPaper(args: { pdfPath: string; workDir: string; courseId: number; ask: Ask }): Promise<{
  pages: Array<{ number: number; imagePath: string; regions: Box[] }>;
  questions: ExtractedQuestion[];
  facts: PaperFacts;
  dropped: number;
  ignoredRegions: number;
}> {
  const { pdfPath, workDir, courseId, ask } = args;
  const stem = basename(pdfPath, extname(pdfPath));
  const regions = candidateRegions(pdfPath);
  const images = await renderPages(pdfPath, workDir);
  const pages = images.map((imagePath, i) => ({ number: i + 1, imagePath, regions: regions[i] ?? [] }));

  const content: Content = [];
  for (const page of pages) {
    const annotated = join(workDir, `${stem}-${String(page.number).padStart(2, "0")}-boxes.png`);
    await annotatePage(page.imagePath, page.regions, annotated);
    content.push({ type: "text", text: `Page ${page.number}` }, { type: "image", path: annotated });
  }
  content.push({ type: "text", text: INSTRUCTIONS });

  const reply = (await ask({ step: "extract", courseId, content, schema: SCHEMA })) as Reply;

  let dropped = 0;
  let ignoredRegions = 0;
  const figuresOf = (figures: ReplyFigure[]): ExtractedFigure[] => {
    const r = resolve(figures, regions);
    dropped += r.dropped;
    ignoredRegions += r.ignored;
    return r.kept;
  };
  const questions: ExtractedQuestion[] = reply.questions.map((q) => ({
    ref: q.id,
    firstNumber: q.first_number,
    setup: q.setup,
    figures: figuresOf(q.figures),
    parts: q.parts.map((p) => ({ ...p, figures: figuresOf(p.figures) })),
  }));
  const facts: PaperFacts = {
    format: reply.facts.format,
    timeLimitMinutes: reply.facts.time_limit_minutes,
    allowedAids: reply.facts.allowed_aids,
  };
  return { pages, questions, facts, dropped, ignoredRegions };
}
