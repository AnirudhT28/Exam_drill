import type { Ask, AskRequest, Content } from "../llm/ask.js";
import { normalLabel } from "../ingest/labels.js";
import type { Block, Part } from "./block.js";
import { judgeEquivalent } from "./judge.js";

/** Bump when the instructions or schema change in a way that should redo stored verdicts. */
export const VERIFY_VERSION = 2;

/**
 * `choice` is the 1-based shown position named by the verifier's letter, or null when the reply has no single letter;
 * `choiceText` is the text the verifier copied from that choice.
 */
export type Solved = {
  label: string; status: "answered" | "none" | "ambiguous"; ownAnswer: string; choice: number | null; choiceText: string; value: number | null;
  answerText: string; rule: string; giveaway: boolean;
};
/** `order[i]` is the shown order of part i's choices, as original indexes; empty for a part that is not a choice part. */
export type Verification = { parts: Solved[]; figureConflict: string; order: number[][] };
/** A part whose written answer went to the judge: the key, the verifier's answer and the judge's verdict. */
export type Judged = { label: string; key: string; answer: string; equivalent: boolean };
/** `judged` lists every part the judge was asked about, in part order. */
export type Comparison = { agrees: boolean; reasons: string[]; judged: Judged[] };

const INSTRUCTIONS = `\
Solve the exam question below. You are checking it before it is given to a student, and it may be faulty.

For each part:
- First work out your own answer without looking at any choices, and write it in own_answer.
- For a choice part, then give choice as the letter of the choice that matches your answer, and copy that choice's text into choice_text. If no choice matches, set status to "none". If more than one is correct, or the question cannot be answered as written, set status to "ambiguous". Otherwise status is "answered".
- When you give no choice, or the part is not a choice part, set choice to null and choice_text to "".
- For a value part, give value as a number in the unit the part asks for.
- For any other part, give your final answer in answer_text, with maths as TeX between $ signs.
- rule is the rule or method you used, in a few words.
- giveaway is true if the part can be answered without solving it: by units, sign or size alone, or because only one choice is plausible, when the part is meant to be a calculation. Reasoning by units, sign or size that the question intends is not a giveaway.
- Give each label exactly as it is written.

In figure_conflict, describe any disagreement between the text and the figure; leave it empty if there is none or there is no figure.`;

const VERIFY_SCHEMA = {
  type: "object",
  properties: {
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          status: { type: "string", enum: ["answered", "none", "ambiguous"] },
          own_answer: { type: "string" },
          choice: { type: ["string", "null"] },
          choice_text: { type: "string" },
          value: { type: ["number", "null"] },
          answer_text: { type: "string" },
          rule: { type: "string" },
          giveaway: { type: "boolean" },
        },
        required: ["label", "status", "own_answer", "choice", "choice_text", "value", "answer_text", "rule", "giveaway"],
        additionalProperties: false,
      },
    },
    figure_conflict: { type: "string" },
  },
  required: ["parts", "figure_conflict"],
  additionalProperties: false,
};

/** A small seeded generator (mulberry32); the shuffle must not depend on Math.random. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A permutation of 0..n-1 fixed by the seed and the part's position. */
function shuffled(n: number, seed: number, position: number): number[] {
  const next = generator((Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(position + 1, 0x85ebca6b)) >>> 0);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const held = order[i] as number;
    order[i] = order[j] as number;
    order[j] = held;
  }
  return order;
}

const KIND_WORDS: Record<Part["kind"], string> = {
  choice: "choice part: give the letter of one choice and copy its text",
  value: "value part: give a number",
  expression: "written answer part: give the answer in answer_text",
  self_marked: "written answer part: give the answer in answer_text",
};

/** The letter shown for the choice at 0-based position `i`: A, B, C … */
const letterAt = (i: number) => String.fromCharCode(65 + i);

