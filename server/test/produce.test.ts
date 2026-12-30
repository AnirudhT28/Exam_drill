import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import { createCourse } from "../src/db/records.js";
import { parseBlock, type Block } from "../src/drill/block.js";
import { MAX_ATTEMPTS, produceBlock } from "../src/drill/produce.js";
import { OverCeiling, ReplyNotJson, StoppedEarly, type Ask } from "../src/llm/ask.js";
import type { GenerationSource, StoredFigure } from "../src/types.js";
import { FakeAskSeq } from "./fixtures.js";

const valuePart = (over: Record<string, unknown> = {}) => ({
  label: "a", prompt: "Find $x$.", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 2, unit: "m",
  tolerance: 0.02, answer_text: "", steps: ["solve it"], deciding_step: "solve it", hints: ["look", "kind", "rule", "first step"], ...over,
});
const good = { setup: "A rod of length $2$ m.", parts: [valuePart()] };
const unparsable = { setup: "s", parts: [] };
const failsChecks = { setup: "A rod.", parts: [valuePart({ tolerance: 0.5 })] };
const answer = (value: number) => ({
  parts: [{ label: "a", status: "answered", own_answer: String(value), choice: null, value, answer_text: "", rule: "r", giveaway: false }],
  figure_conflict: "",
});

const source: GenerationSource = {
  typeId: 1, typeName: "Rods", topicName: "Statics", toolkit: [], usualMistakes: [], kinds: ["value"], references: [], figures: [], needsFigure: false, plain: [],
};

function setup(): { db: Db; courseId: number } {
  const db = openDb(":memory:");
  return { db, courseId: createCourse(db, "c").id };
}

const blockOf = (reply: unknown): Block => (parseBlock(reply) as { block: Block }).block;

const produce = (db: Db, courseId: number, ask: Ask, earlier: Block[] = []) =>
  produceBlock({ db, source, figure: null, difficulty: "exam", avoid: [], earlier, seed: 1, courseId, ask });

