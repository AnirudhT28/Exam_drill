import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gradeBlock, parseNumber } from "../src/drill/grade.js";
import { NOT_READ, parseNumber as parseNumberItself } from "../src/drill/number.js";
import type { Block } from "../src/drill/block.js";
import { OverCeiling } from "../src/llm/ask.js";
import type { Ask } from "../src/llm/ask.js";
import { FakeAskSeq } from "./fixtures.js";

describe("parseNumber", () => {
  it("lives in its own dependency-free module, re-exported by grade", () => {
    expect(parseNumber).toBe(parseNumberItself);
    // The page imports it too, so it must not pull in anything else.
    expect(readFileSync(new URL("../src/drill/number.ts", import.meta.url), "utf8")).not.toMatch(/^\s*(import|export .* from)\b/m);
  });
  it.each([
    ["0.5", 0.5], [".5", 0.5], ["0,5", 0.5], ["1/2", 0.5], [" -3 ", -3], ["1.2e-3", 0.0012], ["1.2 x 10^-3", 0.0012],
    ["1.2 × 10^3", 1200], ["1.2 \\times 10^3", 1200], ["12 m", 12], ["3/0", null], ["", null], ["abc", null], ["1/2/3", null],
    ["128pi/3", 134.0412866], ["2*pi", 6.283185307], ["pi/2", 1.570796327], ["-3pi", -9.424777961], ["π", 3.141592654],
    ["(128/3)pi", 134.0412866], ["128*pi/3", 134.0412866], ["2 pi m", 6.283185307], ["pi pi", null], ["2/pi", 0.636619772],
    ["1/(pi*0)", null], ["1,000", null], ["12,345", null], ["999,999", null], ["0,125", 0.125], ["1,5", 1.5], ["12,5", 12.5],
    ["1,2,3", null], ["1.000,5", null], ["1/0^-1", null], ["1/10^400", null], ["1e999", null], ["1/2pi", null], ["1/2 pi", null],
    ["1/(2pi)", 0.159154943], ["(1/2)pi", 1.570796327], ["128 pi / 3", 134.0412866],
  ] as Array<[string, number | null]>)("%s", (text, want) => {
    const got = parseNumber(text);
    if (want === null) expect(got).toBeNull();
    else expect(got).toBeCloseTo(want, 6);
  });
});

const block: Block = {
  setup: "SETUP-S",
  parts: [
    { label: "a", prompt: "pa", kind: "choice", choices: ["w", "x", "y"], correct: 1, mistakes: ["m", null, "m"], steps: [], decidingStep: "" },
    { label: "b", prompt: "pb", kind: "value", answer: 0.5, unit: "m", tolerance: 0.02, steps: [], decidingStep: "" },
    { label: "c", prompt: "pc", kind: "expression", answer: "KEY-C", steps: [], decidingStep: "" },
    { label: "d", prompt: "pd", kind: "self_marked", answer: "KEY-D", steps: [], decidingStep: "" },
  ],
};
const good = [
  { label: "a", choice: 1 }, { label: "b", text: "1/2" }, { label: "c", text: "ANS-C" }, { label: "d", selfMark: true },
];

