import { describe, expect, it } from "vitest";
import { SOLVE_VERSION, solveQuestion } from "../src/ingest/solve.js";
import type { StoredPart, StoredQuestion } from "../src/types.js";
import { FakeAskSeq } from "./fixtures.js";

const part = (label: string, choices: string[]): StoredPart => ({
  id: 1, questionId: 1, position: 0, label, prompt: `prompt ${label}`, kind: "choice", choices, points: null,
  officialAnswer: null, officialSteps: null, answerLegible: null, unofficialAnswer: null, mistakes: null, figures: [],
});
const question = (parts: StoredPart[]): StoredQuestion => ({
  id: 1, paperId: 1, position: 0, ref: "1", firstNumber: 1, setup: "the setup", typeId: null, parts, figures: [],
});
const text = (fake: FakeAskSeq) => fake.requests[0]!.content.map((c) => (c.type === "text" ? c.text : "")).join("");

describe("solveQuestion", () => {
  it("thirteen choices are all listed, and choice 13 can be the answer", async () => {
    const choices = Array.from({ length: 13 }, (_, i) => `option ${i + 1}`);
    const fake = new FakeAskSeq([{ parts: [{ label: "a", choice: 13, mistakes: [{ choice: 1, mistake: "forgot sign" }, { choice: 13, mistake: "same" }, { choice: 14, mistake: "far" }] }] }]);
    const result = await solveQuestion({ question: question([part("a", choices)]), figurePaths: ["/f.png"], courseId: 2, ask: fake.ask });
    expect(SOLVE_VERSION).toBe(1);
    expect(result).toEqual([{ label: "a", answer: "option 13", mistakes: [{ choice: "option 1", mistake: "forgot sign" }] }]);
    expect(text(fake)).toContain("(13) option 13");
    expect(text(fake)).toContain("For every other choice, name in a few words the mistake that leads to it.");
    expect(fake.requests[0]).toMatchObject({ step: "solve", courseId: 2 });
    expect(fake.requests[0]!.content[0]).toEqual({ type: "image", path: "/f.png" });
  });

  it("an out-of-range choice gives a null answer and no crash", async () => {
    const fake = new FakeAskSeq([{ parts: [{ label: "a", choice: 9, mistakes: [{ choice: 1, mistake: "m" }] }] }]);
    const result = await solveQuestion({ question: question([part("a", ["x", "y"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result).toEqual([{ label: "a", answer: null, mistakes: [{ choice: "x", mistake: "m" }] }]);
  });
});
