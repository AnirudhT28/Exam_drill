import type { Ask } from "../llm/ask.js";
import { OverCeiling } from "../llm/ask.js";
import type { Evidence } from "../types.js";
import type { Block, Part } from "./block.js";
import { judgeEquivalent } from "./judge.js";
import { evidenceOf } from "./level.js";
import { withinTolerance } from "./verify.js";

export type Answer = { label: string; choice?: number; text?: string; selfMark?: boolean };

/** The reason given for a part whose judge request failed; such a block is neutral evidence. */
export const NOT_GRADED = "could not be graded";
/** The reasons given for a self-marked part. */
export const SELF_MARKED = { right: "marked right by the student", wrong: "marked wrong by the student" } as const;

const NUMBER = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i;

/** A small recursive-descent parser for the accepted number forms. No eval. */
class NumberParser {
  private at = 0;
  private lastWasPi = false;
  constructor(private readonly s: string) {}

  parse(): number | null {
    const v = this.expression();
    return v !== null && this.at === this.s.length && Number.isFinite(v) ? v : null;
  }

  private peek(): string {
    return this.s.slice(this.at);
  }

  private expression(): number | null {
    let sign = 1;
    if (this.peek()[0] === "+" || this.peek()[0] === "-") sign = this.s[this.at++] === "-" ? -1 : 1;
    let value = this.product();
    if (value === null) return null;
    if (this.peek()[0] === "/") {
      this.at++;
      // A denominator is one factor; anything juxtaposed after it without parentheses is ambiguous and fails the parse.
      const denominator = this.factor();
      if (denominator === null || denominator === 0) return null;
      value /= denominator;
      if (!Number.isFinite(value)) return null;
    }
    return sign * value;
  }

  private product(): number | null {
    let value = this.factor();
    if (value === null) return null;
    for (;;) {
      const rest = this.peek();
      let next: number | null;
      if (rest[0] === "*") {
        this.at++;
        next = this.factor();
      } else if (rest.startsWith("pi") && !this.lastWasPi) {
        next = this.factor();
      } else {
        return value;
      }
      if (next === null) return null;
      value *= next;
      if (!Number.isFinite(value)) return null;
    }
  }

  private factor(): number | null {
    const rest = this.peek();
    let base: number;
    this.lastWasPi = false;
    if (rest.startsWith("pi")) {
      this.at += 2;
      this.lastWasPi = true;
      return Math.PI;
    } else if (rest[0] === "(") {
      this.at++;
      const inner = this.expression();
      if (inner === null || this.peek()[0] !== ")") return null;
      this.at++;
      base = inner;
    } else {
      const m = NUMBER.exec(rest);
      if (!m) return null;
      this.at += m[0].length;
      base = Number(m[0]);
    }
    if (!Number.isFinite(base)) return null;
    const power = /^\^([+-]?\d+)/.exec(this.peek());
    if (power) {
      this.at += power[0].length;
      base = base ** Number(power[1]);
      if (!Number.isFinite(base)) return null;
    }
    return base;
  }
}

/**
 * Reads each comma as a decimal mark, or gives null when that is not safe: more than one comma, a comma beside a ".",
 * or a leading 1 to 3 digits (not "0") with exactly three after the comma, which may be a thousands separator.
 */
function withDecimalCommas(s: string): string | null {
  let ambiguous = false;
  const out = s.replace(/[\d.,]+/g, (run) => {
    if (!run.includes(",")) return run;
    const pieces = run.split(",");
    const [before, after] = pieces as [string, string];
    if (pieces.length !== 2 || run.includes(".") || (/^(?!0$)\d{1,3}$/.test(before) && /^\d{3}$/.test(after))) ambiguous = true;
    return run.replace(",", ".");
  });
  return ambiguous ? null : out;
}

function parseExact(text: string): number | null {
  const s = withDecimalCommas(text
    .trim()
    .trim()
    .replace(/π|\\pi/g, "pi")
    .replace(/×|\\times/g, "*")
    .replace(/(\d)\s*x\s*(?=\d)/g, "$1*")
    .replace(/\s+/g, ""));
  return s === null || s === "" ? null : new NumberParser(s).parse();
}

/** A number, an exact form with pi, or a simple fraction; a trailing unit word is ignored. Anything else is null. */
export function parseNumber(text: string): number | null {
  const whole = parseExact(text);
  if (whole !== null) return whole;
  const unit = /^(.*\S)\s+([A-Za-z]+)$/.exec(text.trim());
  if (unit && !/^(pi|e|x)$/i.test(unit[2] as string)) return parseExact(unit[1] as string);
  return null;
}

type PartResult = { label: string; right: boolean; reason: string };

async function gradePart(part: Part, answer: Answer | undefined, block: Block, courseId: number, ask: Ask): Promise<PartResult & { failed?: boolean }> {
  const done = (right: boolean, reason: string) => ({ label: part.label, right, reason });
  if (!answer) return done(false, "no answer");
  switch (part.kind) {
    case "choice":
      if (typeof answer.choice !== "number") return done(false, "no answer");
      return answer.choice === part.correct ? done(true, "correct choice") : done(false, "not the correct choice");
    case "value": {
      const v = typeof answer.text === "string" ? parseNumber(answer.text) : null;
      if (v === null) return done(false, answer.text?.trim() ? "not a number" : "no answer");
      return withinTolerance(v, part.answer, part.tolerance) ? done(true, "within tolerance") : done(false, "outside tolerance");
    }
    case "expression": {
      const text = answer.text?.trim() ?? "";
      if (text === "") return done(false, "no answer");
      try {
        const same = await judgeEquivalent({ setup: block.setup, prompt: part.prompt, key: part.answer, answer: text, courseId, ask });
        return same ? done(true, "equivalent to the key") : done(false, "not equivalent to the key");
      } catch (e) {
        if (e instanceof OverCeiling) throw e;
        return { ...done(false, NOT_GRADED), failed: true };
      }
    }
    case "self_marked":
      if (typeof answer.selfMark !== "boolean") return done(false, "no answer");
      return answer.selfMark ? done(true, SELF_MARKED.right) : done(false, SELF_MARKED.wrong);
  }
}

/** Grades every part; a judge failure (other than OverCeiling, which propagates) makes the block's evidence neutral. */
export async function gradeBlock(args: { block: Block; answers: Answer[]; courseId: number; ask: Ask }): Promise<{ parts: PartResult[]; evidence: Evidence }> {
  const { block, answers, courseId, ask } = args;
  const graded: Array<PartResult & { failed?: boolean }> = [];
  for (const part of block.parts) {
    graded.push(await gradePart(part, answers.find((a) => a.label === part.label), block, courseId, ask));
  }
  const parts = graded.map(({ label, right, reason }) => ({ label, right, reason }));
  const evidence = graded.some((g) => g.failed) ? "neutral" : evidenceOf(parts.map((p) => p.right));
  return { parts, evidence };
}