/** The 1-based position a reply's letter names (either case, surrounding spaces ignored), or null if it is not one letter. */
function positionOf(letter: unknown): number | null {
  if (typeof letter !== "string" || !/^[A-Za-z]$/.test(letter.trim())) return null;
  return letter.trim().toUpperCase().charCodeAt(0) - 64;
}

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

function showPart(part: Part, order: number[]): string {
  const lines = [`Part ${part.label} [${KIND_WORDS[part.kind]}]: ${part.prompt}`];
  if (part.kind === "choice") order.forEach((original, i) => lines.push(`${letterAt(i)}. ${part.choices[original]}`));
  if (part.kind === "value" && part.unit.trim() !== "") lines.push(`Unit: ${part.unit}`);
  return lines.join("\n");
}

/** The request that solves the block from what a student would see (no key, steps or mistakes), and the shown order of each part's choices. */
export function verifyRequest(args: { block: Block; figurePath: string | null; seed: number; courseId: number }): { request: AskRequest; order: number[][] } {
  const { block, figurePath, seed, courseId } = args;
  const order = block.parts.map((part, i) => (part.kind === "choice" ? shuffled(part.choices.length, seed, i) : []));
  const text = [INSTRUCTIONS, `Setup: ${block.setup}`, ...block.parts.map((p, i) => showPart(p, order[i] ?? []))].join("\n\n");
  const content: Content = [];
  if (figurePath) content.push({ type: "image", path: figurePath });
  content.push({ type: "text", text });
  return { request: { step: "verify", courseId, content, schema: VERIFY_SCHEMA }, order };
}

/** The verifier's reply as a Verification; a malformed reply gives missing fields, which `compareBlock` reports. */
export function readVerification(raw: unknown, order: number[][]): Verification {
  const reply = raw as { parts?: Array<Record<string, unknown>>; figure_conflict?: unknown } | null;
  const parts = Array.isArray(reply?.parts) ? reply.parts : [];
  return {
    parts: parts.map((p) => ({
      label: p?.label as string, status: p?.status as Solved["status"], ownAnswer: p?.own_answer as string, choice: positionOf(p?.choice),
      choiceText: typeof p?.choice_text === "string" ? p.choice_text : "", value: p?.value as number | null,
      answerText: p?.answer_text as string, rule: p?.rule as string, giveaway: p?.giveaway as boolean,
    })),
    figureConflict: typeof reply?.figure_conflict === "string" ? reply.figure_conflict : "",
    order,
  };
}

