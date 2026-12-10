import type { Ask } from "../llm/ask.js";
import type { StoredQuestion } from "../types.js";

/** Bump when the instructions or schema change in a way that should redo stored solutions. */
export const SOLVE_VERSION = 2;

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

/** A label without surrounding space, a leading "Part", or a trailing colon or full stop. */
const normalLabel = (label: string): string => label.trim().replace(/^part\s*/i, "").replace(/[:.]\s*$/, "").trim();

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

/** Ask the model which choice is right for each part and what mistake leads to each other choice. */
export async function solveQuestion(args: {
  question: StoredQuestion;
  figurePaths: string[];
  courseId: number;
  ask: Ask;
}): Promise<Array<{ label: string; answer: string | null; mistakes: Array<{ choice: string; mistake: string }> }>> {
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
  return reply.parts.flatMap((replied) => {
    const part = question.parts.find((p) => p.label === replied.label)
      ?? question.parts.find((p) => normalLabel(p.label) === normalLabel(replied.label));
    if (!part) return [];
    const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= part.choices.length;
    return [{
      label: part.label,
      answer: inRange(replied.choice) ? part.choices[replied.choice - 1]! : null,
      mistakes: replied.mistakes
        .filter((m) => inRange(m.choice) && m.choice !== replied.choice)
        .map((m) => ({ choice: part.choices[m.choice - 1]!, mistake: m.mistake })),
    }];
  });
}
