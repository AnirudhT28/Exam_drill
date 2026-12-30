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
 * The part's answer as text a hint could give away, or null when it is not looked for as text: a value part (its number is
 * looked for by `statesValue`) and an answer of only a few characters. For a choice part it is the correct choice's text.
 */
function answerToHide(part: Part): string | null {
  if (part.kind === "value") return null;
  const answer = bare(part.kind === "choice" ? part.choices[part.correct] ?? "" : part.answer);
  return answer.length >= MIN_ANSWER_IN_HINT ? answer : null;
}

/**
 * The other choices of a choice part that, named in a rung beside the correct one, show the rung is weighing the choices
 * and not giving one away. Only choices as long as an answer that is looked for: a one-symbol choice such as "$s$" turns up
 * in any sentence. And not a choice that is part of the correct one: a rung that states the answer contains it too. (A
 * choice that contains the correct one does count: the rung had to write it out in full.)
 */
function weighedChoices(part: Part, answer: string): string[] {
  if (part.kind !== "choice") return [];
  return part.choices.filter((_, i) => i !== part.correct).map(bare).filter((c) => c.length >= MIN_ANSWER_IN_HINT && !answer.includes(c));
}

/** A number written in a text: its value without sign, how many significant digits and decimals it shows, and where it ends. */
type NumberToken = { value: number; digits: number; decimals: number; end: number };

