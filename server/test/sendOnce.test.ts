import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientOptions, Middleware } from "@anthropic-ai/sdk";
import { openDb } from "../src/db/open.js";
import { spentThisMonth } from "../src/db/records.js";
import { makeAsk, type Send, type SendBody } from "../src/llm/ask.js";

/*
 * The real client library over an in-memory wire. Every client it opens gets a made-up key, an address that cannot
 * resolve and the fake `fetch` below, so no key is looked up and nothing leaves the process.
 */
type Sent = { url: string; init: RequestInit };
const lab = vi.hoisted(() => ({
  opened: [] as Array<ClientOptions | undefined>,
  sent: [] as Sent[],
  answer: (() => { throw new Error("no answer set"); }) as (n: number) => Response | Promise<Response>,
  middleware: [] as Middleware[],
}));

vi.mock("@anthropic-ai/sdk", async (original) => {
  const sdk = await original<typeof import("@anthropic-ai/sdk")>();
  class Offline extends sdk.default {
    constructor(options?: ClientOptions) {
      lab.opened.push(options);
      super({
        ...options,
        apiKey: "made-up",
        baseURL: "https://model.invalid",
        logLevel: "off",
        middleware: lab.middleware,
        fetch: async (url, init) => {
          lab.sent.push({ url: String(url), init: init ?? {} });
          return lab.answer(lab.sent.length);
        },
      });
    }
  }
  return { ...sdk, default: Offline, Anthropic: Offline };
});

const now = new Date("2026-12-10T12:00:00Z");
const body: SendBody = {
  model: "made-up-model",
  max_tokens: 100,
  output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object" } } },
  messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
};
const request = { step: "judge" as const, courseId: null, content: [{ type: "text" as const, text: "hi" }], schema: { type: "object" } };

const events: Array<{ type: string } & Record<string, unknown>> = [
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "made-up-model", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"a":1}' } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 200 } },
  { type: "message_stop" },
];
/** A streamed reply of the first `count` events, which then closes, or drops when `drop` is given. */
function streamed(count = events.length, drop?: Error): Response {
  const parts = events.slice(0, count).map((e) => new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = parts.shift();
      if (next) controller.enqueue(next);
      else if (drop) controller.error(drop);
      else controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream", "x-should-retry": "true" } });
}
/** A refusal that asks, as strongly as the service can, to be sent again at once. */
const refusal = (status: number) =>
  new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "made up" } }), {
    status,
    headers: { "content-type": "application/json", "x-should-retry": "true", "retry-after-ms": "1" },
  });

let sendOnce: Send;
let sendToModel: Send;
beforeEach(async () => {
  lab.opened.length = 0;
  lab.sent.length = 0;
  lab.middleware.length = 0;
  lab.answer = () => streamed();
  vi.resetModules(); // each test starts with no client open
  ({ sendOnce, sendToModel } = await import("../src/llm/ask.js"));
});

describe("sendOnce", () => {
  it("opens no client until the first send, then keeps one, apart from the app's", async () => {
    expect(lab.opened).toHaveLength(0);
    await sendOnce(body);
    await sendOnce(body);
    expect(lab.opened).toEqual([{ maxRetries: 0 }]);
    await sendToModel(body);
    expect(lab.opened).toEqual([{ maxRetries: 0 }, undefined]);
  });

  it("sends the body once and returns the streamed reply with what it used", async () => {
    expect(await sendOnce(body)).toEqual({ text: '{"a":1}', stopReason: "end_turn", tokensIn: 1000, tokensOut: 200 });
    expect(lab.sent).toHaveLength(1);
    expect(JSON.parse(String(lab.sent[0]!.init.body))).toEqual({ ...body, stream: true });
  });

  it("works through makeAsk, which records the charge", async () => {
    const db = openDb(":memory:");
    expect(await makeAsk(db, sendOnce, () => now)(request)).toEqual({ a: 1 });
    expect(spentThisMonth(db, now)).toBeCloseTo(0.008);
    expect(lab.opened).toEqual([{ maxRetries: 0 }]); // not makeAsk's default transport
    expect(lab.sent).toHaveLength(1);
  });

  it.each([401, 408, 409, 429, 500, 503, 529])("a %i that asks for a repeat is not repeated", async (status) => {
    lab.answer = () => refusal(status);
    await expect(sendOnce(body)).rejects.toMatchObject({ status });
    expect(lab.sent).toHaveLength(1);
  });

  it.each([
    ["a failed connection", new TypeError("fetch failed")],
    ["a timeout", new DOMException("This operation was aborted", "AbortError")],
  ])("%s is not repeated", async (_, error) => {
    lab.answer = () => { throw error; };
    await expect(sendOnce(body)).rejects.toThrow();
    expect(lab.sent).toHaveLength(1);
  });

  it.each([
    ["drops before the first event", 0, new TypeError("terminated")],
    ["drops part-way", 3, new TypeError("terminated")],
    ["closes before its last event", 5, undefined],
  ])("a stream that %s is an error, not a reply, and is not reconnected", async (_, count, drop) => {
    lab.answer = () => streamed(count, drop);
    await expect(sendOnce(body)).rejects.toThrow();
    expect(lab.sent).toHaveLength(1);
  });

  it("tells fetch not to follow a redirect, which would post the body again", async () => {
    await sendOnce(body);
    expect(lab.sent[0]!.init.redirect).toBe("error");
  });

  it("stops a second try before the wire even when something in the client repeats the request", async () => {
    lab.middleware.push(async (req, next) => {
      await next(req);
      return next(req);
    });
    await expect(sendOnce(body)).rejects.toThrow(/not sent a second time/);
    expect(lab.sent).toHaveLength(1);
  });

  it("allows each send its own try, at the same time and after a failure", async () => {
    lab.answer = (n) => (n === 1 ? refusal(500) : streamed());
    await expect(sendOnce(body)).rejects.toThrow();
    await Promise.all([sendOnce(body), sendOnce(body)]);
    expect(lab.sent).toHaveLength(3);
  });

  it("leaves the app's transport as it was: a refused request is still repeated twice", async () => {
    lab.answer = (n) => (n < 3 ? refusal(500) : streamed());
    expect(await sendToModel(body)).toMatchObject({ text: '{"a":1}' });
    expect(lab.sent).toHaveLength(3);
    expect(lab.sent[0]!.init.redirect).toBeUndefined();
  });
});
