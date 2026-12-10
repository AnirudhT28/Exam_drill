import type { Ask, Content } from "../llm/ask.js";
import { renderPages } from "../pdf/render.js";
import type { StoredQuestion } from "../types.js";
import { normalLabel, normalRef } from "./labels.js";

/** Bump when the instructions or schema change in a way that should redo stored answers. */
export const PAIR_VERSION = 1;

const INSTRUCTIONS = `\
Above are the pages of a solution copy: the same exam paper with handwritten answers. Below is a list of the questions on the blank paper. Each has an id, an optional setup (the shared text or data), and parts, each with a label and the start of its prompt.

For every part in the list, find the place in the solution copy where the same question content appears, and read the handwritten final answer and working steps there.

- Match on content: compare the setup and prompt text with what is printed in the solution copy. The question number is only a hint, because the solution copy may number its questions differently from the blank paper. Never match by page position either; page counts and layouts may differ.
- Give id and label exactly as listed, even if the solution copy prints a different number.
- answer is the final answer as written, with maths as TeX between $ signs. steps is the working, one entry per line or step, empty if there is none.
- Set legible to false if you could not read the answer with confidence.
- Leave out any part that has no handwritten answer. Do not invent answers, and do not return ids or labels that are not in the list.

Questions:
`;

const SCHEMA = {
  type: "object",
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          label: { type: "string" },
          answer: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          legible: { type: "boolean" },
        },
        required: ["id", "label", "answer", "steps", "legible"],
        additionalProperties: false,
      },
    },
  },
  required: ["answers"],
  additionalProperties: false,
};

type Reply = { answers: Array<{ id: string; label: string; answer: string; steps: string[]; legible: boolean }> };
export type PairedAnswer = { partId: number; answer: string; steps: string[]; legible: boolean };

/** Read the handwritten answers in a solution copy and attach them to the parts of the blank copy by content. */
export async function extractAnswers(args: {
  solutionPdf: string;
  questions: StoredQuestion[];
  workDir: string;
  courseId: number;
  ask: Ask;
}): Promise<{ answers: PairedAnswer[]; unmatched: number[]; unknown: Array<{ id: string; label: string }> }> {
  const { solutionPdf, questions, workDir, courseId, ask } = args;
  const listing = questions.map((q) => ({
    id: q.ref,
    setup: q.setup.slice(0, 400),
    parts: q.parts.map((p) => ({ label: p.label, prompt: p.prompt.slice(0, 200) })),
  }));
  // The first part with a given ref and label is the one that receives the answer.
  const listed = questions.flatMap((q) => q.parts.map((p) => ({ ref: q.ref, label: p.label, partId: p.id })));
  const partIdOf = (id: string, label: string): number | undefined =>
    (listed.find((l) => l.ref === id && l.label === label)
      ?? listed.find((l) => normalRef(l.ref) === normalRef(id) && normalLabel(l.label) === normalLabel(label)))?.partId;

  const content: Content = [];
  const pages = await renderPages(solutionPdf, workDir);
  pages.forEach((path, i) => {
    content.push({ type: "text", text: `Page ${i + 1}` });
    content.push({ type: "image", path });
  });
  content.push({ type: "text", text: INSTRUCTIONS + JSON.stringify(listing) });

  const reply = (await ask({ step: "pair", courseId, content, schema: SCHEMA })) as Reply;
  const paired = new Set<number>();
  const answers: PairedAnswer[] = [];
  const unknown: Array<{ id: string; label: string }> = [];
  for (const a of reply.answers) {
    const partId = partIdOf(a.id, a.label);
    if (partId === undefined) unknown.push({ id: a.id, label: a.label });
    if (partId === undefined || paired.has(partId)) continue;
    paired.add(partId);
    answers.push({ partId, answer: a.answer, steps: a.steps, legible: a.legible });
  }
  const unmatched = questions.flatMap((q) => q.parts.map((p) => p.id)).filter((id) => !paired.has(id));
  return { answers, unmatched, unknown };
}
