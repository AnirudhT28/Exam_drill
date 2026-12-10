import type { Ask } from "../llm/ask.js";

const INSTRUCTIONS = `\
Two answers to the same exam question part are given below. Decide whether they are the same answer: mathematically equal, or stating the same result, allowing for different but equal forms, ordering and notation. They are not the same if one is more specific than the other in a way the question asks about, or if they differ in value, sign, limits or units.`;

const SCHEMA = {
  type: "object",
  properties: { equivalent: { type: "boolean" }, reason: { type: "string" } },
  required: ["equivalent", "reason"],
  additionalProperties: false,
};

/** Whether the verifier's written answer says the same as the key. `setup` is the block's setup. Anything but a clear yes is no. */
export async function judgeEquivalent(args: { setup: string; prompt: string; key: string; answer: string; courseId: number; ask: Ask }): Promise<boolean> {
  const { setup, prompt, key, answer, courseId, ask } = args;
  const text = `${INSTRUCTIONS}\n\nSetup:\n${setup}\n\nQuestion part:\n${prompt}\n\nAnswer 1:\n${key}\n\nAnswer 2:\n${answer}`;
  const reply = await ask({ step: "judge", courseId, content: [{ type: "text", text }], schema: SCHEMA, effort: "low", maxTokens: 2000 });
  return typeof reply === "object" && reply !== null && (reply as { equivalent?: unknown }).equivalent === true;
}
