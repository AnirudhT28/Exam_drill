import { describe, expect, it } from "vitest";
import { judgeEquivalent } from "../src/drill/judge.js";
import { FakeAskSeq } from "./fixtures.js";

describe("judgeEquivalent", () => {
  it("asks the judge step at low effort with the setup, prompt, key and answer, and returns the verdict", async () => {
    const fake = new FakeAskSeq([{ equivalent: true, reason: "same" }, { equivalent: false, reason: "differ" }]);
    expect(await judgeEquivalent({ setup: "SETUP-W", prompt: "PROMPT-X", key: "KEY-Y", answer: "ANS-Z", courseId: 7, ask: fake.ask })).toBe(true);
    const r = fake.requests[0]!;
    expect(r.step).toBe("judge");
    expect(r.effort).toBe("low");
    expect(r.maxTokens).toBe(2000);
    expect(r.courseId).toBe(7);
    const text = JSON.stringify(r.content);
    for (const s of ["SETUP-W", "PROMPT-X", "KEY-Y", "ANS-Z", "Two answers to the same exam question part"]) expect(text).toContain(s);
    expect(await judgeEquivalent({ setup: "s", prompt: "p", key: "k", answer: "a", courseId: 7, ask: fake.ask })).toBe(false);
  });

  it("treats a malformed reply as not equivalent", async () => {
    const fake = new FakeAskSeq([{ equivalent: "yes" }, null]);
    expect(await judgeEquivalent({ setup: "s", prompt: "p", key: "k", answer: "a", courseId: 1, ask: fake.ask })).toBe(false);
    expect(await judgeEquivalent({ setup: "s", prompt: "p", key: "k", answer: "a", courseId: 1, ask: fake.ask })).toBe(false);
  });
});
