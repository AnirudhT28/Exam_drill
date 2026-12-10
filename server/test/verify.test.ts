import { describe, expect, it } from "vitest";
import type { Block, ChoicePart, ExpressionPart, ValuePart } from "../src/drill/block.js";
import { compareBlock, verifyBlock, type Verification } from "../src/drill/verify.js";
import type { Ask } from "../src/llm/ask.js";
import { FakeAskSeq } from "./fixtures.js";

const choice = (over: Partial<ChoicePart> = {}): ChoicePart => ({
  label: "a", prompt: "Which is larger?", steps: ["STEP-MARK"], decidingStep: "DECIDE-MARK", kind: "choice",
  choices: ["$2$", "$3$", "$4$", "$5$", "$6$"], correct: 2, mistakes: ["MISTAKE-A", "MISTAKE-B", null, "MISTAKE-D", "MISTAKE-E"], ...over,
});
const value = (over: Partial<ValuePart> = {}): ValuePart => ({
  label: "b", prompt: "Find $x$.", steps: ["STEP-V"], decidingStep: "DECIDE-V", kind: "value", answer: 0.5, unit: "m", tolerance: 0.02, ...over,
});
const expr = (over: Partial<ExpressionPart> = {}): ExpressionPart => ({
  label: "c", prompt: "Differentiate.", steps: ["STEP-E"], decidingStep: "DECIDE-E", kind: "expression", answer: "KEY-EXPR", ...over,
});
const block = (...parts: Block["parts"]): Block => ({ setup: "SETUP-TEXT", parts });
const solved = (over: Record<string, unknown> = {}) => ({
  label: "a", status: "answered", own_answer: "x", choice: null, value: null, answer_text: "", rule: "r", giveaway: false, ...over,
});
const camel = (s: ReturnType<typeof solved>) => ({
  label: s.label as string, status: s.status as "answered", ownAnswer: "x", choice: s.choice as number | null, value: s.value as number | null,
  answerText: s.answer_text as string, rule: "r", giveaway: s.giveaway as boolean,
});

