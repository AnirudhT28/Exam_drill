import type { Ask } from "../llm/ask.js";
import type { StoredQuestion } from "../types.js";
import { normalLabel } from "./labels.js";

/** Bump when the instructions or schema change in a way that should redo stored solutions. */
export const SOLVE_VERSION = 3;

const INSTRUCTIONS = `\
Answer each part of the question below. For every part, give its label and the number of the choice you pick.
Give each label exactly as it appears after the word Part, without the word Part.
For every other choice, name in a few words the mistake that leads to it.
`;

const SCHEMA = {
  type: "object",
  properties: {
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          choice: { type: "integer" },
          mistakes: {
            type: "array",
            items: {
              type: "object",
              properties: { choice: { type: "integer" }, mistake: { type: "string" } },
              required: ["choice", "mistake"],
              additionalProperties: false,
            },
          },
        },
        required: ["label", "choice", "mistakes"],
        additionalProperties: false,
      },
    },
  },
  required: ["parts"],
  additionalProperties: false,
};

type Reply = { parts: Array<{ label: string; choice: number; mistakes: Array<{ choice: number; mistake: string }> }> };

function questionText(question: StoredQuestion): string {
  const lines: string[] = [];
  if (question.setup) lines.push(question.setup);
  for (const part of question.parts) {
    lines.push(`Part ${part.label}: ${part.prompt}`);
    part.choices.forEach((choice, i) => lines.push(`  (${i + 1}) ${choice}`));
  }
  return lines.join("\n");
}

export type SolvedPart = { label: string; answer: string | null; mistakes: Array<{ choice: string; mistake: string }> };
export type Solved = {
  /** One entry per part the reply answered, under the part's own label. */
  parts: SolvedPart[];
  /** Reply labels that matched no part. */
  unmatched: string[];
  /** Labels of the parts with no usable answer: left out of the reply, or given a choice out of range. */
  missing: string[];
};

/** Ask the model which choice is right for each part and what mistake leads to each other choice. */
export async function solveQuestion(args: {
  question: StoredQuestion;
  figurePaths: string[];
  courseId: number;
  ask: Ask;
}): Promise<Solved> {
  const { question, figurePaths, courseId, ask } = args;
  const reply = (await ask({
    step: "solve",
    courseId,
    content: [
      ...figurePaths.map((path) => ({ type: "image" as const, path })),
      { type: "text", text: `${INSTRUCTIONS}\n${questionText(question)}` },
    ],
    schema: SCHEMA,
  })) as Reply;
  // A part replied more than once keeps its first reply with a usable answer, or else its first reply.
  const byLabel = new Map<string, SolvedPart>();
  const unmatched: string[] = [];
  for (const replied of reply.parts) {
    const part = question.parts.find((p) => p.label === replied.label)
      ?? question.parts.find((p) => normalLabel(p.label) === normalLabel(replied.label));
    if (!part) {
      unmatched.push(replied.label);
      continue;
    }
    const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= part.choices.length;
    const solved = {
      label: part.label,
      answer: inRange(replied.choice) ? part.choices[replied.choice - 1]! : null,
      mistakes: replied.mistakes
        .filter((m) => inRange(m.choice) && m.choice !== replied.choice)
        .map((m) => ({ choice: part.choices[m.choice - 1]!, mistake: m.mistake })),
    };
    const earlier = byLabel.get(part.label);
    if (!earlier || (earlier.answer === null && solved.answer !== null)) byLabel.set(part.label, solved);
  }
  const parts = question.parts.flatMap((p) => byLabel.get(p.label) ?? []);
  const missing = question.parts.filter((p) => byLabel.get(p.label)?.answer == null).map((p) => p.label);
  return { parts, unmatched, missing };
}
