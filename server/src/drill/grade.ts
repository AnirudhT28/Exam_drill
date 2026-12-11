import type { Ask } from "../llm/ask.js";
import { OverCeiling } from "../llm/ask.js";
import type { Evidence } from "../types.js";
import type { Block, Part } from "./block.js";
import { judgeEquivalent } from "./judge.js";
import { evidenceOf } from "./level.js";
import { NOT_READ, parseNumber } from "./number.js";
import { withinTolerance } from "./verify.js";

export type Answer = { label: string; choice?: number; text?: string; selfMark?: boolean };

/** The reason given for a part whose judge request failed; such a block is neutral evidence. */
export const NOT_GRADED = "could not be graded";
/** The reasons given for a self-marked part. */
export const SELF_MARKED = { right: "marked right by the student", wrong: "marked wrong by the student" } as const;
export { parseNumber } from "./number.js";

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
      if (v === null) return done(false, answer.text?.trim() ? NOT_READ : "no answer");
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