describe("verifyBlock", () => {
  it("sends no key, steps, deciding step, mistakes, answer or tolerance", async () => {
    const fake = new FakeAskSeq([{ parts: [], figure_conflict: "" }]);
    const b = block(choice(), value({ answer: 31337.5, tolerance: 0.0123 }), expr());
    await verifyBlock({ block: b, figurePath: null, seed: 1, courseId: 3, ask: fake.ask });
    const text = JSON.stringify(fake.requests[0]!.content);
    for (const s of ["STEP-MARK", "DECIDE-MARK", "MISTAKE-", "STEP-V", "DECIDE-V", "STEP-E", "KEY-EXPR", "31337", "0.0123"]) expect(text).not.toContain(s);
    for (const s of ["SETUP-TEXT", "Which is larger?", "Find $x$.", "Differentiate.", "Solve the exam question below"]) expect(text).toContain(s);
    expect(fake.requests[0]!.step).toBe("verify");
    expect(fake.requests[0]!.courseId).toBe(3);
    expect(fake.requests[0]!.effort ?? "medium").toBe("medium");
  });

  it("sends the figure image first when there is one", async () => {
    const fake = new FakeAskSeq([{ parts: [], figure_conflict: "" }]);
    await verifyBlock({ block: block(value()), figurePath: "/x/fig.png", seed: 1, courseId: 1, ask: fake.ask });
    expect(fake.requests[0]!.content[0]).toEqual({ type: "image", path: "/x/fig.png" });
  });

  it("shuffles choices by the seed, numbers them from 1, and is deterministic", async () => {
    const run = async (seed: number, b: Block = block(choice(), value())) => {
      const fake = new FakeAskSeq([{ parts: [], figure_conflict: "" }]);
      const v = await verifyBlock({ block: b, figurePath: null, seed, courseId: 1, ask: fake.ask });
      return { v, text: JSON.stringify(fake.requests[0]!.content) };
    };
    const one = await run(42);
    expect((await run(42)).v.order).toEqual(one.v.order);
    expect(one.v.order).toHaveLength(2);
    expect([...one.v.order[0]!].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(one.v.order[1]).toEqual([]);
    const shown = one.v.order[0]!.map((orig, i) => `${i + 1}. ${["$2$", "$3$", "$4$", "$5$", "$6$"][orig]}`).join("\\n");
    expect(one.text).toContain(shown);
    expect(one.text).toContain("Part a [");
    expect(one.text).not.toContain("Part (a)");
    const two = new Set<string>();
    const positions = new Set<number>();
    for (let s = 1; s <= 50; s++) {
      two.add(JSON.stringify((await run(s, block(choice({ choices: ["$1$", "$2$"], correct: 0, mistakes: [null, "m"] })))).v.order[0]));
      positions.add((await run(s)).v.order[0]!.indexOf(2));
    }
    expect(two).toEqual(new Set(["[0,1]", "[1,0]"]));
    expect(positions.size).toBe(5);
  });

  it("maps the reply to camelCase", async () => {
    const fake = new FakeAskSeq([{ parts: [solved({ choice: 2 })], figure_conflict: "oops" }]);
    const v = await verifyBlock({ block: block(choice()), figurePath: null, seed: 1, courseId: 1, ask: fake.ask });
    expect(v.figureConflict).toBe("oops");
    expect(v.parts[0]).toMatchObject({ label: "a", status: "answered", ownAnswer: "x", choice: 2, giveaway: false });
  });
});

describe("compareBlock", () => {
  const compare = (b: Block, parts: Array<ReturnType<typeof camel>>, order: number[][], ask: Ask, figureConflict = "") =>
    compareBlock({ block: b, verification: { parts, figureConflict, order } as Verification, courseId: 1, ask });
  const never: Ask = async () => { throw new Error("judge must not be called"); };

  it("maps the chosen number back through the shuffle", async () => {
    const order = [[4, 2, 0, 1, 3]];
    // original index 2 is at shown position 2 (number 2)
    expect((await compare(block(choice()), [camel(solved({ choice: 2 }))], order, never)).agrees).toBe(true);
    const wrong = await compare(block(choice()), [camel(solved({ choice: 1 }))], order, never);
    expect(wrong.agrees).toBe(false);
    expect(wrong.reasons[0]).toContain("a");
  });

  it("a choice number out of range is a disagreement", async () => {
    for (const c of [0, 6, 1.5, null]) {
      const r = await compare(block(choice()), [camel(solved({ choice: c }))], [[0, 1, 2, 3, 4]], never);
      expect(r.agrees).toBe(false);
    }
  });

  it("values: 0.5 agrees with 0.5, 0.52 does not, and a key of 0 uses 1e-9", async () => {
    const v = (x: unknown) => camel(solved({ label: "b", value: x }));
    expect((await compare(block(value()), [v(0.5)], [[]], never)).agrees).toBe(true);
    expect((await compare(block(value()), [v(0.52)], [[]], never)).agrees).toBe(false);
    expect((await compare(block(value({ answer: 0 })), [v(0)], [[]], never)).agrees).toBe(true);
    expect((await compare(block(value({ answer: 0 })), [v(1e-6)], [[]], never)).agrees).toBe(false);
    expect((await compare(block(value()), [v(NaN)], [[]], never)).agrees).toBe(false);
    expect((await compare(block(value()), [v("0.5")], [[]], never)).agrees).toBe(false);
    expect((await compare(block(value()), [v(null)], [[]], never)).agrees).toBe(false);
  });

  it("an expression part goes to the judge with the key and the verifier's answer", async () => {
    const mk = (equivalent: boolean) => new FakeAskSeq([{ equivalent, reason: "r" }]);
    const s = [camel(solved({ label: "c", answer_text: "VER-ANSWER" }))];
    const yes = mk(true);
    expect((await compare(block(expr()), s, [[]], yes.ask)).agrees).toBe(true);
    const text = JSON.stringify(yes.requests[0]!.content);
    for (const t of ["KEY-EXPR", "VER-ANSWER", "Differentiate."]) expect(text).toContain(t);
    expect((await compare(block(expr()), s, [[]], mk(false).ask)).agrees).toBe(false);
  });

  it("lists each judged part with its key, the verifier's answer and the verdict; others are not listed", async () => {
    const fake = new FakeAskSeq([{ equivalent: false, reason: "r" }]);
    const parts = [camel(solved({ choice: 3 })), camel(solved({ label: "c", answer_text: "VER-ANSWER" }))];
    const r = await compare(block(choice(), expr()), parts, [[0, 1, 2, 3, 4], []], fake.ask);
    expect(r.judged).toEqual([{ label: "c", key: "KEY-EXPR", answer: "VER-ANSWER", equivalent: false }]);
    const none = await compare(block(value()), [camel(solved({ label: "b", value: 0.5 }))], [[]], never);
    expect(none.judged).toEqual([]);
  });

  it("self_marked parts are judged too", async () => {
    const fake = new FakeAskSeq([{ equivalent: true, reason: "" }]);
    const b = block({ ...expr(), kind: "self_marked" });
    expect((await compare(b, [camel(solved({ label: "c", answer_text: "z" }))], [[]], fake.ask)).agrees).toBe(true);
    expect(fake.requests).toHaveLength(1);
  });

  it("choice and value parts never call the judge", async () => {
    const r = await compare(block(choice(), value()), [camel(solved({ choice: 3 })), camel(solved({ label: "b", value: 0.5 }))], [[0, 1, 2, 3, 4], []], never);
    expect(r.agrees).toBe(true);
  });

  it.each([["none"], ["ambiguous"]])("status %s is a disagreement", async (status) => {
    const r = await compare(block(choice()), [camel(solved({ status, choice: 3 }))], [[0, 1, 2, 3, 4]], never);
    expect(r.agrees).toBe(false);
    expect(r.reasons[0]).toContain(status);
  });

  it("a giveaway on one part discards the block", async () => {
    const parts = [camel(solved({ choice: 3 })), camel(solved({ label: "b", value: 0.5, giveaway: true }))];
    const r = await compare(block(choice(), value()), parts, [[0, 1, 2, 3, 4], []], never);
    expect(r.agrees).toBe(false);
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toContain("b");
  });

  it("a figure conflict is a disagreement", async () => {
    const r = await compare(block(value()), [camel(solved({ label: "b", value: 0.5 }))], [[]], never, "the figure says 3 m");
    expect(r.agrees).toBe(false);
    expect(r.reasons.join(" ")).toContain("the figure says 3 m");
  });

  it("matches 'Part a' to 'a'; a missing part is a disagreement, not an error", async () => {
    const ok = await compare(block(choice()), [camel(solved({ label: "Part a", choice: 3 }))], [[0, 1, 2, 3, 4]], never);
    expect(ok.agrees).toBe(true);
    const missing = await compare(block(choice(), value()), [camel(solved({ choice: 3 }))], [[0, 1, 2, 3, 4], []], never);
    expect(missing.agrees).toBe(false);
    expect(missing.reasons).toEqual(["part b: no answer from the verifier"]);
  });

  it("matches reply labels '(a)', 'Part (a)' and 'a' to part 'a', and to a part labelled '(a)'", async () => {
    for (const [partLabel, replyLabel] of [["a", "(a)"], ["a", "Part (a)"], ["a", "a"], ["(a)", "(a)"], ["(a)", "a"], ["(a)", "Part (a)"]] as const) {
      const r = await compare(block(choice({ label: partLabel })), [camel(solved({ label: replyLabel, choice: 3 }))], [[0, 1, 2, 3, 4]], never);
      expect(r.reasons, `${partLabel} / ${replyLabel}`).toEqual([]);
    }
  });

  it("two replies for one part is a disagreement even when the first is right", async () => {
    const parts = [camel(solved({ choice: 3 })), camel(solved({ label: "Part a", choice: 1 }))];
    const r = await compare(block(choice()), parts, [[0, 1, 2, 3, 4]], never);
    expect(r.agrees).toBe(false);
    expect(r.reasons).toEqual(["part a: answered twice by the verifier"]);
  });

  it("a reply for a part that does not exist is a disagreement", async () => {
    const parts = [camel(solved({ choice: 3 })), camel(solved({ label: "z", choice: 1 }))];
    const r = await compare(block(choice()), parts, [[0, 1, 2, 3, 4]], never);
    expect(r.agrees).toBe(false);
    expect(r.reasons).toEqual(["verifier answered a part that does not exist: z"]);
  });

  it("a malformed verification is a disagreement, never a throw", async () => {
    const bad = [
      { parts: "nope", figureConflict: "", order: [] },
      { parts: [null, 5, { label: 3 }], figureConflict: "", order: [[0, 1, 2, 3, 4]] },
      { parts: [{ label: "a", status: "answered", choice: "2", giveaway: false }], figureConflict: "", order: [[0, 1, 2, 3, 4]] },
      { parts: [camel(solved({ choice: 3 }))], figureConflict: "", order: "x" },
      { parts: [camel(solved({ choice: 3 }))], figureConflict: 5, order: [[0, 1, 2, 3, 4]] },
      null,
    ];
    for (const v of bad) {
      const r = await compareBlock({ block: block(choice()), verification: v as unknown as Verification, courseId: 1, ask: never });
      expect(r.agrees).toBe(false);
      expect(r.reasons.length).toBeGreaterThan(0);
    }
  });

  it("errors thrown by ask propagate", async () => {
    const boom: Ask = async () => { throw new Error("boom"); };
    await expect(compare(block(expr()), [camel(solved({ label: "c", answer_text: "a" }))], [[]], boom)).rejects.toThrow("boom");
  });
});
