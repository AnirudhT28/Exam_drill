import type { AskRequest } from "../src/llm/ask.js";
import { ANGLES, QUESTIONS } from "./angleFixture.js";

/** The course data inside an angle request. */
export type AngleInput = {
  question_type: string;
  present_angles: Array<{ name: string; description: string }>;
  earlier_angles: Array<{ key: string; name: string; description: string }>;
  questions: Array<{ setup: string; parts: Array<{ id: string; label: string; answer: string | null }> }>;
};

export function inputOf(request: Pick<AskRequest, "content">): AngleInput {
  const text = request.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  return JSON.parse(text.slice(text.indexOf("\n{") + 1)) as AngleInput;
}

/** What a model that agrees with the fixture's hand-written map would reply to an angle request. */
export function fixtureReply(request: Pick<AskRequest, "content">) {
  const input = inputOf(request);
  const mine = ANGLES.filter((a) => a.type === input.question_type);
  const keyOf = (key: string) => {
    if (mine.some((a) => a.key === key)) return key;
    const { name, description } = ANGLES.find((a) => a.key === key)!;
    // Matched by name: a test may have reworded an earlier angle's description.
    return input.earlier_angles.find((e) => e.name === name)?.key ?? `missing: ${description}`;
  };
  return {
    angles: mine.map((a) => ({ key: a.key, name: a.name, description: a.description, mistakes: [...a.mistakes], requires: a.requires.map(keyOf) })),
    parts: input.questions.flatMap((q) => {
      const written = QUESTIONS.find((x) => x.setup === q.setup)!;
      return q.parts.map((p) => ({ id: p.id, angle: written.parts.find((x) => x.label === p.label)!.angle }));
    }),
  };
}
