import type { Kind } from "../types.js";
import type { Block, Part } from "./block.js";

export type CheckContext = { kinds: Kind[]; hasFigure: boolean; slots: string[] };

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
// A digit run with no letter or digit before it, e or E, an optional sign, digits, and no letter or digit after.
const E_NOTATION = /(?<![A-Za-z\d])\d+(?:\.\d+)?[eE][+-]?\d+(?![A-Za-z\d])/;
const FIGURE_WORDS = /\b(?:figure|shown|pictured|diagram|graph above|plot above)\b/i;
// (a), (b), A), B. at the start of a line or after a space.
const CHOICE_MARKER = /(?<=^|\s)(?:\([a-hA-H]\)|[A-H][.)])/gm;

function fields(part: Part): Array<[string, string]> {
  const out: Array<[string, string]> = [["prompt", part.prompt]];
  if (part.kind === "choice") part.choices.forEach((c, i) => out.push([`choice ${i + 1}`, c]));
  if (part.kind === "expression" || part.kind === "self_marked") out.push(["answer", part.answer]);
  if (part.kind === "value") out.push(["unit", part.unit]);
  part.steps.forEach((s, i) => out.push([`step ${i + 1}`, s]));
  out.push(["deciding step", part.decidingStep]);
  return out;
}

function textProblems(where: string, text: string, ctx: CheckContext): string[] {
  const problems: string[] = [];
  if (E_NOTATION.test(text)) problems.push(`${where} writes a number in e-notation; write it as TeX`);
  if ((text.replace(/\\\$/g, "").match(/\$/g) ?? []).length % 2 !== 0) problems.push(`${where} has unbalanced $ signs`);
  if (!ctx.hasFigure && FIGURE_WORDS.test(text)) problems.push(`${where} refers to a figure that does not exist`);
  return problems;
}

function choiceProblems(part: Part & { kind: "choice" }, at: string, ctx: CheckContext): string[] {
  const problems: string[] = [];
  const texts = part.choices.map(tidy);
  if (part.choices.length < 2) problems.push(`${at} has fewer than two choices`);
  else if (new Set(texts).size < texts.length) problems.push(`${at} has two equal choices`);

  const inPrompt = new Set(texts.filter((t) => t !== "" && part.prompt.includes(t)));
  const markers = part.prompt.match(CHOICE_MARKER)?.length ?? 0;
  if (inPrompt.size >= 2 || markers >= 2) problems.push(`${at} prompt lists its own choices`);

  if (ctx.slots.length > 0 && texts.length > 0 && texts.every((t) => ctx.slots.some((s) => tidy(s) === t))) {
    const want = ctx.slots.map(tidy).sort();
    const got = [...texts].sort();
    if (want.length !== got.length || want.some((w, i) => w !== got[i])) {
      problems.push(`${at} must use each figure label exactly once (${ctx.slots.join(", ")})`);
    }
  }
  return problems;
}

/** Structural faults in a generated block, found without a model; empty means it passes. */
export function checkBlock(block: Block, ctx: CheckContext): string[] {
  const problems = textProblems("setup", block.setup, ctx);
  for (const part of block.parts) {
    const at = `part ${part.label}`;
    if (!ctx.kinds.includes(part.kind)) problems.push(`${at} has kind ${part.kind}, which this question type does not use`);
    if (part.kind === "choice") problems.push(...choiceProblems(part, at, ctx));
    if (part.kind === "value" && !(part.tolerance > 0 && part.tolerance <= 0.2)) {
      problems.push(`${at} has tolerance ${part.tolerance}; it must be above 0 and at most 0.2`);
    }
    for (const [name, text] of fields(part)) problems.push(...textProblems(`${at} ${name}`, text, ctx));
  }
  return problems;
}
