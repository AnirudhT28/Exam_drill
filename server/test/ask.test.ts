import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { openDb } from "../src/db/open.js";
import { addSpend, setSetting, spentThisMonth } from "../src/db/records.js";
import { hasRoomFor, isCeiling, makeAsk, OverCeiling, ReplyNotJson, StoppedEarly, type Reply, type Send, type SendBody } from "../src/llm/ask.js";
import { tmpDir } from "./fixtures.js";

const now = new Date("2026-12-10T12:00:00Z");
const rest = { courseId: null, content: [{ type: "text" as const, text: "hi" }], schema: { type: "object" } };

function setup(reply: Partial<Reply> = {}, delay = false) {
  const db = openDb(":memory:");
  const bodies: SendBody[] = [];
  const send: Send = async (body) => {
    bodies.push(body);
    if (delay) await new Promise((r) => setTimeout(r, 10));
    return { text: "{}", stopReason: "end_turn", tokensIn: 0, tokensOut: 0, ...reply };
  };
  return { db, bodies, ask: makeAsk(db, send, () => now) };
}

describe("ask", () => {
  it("records the cost of a reply at $4 and $20 per million tokens", async () => {
    const { db, ask } = setup({ tokensIn: 1_000_000, tokensOut: 100_000 });
    await ask({ step: "solve", ...rest });
    expect(spentThisMonth(db, now)).toBeCloseTo(6.0);
  });

  it("refuses a request that could pass the ceiling less the $1 held back", async () => {
    const { db, ask, bodies } = setup();
    setSetting(db, "spend_ceiling", "1.50");
    await expect(ask({ step: "extract", ...rest })).rejects.toThrow(OverCeiling);
    expect(bodies).toHaveLength(0);
  });

  it("requests in flight count against the ceiling together", async () => {
    const { db, ask } = setup({}, true);
    setSetting(db, "spend_ceiling", "2.50");
    const results = await Promise.allSettled([1, 2, 3].map(() => ask({ step: "extract", ...rest })));
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("releases the amount set aside when a request fails", async () => {
    const db = openDb(":memory:");
    setSetting(db, "spend_ceiling", "2.50");
    let fail = true;
    const ask = makeAsk(db, async () => {
      if (fail) throw new Error("network down");
      return { text: "{}", stopReason: "end_turn", tokensIn: 0, tokensOut: 0 };
    }, () => now);
    for (let i = 0; i < 3; i++) await expect(ask({ step: "extract", ...rest })).rejects.toThrow("network down");
    fail = false;
    await expect(ask({ step: "extract", ...rest })).resolves.toEqual({});
  });

  it("a reply that stopped early is paid for and raises StoppedEarly", async () => {
    const { db, ask } = setup({ stopReason: "max_tokens", tokensOut: 1_000_000 });
    await expect(ask({ step: "solve", ...rest })).rejects.toThrow(StoppedEarly);
    expect(spentThisMonth(db, now)).toBeCloseTo(20);
  });

  it("the reply text is parsed as JSON and returned", async () => {
    const { ask } = setup({ text: '{"a":1}' });
    expect(await ask({ step: "solve", ...rest })).toEqual({ a: 1 });
  });

  it("sends medium effort, 64000 tokens and images as base64 PNG by default", async () => {
    const { ask, bodies } = setup();
    const path = join(tmpDir(), "x.png");
    writeFileSync(path, Buffer.from([1, 2, 3]));
    await ask({ step: "describe", ...rest, content: [{ type: "image", path }, { type: "text", text: "t" }] });
    expect(bodies[0]!.max_tokens).toBe(64000);
    expect(bodies[0]!.output_config.effort).toBe("medium");
    expect(bodies[0]!.output_config.format).toEqual({ type: "json_schema", schema: { type: "object" } });
    expect(bodies[0]!.messages[0]!.content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } });
  });

  it("refuses when the ceiling setting is not a number, without sending", async () => {
    for (const bad of ["$20", "abc", ""]) {
      const { db, ask, bodies } = setup();
      setSetting(db, "spend_ceiling", bad);
      await expect(ask({ step: "solve", ...rest })).rejects.toThrow(/spend_ceiling/);
      expect(bodies).toHaveLength(0);
    }
  });

  it("refuses when recorded spend alone leaves no room", async () => {
    const { db, ask, bodies } = setup();
    setSetting(db, "spend_ceiling", "5");
    addSpend(db, { at: now, courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: 3.99 });
    await expect(ask({ step: "extract", ...rest })).rejects.toThrow(OverCeiling); // 3.99 + 0.60 > 4
    expect(bodies).toHaveLength(0);
  });

  it("uses a ceiling of 20 when none is stored", async () => {
    const { db, ask } = setup();
    addSpend(db, { at: now, courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: 18.5 });
    await expect(ask({ step: "extract", ...rest })).rejects.toThrow(OverCeiling); // 18.5 + 0.6 > 19
    await expect(ask({ step: "solve", ...rest })).resolves.toEqual({}); // 18.5 + 0.05 <= 19
  });

  it("a reply that is not JSON raises an error naming the step, and stays paid for", async () => {
    const { db, ask } = setup({ text: "not json", tokensOut: 1_000_000 });
    await expect(ask({ step: "map", ...rest })).rejects.toThrow(/map step was not JSON/);
    expect(spentThisMonth(db, now)).toBeCloseTo(20);
  });

  it("a reply with no text block raises the same error", async () => {
    const { ask } = setup({ text: "" });
    await expect(ask({ step: "pair", ...rest })).rejects.toThrow(/pair step was not JSON/);
    await expect(ask({ step: "pair", ...rest })).rejects.toBeInstanceOf(ReplyNotJson);
  });

  it("generate, verify and judge set aside 0.08, 0.08 and 0.01", async () => {
    // ceiling 5 less 1 held back leaves 4 for generate and verify; judge may use the whole 5. Each case sits just either side.
    const cases: Array<["generate" | "verify" | "judge", number, number]> = [
      ["generate", 3.93, 3.91], ["verify", 3.93, 3.91], ["judge", 4.995, 4.985],
    ];
    for (const [step, refused, allowed] of cases) {
      for (const [spent, ok] of [[refused, false], [allowed, true]] as const) {
        const { db, ask } = setup();
        setSetting(db, "spend_ceiling", "5");
        addSpend(db, { at: now, courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: spent });
        const result = ask({ step, ...rest });
        if (ok) await expect(result).resolves.toEqual({});
        else await expect(result).rejects.toThrow(OverCeiling);
      }
    }
  });

  it("grading is not held back: between the ceiling less $1 and the ceiling, a judge request goes and the others are refused", async () => {
    const { db, ask, bodies } = setup();
    addSpend(db, { at: now, courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: 19.5 });
    await expect(ask({ step: "judge", ...rest })).resolves.toEqual({});
    for (const step of ["generate", "verify", "solve"] as const) await expect(ask({ step, ...rest })).rejects.toThrow(OverCeiling);
    expect(bodies).toHaveLength(1);
    expect(hasRoomFor(db, "judge", now)).toBe(true);
    expect(hasRoomFor(db, "generate", now)).toBe(false);
    setSetting(db, "spend_ceiling", "21");
    expect(hasRoomFor(db, "generate", now)).toBe(true);
  });

  it("a judge request is still refused past the full ceiling, counting requests in flight", async () => {
    const { db, ask, bodies } = setup({}, true);
    addSpend(db, { at: now, courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: 19.985 });
    const results = await Promise.allSettled([1, 2].map(() => ask({ step: "judge", ...rest })));
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(bodies).toHaveLength(1);
  });

  it("a ceiling is a number of dollars from 1 to 500 with at most two decimals", () => {
    for (const ok of [1, 20, 19.99, 35.5, 500]) expect(isCeiling(ok), String(ok)).toBe(true);
    for (const bad of [0, 0.99, 500.01, 10.123, 1.005, -5, Number.NaN, Number.POSITIVE_INFINITY, "20", null, undefined]) {
      expect(isCeiling(bad), String(bad)).toBe(false);
    }
  });
});
