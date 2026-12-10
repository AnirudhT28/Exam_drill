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
    expect(SOLVE_VERSION).toBe(3);
    expect(result).toEqual({
      parts: [{ label: "a", answer: "option 13", mistakes: [{ choice: "option 1", mistake: "forgot sign" }] }],
      unmatched: [],
      missing: [],
    });
    expect(text(fake)).toContain("(13) option 13");
    expect(text(fake)).toContain("For every other choice, name in a few words the mistake that leads to it.");
    expect(fake.requests[0]).toMatchObject({ step: "solve", courseId: 2 });
    expect(fake.requests[0]!.content[0]).toEqual({ type: "image", path: "/f.png" });
  });

  it("an out-of-range choice gives a null answer and no crash", async () => {
    const fake = new FakeAskSeq([{ parts: [{ label: "a", choice: 9, mistakes: [{ choice: 1, mistake: "m" }] }] }]);
    const result = await solveQuestion({ question: question([part("a", ["x", "y"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result).toEqual({ parts: [{ label: "a", answer: null, mistakes: [{ choice: "x", mistake: "m" }] }], unmatched: [], missing: ["a"] });
  });

  it("matches reply labels written with the word Part, case, spaces or a colon", async () => {
    const fake = new FakeAskSeq([{ parts: [
      { label: "Part 1", choice: 1, mistakes: [] },
      { label: " part 2: ", choice: 2, mistakes: [] },
    ] }]);
    const result = await solveQuestion({ question: question([part("1", ["x", "y"]), part("2", ["x", "y"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result.parts.map((r) => [r.label, r.answer])).toEqual([["1", "x"], ["2", "y"]]);
    expect(result.missing).toEqual([]);
    expect(text(fake)).toContain("exactly as it appears after the word Part");
  });

  it("a part whose own label is Part A still matches a reply Part A", async () => {
    const fake = new FakeAskSeq([{ parts: [{ label: "Part A", choice: 2, mistakes: [] }] }]);
    const result = await solveQuestion({ question: question([part("Part A", ["x", "y"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result.parts).toEqual([{ label: "Part A", answer: "y", mistakes: [] }]);
  });

  it("names the parts the reply left out and the reply labels that match no part", async () => {
    const fake = new FakeAskSeq([{ parts: [
      { label: "1", choice: 1, mistakes: [] },
      { label: "7", choice: 1, mistakes: [] },
    ] }]);
    const result = await solveQuestion({ question: question([part("1", ["x"]), part("2", ["x"]), part("3", ["x"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result.parts.map((r) => r.label)).toEqual(["1"]);
    expect(result.unmatched).toEqual(["7"]);
    expect(result.missing).toEqual(["2", "3"]);
  });

  it("a part replied twice keeps the reply with a usable answer", async () => {
    const fake = new FakeAskSeq([{ parts: [
      { label: "1", choice: 9, mistakes: [] },
      { label: "Part 1", choice: 2, mistakes: [] },
    ] }]);
    const result = await solveQuestion({ question: question([part("1", ["x", "y"])]), figurePaths: [], courseId: 2, ask: fake.ask });
    expect(result).toEqual({ parts: [{ label: "1", answer: "y", mistakes: [] }], unmatched: [], missing: [] });
  });
});
