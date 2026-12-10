import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAIR_VERSION, extractAnswers } from "../src/ingest/pair.js";
import { StoppedEarly } from "../src/llm/ask.js";
import type { StoredPart, StoredQuestion } from "../src/types.js";
import { FakeAskSeq, makePdf, tmpDir } from "./fixtures.js";

let nextId = 1;
const part = (label: string, prompt = `prompt ${label}`): StoredPart => ({
  id: nextId++, questionId: 1, position: 0, label, prompt, kind: "value", choices: [], points: null,
  officialAnswer: null, officialSteps: null, answerLegible: null, unofficialAnswer: null, mistakes: null, figures: [],
});
const question = (ref: string, parts: StoredPart[] = [part("a")], setup = "setup"): StoredQuestion => ({
  id: nextId++, paperId: 1, position: 0, ref, firstNumber: 1, setup, typeId: null, parts, figures: [],
});
const answer = (id: string, label: string, text: string) => ({ id, label, answer: text, steps: [], legible: true });

function solutionPdf(): { pdf: string; dir: string } {
  const dir = tmpDir();
  const pdf = join(dir, "solution.pdf");
  writeFileSync(pdf, makePdf(["", ""]));
  return { pdf, dir };
}
async function run(questions: StoredQuestion[], reply: unknown) {
  const { pdf, dir } = solutionPdf();
  const fake = new FakeAskSeq([reply]);
  const result = await extractAnswers({ solutionPdf: pdf, questions, workDir: dir, courseId: 4, ask: fake.ask });
  return { result, fake };
}
const lastText = (fake: FakeAskSeq) => {
  const last = fake.requests[0]!.content.at(-1)!;
  return last.type === "text" ? last.text : "";
};

describe("extractAnswers", () => {
  it("lists the ids of the blank copy and sends the pair step", async () => {
    const { fake } = await run([question("1"), question("2")], { answers: [] });
    expect(PAIR_VERSION).toBe(1);
    expect(lastText(fake)).toContain('"1"');
    expect(lastText(fake)).toContain('"2"');
    expect(fake.requests[0]).toMatchObject({ step: "pair", courseId: 4 });
    expect(fake.requests[0]!.effort).toBeUndefined();
    expect(fake.requests[0]!.maxTokens).toBeUndefined();
  });

  it("keeps listed parts when page counts differ and maps them to part ids", async () => {
    const q1 = question("1");
    const q2 = question("2");
    const { result } = await run([q1, q2], { answers: [answer("2", "a", "11"), answer("1", "a", "7")] });
    expect(result.answers.map((a) => [a.partId, a.answer]).sort()).toEqual([[q1.parts[0]!.id, "7"], [q2.parts[0]!.id, "11"]].sort());
    expect(result.unmatched).toEqual([]);
    expect(result.unknown).toEqual([]);
  });

  it("reports missing and unknown answers", async () => {
    const q1 = question("1");
    const q2 = question("2");
    const { result } = await run([q1, q2], { answers: [answer("1", "a", "7"), answer("9", "a", "x")] });
    expect(result.unmatched).toEqual([q2.parts[0]!.id]);
    expect(result.answers).toEqual([{ partId: q1.parts[0]!.id, answer: "7", steps: [], legible: true }]);
    expect(result.unknown).toEqual([{ id: "9", label: "a" }]);
  });

  it("matches ids and labels written with Q, Question, Part, spaces, a colon or a full stop", async () => {
    const q1 = question("1", [part("a"), part("b")]);
    const q2 = question("2", [part("c")]);
    const q3 = question("3", [part("d")]);
    const { result } = await run([q1, q2, q3], { answers: [
      answer("Q1", "Part a", "A"),
      answer(" 1 ", " b. ", "B"),
      answer("Question 2:", "c:", "C"),
      answer("q.3", "PART d", "D"),
    ] });
    expect(result.answers.map((a) => [a.partId, a.answer])).toEqual([
      [q1.parts[0]!.id, "A"], [q1.parts[1]!.id, "B"], [q2.parts[0]!.id, "C"], [q3.parts[0]!.id, "D"],
    ]);
    expect(result.unmatched).toEqual([]);
    expect(result.unknown).toEqual([]);
  });

  it("an exact match wins over a normalised one", async () => {
    const exact = question("Q1", [part("Part a")]);
    const loose = question("1", [part("a")]);
    const { result } = await run([loose, exact], { answers: [answer("Q1", "Part a", "exact")] });
    expect(result.answers).toEqual([{ partId: exact.parts[0]!.id, answer: "exact", steps: [], legible: true }]);
  });

  it("carries steps and legibility through", async () => {
    const q1 = question("1");
    const { result } = await run([q1], { answers: [{ id: "1", label: "a", answer: "$x$", steps: ["s1", "s2"], legible: false }] });
    expect(result.answers).toEqual([{ partId: q1.parts[0]!.id, answer: "$x$", steps: ["s1", "s2"], legible: false }]);
  });

  it("gives the answer to the first of two parts with the same ref and label", async () => {
    const first = part("a");
    const second = part("a");
    const { result } = await run([question("1", [first]), question("1", [second])], { answers: [answer("1", "a", "7"), answer("1", "a", "8")] });
    expect(result.answers).toEqual([{ partId: first.id, answer: "7", steps: [], legible: true }]);
    expect(result.unmatched).toEqual([second.id]);
  });

  it("propagates StoppedEarly", async () => {
    const { pdf, dir } = solutionPdf();
    const ask = async () => { throw new StoppedEarly("max_tokens"); };
    await expect(extractAnswers({ solutionPdf: pdf, questions: [question("1")], workDir: dir, courseId: 4, ask })).rejects.toBeInstanceOf(StoppedEarly);
  });

  it("sends pages as images with page labels", async () => {
    const { fake } = await run([question("1")], { answers: [] });
    const content = fake.requests[0]!.content;
    expect(content.map((b) => b.type)).toEqual(["text", "image", "text", "image", "text"]);
    expect(content[0]).toEqual({ type: "text", text: "Page 1" });
    expect(content[2]).toEqual({ type: "text", text: "Page 2" });
  });

  it("sends the setup once, cut to 400 characters, and each prompt cut to 200", async () => {
    const setup = Array.from({ length: 1000 }, (_, i) => String.fromCharCode(65 + (i % 26))).join("");
    const q = question("3", [part("a", "PROMPT-ONE"), part("b", "x".repeat(150) + "y".repeat(150))], setup);
    const { fake } = await run([q], { answers: [] });
    const text = lastText(fake);
    expect(text).toContain("PROMPT-ONE");
    expect(text.split(setup.slice(0, 400)).length - 1).toBe(1);
    expect(text).not.toContain(setup.slice(0, 401));
    expect(text).toContain("x".repeat(150) + "y".repeat(50));
    expect(text).not.toContain("y".repeat(51));
  });

  it("says the question number is only a hint", async () => {
    const { fake } = await run([question("1")], { answers: [] });
    expect(lastText(fake)).toContain("hint");
    expect(lastText(fake)).toContain("Match on content");
  });
});
