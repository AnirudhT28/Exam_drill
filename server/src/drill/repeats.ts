import type { Block, Part } from "./block.js";

/** A block at least this similar to an earlier one is a repeat (when it has at least MIN_SPANS spans). */
export const REPEAT_AT = 0.6;
const MIN_SPANS = 2;
const SAME_NUMBER = 1e-9;
/** Value answers this common are not evidence of a copy. */
const COMMON_VALUES = [0, 0.5, 1, 2];
/** An expression answer this long (after normalising) is distinctive. */
const LONG_EXPRESSION = 12;

const NUMBER_ONLY = /^[+-]?\d+(\.\d+)?$/;
const SPAN = /\$[^$]+\$/g;

function textsOf(part: Part): string[] {
  const texts = [part.prompt];
  if (part.kind === "choice") texts.push(...part.choices);
  else if (part.kind !== "value") texts.push(part.answer);
  return texts;
}

/**
 * Notation that does not change the maths is removed: whitespace, \left \right and the spacing commands, braces around
 * a single character; \dfrac and \tfrac become \frac. Case is kept.
 */
function normalise(text: string): string {
  return text
    .replace(/\\ /g, "")
    .replace(/\\(?:left|right|qquad|quad)(?![a-zA-Z])/g, "")
    .replace(/\\[,;:!]/g, "")
    .replace(/\\[dt]frac(?![a-zA-Z])/g, "\\frac")
    .replace(/\s+/g, "")
    .replace(/\{([^{}\\])\}/g, "$1");
}

/**
 * The block's maths: every `$…$` span in the setup, prompts, choices and answers, normalised, without duplicates.
 * A span with no digit is notation, and a span that is only a number ("1", "-2", "0.5") is not distinctive; both are dropped.
 */
export function fingerprint(block: Block): string[] {
  const texts = [block.setup, ...block.parts.flatMap(textsOf)];
  const spans = texts.flatMap((t) => (t.match(SPAN) ?? []).map(normalise));
  return [...new Set(spans.filter((s) => /\d/.test(s) && !NUMBER_ONLY.test(s.slice(1, -1))))];
}

/** The Jaccard index of two sets of spans; 0 when both are empty. */
export function similarity(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  const shared = [...left].filter((s) => right.has(s)).length;
  const total = left.size + right.size - shared;
  return total === 0 ? 0 : shared / total;
}

/** Value answers as numbers and expression answers as normalised text, in part order. */
function answersOf(block: Block): Array<number | string> {
  return block.parts.flatMap((p): Array<number | string> =>
    p.kind === "value" ? [p.answer] : p.kind === "expression" ? [normalise(p.answer)] : []);
}

const sameAnswer = (a: number | string, b: number | string): boolean =>
  typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) <= SAME_NUMBER * Math.max(Math.abs(a), Math.abs(b))
    : a === b;

const distinctive = (a: number | string): boolean =>
  typeof a === "number" ? !COMMON_VALUES.includes(Math.abs(a)) : a.length >= LONG_EXPRESSION;

/**
 * Whether `block` is a near-copy of one of `earlier`: similarity at REPEAT_AT with at least two spans, or the same
 * ordered value and expression answers with at least one of them distinctive. `of` is the index in `earlier` of the
 * closest match, `score` the highest similarity.
 */
export function isRepeat(block: Block, earlier: Block[]): { repeat: boolean; of: number | null; score: number } {
  const mine = fingerprint(block);
  const answers = answersOf(block);
  let score = 0;
  let of: number | null = null;
  let best = -1;
  earlier.forEach((other, i) => {
    const s = similarity(mine, fingerprint(other));
    score = Math.max(score, s);
    const theirs = answersOf(other);
    const sameAnswers = answers.length > 0 && answers.length === theirs.length
      && answers.every((a, k) => sameAnswer(a, theirs[k]!)) && answers.some(distinctive);
    if (((s >= REPEAT_AT && mine.length >= MIN_SPANS) || sameAnswers) && s > best) {
      best = s;
      of = i;
    }
  });
  return { repeat: of !== null, of, score };
}
