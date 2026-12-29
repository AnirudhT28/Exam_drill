import { readFile } from "node:fs/promises";
import Anthropic, { type Middleware } from "@anthropic-ai/sdk";
import type { Database } from "better-sqlite3";
import { addSpend, getSetting, setAsideForSets, setSetting, spentThisMonth } from "../db/records.js";
import type { Effort } from "../types.js";

export type Step = "extract" | "check" | "describe" | "map" | "solve" | "pair" | "generate" | "verify" | "judge" | "chat" | "angles" | "diagnose";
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
export const LIKELY_COST: Record<Step, number> = { extract: 0.6, pair: 0.4, map: 0.6, solve: 0.05, check: 0.04, describe: 0.03, generate: 0.08, verify: 0.08, judge: 0.01, chat: 0.03, angles: 0.15, diagnose: 0.04 };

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

/** Whether a request of this step would be allowed now, with `inFlight` dollars already set aside. Dollars set aside for prepared sets count as spent. */
export function hasRoomFor(db: Database, step: Step, now: Date, inFlight = 0): boolean {
  return spentThisMonth(db, now) + setAsideForSets(db) + inFlight + LIKELY_COST[step] <= limitFor(step, ceilingOf(db));
}

/** Dollars that may still be set aside now, $1 short of the ceiling like any request that is not grading; never below 0. */
export function roomLeft(db: Database, now: Date): number {
  return Math.max(0, ceilingOf(db) - HELD_BACK - spentThisMonth(db, now) - setAsideForSets(db));
}

/** Throws OverCeiling, before anything is sent, unless the month has room for `count` requests of this step at their likely cost. */
export function requireRoomFor(db: Database, step: Exclude<Step, "judge">, count: number, now: Date): void {
  const cost = count * LIKELY_COST[step];
  if (cost <= roomLeft(db, now) + 1e-9) return;
  throw new OverCeiling(
    `spent $${spentThisMonth(db, now).toFixed(2)} with $${setAsideForSets(db).toFixed(2)} set aside for prepared questions; ${count} ${step} request${count === 1 ? "" : "s"} could cost $${cost.toFixed(2)}; ceiling $${ceilingOf(db).toFixed(2)} less $${HELD_BACK} held back`,
  );
}

/** This file holds the only code that touches the network. The key comes from ANTHROPIC_API_KEY via the SDK default, or a sign-in token from ANTHROPIC_AUTH_TOKEN. */
let client: Anthropic | null = null;

function replyOf(message: Anthropic.Message): Reply {
  const block = message.content.find((b) => b.type === "text");
  return {
    text: block && block.type === "text" ? block.text : "",
    stopReason: message.stop_reason ?? "unknown",
    tokensIn: message.usage.input_tokens,
    tokensOut: message.usage.output_tokens,
  };
}

export const sendToModel: Send = async (body) => {
  client ??= new Anthropic();
  return replyOf(await client.messages.stream(body as unknown as Anthropic.MessageStreamParams).finalMessage());
};

/** Lets one try through to the network and refuses any later one, whatever in the client library asked for it. */
function oneTry(): Middleware {
  let tried = false;
  return async (request, next) => {
    if (tried) throw new Error("the request was already sent and is not sent a second time");
    tried = true;
    return next(request);
  };
}

let onceClient: Anthropic | null = null;

/**
 * `sendToModel` without repeats, for a caller that must bound what one call can cost: each call posts the body at most once,
 * and any failure is thrown. A thrown failure can still have been charged for. Its client is opened on the first call.
 *
 * Not covered: Node's own fetch posts again, on a new connection, after a 421, which says the server did not take the request.
 */
export const sendOnce: Send = async (body) => {
  onceClient ??= new Anthropic({ maxRetries: 0 });
  const stream = onceClient.messages.stream(body as unknown as Anthropic.MessageStreamParams, {
    maxRetries: 0,
    middleware: [oneTry()],
    fetchOptions: { redirect: "error" }, // following a 307 or 308 would post the body again
  });
  return replyOf(await stream.finalMessage());
};

/**
 * The batch service: the same requests, answered within a day (usually within the hour) at half price.
 * `results` is called only once `ended` is true; a request with no usable reply has `reply` null.
 */
export type BatchSend = {
  create(requests: Array<{ key: string; body: SendBody }>): Promise<string>;
  ended(id: string): Promise<boolean>;
  results(id: string): Promise<Array<{ key: string; reply: Reply | null }>>;
};
/** What a batch request costs next to the same request sent directly. */
export const BATCH_PRICE = 0.5;

export const sendBatch: BatchSend = {
  async create(requests) {
    client ??= new Anthropic();
    const batch = await client.messages.batches.create({
      requests: requests.map((r) => ({ custom_id: r.key, params: r.body as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming })),
    });
    return batch.id;
  },
  async ended(id) {
    client ??= new Anthropic();
    return (await client.messages.batches.retrieve(id)).processing_status === "ended";
  },
  async results(id) {
    client ??= new Anthropic();
    const out: Array<{ key: string; reply: Reply | null }> = [];
    for await (const entry of await client.messages.batches.results(id)) {
      out.push({ key: entry.custom_id, reply: entry.result.type === "succeeded" ? replyOf(entry.result.message) : null });
    }
    return out;
  },
};

/** The request body for the model. */
export async function bodyOf(request: AskRequest): Promise<SendBody> {
  return {
    model: MODEL,
    max_tokens: request.maxTokens ?? 64000,
    output_config: { effort: request.effort ?? "medium", format: { type: "json_schema", schema: request.schema as Record<string, unknown> } },
    messages: [{ role: "user", content: await encode(request.content) }],
  };
}

/** What a reply cost in dollars; `price` is BATCH_PRICE for a batch reply. */
export const costOf = (reply: Reply, price = 1): number => (reply.tokensIn * PRICE_IN + reply.tokensOut * PRICE_OUT) * price;

/** The reply's JSON. Throws StoppedEarly for a reply cut short and ReplyNotJson for one that does not parse. */
export function readReply(step: Step, reply: Reply): unknown {
  if (reply.stopReason !== "end_turn") throw new StoppedEarly(reply.stopReason);
  try {
    return JSON.parse(reply.text);
  } catch {
    throw new ReplyNotJson(`model reply to the ${step} step was not JSON`);
  }
}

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
      const reply = await send(await bodyOf(request));
      addSpend(db, {
        at: now(), courseId: request.courseId, step: request.step, tokensIn: reply.tokensIn, tokensOut: reply.tokensOut, dollars: costOf(reply),
      });
      return readReply(request.step, reply);
    } finally {
      setAside -= likely;
    }
  };
}