// A run of digits with an optional decimal part, optionally followed by "\times 10^{n}" (or \cdot, or ×).
const NUMBER = /\d+(?:\.\d+)?(?:\s*(?:\\times|\\cdot|×)\s*10\s*\^\s*\{?\s*(-?\d+)\s*\}?)?/g;
// Before a number these mean it is part of a name or of another number: a letter or digit, a decimal point, a subscript or a power.
const NOT_A_NUMBER_BEFORE = /(?:[A-Za-z\d._^]|[_^]\{)$/;

/** The numbers written in `text` as whole tokens: "12.50" and "$1.25 \times 10^{1}$" are 12.5; the 2 of "v_2", "x^{2}" or "T2" is none. */
function numbersIn(text: string): NumberToken[] {
  const found: NumberToken[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const end = m.index + m[0].length;
    if (NOT_A_NUMBER_BEFORE.test(text.slice(0, m.index)) || /^\d/.test(text.slice(end))) continue;
    const mantissa = /^\d+(?:\.\d+)?/.exec(m[0])![0];
    const exponent = m[1] === undefined ? 0 : Number(m[1]);
    const decimals = Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - exponent);
    const digits = mantissa.replace(".", "").replace(/^0+/, "").length;
    found.push({ value: Number(mantissa) * 10 ** exponent, digits, decimals, end });
  }
  return found;
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
/** A text with the TeX wrapping a unit can come in taken off, for comparing what follows a number with the unit. */
const unwrapped = (s: string) => s.replace(/\$|\\,|\;|\\ |~|\\(?:text|mathrm|mathit)\s*\{|[{}]/g, " ").replace(/\s+/g, " ").trim();
/** Whole numbers up to this size turn up in any working ("divide by 2", "the 3 forces"). */
const COMMON_NUMBER = 10;
/** A rounded form of the answer is only taken for the answer when it shows at least this many significant digits. */
const MIN_ROUNDED_DIGITS = 3;

/**
 * Whether a rung of a value part states the part's answer: it holds, as a whole number token, the answer's number. The rule
 * is kept narrow, because a rung is allowed to work with numbers:
 * - the comparison is by value and ignores the sign, so "12.50", "$12.5$" and "$1.25 \times 10^{1}$" all state 12.5;
 * - a number rounded from the answer counts when it shows at least three significant digits ("12.5" for 12.4587);
 * - a number the student is given, in the setup or the part's prompt, never counts: a rung may repeat it;
 * - a whole number from 0 to 10 counts only with the part's unit right after it ("2 m", "$2\,\text{m}$"), and so never on
 *   a part without a unit: such a number is in too many honest sentences ("split it into 2 cases").
 */
function statesValue(part: Part & { kind: "value" }, hint: string, given: NumberToken[]): boolean {
  const answer = Math.abs(part.answer);
  if (!Number.isFinite(answer)) return false;
  if (given.some((g) => same(g.value, answer))) return false;
  const common = Number.isInteger(answer) && answer <= COMMON_NUMBER;
  const unit = unwrapped(part.unit).toLowerCase();
  return numbersIn(hint).some((n) => {
    const exact = same(n.value, answer);
    const rounded = n.digits >= MIN_ROUNDED_DIGITS && !given.some((g) => same(g.value, n.value)) && same(n.value, Number(answer.toFixed(Math.min(n.decimals, 20))));
    if (!exact && !rounded) return false;
    if (!common) return true;
    if (unit === "") return false;
    const after = unwrapped(hint.slice(n.end)).toLowerCase();
    return after.startsWith(unit) && !/[a-z]/.test(after[unit.length] ?? "");
  });
}

const NOT_WRONG = "(?!\\s+(?:not|never|wrong|incorrect|false|tempting|ruled out|out|a trap|the trap|a distractor)\\b)(?!n['’]t)";
/**
 * A rung of a choice part that says which choice is right by where it stands, whatever the choice says:
 * "choice B is", "option 2 must be" (unless what follows says it is wrong), "the second option is correct",
 * "the answer is B", "the correct choice is (c)", "the answer is the third one".
 */
const NAMES_A_CHOICE = [
  new RegExp(`\\b(?:choice|option)\\s+\\(?(?:[a-h]|[1-8])\\)?\\s+(?:is|must be|has to be)\\b${NOT_WRONG}`, "i"),
  /\bthe\s+(?:first|second|third|fourth|fifth|last)\s+(?:choice|option|answer|one)\s+(?:is|must be|has to be)\s+(?:the\s+)?(?:correct|right|true|answer)\b/i,
  // A bare letter is taken for a choice only as a capital or in brackets: "the answer is a vector" names none.
  /\b[Aa]nswer\s+is\s+(?:(?:choice|option)\s+)?(?:[A-H]|\([a-hA-H]\))(?![\w'’])/,
  /\b(?:correct|right)\s+(?:choice|option)\s+is\s+(?:(?:choice|option)\s+)?(?:[A-H]|\([a-hA-H]\)|[1-8])(?![\w'’.]\w)/,
  /\banswer\s+is\s+the\s+(?:first|second|third|fourth|fifth|last)\s+(?:choice|option|one)\b/i,
];

/**
 * Faults in a part's hint rungs: not exactly four, an empty one, or one that states the answer. A rung states the answer
 * when it holds the answer's text (not for a rung of a choice part that also names another choice: see `weighedChoices`),
 * the number of a value part (see `statesValue`), or, on a choice part, which choice is right by its place or letter.
 * `given` is the text the student has before any hint: the setup and the part's prompt.
 */
function hintProblems(part: Part, at: string, given: string): string[] {
  const hints = part.hints ?? [];
  if (hints.length !== HINT_RUNGS) return [`${at} has ${hints.length} hints; it must have exactly ${HINT_RUNGS}`];
  const problems: string[] = [];
  const answer = answerToHide(part);
  const others = answer === null ? [] : weighedChoices(part, answer);
  const givenNumbers = part.kind === "value" ? numbersIn(given) : [];
  hints.forEach((hint, i) => {
    const text = bare(hint);
    const states = (answer !== null && text.includes(answer) && !others.some((c) => text.includes(c)))
      || (part.kind === "value" && statesValue(part, hint, givenNumbers))
      || (part.kind === "choice" && NAMES_A_CHOICE.some((pattern) => pattern.test(hint)));
    if (text === "") problems.push(`${at} hint ${i + 1} is empty`);
    else if (states) problems.push(`${at} hint ${i + 1} states the answer`);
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
    problems.push(...hintProblems(part, at, `${block.setup}\n${part.prompt}`));
    for (const [name, text] of fields(part)) {
      const seenByStudent = name === "prompt" || name.startsWith("choice") || name.startsWith("hint");
      problems.push(...textProblems(`${at} ${name}`, text, ctx, seenByStudent));
    }
  }
  return problems;
}