/** A second, independent request solves the block from what a student would see: no key, steps or mistakes. */
export async function verifyBlock(args: { block: Block; figurePath: string | null; seed: number; courseId: number; ask: Ask }): Promise<Verification> {
  const { request, order } = verifyRequest(args);
  return readVerification(await args.ask(request), order);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether `value` is within the relative `tolerance` of `answer`. */
export function withinTolerance(value: number, answer: number, tolerance: number): boolean {
  return Math.abs(value - answer) <= tolerance * Math.max(Math.abs(answer), 1e-9);
}

/** Why the verifier's answer to this part does not match the key, or null if it matches. Never throws on a bad reply. */
async function disagreement(
  setup: string, part: Part, s: Record<string, unknown>, order: unknown, courseId: number, ask: Ask, judged: Judged[],
): Promise<string | null> {
  if (s.status !== "answered") return `the verifier's status is ${typeof s.status === "string" ? s.status : "missing"}`;
  if (s.giveaway !== false) return s.giveaway === true ? "the verifier says it can be answered without solving it" : "the verifier's giveaway flag is missing";
  switch (part.kind) {
    case "choice": {
      const n = part.choices.length;
      if (typeof s.choice !== "number" || !Number.isInteger(s.choice) || s.choice < 1 || s.choice > n) {
        return `the verifier's choice is not a letter from A to ${letterAt(n - 1)}`;
      }
      if (!Array.isArray(order) || order.length !== n) return "the shown order of the choices is missing";
      const shown = order.map((original) => (typeof original === "number" ? part.choices[original] : undefined));
      const text = typeof s.choiceText === "string" ? tidy(s.choiceText) : "";
      const named = shown.findIndex((c) => c !== undefined && tidy(c) === text);
      if (named === -1) return "the verifier's choice text matches no choice";
      if (named !== s.choice - 1) return "the verifier's letter and text name different choices";
      return order[named] === part.correct ? null : `the verifier chose ${letterAt(named)}, which is not the key`;
    }
    case "value": {
      const v = s.value;
      if (typeof v !== "number" || !Number.isFinite(v)) return `the verifier's value ${JSON.stringify(v)} is not a number`;
      return withinTolerance(v, part.answer, part.tolerance)
        ? null
        : `the verifier's value ${v} differs from the key ${part.answer} by more than the tolerance`;
    }
    case "expression":
    case "self_marked": {
      if (typeof s.answerText !== "string" || s.answerText.trim() === "") return "the verifier gave no written answer";
      const same = await judgeEquivalent({ setup, prompt: part.prompt, key: part.answer, answer: s.answerText, courseId, ask });
      judged.push({ label: part.label, key: part.answer, answer: s.answerText, equivalent: same });
      return same ? null : "the verifier's answer is not equivalent to the key";
    }
  }
}

const unwrapped = (label: string): string => normalLabel(label).replace(/^\((.*)\)$|^\[(.*)\]$/, (_m, a?: string, b?: string) => (a ?? b ?? "").trim());

/** The index of the block part a reply label names: exact, then normalised, then normalised without surrounding brackets; -1 if none. */
export function findPart(block: Block, label: string): number {
  const tiers: Array<(l: string) => string> = [(l) => l, normalLabel, unwrapped];
  for (const norm of tiers) {
    const at = block.parts.findIndex((p) => norm(p.label) === norm(label));
    if (at >= 0) return at;
  }
  return -1;
}

/** Decides in code whether the verifier's answers agree with the key. Only errors from `ask` propagate. */
export async function compareBlock(args: { block: Block; verification: Verification; courseId: number; ask: Ask }): Promise<Comparison> {
  const { block, verification, courseId, ask } = args;
  const reasons: string[] = [];
  const judged: Judged[] = [];
  const v: unknown = verification;
  const solved = isObject(v) && Array.isArray(v.parts) ? v.parts : [];
  const order = isObject(v) && Array.isArray(v.order) ? v.order : [];
  const answers = new Map<number, Record<string, unknown>[]>();
  for (const s of solved) {
    const label = isObject(s) && typeof s.label === "string" ? s.label : null;
    const at = label === null ? -1 : findPart(block, label);
    if (at < 0) {
      reasons.push(`verifier answered a part that does not exist: ${label ?? JSON.stringify(s)}`);
      continue;
    }
    answers.set(at, [...(answers.get(at) ?? []), s as Record<string, unknown>]);
  }
  for (const [i, part] of block.parts.entries()) {
    const found = answers.get(i) ?? [];
    if (found.length === 0) {
      reasons.push(`part ${part.label}: no answer from the verifier`);
      continue;
    }
    if (found.length > 1) {
      reasons.push(`part ${part.label}: answered twice by the verifier`);
      continue;
    }
    const why = await disagreement(block.setup, part, found[0] as Record<string, unknown>, order[i], courseId, ask, judged);
    if (why) reasons.push(`part ${part.label}: ${why}`);
  }
  const conflict = isObject(v) ? v.figureConflict : undefined;
  if (typeof conflict === "string" ? conflict.trim() !== "" : isObject(v) && conflict !== undefined) {
    reasons.push(`figure conflict: ${typeof conflict === "string" ? conflict : "the verifier's figure note is malformed"}`);
  }
  if (!isObject(v)) reasons.push("the verification is malformed");
  return { agrees: reasons.length === 0, reasons, judged };
}
