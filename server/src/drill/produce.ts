import type { Db } from "../db/open.js";
import { lastSpendId, spendSince } from "../db/records.js";
import { StoppedEarly, type Ask } from "../llm/ask.js";
import type { GenerationSource, StoredFigure } from "../types.js";
import { parseBlock, type Block, type Difficulty } from "./block.js";
import { checkBlock } from "./checks.js";
import { generateBlock } from "./generate.js";
import { compareBlock, verifyBlock, type Judged, type Verification } from "./verify.js";

/** After this many discarded attempts, give up on the type for now. */
export const MAX_ATTEMPTS = 2;

export type Outcome = "served" | "unparsable" | "failed checks" | "disagreed" | "stopped early";
/**
 * One try at a block. `judged` lists the parts the judge was asked about. `seconds` is wall-clock time. `dollars` is
 * the course's spend rows added while the attempt ran, so it includes other requests of the course running at the
 * same time.
 */
export type Attempt = {
  outcome: Outcome; reasons: string[]; block: Block | null; verification: Verification | null; judged: Judged[];
  seconds: number; dollars: number;
};
/** `figureId` is the figure every attempt was given, or null when there was none. */
export type Produced = { served: Block | null; figureId: number | null; attempts: Attempt[] };

type Args = { db: Db; source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty; avoid: string[]; seed: number; courseId: number; ask: Ask };

/** Generate, parse, check, verify and compare, stopping at the first failure. Only errors other than StoppedEarly propagate. */
async function attempt(args: Args): Promise<Attempt> {
  const { db, source, figure, difficulty, avoid, seed, courseId, ask } = args;
  const started = Date.now();
  const spendBefore = lastSpendId(db);
  const result: Attempt = { outcome: "served", reasons: [], block: null, verification: null, judged: [], seconds: 0, dollars: 0 };
  const end = (outcome: Outcome, reasons: string[]): Attempt => {
    result.outcome = outcome;
    result.reasons = reasons;
    result.seconds = (Date.now() - started) / 1000;
    result.dollars = spendSince(db, courseId, spendBefore).dollars;
    return result;
  };
  try {
    const parsed = parseBlock(await generateBlock({ source, figure, difficulty, avoid, courseId, ask }));
    if ("problems" in parsed) return end("unparsable", parsed.problems);
    const block = parsed.block;
    result.block = block;
    const problems = checkBlock(block, { kinds: source.kinds, hasFigure: figure !== null, slots: figure?.slots ?? [] });
    if (problems.length > 0) return end("failed checks", problems);
    const verification = await verifyBlock({ block, figurePath: figure?.imagePath ?? null, seed, courseId, ask });
    result.verification = verification;
    const comparison = await compareBlock({ block, verification, courseId, ask });
    result.judged = comparison.judged;
    return comparison.agrees ? end("served", []) : end("disagreed", comparison.reasons);
  } catch (error) {
    if (error instanceof StoppedEarly) return end("stopped early", [error.message]);
    throw error;
  }
}

/** A block that passed every check and the verifier, in at most MAX_ATTEMPTS attempts. OverCeiling is not caught. */
export async function produceBlock(args: Args): Promise<Produced> {
  const attempts: Attempt[] = [];
  while (attempts.length < MAX_ATTEMPTS) {
    const tried = await attempt(args);
    attempts.push(tried);
    if (tried.outcome === "served") return { served: tried.block, figureId: args.figure?.id ?? null, attempts };
  }
  return { served: null, figureId: args.figure?.id ?? null, attempts };
}