describe("gradeBlock", () => {
  it("grades each kind and sends the expression to the judge with the setup", async () => {
    const fake = new FakeAskSeq([{ equivalent: true, reason: "" }]);
    const r = await gradeBlock({ block, answers: good, courseId: 3, ask: fake.ask });
    expect(r.parts.map((p) => p.right)).toEqual([true, true, true, true]);
    expect(r.evidence).toBe("correct");
    expect(fake.requests).toHaveLength(1);
    const text = JSON.stringify(fake.requests[0]!.content);
    for (const s of ["SETUP-S", "KEY-C", "ANS-C"]) expect(text).toContain(s);
  });
  it("marks wrong answers wrong", async () => {
    const fake = new FakeAskSeq([{ equivalent: false, reason: "" }]);
    const r = await gradeBlock({
      block, courseId: 1, ask: fake.ask,
      answers: [{ label: "a", choice: 0 }, { label: "b", text: "0.6" }, { label: "c", text: "no" }, { label: "d", selfMark: false }],
    });
    expect(r.parts.map((p) => p.right)).toEqual([false, false, false, false]);
    expect(r.evidence).toBe("miss");
  });
  it("treats a missing answer as wrong; an empty expression needs no request", async () => {
    const fake = new FakeAskSeq([]);
    const r = await gradeBlock({ block, courseId: 1, ask: fake.ask, answers: [{ label: "a", choice: 1 }, { label: "c", text: "  " }] });
    expect(r.parts.map((p) => p.right)).toEqual([true, false, false, false]);
    expect(fake.requests).toHaveLength(0);
    expect(r.evidence).toBe("miss");
  });
  it("accepts a value within tolerance and rejects text that is not a number", async () => {
    const fake = new FakeAskSeq([]);
    const only: Block = { setup: "s", parts: [block.parts[1]!] };
    expect((await gradeBlock({ block: only, courseId: 1, ask: fake.ask, answers: [{ label: "b", text: "0,505 m" }] })).parts[0]!.right).toBe(true);
    expect((await gradeBlock({ block: only, courseId: 1, ask: fake.ask, answers: [{ label: "b", text: "half" }] })).parts[0]!.right).toBe(false);
  });
  it("a value answer that does not parse is wrong with the reason \"not read as a number\"; an empty one is no answer", async () => {
    const fake = new FakeAskSeq([]);
    const only: Block = { setup: "s", parts: [block.parts[1]!] };
    const reason = async (text: string) => (await gradeBlock({ block: only, courseId: 1, ask: fake.ask, answers: [{ label: "b", text }] })).parts[0]!;
    expect(NOT_READ).toBe("not read as a number");
    for (const text of ["sqrt(2)/2", "e^2", "ln 2", "1,000"]) expect(await reason(text)).toEqual({ label: "b", right: false, reason: NOT_READ });
    expect(await reason("  ")).toEqual({ label: "b", right: false, reason: "no answer" });
  });
  it("marks an out-of-range or non-integer choice wrong, and an unset selfMark wrong", async () => {
    const fake = new FakeAskSeq([]);
    const ask = fake.ask;
    const one = (i: number): Block => ({ setup: "s", parts: [block.parts[i]!] });
    for (const choice of [3, -1, 1.5, Number.NaN]) {
      expect((await gradeBlock({ block: one(0), courseId: 1, ask, answers: [{ label: "a", choice }] })).parts[0]!.right).toBe(false);
    }
    expect((await gradeBlock({ block: one(3), courseId: 1, ask, answers: [{ label: "d" }] })).parts[0]!.right).toBe(false);
    expect((await gradeBlock({ block: one(3), courseId: 1, ask, answers: [{ label: "d", selfMark: undefined }] })).parts[0]!.right).toBe(false);
  });
  it("a value part with key 0 accepts 0 and -0 and rejects 0.001", async () => {
    const zero: Block = { setup: "s", parts: [{ ...(block.parts[1] as object), answer: 0 } as Block["parts"][number]] };
    const ask = new FakeAskSeq([]).ask;
    const right = async (text: string) => (await gradeBlock({ block: zero, courseId: 1, ask, answers: [{ label: "b", text }] })).parts[0]!.right;
    expect(await right("0")).toBe(true);
    expect(await right("-0")).toBe(true);
    expect(await right("0.001")).toBe(false);
  });
  it("a judge failure marks the part could not be graded and the block neutral", async () => {
    const ask: Ask = async () => { throw new Error("boom"); };
    const r = await gradeBlock({ block, answers: [{ label: "a", choice: 0 }, { label: "b", text: "9" }, { label: "c", text: "x" }, { label: "d", selfMark: false }], courseId: 1, ask });
    expect(r.parts[2]).toEqual({ label: "c", right: false, reason: "could not be graded" });
    expect(r.evidence).toBe("neutral");
  });
  it("lets OverCeiling propagate", async () => {
    const ask: Ask = async () => { throw new OverCeiling("over"); };
    await expect(gradeBlock({ block, answers: good, courseId: 1, ask })).rejects.toBeInstanceOf(OverCeiling);
  });
});
