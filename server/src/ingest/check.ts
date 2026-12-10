import { mkdirSync, existsSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { closeUp } from "../image/draw.js";
import { edgeMoves, type EdgeMoves, type Side } from "../image/ink.js";
import { StoppedEarly, type Ask } from "../llm/ask.js";
import { cropFigure, renderPage } from "../pdf/render.js";
import type { Box, ExtractedQuestion, Verdict } from "../types.js";

/** Bump when the instructions or schema change in a way that should redo stored checks. */
export const CHECK_VERSION = 1;

const REPLY_TOKENS = 2000;
const ROUNDS = 4;
const CONTEXT_CHARS = 1500;

const INSTRUCTIONS = `\
You are checking a figure cut out of an exam page. The cut-out will be shown to a student next to a new question, so it must be usable on its own.

The first image is a close-up of the page around the figure. The red outline in it is the current crop. The second image is exactly that crop.

A correct crop holds the whole figure and nothing else.
- Whole figure: its axis labels, tick labels, point labels, legend and any values printed as part of the figure. If any of these is cut off or left outside, the crop is wrong.
- Nothing else: no question text, no answer choices, not even a sliver of a neighbouring line of text.
- When the figure is one of a set of pictured answer options, one option's picture with its own label is one figure; the other options are not part of it.

You do not place edges yourself. For each edge you choose one of:
- keep: leave the edge where it is.
- tighten: the program moves the edge inward to the nearest clean gap, dropping the outermost thing on that side.
- extend: the program moves the edge outward to the next clean gap, taking in the next thing on that side whole.
More than one step may be needed. Each result is shown to you again in the next round.

Below the question you get measured facts for this crop: for each edge, whether it passes through ink and whether tighten and extend are available. The program measures these from the page pixels and they are reliable. An edge that passes through ink is always wrong: it either cuts the figure (extend it) or cuts something that is not part of the figure (tighten it). Look at the images to decide which.

Give one verdict:
- ok: the figure is whole and nothing else is inside. Only then.
- adjust: the crop is wrong. Give tighten or extend for each edge that must move and keep for the others. If the crop is wrong but the move it needs is not available, answer adjust with every edge keep and say in reason what is wrong.
- two_figures: the crop holds two separate figures. First try tightening to keep only the one this question needs. Answer two_figures only if the question needs both, or they cannot be separated.
- not_a_figure: the crop holds a table of numbers or a block of text rather than a figure.

In reason, say briefly what you saw.
`;

const SLOT_BULLET = /^- When the figure is one of a set of pictured answer options.*$/m;

const SIDES: Side[] = ["top", "bottom", "left", "right"];
const EDGE_INDEX: Record<Side, number> = { left: 0, top: 1, right: 2, bottom: 3 };

const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["ok", "adjust", "two_figures", "not_a_figure"] },
    edges: {
      type: "object",
      properties: Object.fromEntries(SIDES.map((side) => [side, { type: "string", enum: ["keep", "tighten", "extend"] }])),
      required: [...SIDES],
      additionalProperties: false,
    },
    reason: { type: "string" },
  },
  required: ["verdict", "edges", "reason"],
  additionalProperties: false,
};

type Choice = "keep" | "tighten" | "extend";
type Reply = { verdict: "ok" | "adjust" | "two_figures" | "not_a_figure"; edges: Record<Side, Choice>; reason: string };

/** The question's setup, then each part as "label: prompt", cut to 1,500 characters. */
export function figureContext(question: ExtractedQuestion): string {
  const lines = [question.setup, ...question.parts.map((p) => `${p.label}: ${p.prompt}`)];
  return lines.join("\n").slice(0, CONTEXT_CHARS);
}

/** One line per edge: whether it passes through ink and which moves are available. */
function facts(moves: EdgeMoves): string {
  return SIDES.map((side) => {
    const state = moves.cuts[side] ? "passes through ink (something is cut here)" : "clean";
    const tighten = moves.tighten[side] !== null ? "available" : "not available";
    const extend = moves.extend[side] !== null ? "available" : "not available";
    return `${side} edge: ${state}. tighten: ${tighten}. extend: ${extend}.`;
  }).join("\n");
}

