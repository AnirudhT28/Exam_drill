import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import { addSpend, createCourse } from "../src/db/records.js";
import { produceBlock } from "../src/drill/produce.js";
import { OverCeiling, StoppedEarly, type Ask, type AskRequest } from "../src/llm/ask.js";
import type { GenerationSource } from "../src/types.js";
import { FakeAskSeq } from "./fixtures.js";

const valuePart = (over: Record<string, unknown> = {}) => ({
  label: "a", prompt: "Find $x$.", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 2, unit: "m",
  tolerance: 0.02, answer_text: "", steps: ["solve it"], deciding_step: "solve it", ...over,
});
const good = { setup: "A rod of length $2$ m.", parts: [valuePart()] };
const unparsable = { setup: "s", parts: [] };
const failsChecks = { setup: "A rod.", parts: [valuePart({ tolerance: 0.5 })] };
const answer = (value: number) => ({
  parts: [{ label: "a", status: "answered", own_answer: String(value), choice: null, value, answer_text: "", rule: "r", giveaway: false }],
  figure_conflict: "",
});

const source: GenerationSource = {
  typeId: 1, typeName: "Rods", topicName: "Statics", toolkit: [], usualMistakes: [], kinds: ["value"], references: [], figures: [], needsFigure: false,
};

function setup(): { db: Db; courseId: number } {
  const db = openDb(":memory:");
  return { db, courseId: createCourse(db, "c").id };
}

const produce = (db: Db, courseId: number, ask: Ask) =>
  produceBlock({ db, source, figure: null, difficulty: "exam", avoid: [], seed: 1, courseId, ask });

describe("produceBlock", () => {
  it("a block that passes is served on the first attempt", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(2)]);
    // Each request adds a spend row, as the real ask does.
    const ask: Ask = async (request: AskRequest) => {
      addSpend(db, { at: new Date(), courseId, step: request.step, tokensIn: 0, tokensOut: 0, dollars: 0.25 });
      return fake.ask(request);
    };
    const produced = await produce(db, courseId, ask);
    expect(produced.served).toEqual({ setup: good.setup, parts: [expect.objectContaining({ label: "a", kind: "value", answer: 2 })] });
    expect(produced.figureId).toBeNull();
    expect(produced.attempts).toHaveLength(1);
    expect(produced.attempts[0]).toMatchObject({ outcome: "served", reasons: [], dollars: 0.5 });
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

  it("two disagreements give no block and exactly two attempts", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(3), good, answer(3)]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed"]);
    expect(produced.attempts[0]!.reasons[0]).toContain("differs from the key");
    expect(produced.attempts[1]!.block).not.toBeNull();
    expect(fake.requests).toHaveLength(4);
  });

  it("a failed code check stops the attempt before any verify request", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([failsChecks, failsChecks]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["failed checks", "failed checks"]);
    expect(produced.attempts[0]!.reasons[0]).toContain("tolerance");
    expect(produced.attempts[0]!.verification).toBeNull();
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "generate"]);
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

  it("OverCeiling is not caught", async () => {
    const { db, courseId } = setup();
    const ask: Ask = async () => { throw new OverCeiling("no money"); };
    await expect(produce(db, courseId, ask)).rejects.toBeInstanceOf(OverCeiling);
  });

  it("a reply naming a part that does not exist discards the block without throwing", async () => {
    const { db, courseId } = setup();
    const wrongLabel = { ...answer(2), parts: [{ ...answer(2).parts[0]!, label: "z" }] };
    const fake = new FakeAskSeq([good, wrongLabel, good, wrongLabel]);
    const produced = await produce(db, courseId, fake.ask);
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed"]);
  });

  it("records the judge's verdict on an expression part", async () => {
    const { db, courseId } = setup();
    const expr = { setup: "s", parts: [valuePart({ kind: "expression", value: null, unit: "", tolerance: null, answer_text: "$2x$" })] };
    const reply = { parts: [{ ...answer(0).parts[0]!, value: null, answer_text: "$x+x$" }], figure_conflict: "" };
    const fake = new FakeAskSeq([expr, reply, { equivalent: true, reason: "same" }]);
    const produced = await produceBlock({ db, source: { ...source, kinds: ["expression"] }, figure: null, difficulty: "exam", avoid: [], seed: 1, courseId, ask: fake.ask });
    expect(produced.attempts[0]!.outcome).toBe("served");
    expect(produced.attempts[0]!.judged).toEqual([{ label: "a", key: "$2x$", answer: "$x+x$", equivalent: true }]);
  });
});
