import type { AskRequest } from "../src/llm/ask.js";
import { ANGLES, QUESTIONS } from "./angleFixture.js";

/** The course data inside an angle request. */
export type AngleInput = {
  question_type: string;
  present_angles: Array<{ name: string; description: string }>;
  other_types: Array<{ question_type: string; questions: Array<{ setup: string; parts: Array<{ id: string; label: string; prompt: string; needs?: string[] }> }> }>;
  questions: Array<{ setup: string; parts: Array<{ id: string; label: string; answer: string | null }> }>;
};

export function inputOf(request: Pick<AskRequest, "content">): AngleInput {
  const text = request.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  return JSON.parse(text.slice(text.indexOf("\n{") + 1)) as AngleInput;
}

/** The hand-written question a shown one is; a setup may be shown cut. */
const writtenAs = (setup: string) => QUESTIONS.find((x) => x.setup.startsWith(setup.replace(/…$/, "")))!;

/** What a model that agrees with the fixture's hand-written map would reply to an angle request. */
export function fixtureReply(request: Pick<AskRequest, "content">) {
  const input = inputOf(request);
  const mine = ANGLES.filter((a) => a.type === input.question_type);
  // An angle of another type is named by the first part shown that is on it.
  const elsewhere = input.other_types.flatMap((t) => t.questions.flatMap((q) => q.parts.map((p) => ({ id: p.id, angle: writtenAs(q.setup).parts.find((x) => x.label === p.label)!.angle }))));
  const keyOf = (key: string) => (mine.some((a) => a.key === key) ? key : elsewhere.find((p) => p.angle === key)?.id ?? `missing: ${key}`);
  return {
    angles: mine.map((a) => ({ key: a.key, name: a.name, description: a.description, mistakes: [...a.mistakes], requires: a.requires.map(keyOf) })),
    parts: input.questions.flatMap((q) => q.parts.map((p) => ({ id: p.id, angle: writtenAs(q.setup).parts.find((x) => x.label === p.label)!.angle }))),
  };
}
