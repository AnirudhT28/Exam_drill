import type { Db } from "../db/open.js";
import { costOf, makeAsk, OverCeiling, setCeiling, type Ask, type Reply, type Send, type SendBody, type Step } from "../llm/ask.js";

/*
 * A hard limit on what one run may cost, on top of the monthly ceiling. Before each request the most it can cost is booked, and
 * it is sent only when everything booked fits the budget. A known charge replaces what was booked for it. When a charge is
 * not known the worst stays booked and nothing more is sent. The booking is saved before the request goes out, so that a run
 * killed at any moment has left behind the most it can have cost.
 */

/** `attempts` is the most times one `send` may put the request on the wire, counting repeats made by the client library itself. */
export type Transport = { send: Send; attempts: number };

/** The dollars all runs of the check together may cost, and so the most one may be given. */
export const ALLOWANCE = 5;

/** The dollars the app's ceiling keeps back from every request but a judge's, so that a run cannot spend them on anything else. */
export const KEPT_BACK = 1;

/** The most output tokens each step may ask for here, thinking included. A step that is not listed cannot be sent. */
export const OUTPUT_CAPS: Partial<Record<Step, number>> = { angles: 16000, generate: 16000, verify: 16000, diagnose: 4000, judge: 2000 };

/** Input tokens the service may add of its own around a body, for the reply format among others. An allowance, not a measurement. */
const ADDED_INPUT = 2000;

/** More input tokens than the body can hold: every token of text covers at least one byte. Only for a body without pictures. */
export const inputBound = (body: SendBody): number => Buffer.byteLength(JSON.stringify(body), "utf8") + ADDED_INPUT;

/** The dollars for a number of tokens at the prices the app records spend with. */
export const dollarsFor = (tokensIn: number, tokensOut: number): number => costOf({ text: "", stopReason: "", tokensIn, tokensOut });

/** The run may send nothing more; the message says why. */
export class BudgetStop extends Error {}

/** The run may send nothing more, because what it has spent could not be saved. */
export class SaveFailed extends Error {
  constructor(why: string, options?: ErrorOptions) {
    super(`the report could not be saved${why}`, options);
  }
}

/** `requests` counts one that is in flight. `known` is what the replies say was charged. `atMost` adds the worst case of every charge that could not be seen. */
export type Spend = { requests: number; known: number; atMost: number };
/** `pending`: booked, and sent or about to be. `charged`: the reply said what it used. `unknown`: sent, and it is not known what was charged. */
export type LedgerRow = { state: "pending" | "charged" | "unknown"; step: Step; model: string; tokensIn: number | null; tokensOut: number | null; dollars: number | null; reserved: number };
export type BudgetedAsk = { ask: Ask; spend: () => Spend; stopped: () => string | null; /** Throws what ended the run, if anything did. */ check: () => void; ledger: LedgerRow[] };

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/**
 * `makeAsk` on `db`, whose monthly ceiling is set to the budget, sending through the hard limit. `save` must put the spend and the
 * ledger somewhere lasting: it is called before each request, which is not sent if it throws, and after each reply. A reply that
 * could not be saved is still returned, as it is paid for, but nothing is sent after it.
 */
export function budgetedAsk(db: Db, args: { budget: number; transport: Transport; now: () => Date; save?: () => void }): BudgetedAsk {
  const { budget, transport, now, save = () => {} } = args;
  const { attempts } = transport;
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error("a transport makes at least one attempt");
  setCeiling(db, budget);
  let stop: BudgetStop | SaveFailed | null = null;
  let known = 0;
  let atMost = 0;
  let step: Step = "judge";
  const ledger: LedgerRow[] = [];
  const halt = (why: string): never => {
    throw (stop ??= new BudgetStop(why));
  };
  const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  const send: Send = async (body) => {
    const tokensInMax = inputBound(body);
    const once = dollarsFor(tokensInMax, body.max_tokens);
    const reserved = once * attempts;
    if (atMost + reserved > budget) {
      halt(`the next ${step} request could cost $${reserved.toFixed(2)} and $${atMost.toFixed(2)} of the $${budget.toFixed(2)} budget is taken, so it was not sent`);
    }
    const before = atMost;
    atMost += reserved;
    const row: LedgerRow = { state: "pending", step, model: body.model, tokensIn: null, tokensOut: null, dollars: null, reserved };
    ledger.push(row);
    try {
      save();
    } catch (error) {
      ledger.pop();
      atMost = before;
      throw (stop ??= new SaveFailed(`, so the next ${step} request was not sent: ${reasonOf(error)}`, { cause: error }));
    }
    let reply: Reply;
    try {
      reply = await transport.send(body);
    } catch (error) {
      row.state = "unknown";
      return halt(`a ${step} request failed and its charge is not known: ${reasonOf(error)}`);
    }
    if (!isCount(reply?.tokensIn) || !isCount(reply.tokensOut) || reply.tokensIn === 0) {
      row.state = "unknown";
      return halt(`the reply to a ${step} request does not say what it used, so its charge is not known`);
    }
    const dollars = dollarsFor(reply.tokensIn, reply.tokensOut);
    Object.assign(row, { state: "charged", tokensIn: reply.tokensIn, tokensOut: reply.tokensOut, dollars });
    known += dollars;
    if (reply.tokensIn > tokensInMax || reply.tokensOut > body.max_tokens) {
      atMost += Math.max(0, dollars - once);
      return halt(`a ${step} request used more tokens than thought possible, so no later charge can be bounded`);
    }
    // Repeats the client library may have made before this reply are not reported, so they stay booked at their worst.
    atMost += dollars - once;
    try {
      save();
    } catch (error) {
      stop ??= new SaveFailed(` after the reply to a ${step} request: ${reasonOf(error)}`, { cause: error });
    }
    return reply;
  };

  const inner = makeAsk(db, send, now);
  const check = () => {
    if (stop !== null) throw stop;
  };
  const ask: Ask = async (request) => {
    check();
    const cap = OUTPUT_CAPS[request.step];
    if (cap === undefined) throw new Error(`the ${request.step} step has no output cap here`);
    if (request.content.some((c) => c.type !== "text")) throw new Error("a picture cannot be sent here: its size in tokens is not bounded");
    // One request at a time, so that `step` names the one being sent.
    step = request.step;
    try {
      return await inner({ ...request, maxTokens: Math.min(request.maxTokens ?? cap, cap) });
    } catch (error) {
      if (error instanceof OverCeiling) return halt(`the spend ceiling was reached: ${error.message}`);
      throw error;
    }
  };
  return { ask, spend: () => ({ requests: ledger.length, known, atMost }), stopped: () => stop?.message ?? null, check, ledger };
}
