import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { openDb } from "../src/db/open.js";
import { setSetting, spentThisMonth } from "../src/db/records.js";
import { makeAsk, OverCeiling, StoppedEarly, type Reply, type Send, type SendBody } from "../src/llm/ask.js";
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
});
