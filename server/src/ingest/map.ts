import type { Ask } from "../llm/ask.js";
import type { ExamMap, ExtractedQuestion } from "../types.js";

export { topicShares } from "../db/records.js";

const INSTRUCTIONS = `\
Below are all the questions from several exam papers, as JSON. Each question has a key written "<paper>:<id>".

Group the questions into topics by what is being tested.

- Every question key must appear in exactly one topic, and in exactly one type within that topic.
- A type is a recurring question shape: the same setup and the same kind of asks, with different numbers.
- toolkit lists the rules or formulas the topic needs.
- usual_mistakes names the error behind each typical wrong choice.
- Use the keys exactly as given. Do not invent keys.

Questions:
`;

const TYPE = {
  type: "object",
  properties: { name: { type: "string" }, question_ids: { type: "array", items: { type: "string" } } },
  required: ["name", "question_ids"],
  additionalProperties: false,
};

const TOPIC = {
  type: "object",
  properties: {
    name: { type: "string" },
    question_ids: { type: "array", items: { type: "string" } },
    types: { type: "array", items: TYPE },
    toolkit: { type: "array", items: { type: "string" } },
    usual_mistakes: { type: "array", items: { type: "string" } },
  },
  required: ["name", "question_ids", "types", "toolkit", "usual_mistakes"],
  additionalProperties: false,
};

const SCHEMA = {
  type: "object",
  properties: { topics: { type: "array", items: TOPIC } },
  required: ["topics"],
  additionalProperties: false,
};

type Reply = {
  topics: Array<{ name: string; toolkit: string[]; usual_mistakes: string[]; types: Array<{ name: string; question_ids: string[] }> }>;
};

const UNSORTED = "Unsorted";

/** Make a map valid against the real keys: first place wins, unknown keys go, missing keys land in Unsorted, empties go. */
export function repairMap(map: ExamMap, keys: string[]): { map: ExamMap; moved: string[] } {
  const known = new Set(keys);
  const placed = new Set<string>();
  const moved: string[] = [];
  const topics = map.topics.map((topic) => ({
    ...topic,
    types: topic.types.map((type) => ({
      ...type,
      questionKeys: type.questionKeys.filter((key) => {
        if (known.has(key) && !placed.has(key)) {
          placed.add(key);
          return true;
        }
        moved.push(key);
        return false;
      }),
    })).filter((type) => type.questionKeys.length > 0),
  })).filter((topic) => topic.types.length > 0);
  const missing = keys.filter((key) => !placed.has(key));
  if (missing.length > 0) {
    moved.push(...missing);
    topics.push({ name: UNSORTED, toolkit: [], usualMistakes: [], types: [{ name: UNSORTED, questionKeys: missing }] });
  }
  return { map: { topics }, moved };
}

/** Ask the model to group every question into topics and types, then repair the result; `moved` is what the repair touched. */
export async function buildMap(args: {
  questions: Array<{ key: string; question: ExtractedQuestion }>;
  courseId: number;
  ask: Ask;
}): Promise<{ map: ExamMap; moved: string[] }> {
  const { questions, courseId, ask } = args;
  const payload = questions.map(({ key, question }) => ({
    key,
    setup: question.setup,
    parts: question.parts.map((p) => ({ label: p.label, prompt: p.prompt, kind: p.kind, choices: p.choices })),
  }));
  const reply = (await ask({
    step: "map",
    courseId,
    content: [{ type: "text", text: INSTRUCTIONS + JSON.stringify(payload) }],
    schema: SCHEMA,
  })) as Reply;
  const raw: ExamMap = {
    topics: reply.topics.map((t) => ({
      name: t.name,
      toolkit: t.toolkit,
      usualMistakes: t.usual_mistakes,
      types: t.types.map((ty) => ({ name: ty.name, questionKeys: ty.question_ids })),
    })),
  };
  return repairMap(raw, questions.map((q) => q.key));
}
