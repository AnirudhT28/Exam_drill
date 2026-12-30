import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientOptions } from "@anthropic-ai/sdk";
import { costOf, type Reply, type SendBody } from "../src/llm/ask.js";
import { dollarsFor, inputBound } from "../src/sim/budget.js";
import type { Report } from "../src/sim/realcheck.js";
import type { realcheckCommand } from "../src/sim/realcheckCommand.js";
import { tmpDir } from "./fixtures.js";
import { answer, kindOf, reply } from "./realcheckModel.js";

/*
 * What `npm run realcheck` really starts: the entry file itself, with the transport it is written with. Only the wire is
 * replaced. The client library is the real one, so its own repeats would show, but every client it opens gets a made-up
 * key, an address that cannot resolve and the fake `fetch` below, and the process's own `fetch` throws.
 */
type Command = typeof realcheckCommand;
const lab = vi.hoisted(() => ({
  opened: [] as Array<ClientOptions | undefined>,
  sent: [] as SendBody[],
  answer: (() => { throw new Error("no answer set"); }) as (body: SendBody, n: number) => Response,
  calls: [] as Array<{ transport: Parameters<Command>[1]["transport"]; done: ReturnType<Command> }>,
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
        fetch: async (_url, init) => {
          const body = JSON.parse(String(init?.body)) as SendBody;
          lab.sent.push(body);
          return lab.answer(body, lab.sent.length);
        },
      });
    }
  }
  return { ...sdk, default: Offline, Anthropic: Offline };
});

// The real command, noting what the entry file hands it and when it ends.
vi.mock("../src/sim/realcheckCommand.js", async (original) => {
  const real = await original<typeof import("../src/sim/realcheckCommand.js")>();
  const noted: Command = (args, deps) => {
    const done = real.realcheckCommand(args, deps);
    lab.calls.push({ transport: deps.transport, done });
    return done;
  };
  return { ...real, realcheckCommand: noted };
});

function streamed({ text, stopReason, tokensIn, tokensOut }: Reply): Response {
  const events: Array<{ type: string } & Record<string, unknown>> = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "made-up-model", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: tokensIn, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: tokensOut } },
    { type: "message_stop" },
  ];
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
}
/** A failure that asks, as strongly as the service can, to be sent again at once. */
const failure = () =>
  new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "made up" } }), {
    status: 500, headers: { "content-type": "application/json", "x-should-retry": "true", "retry-after-ms": "1" },
  });

const argv = process.argv;
const exitCode = process.exitCode;
let lines: string[];

beforeEach(() => {
  lab.opened.length = 0;
  lab.sent.length = 0;
  lab.calls.length = 0;
  lab.answer = (body) => streamed(reply(answer(body)));
  lines = [];
  vi.resetModules(); // each test starts the entry file afresh, with no client open
  vi.stubEnv("ANTHROPIC_API_KEY", "made-up");
  vi.stubGlobal("fetch", () => { throw new Error("nothing may leave the process"); });
  vi.spyOn(console, "log").mockImplementation((line) => { lines.push(String(line)); });
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs the entry file as `npm run realcheck -- --budget <budget> --out <a new directory>` would. */
async function start(budget: string) {
  const out = join(tmpDir(), "r");
  process.argv = [argv[0]!, "realcheckMain.ts", "--budget", budget, "--out", out];
  process.exitCode = undefined;
  await import("../src/sim/realcheckMain.js");
  expect(lab.calls).toHaveLength(1);
  const { transport, done } = lab.calls[0]!;
  const code = await done;
  await vi.waitFor(() => expect(process.exitCode).toBe(code));
  const report = existsSync(out) ? (JSON.parse(readFileSync(join(out, "results.json"), "utf8")) as Report) : null;
  return { code, transport, report, text: lines.join("\n") };
}

describe("the entry file of npm run realcheck", () => {
  it("runs the whole check at $5, each request posted once", async () => {
    const { code, report, text } = await start("5");
    expect(text).not.toMatch(/refused/);
    expect(code).toBe(0);
    expect(report).toMatchObject({ status: "complete", stopReason: null, budget: 5, attemptsPerRequest: 1, spend: { requests: 44 } });
    expect(report!.diagnosis.every((d) => d.outcome === "match")).toBe(true);
    expect(report!.blocks.every((b) => b.state === "served" && b.judge?.matched)).toBe(true);
    expect(lab.sent).toHaveLength(44);
    // Nothing is held for unseen repeats, so what it can have cost is what the replies say it did.
    expect(report!.spend.atMost).toBeCloseTo(report!.spend.known, 10);
    expect(report!.spend.known).toBeCloseTo(44 * costOf(reply({})), 8);
  });

  it("counts one attempt only because its transport is the one that never repeats", async () => {
    const { transport } = await start("5");
    const { sendOnce } = await import("../src/llm/ask.js");
    expect(transport.send).toBe(sendOnce);
    expect(transport.attempts).toBe(1);
    expect(lab.opened).toEqual([{ maxRetries: 0 }]);
  });

  it("a failure that asks for a repeat is posted once, stays booked at its worst and ends the run", async () => {
    lab.answer = (body, n) => (n === 7 ? failure() : streamed(reply(answer(body))));
    const { code, report } = await start("5");
    expect(code).toBe(2);
    expect(report).toMatchObject({ status: "stopped", stopReason: expect.stringMatching(/charge is not known/), map: { state: "done" } });
    expect(lab.sent).toHaveLength(7);
    // The body as it was before the client library added its `stream` field.
    const { stream: _, ...last } = lab.sent[6]! as SendBody & { stream: boolean };
    expect(report!.spend.atMost - report!.spend.known).toBeCloseTo(dollarsFor(inputBound(last), last.max_tokens), 8);
  });

  it("replies that all cost their worst stop it within $5, with the map paid for in full", async () => {
    let charged = 0;
    lab.answer = (body) => {
      const { stream: _, ...own } = body as SendBody & { stream: boolean };
      const r = reply(answer(body), { tokensIn: inputBound(own), tokensOut: body.max_tokens });
      charged += costOf(r);
      return streamed(r);
    };
    const { code, report } = await start("5");
    expect(code).toBe(2);
    expect(report).toMatchObject({ status: "stopped", stopReason: expect.stringMatching(/budget|ceiling/), map: { state: "done" } });
    expect(lab.sent.filter((b) => kindOf(b) === "angles")).toHaveLength(6);
    expect(charged).toBeLessThanOrEqual(5);
    expect(report!.spend.known).toBeCloseTo(charged, 8);
  });

  it("still refuses a budget that cannot cover the map, and a missing key, before a client is opened", async () => {
    const poor = await start("2");
    expect(poor).toMatchObject({ code: 1, report: null, text: expect.stringMatching(/refused before any request/) });
    vi.resetModules();
    lab.calls.length = 0;
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    const keyless = await start("5");
    expect(keyless).toMatchObject({ code: 1, report: null, text: expect.stringMatching(/ANTHROPIC_API_KEY is not set/) });
    expect(lab.opened).toHaveLength(0);
    expect(lab.sent).toHaveLength(0);
  });
});
