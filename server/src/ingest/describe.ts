import type { Ask } from "../llm/ask.js";

/** Bump when the instructions or schema change in a way that should redo stored descriptions. */
export const DESCRIBE_VERSION = 1;

const INSTRUCTIONS = `\
This is a figure cut out of an exam page, with the question it belongs to below.
- printed: every label and value printed on the figure, each as its own entry, copied exactly, with maths as TeX between $ signs. Empty if nothing is printed.
- description: two or three sentences saying what the figure shows, written so that someone who cannot see it could follow the question.
- handwriting: true if anything on the figure is written by hand.
`;

const SCHEMA = {
  type: "object",
  properties: {
    printed: { type: "array", items: { type: "string" } },
    description: { type: "string" },
    handwriting: { type: "boolean" },
  },
  required: ["printed", "description", "handwriting"],
  additionalProperties: false,
};

export type Described = { printed: string[]; description: string; handwriting: boolean };

/** Ask the model what one figure crop shows and what is printed or handwritten on it. */
export async function describeFigure(args: { imagePath: string; context: string; courseId: number | null; ask: Ask }): Promise<Described> {
  const { imagePath, context, courseId, ask } = args;
  const reply = (await ask({
    step: "describe",
    courseId,
    content: [
      { type: "image", path: imagePath },
      { type: "text", text: `${INSTRUCTIONS}\nThe question the figure belongs to:\n${context}` },
    ],
    schema: SCHEMA,
    effort: "low",
    maxTokens: 2000,
  })) as Described;
  return { printed: reply.printed, description: reply.description, handwriting: reply.handwriting };
}
