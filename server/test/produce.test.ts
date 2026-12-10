import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import { createCourse } from "../src/db/records.js";
import { produceBlock } from "../src/drill/produce.js";
import { OverCeiling, ReplyNotJson, StoppedEarly, type Ask } from "../src/llm/ask.js";
import type { GenerationSource, StoredFigure } from "../src/types.js";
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

  it("OverCeiling is not caught, and the attempts finished before it reach onAttempt", async () => {
    const { db, courseId } = setup();
    const fake = new FakeAskSeq([good, answer(3)]);
    const ask: Ask = async (request) => {
      if (fake.requests.length === 2) throw new OverCeiling("no money");
      return fake.ask(request);
    };
    const seen: string[] = [];
    const run = produceBlock({ db, source, figure: null, difficulty: "exam", avoid: [], seed: 1, courseId, ask, onAttempt: (a) => seen.push(a.outcome) });
    await expect(run).rejects.toBeInstanceOf(OverCeiling);
    expect(seen).toEqual(["disagreed"]);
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
    const produced = await produceBlock({ db, source: { ...source, kinds: ["expression"] }, figure: null, difficulty: "exam", avoid: [], seed: 1, courseId, ask: notJson });
    expect(produced.served).toBeNull();
    expect(produced.attempts.map((a) => a.outcome)).toEqual(["disagreed", "disagreed"]);
    expect(produced.attempts[0]!.reasons).toEqual(["the judge's reply was not JSON"]);
  });

  it("a figure with no image is an error before any request", async () => {
    const { db, courseId } = setup();
    const figure = { id: 42, slots: [], imagePath: null } as unknown as StoredFigure;
    const fake = new FakeAskSeq([good, answer(2)]);
    await expect(produceBlock({ db, source, figure, difficulty: "exam", avoid: [], seed: 1, courseId, ask: fake.ask })).rejects.toThrow("figure 42 has no image");
    expect(fake.requests).toHaveLength(0);
  });
});
