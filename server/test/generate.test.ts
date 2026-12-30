import { describe, expect, it } from "vitest";
import { GENERATE_VERSION, generateBlock, summaryOf } from "../src/drill/generate.js";
import { BLOCK_SCHEMA } from "../src/drill/block.js";
import type { GenerationSource, StoredFigure, StoredPart, StoredQuestion } from "../src/types.js";
import { FakeAskSeq } from "./fixtures.js";

const part = (over: Partial<StoredPart> = {}): StoredPart => ({
  id: 1, questionId: 1, position: 0, label: "a", prompt: "Find $x$.", kind: "value", choices: [], points: 2,
  officialAnswer: "42", officialSteps: null, answerLegible: true, unofficialAnswer: null, mistakes: null, figures: [], ...over,
});
const question = (n: number, parts: StoredPart[] = [part()]): StoredQuestion => ({
  id: n, paperId: 1, position: n, ref: String(n), firstNumber: n, setup: `Setup number ${n}.`, typeId: 1, parts, figures: [],
});
const figure = (over: Partial<StoredFigure> = {}): StoredFigure => ({
  id: 1, questionId: 1, partId: null, position: 0, page: 1, box: [0, 0, 1, 1], startBox: [0, 0, 1, 1], source: "region",
  slots: [], verdict: "ok", reason: null, imagePath: "/tmp/fig.png", printed: ["$5$ m", "$A$"], description: "A beam on two supports.",
  marked: false, excluded: false, ...over,
});
const source = (over: Partial<GenerationSource> = {}): GenerationSource => ({
  typeId: 1, typeName: "Beams", topicName: "Statics", toolkit: ["sum of moments is zero"], usualMistakes: ["wrong sign"],
  kinds: ["value"], references: [question(1), question(2), question(3), question(4)], figures: [], needsFigure: false, plain: [], ...over,
});

async function run(over: Partial<Parameters<typeof generateBlock>[0]> = {}) {
  const fake = new FakeAskSeq([{ setup: "s", parts: [] }]);
  const reply = await generateBlock({ source: source(), figure: null, difficulty: "exam", avoid: [], courseId: 7, ask: fake.ask, ...over });
  return { fake, reply, request: fake.requests[0]!, text: (fake.requests[0]!.content.at(-1) as { text: string }).text };
}

describe("generateBlock", () => {
  it("is a versioned generate step with the block schema, returning the raw reply", async () => {
    const { request, reply } = await run();
    expect(GENERATE_VERSION).toBe(3);
    expect(request).toMatchObject({ step: "generate", courseId: 7, schema: BLOCK_SCHEMA, effort: "medium" });
    expect(reply).toEqual({ setup: "s", parts: [] });
  });

  it("asks for four hints per part that never state the answer, the fourth being only the first step", async () => {
    const { text } = await run();
    expect(text).toContain("hints is exactly four hints for the part");
    for (const rung of ["(1) where to look", "(2) what kind of problem this is, without naming a rule", "(3) the rule the part needs, by name", "(4) the first step of the solution, and only the first step"]) {
      expect(text).toContain(rung);
    }
    expect(text).toContain("No hint may state the answer, say which choice is correct, or rule a choice out.");
  });

  it("the request shows the figure image first, at most 3 references, and their official answers", async () => {
    const refs = [question(1, [part({ officialAnswer: "ANSWER-ONE" })]), question(2), question(3), question(4, [part({ prompt: "FOURTH-PROMPT" })])];
    const { request, text } = await run({ source: source({ references: refs, figures: [figure()], needsFigure: true }), figure: figure() });
    expect(request.content).toHaveLength(2);
    expect(request.content[0]).toEqual({ type: "image", path: "/tmp/fig.png" });
    expect(request.content[1]!.type).toBe("text");
    expect(text).toContain("Setup number 3.");
    expect(text).not.toContain("Setup number 4.");
    expect(text).not.toContain("FOURTH-PROMPT");
    expect(text).toContain("ANSWER-ONE");
    expect(text).toContain("A beam on two supports.");
    expect(text).toContain("$5$ m");
    expect(text.startsWith("Write one new exam question block")).toBe(true);
  });

  it("without a figure the request has no image and says there is none; with slots it lists them", async () => {
    const none = await run();
    expect(none.request.content).toHaveLength(1);
    expect(none.text).toContain("There is no figure. Do not refer to one.");
    const slotted = await run({ figure: figure({ slots: ["(A)", "(B)"] }) });
    expect(slotted.text).toContain("The figure shown above will be shown to the student");
    expect(slotted.text).toContain("The figure is a set of pictured options labelled (A), (B).");
    expect(slotted.text).not.toContain("There is no figure");
  });

  it("the topic, toolkit, usual mistakes, kinds, avoid list and difficulty are in the request", async () => {
    const { text } = await run({ difficulty: "stretch", avoid: ["a beam of length 5 m"] });
    for (const piece of ["Statics", "Beams", "sum of moments is zero", "wrong sign", "stretch", "a beam of length 5 m"]) expect(text).toContain(piece);
    expect((await run({ avoid: [] })).text).toContain("exam");
  });

  it("avoid entries are the setup and prompts, cut to 400 characters", () => {
    const block = { setup: "Setup $a+b$.", parts: [
      { label: "a", prompt: "First?", kind: "value" as const, answer: 1, unit: "", tolerance: 0.02, steps: ["SECRET"], decidingStep: "SECRET" },
      { label: "b", prompt: "Second?", kind: "expression" as const, answer: "KEY", steps: ["SECRET"], decidingStep: "SECRET" },
    ] };
    expect(summaryOf(block)).toBe("Setup $a+b$. First? Second?");
    expect(summaryOf({ ...block, setup: "x".repeat(500) })).toHaveLength(400);
  });

  it("recent chat questions go in under their own heading, one per line; with none the request is the same as without the argument", async () => {
    const heading = "What this student asked the chat on this topic recently (write a question that exercises what they were unsure about; do not mention the chat):";
    const plain = (await run()).text;
    expect(plain).not.toContain("asked the chat");
    expect((await run({ asked: [] })).text).toBe(plain);
    const { text } = await run({ asked: ["Why is the sign\nnegative?", "What is a moment?"] });
    expect(text).toContain(`${heading}\n  - Why is the sign negative?\n  - What is a moment?\n\nDifficulty: exam`);
    expect(text.replace(`${heading}\n  - Why is the sign negative?\n  - What is a moment?\n\n`, "")).toBe(plain);
  });

  it("the instructions tell the model to differ from every question already asked", async () => {
    const { text } = await run();
    expect(text).toContain("The list of questions already asked shows what this student has seen: use a different function, region, curve or set of numbers from every one of them, not the same one reworded.");
  });
});
