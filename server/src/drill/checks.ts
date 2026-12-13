import type { Kind } from "../types.js";
import { HINT_RUNGS, type Block, type Part } from "./block.js";

export type CheckContext = { kinds: Kind[]; hasFigure: boolean; slots: string[] };

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
// A digit run with no letter or digit before it, e or E, an optional sign, digits, and no letter or digit after.
const E_NOTATION = /(?<![A-Za-z\d])\d+(?:\.\d+)?[eE][+-]?\d+(?![A-Za-z\d])/;
// A reference to a figure the student cannot see. Deliberately narrow: "it can be shown that" and "tree diagram" are fine.
const FIGURE_REFERENCE = new RegExp(
  "\\b(?:the figure|figure (?:above|below)|pictured|as shown|shown in the (?:figure|diagram|graph|plot|picture)|shown (?:above|below)|(?:graph|plot|diagram|picture) (?:above|below|shown))\\b",
  "i",
);
const PAREN_LETTER = /\(([a-hA-H])\)/g;
const MIN_CHOICE_QUOTE = 4;
/** An answer shorter than this is too likely to turn up in a hint by chance ("$2$", "yes") to be looked for. */
const MIN_ANSWER_IN_HINT = 5;

/** Splits on `$` not preceded by an odd number of backslashes; odd-numbered segments are TeX. */
function splitOnDollars(text: string): string[] {
  const segments: string[] = [];
  let start = 0;
  let slashes = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") slashes++;
    else {
      if (text[i] === "$" && slashes % 2 === 0) {
        segments.push(text.slice(start, i));
        start = i + 1;
      }
      slashes = 0;
    }
  }
  segments.push(text.slice(start));
  return segments;
}

const isWordChar = (c: string | undefined) => c !== undefined && /[A-Za-z0-9]/.test(c);

function quotedWhole(prompt: string, text: string): boolean {
  for (let at = prompt.indexOf(text); at !== -1; at = prompt.indexOf(text, at + 1)) {
    if (!isWordChar(prompt[at - 1]) && !isWordChar(prompt[at + text.length])) return true;
  }
  return false;
}

function fields(part: Part): Array<[string, string]> {
  const out: Array<[string, string]> = [["prompt", part.prompt]];
  if (part.kind === "choice") part.choices.forEach((c, i) => out.push([`choice ${i + 1}`, c]));
  if (part.kind === "expression" || part.kind === "self_marked") out.push(["answer", part.answer]);
  if (part.kind === "value") out.push(["unit", part.unit]);
  part.steps.forEach((s, i) => out.push([`step ${i + 1}`, s]));
  out.push(["deciding step", part.decidingStep]);
  (part.hints ?? []).forEach((h, i) => out.push([`hint ${i + 1}`, h]));
  return out;
}

/** A text as it is compared with a hint: spacing tidied, case dropped, and the `$` signs around it taken off. */
const bare = (s: string) => tidy(s).toLowerCase().replace(/^\$+|\$+$/g, "").trim();

/**
 * The part's answer as a hint could give it away, or null when it is not looked for: a value part (a number can turn up in
 * any step) and an answer of only a few characters. For a choice part it is the correct choice's text.
 */
function answerToHide(part: Part): string | null {
  if (part.kind === "value") return null;
  const answer = bare(part.kind === "choice" ? part.choices[part.correct] ?? "" : part.answer);
  return answer.length >= MIN_ANSWER_IN_HINT ? answer : null;
}

/**
 * Faults in a part's hint rungs: not exactly four, an empty one, or one that states the answer. A rung of a choice part that
 * also names another choice is weighing the choices, not giving one away, and passes.
 */
