import type { Block, Part } from "./block.js";

/** A block at least this similar to an earlier one is a repeat. */
export const REPEAT_AT = 0.6;
/** With the same answers, a block at least this similar is already a repeat. */
const SAME_ANSWERS_AT = 0.3;
const MIN_SPAN = 4;
const SAME_NUMBER = 1e-9;

const SPAN = /\$[^$]+\$/g;

function textsOf(part: Part): string[] {
  const texts = [part.prompt];
  if (part.kind === "choice") texts.push(...part.choices);
  else if (part.kind !== "value") texts.push(part.answer);
  return texts;
}

/**
 * The block's maths: every `$…$` span in the setup, prompts, choices and answers, whitespace removed and lower-cased,
 * without duplicates. Spans shorter than 4 characters (the `$`s included) are dropped.
 */
export function fingerprint(block: Block): string[] {
  const texts = [block.setup, ...block.parts.flatMap(textsOf)];
  const spans = texts.flatMap((t) => (t.match(SPAN) ?? []).map((s) => s.replace(/\s+/g, "").toLowerCase()));
  return [...new Set(spans.filter((s) => s.length >= MIN_SPAN))];
}

/** The Jaccard index of two sets of spans; 0 when both are empty. */
export function similarity(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  const shared = [...left].filter((s) => right.has(s)).length;
  const total = left.size + right.size - shared;
  return total === 0 ? 0 : shared / total;
}

/** Value answers as numbers and expression answers as text without whitespace, in part order. */
function answersOf(block: Block): Array<number | string> {
  return block.parts.flatMap((p): Array<number | string> =>
    p.kind === "value" ? [p.answer] : p.kind === "expression" ? [p.answer.replace(/\s+/g, "")] : []);
}

const sameAnswer = (a: number | string, b: number | string): boolean =>
  typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) <= SAME_NUMBER * Math.max(Math.abs(a), Math.abs(b))
    : a === b;

/**
 * Whether `block` is a near-copy of one of `earlier`: similar at REPEAT_AT, or similar at 0.3 with the same ordered
 * value and expression answers. `of` is the index in `earlier` of the closest repeat, `score` the highest similarity.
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
    const sameAnswers = answers.length > 0 && answers.length === theirs.length && answers.every((a, k) => sameAnswer(a, theirs[k]!));
    if ((s >= REPEAT_AT || (sameAnswers && s >= SAME_ANSWERS_AT)) && s > best) {
      best = s;
      of = i;
    }
  });
  return { repeat: of !== null, of, score };
}