describe("produceBlock", () => {
  it("a block that passes is served on the first attempt", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(2)]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toEqual({ setup: good.setup, parts: [expect.objectContaining({ label: "a", kind: "value", answer: 2 })] });
    expect(produced.figureId).toBeNull();
    expect(produced.attempts).toHaveLength(1);
    expect(produced.attempts[0]).toMatchObject({ outcome: "served", reasons: [] });
    expect(produced.attempts[0]).not.toHaveProperty("dollars");
    expect(produced.attempts[0]!.verification).not.toBeNull();
    expect(produced.attempts[0]!.seconds).toBeGreaterThanOrEqual(0);
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "verify"]);
  });

  it("an unparsable reply, then a good one, is served on the second attempt with both attempts recorded", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([unparsable, good, answer(2)]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).not.toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["unparsable", "served"]);
    expect(produced.attempts[0]!.reasons).toEqual(["the block has no parts"]);
    expect(produced.attempts[0]!.block).toBeNull();
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "generate", "verify"]);
  });

  it("three disagreements give no block and exactly three attempts", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(3), good, answer(3), good, answer(3)]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed", "disagreed"]);
    expect(produced.attempts[0]!.reasons[0]).toContain("differs from the key");
    expect(produced.attempts[1]!.block).not.toBeNull();
    expect(fake.requests).toHaveLength(6);
  });

  it("a failed code check stops the attempt before any verify request", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([failsChecks, failsChecks, failsChecks]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["failed checks", "failed checks", "failed checks"]);
    expect(produced.attempts[0]!.reasons[0]).toContain("tolerance");
    expect(produced.attempts[0]!.verification).toBeNull();
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "generate", "generate"]);
  });

  it("a repeat ends the attempt before any verify request, and the next attempt is made", async () => {
    const { db, courseId } = setup();
    const integral = (n: number) => ({ setup: `Compute $\\int_0^${n} x^2 \\, dx$ over $0 \\le x \\le ${n}$.`, parts: [valuePart({ prompt: `Evaluate $\\int_0^${n} x^2 \\, dx$.` })] });
    const earlier = [blockOf(integral(1))];
    const fake = new FakeAskSeq([integral(1), integral(2), answer(2)]);
    const produced = await produce(db, courseId, fake.ask, earlier);
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["repeat", "served"]);
    expect(produced.attempts[0]!.reasons).toEqual(["repeats an earlier block (similarity 1.00)"]);
    expect(produced.attempts[0]!.verification).toBeNull();
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "generate", "verify"]);
  });

  it("after a repeat, the next attempt is told what the repeat asked", async () => {
    const { db, courseId } = setup();
    const integral = (n: number) => ({ setup: `Compute $\\int_0^${n} x^2 \\, dx$ over $0 \\le x \\le ${n}$.`, parts: [valuePart({ prompt: `Evaluate $\\int_0^${n} x^2 \\, dx$.` })] });
    const fake = new FakeAskSeq([integral(1), integral(2), answer(2)]);
    await produce(db, courseId, fake.ask, [blockOf(integral(1))]);
    const texts = fake.requests.filter((r) => r.step === "generate").map((r) => r.content.map((c) => (c.type === "text" ? c.text : "")).join(""));
    const asked = "Questions already asked, which you must not repeat:";
    expect(texts[0]!.slice(texts[0]!.indexOf(asked))).toContain("(none)");
    expect(texts[1]!.slice(texts[1]!.indexOf(asked))).toContain("Compute $\\int_0^1 x^2");
  });

  it("a repeat on a figure that already has a question of the type ends the production: the figure is used up", async () => {
    const { db, courseId } = setup();
    const withMaths = { setup: "A rod of length $L = 2 \\text{ m}$ and mass $M = 5 \\text{ kg}$.", parts: [valuePart()] };
    const figure = { id: 7, imagePath: "/f7.png", slots: [], printed: [], description: "" } as unknown as StoredFigure;
    const args = { db, source, figure, difficulty: "exam" as const, avoid: [], earlier: [blockOf(withMaths)], seed: 1, courseId };
    const used = new FakeAskSeq([withMaths]);
    const produced = await produceBlock({ ...args, ask: used.ask, figureUsedBefore: true });
    expect(produced).toMatchObject({ served: null, figureId: 7, figureUsedUp: true });
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["repeat"]);
    expect(used.requests.map((r) => r.step)).toEqual(["generate"]);
    // On a figure with no question yet, the repeat is of a block on another figure, so the figure is tried again.
    const fresh = new FakeAskSeq([withMaths, good, answer(2)]);
    const second = await produceBlock({ ...args, ask: fresh.ask, figureUsedBefore: false });
    expect(second.figureUsedUp).toBe(false);
    expect(second.attempts.map((a) => a.outcome)).toEqual(["repeat", "served"]);
  });

  it("three discarded attempts give no block", async () => {
    expect(MAX_ATTEMPTS).toBe(3);
    const { db, courseId } = setup();
    const withMaths = { setup: "A rod of length $L = 2 \\text{ m}$ and mass $M = 5 \\text{ kg}$.", parts: [valuePart()] };
    const seen = [blockOf(withMaths)];
    const fake = new FakeAskSeq([withMaths, withMaths, withMaths]);
    const produced = await produce(db, courseId, fake.ask, seen);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["repeat", "repeat", "repeat"]);
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "generate", "generate"]);
  });

  it("a generate reply that stopped early is an attempt, not an error", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(2)]);
    let calls = 0;
    const ask: Ask = async (request) => {
      if (++calls === 1) throw new StoppedEarly("max_tokens");
      return fake.ask(request);
    };
    const produced = await produce(db, courseId, ask);
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["stopped early", "served"]);
    expect(produced.attempts[0]!.reasons).toEqual(["stopped with max_tokens"]);
  });

  it("a verify reply that stopped early ends that attempt as stopped early", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, good, answer(2)]);
    let calls = 0;
    const ask: Ask = async (request) => {
      if (++calls === 2) throw new StoppedEarly("max_tokens");
      return fake.ask(request);
    };
    const produced = await produce(db, courseId, ask);
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["stopped early", "served"]);
    expect(produced.attempts[0]!.block).not.toBeNull();
  });

  it("OverCeiling is not caught, and the attempts finished before it reach onAttempt", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(3)]);
    const ask: Ask = async (request) => {
      if (fake.requests.length === 2) throw new OverCeiling("no money");
      return fake.ask(request);
    };
    const seen: string[] = [];
    const run = produceBlock({ db, source, figure: null, difficulty: "exam", avoid: [], earlier: [], seed: 1, courseId, ask, onAttempt: (a) => seen.push(a.outcome) });
    await expect(run).rejects.toBeInstanceOf(OverCeiling);
    expect(seen).toEqual(["disagreed"]);
  });

  it("a reply naming a part that does not exist discards the block without throwing", async () => {
    const { db, courseId } = setup();
    const wrongLabel = { ...answer(2), parts: [{ ...answer(2).parts[0]!, label: "z" }] };
    const fake = new FakeAskSeq([good, wrongLabel, good, wrongLabel, good, wrongLabel]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed", "disagreed"]);
  });

  it("records the judge's verdict on an expression part", async () => {
    const { db, courseId } = setup();
    const expr = { setup: "s", parts: [valuePart({ kind: "expression", value: null, unit: "", tolerance: null, answer_text: "$2x$" })] };
    const reply = { parts: [{ ...answer(0).parts[0]!, value: null, answer_text: "$x+x$" }], figure_conflict: "" };
    const fake = new FakeAskSeq([expr, reply, { equivalent: true, reason: "same" }]);
    const produced = await produceBlock({ db, source: { ...source, kinds: ["expression"] }, figure: null, difficulty: "exam", avoid: [], earlier: [], seed: 1, courseId, ask: fake.ask });
    expect(produced.attempts[0]!.outcome).toBe("served");
    expect(produced.attempts[0]!.judged).toEqual([{ label: "a", key: "$2x$", answer: "$x+x$", equivalent: true }]);
  });

  /** An ask that throws ReplyNotJson for the request of `step` the first time, and otherwise answers from `replies`. */
  const notJsonOnce = (step: string, replies: unknown[]) => {
    const fake = new FakeAskSeq(replies);
    let thrown = false;
    const ask: Ask = async (request) => {
      if (request.step === step && !thrown) {
        thrown = true;
        throw new ReplyNotJson(`model reply to the ${step} step was not JSON`);
      }
      return fake.ask(request);
    };
    return { ask, fake };
  };

  it("a generate reply that is not JSON ends the attempt as unparsable", async () => {
    const { db, courseId } = setup();
    const { ask } = notJsonOnce("generate", [good, answer(2)]);
    const produced = await produce(db, courseId, ask);
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["unparsable", "served"]);
    expect(produced.attempts[0]!.reasons).toEqual(["model reply to the generate step was not JSON"]);
    expect(produced.attempts[0]!.block).toBeNull();
  });

  it("a verify reply that is not JSON ends the attempt as disagreed", async () => {
    const { db, courseId } = setup();
    const { ask } = notJsonOnce("verify", [good, good, answer(2)]);
    const produced = await produce(db, courseId, ask);
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "served"]);
    expect(produced.attempts[0]!.reasons).toEqual(["the verifier's reply was not JSON"]);
    expect(produced.attempts[0]!.block).not.toBeNull();
  });

  it("a judge reply that is not JSON ends the attempt as disagreed, and never propagates", async () => {
    const { db, courseId } = setup();
    const expr = { setup: "s", parts: [valuePart({ kind: "expression", value: null, unit: "", tolerance: null, answer_text: "$2x$" })] };
    const reply = { parts: [{ ...answer(0).parts[0]!, value: null, answer_text: "$x+x$" }], figure_conflict: "" };
    const notJson: Ask = async (request) => {
      if (request.step === "judge") throw new ReplyNotJson("model reply to the judge step was not JSON");
      return request.step === "generate" ? expr : reply;
    };
    const produced = await produceBlock({ db, source: { ...source, kinds: ["expression"] }, figure: null, difficulty: "exam", avoid: [], earlier: [], seed: 1, courseId, ask: notJson });
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed", "disagreed"]);
    expect(produced.attempts[0]!.reasons).toEqual(["the judge's reply was not JSON"]);
  });

  it("a figure with no image is an error before any request", async () => {
    const { db, courseId } = setup();
    const figure = { id: 42, slots: [], imagePath: null } as unknown as StoredFigure;
    const fake = new FakeAskSeq([good, answer(2)]);
    await expect(produceBlock({ db, source, figure, difficulty: "exam", avoid: [], earlier: [], seed: 1, courseId, ask: fake.ask })).rejects.toThrow("figure 42 has no image");
    expect(fake.requests).toHaveLength(0);
  });
});