function hintProblems(part: Part, at: string): string[] {
  const hints = part.hints ?? [];
  if (hints.length !== HINT_RUNGS) return [`${at} has ${hints.length} hints; it must have exactly ${HINT_RUNGS}`];
  const problems: string[] = [];
  const answer = answerToHide(part);
  const others = part.kind === "choice" ? part.choices.filter((_, i) => i !== part.correct).map(bare).filter((c) => c !== "") : [];
  hints.forEach((hint, i) => {
    const text = bare(hint);
    if (text === "") problems.push(`${at} hint ${i + 1} is empty`);
    else if (answer !== null && text.includes(answer) && !others.some((c) => text.includes(c))) problems.push(`${at} hint ${i + 1} states the answer`);
  });
  return problems;
}

function textProblems(where: string, text: string, ctx: CheckContext, scanFigure: boolean): string[] {
  const problems: string[] = [];
  const segments = splitOnDollars(text);
  if (segments.filter((_, i) => i % 2 === 0).some((t) => E_NOTATION.test(t))) {
    problems.push(`${where} writes a number in e-notation; write it as TeX`);
  }
  if (segments.length % 2 === 0) problems.push(`${where} has unbalanced $ signs`);
  if (scanFigure && !ctx.hasFigure && FIGURE_REFERENCE.test(text)) problems.push(`${where} refers to a figure that does not exist`);
  return problems;
}

function choiceProblems(part: Part & { kind: "choice" }, at: string, ctx: CheckContext): string[] {
  const problems: string[] = [];
  const texts = part.choices.map(tidy);
  if (part.choices.length < 2) problems.push(`${at} has fewer than two choices`);
  else if (new Set(texts).size < texts.length) problems.push(`${at} has two equal choices`);

  const quoted = new Set(texts.filter((t) => t.length >= MIN_CHOICE_QUOTE && quotedWhole(part.prompt, t)));
  const letters = new Set([...part.prompt.matchAll(PAREN_LETTER)].map((m) => m[1]!.toLowerCase()));
  if (quoted.size >= 2 || letters.size >= 2) problems.push(`${at} prompt lists its own choices`);

  const named = texts.map((t) => slotNamed(t, ctx.slots));
  if (ctx.slots.length > 0 && named.length > 0 && named.every((s) => s !== null)) {
    const want = ctx.slots.map(slotKey).sort();
    const got = (named as string[]).map(slotKey).sort();
    if (want.length !== got.length || want.some((w, i) => w !== got[i])) {
      problems.push(`${at} must use each figure label exactly once (${ctx.slots.join(", ")})`);
    }
  }
  return problems;
}

const slotKey = (s: string) => tidy(s).toLowerCase();

/**
 * The figure slot a choice names, or null: the choice, ignoring case and spacing, is the slot or ends with a space and
 * the slot ("Solid 3" names "3"). When it ends with more than one slot, it names the longest.
 */
function slotNamed(choice: string, slots: string[]): string | null {
  const c = slotKey(choice);
  let best: string | null = null;
  for (const slot of slots) {
    const s = slotKey(slot);
    if (s === "" || !(c === s || c.endsWith(` ${s}`))) continue;
    if (best === null || s.length > slotKey(best).length) best = slot;
  }
  return best;
}

/** Structural faults in a generated block, found without a model; empty means it passes. */
export function checkBlock(block: Block, ctx: CheckContext): string[] {
  const problems = textProblems("setup", block.setup, ctx, true);
  for (const part of block.parts) {
    const at = `part ${part.label}`;
    if (!ctx.kinds.includes(part.kind)) problems.push(`${at} has kind ${part.kind}, which this question type does not use`);
    if (part.kind === "choice") problems.push(...choiceProblems(part, at, ctx));
    if (part.kind === "value" && !(part.tolerance > 0 && part.tolerance <= 0.2)) {
      problems.push(`${at} has tolerance ${part.tolerance}; it must be above 0 and at most 0.2`);
    }
    problems.push(...hintProblems(part, at));
    for (const [name, text] of fields(part)) {
      const seenByStudent = name === "prompt" || name.startsWith("choice") || name.startsWith("hint");
      problems.push(...textProblems(`${at} ${name}`, text, ctx, seenByStudent));
    }
  }
  return problems;
}
