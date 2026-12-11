import { readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import type { Database } from "better-sqlite3";
import { addSpend, getSetting, setSetting, spentThisMonth } from "../db/records.js";
import type { Effort } from "../types.js";

export type Step = "extract" | "check" | "describe" | "map" | "solve" | "pair" | "generate" | "verify" | "judge";
export type Content = Array<{ type: "text"; text: string } | { type: "image"; path: string }>;
export type AskRequest = { step: Step; courseId: number | null; content: Content; schema: object; effort?: Effort; maxTokens?: number };
export type Ask = (request: AskRequest) => Promise<unknown>;

/** What goes over the wire: the request body with images already encoded. */
export type SendBody = {
  model: string;
  max_tokens: number;
  output_config: { effort: Effort; format: { type: "json_schema"; schema: Record<string, unknown> } };
  messages: Array<{ role: "user"; content: Array<Record<string, unknown>> }>;
};
export type Reply = { text: string; stopReason: string; tokensIn: number; tokensOut: number };
export type Send = (body: SendBody) => Promise<Reply>;

export class OverCeiling extends Error {}
/** The model's reply text could not be parsed as JSON; the request is still paid for. */
export class ReplyNotJson extends Error {}
export class StoppedEarly extends Error {
  reason: string;
  constructor(reason: string) {
    super(`stopped with ${reason}`);
    this.reason = reason;
  }
}

const MODEL = "claude-opus-5-5";
const PRICE_IN = 4 / 1e6;
const PRICE_OUT = 20 / 1e6;
const HELD_BACK = 1;

/** Likely cost in dollars of one request of each step, set aside while it is in flight. */
const LIKELY_COST: Record<Step, number> = { extract: 0.6, pair: 0.4, map: 0.6, solve: 0.05, check: 0.04, describe: 0.03, generate: 0.08, verify: 0.08, judge: 0.01 };

/** The monthly spend ceiling in dollars: the stored setting, $20 when none is stored. Throws when the setting is not a number. */
export function ceilingOf(db: Database): number {
  const setting = getSetting(db, "spend_ceiling", "20");
  const ceiling = Number(setting);
  if (setting.trim() === "" || !Number.isFinite(ceiling)) throw new Error(`setting spend_ceiling is not a number: "${setting}"`);
  return ceiling;
}

/** Whether `value` can be the ceiling: a number of dollars from 1 to 500, to the cent. */
export function isCeiling(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 500) return false;
  const cents = value * 100;
  return Math.abs(cents - Math.round(cents)) < 1e-6;
}

export function setCeiling(db: Database, dollars: number): void {
  if (!isCeiling(dollars)) throw new Error("the ceiling is a number of dollars from 1 to 500, to the cent");
  setSetting(db, "spend_ceiling", String(dollars));
}

/**
 * The most this month's spend, with requests in flight, may reach once a request of this step is added. Grading a block
 * already served is always paid for, so a judge request may use the whole ceiling; every other step stops $1 short of it.
 */
const limitFor = (step: Step, ceiling: number) => (step === "judge" ? ceiling : ceiling - HELD_BACK);

/** Whether a request of this step would be allowed now, with `inFlight` dollars already set aside. */
export function hasRoomFor(db: Database, step: Step, now: Date, inFlight = 0): boolean {
  return spentThisMonth(db, now) + inFlight + LIKELY_COST[step] <= limitFor(step, ceilingOf(db));
}

/** The only code that touches the network. The key comes from ANTHROPIC_API_KEY via the SDK default. */
let client: Anthropic | null = null;
export const sendToModel: Send = async (body) => {
  client ??= new Anthropic();
  const message = await client.messages.stream(body as unknown as Anthropic.MessageStreamParams).finalMessage();
  const block = message.content.find((b) => b.type === "text");
  return {
    text: block && block.type === "text" ? block.text : "",
    stopReason: message.stop_reason ?? "unknown",
    tokensIn: message.usage.input_tokens,
    tokensOut: message.usage.output_tokens,
  };
};

async function encode(content: Content): Promise<Array<Record<string, unknown>>> {
  return Promise.all(
    content.map(async (item) => {
      if (item.type === "text") return { type: "text", text: item.text };
      const data = (await readFile(item.path)).toString("base64");
      return { type: "image", source: { type: "base64", media_type: "image/png", data } };
    }),
  );
}

export function makeAsk(db: Database, send: Send = sendToModel, now: () => Date = () => new Date()): Ask {
  let setAside = 0;
  return async (request) => {
    const likely = LIKELY_COST[request.step];
    if (!hasRoomFor(db, request.step, now(), setAside)) {
      const held = request.step === "judge" ? "" : ` less $${HELD_BACK} held back`;
      throw new OverCeiling(
        `spent $${spentThisMonth(db, now()).toFixed(2)} with $${setAside.toFixed(2)} in flight; a ${request.step} request could cost $${likely.toFixed(2)}; ceiling $${ceilingOf(db).toFixed(2)}${held}`,
      );
    }
    setAside += likely; // synchronous with the check above, so concurrent requests cannot both pass
    try {
      const reply = await send({
        model: MODEL,
        max_tokens: request.maxTokens ?? 64000,
        output_config: { effort: request.effort ?? "medium", format: { type: "json_schema", schema: request.schema as Record<string, unknown> } },
        messages: [{ role: "user", content: await encode(request.content) }],
      });
      addSpend(db, {
        at: now(),
        courseId: request.courseId,
        step: request.step,
        tokensIn: reply.tokensIn,
        tokensOut: reply.tokensOut,
        dollars: reply.tokensIn * PRICE_IN + reply.tokensOut * PRICE_OUT,
      });
      if (reply.stopReason !== "end_turn") throw new StoppedEarly(reply.stopReason);
      try {
        return JSON.parse(reply.text);
      } catch {
        throw new ReplyNotJson(`model reply to the ${request.step} step was not JSON`);
      }
    } finally {
      setAside -= likely;
    }
  };
}