function instructions(slots: string[]): string {
  if (slots.length === 0) return INSTRUCTIONS;
  const sentence = `- This figure is a set of pictured answer options labelled ${slots.join(", ")}. The whole set, every option with its label, is one figure. Do not answer two_figures for it.`;
  return INSTRUCTIONS.replace(SLOT_BULLET, () => sentence);
}

function text(slots: string[], context: string, moves: EdgeMoves): string {
  return `${instructions(slots)}\nThe question the figure belongs to:\n${context}\n\nMeasured for this crop:\n${facts(moves)}`;
}

/** `box` with each requested move that is available applied; others are ignored. */
function moved(box: Box, edges: Record<Side, Choice>, moves: EdgeMoves): Box {
  const next: Box = [...box];
  for (const side of SIDES) {
    const choice = edges[side];
    if (choice === "tighten" || choice === "extend") {
      const to = moves[choice][side];
      if (to !== null) next[EDGE_INDEX[side]] = to;
    }
  }
  return next;
}

const same = (a: Box, b: Box) => a.every((v, i) => v === b[i]);

export type CheckArgs = {
  pdfPath: string;
  page: number;
  box: Box;
  slots: string[];
  context: string;
  workDir: string;
  key: string;
  courseId: number | null;
  ask: Ask;
  rounds?: number;
};
export type CheckResult = { box: Box | null; verdict: Verdict; rounds: number; reason: string };

/** Show the model the figure crop up to `rounds` times; it picks keep, tighten or extend per edge and the code moves the edges. */
export async function checkFigure(args: CheckArgs): Promise<CheckResult> {
  const { pdfPath, page, box, slots, context, workDir, key, courseId, ask, rounds = ROUNDS } = args;
  if (rounds < 1) throw new RangeError(`rounds must be at least 1, got ${rounds}`);
  mkdirSync(workDir, { recursive: true });
  const stem = basename(pdfPath, extname(pdfPath));
  const pagePng = join(workDir, `${stem}-p${page}-200.png`);
  if (!existsSync(pagePng)) await renderPage(pdfPath, page, pagePng);

  let current: Box = [...box];
  const shown: Box[] = [];
  for (let n = 1; n <= rounds; n++) {
    shown.push(current);
    const settled = (verdict: Verdict, reason: string): CheckResult => ({ box: current, verdict, rounds: shown.length, reason });
    const moves = await edgeMoves(pagePng, current);
    const base = join(workDir, `${key}-r${n}`);
    await closeUp(pagePng, current, moves.window, `${base}-view.png`);
    await cropFigure(pdfPath, page, current, `${base}-crop.png`);
    let reply: Reply;
    try {
      reply = (await ask({
        step: "check",
        courseId,
        content: [
          { type: "image", path: `${base}-view.png` },
          { type: "image", path: `${base}-crop.png` },
          { type: "text", text: text(slots, context, moves) },
        ],
        schema: SCHEMA,
        effort: "low",
        maxTokens: REPLY_TOKENS,
      })) as Reply;
    } catch (error) {
      if (error instanceof StoppedEarly) return settled("unsettled", `model stopped early: ${error.reason}`);
      throw error;
    }
    const { verdict, reason } = reply;
    if (verdict === "ok" || verdict === "two_figures") return settled(verdict, reason);
    if (verdict === "not_a_figure") return { box: null, verdict, rounds: shown.length, reason };
    if (n === rounds) return settled("unsettled", `still adjusting after ${rounds} rounds: ${reason}`);
    const next = moved(current, reply.edges, moves);
    if (next[0] >= next[2] || next[1] >= next[3]) return settled("unsettled", `the moves would empty the crop: ${reason}`);
    if (shown.some((b) => same(b, next))) return settled("unsettled", `no new crop to show: ${reason}`);
    current = next;
  }
  throw new Error("unreachable");
}
