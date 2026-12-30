import type { Db } from "../db/open.js";
import { ReplyNotJson, StoppedEarly, type Ask } from "../llm/ask.js";
import type { Angle, GenerationSource, StoredFigure } from "../types.js";
import { parseBlock, type Block, type Difficulty } from "./block.js";
import { checkBlock } from "./checks.js";
import type { Brief } from "./choose.js";
import { generateBlock, kindsFor, summaryOf } from "./generate.js";
import { isRepeat } from "./repeats.js";
import { compareBlock, verifyBlock, type Judged, type Verification } from "./verify.js";

/** After this many discarded attempts, give up on the type for now. */
export const MAX_ATTEMPTS = 3;

export type Outcome = "served" | "unparsable" | "failed checks" | "repeat" | "disagreed" | "stopped early";
/** One try at a block. `judged` lists the parts the judge was asked about. `seconds` is wall-clock time. */
export type Attempt = {
  outcome: Outcome; reasons: string[]; block: Block | null; verification: Verification | null; judged: Judged[]; seconds: number;
};
/**
 * `figureId` is the figure every attempt was given, or null when there was none. `figureUsedUp` is true when a repeat came
 * out of a figure that already has a question of this type: the figure has no more to give, and no further attempt was made.
 */
export type Produced = { served: Block | null; figureId: number | null; attempts: Attempt[]; figureUsedUp: boolean };

/**
 * `earlier` is the blocks of this question type already served to this student, newest first.
 * `onAttempt` is told of each attempt as it finishes, so a caller keeps the finished attempts even when an error
 * such as OverCeiling ends `produceBlock` part way.
 */
type Args = {
  db: Db; source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty; avoid: string[]; earlier: Block[]; seed: number; courseId: number; ask: Ask;
  /** Whether a stored question of this type was already written on the figure. */
  figureUsedBefore?: boolean;
  /** What the student asked the side chat on recent blocks of the topic, for the writer; see `generateRequest`. */
  asked?: string[];
  /** The angle the block is written for; see `generateRequest`. */
  angle?: Angle;
  /** What the block is for; see `generateRequest`. */
  brief?: Brief;
  onAttempt?: (attempt: Attempt) => void;
};

/**
 * Generate, parse, check, compare with earlier blocks, verify and compare, stopping at the first failure. A reply stopped early, or one that is not
 * JSON, ends the attempt; only other errors propagate.
 */
async function attempt(args: Args): Promise<Attempt> {
  const { source, figure, difficulty, avoid, earlier, seed, courseId, ask, asked, angle, brief } = args;
  const started = Date.now();
  const result: Attempt = { outcome: "served", reasons: [], block: null, verification: null, judged: [], seconds: 0 };
  const end = (outcome: Outcome, reasons: string[]): Attempt => {
    result.outcome = outcome;
    result.reasons = reasons;
    result.seconds = (Date.now() - started) / 1000;
    return result;
  };
  // The request a ReplyNotJson came from.
  let stage: "generate" | "verify" | "judge" = "generate";
  try {
    const parsed = parseBlock(await generateBlock({ source, figure, difficulty, avoid, courseId, ask, ...(asked ? { asked } : {}), ...(angle ? { angle } : {}), ...(brief ? { brief } : {}) }));
    if ("problems" in parsed) return end("unparsable", parsed.problems);
    const block = parsed.block;
    result.block = block;
    const problems = checkBlock(block, { kinds: kindsFor(source.kinds, brief?.purpose), hasFigure: figure !== null, slots: figure?.slots ?? [] });
    if (problems.length > 0) return end("failed checks", problems);
    const repeat = isRepeat(block, earlier);
    if (repeat.repeat) return end("repeat", [`repeats an earlier block (similarity ${repeat.score.toFixed(2)})`]);
    stage = "verify";
    const verification = await verifyBlock({ block, figurePath: figure?.imagePath ?? null, seed, courseId, ask });
    result.verification = verification;
    stage = "judge"; // compareBlock makes only judge requests
    const comparison = await compareBlock({ block, verification, courseId, ask });
    result.judged = comparison.judged;
    return comparison.agrees ? end("served", []) : end("disagreed", comparison.reasons);
  } catch (error) {
    if (error instanceof StoppedEarly) return end("stopped early", [error.message]);
    if (error instanceof ReplyNotJson) {
      if (stage === "generate") return end("unparsable", [error.message]);
      return end("disagreed", [`the ${stage === "verify" ? "verifier" : "judge"}'s reply was not JSON`]);
    }
    throw error;
  }
}

/**
 * A block that passed every check and the verifier, in at most MAX_ATTEMPTS attempts. OverCeiling is not caught.
 * The figure, if any, must have an image; one without is an error before any request.
 *
 * A repeat is not tried again blindly: on a figure used before it ends the production (see `Produced.figureUsedUp`);
 * otherwise the next attempt is told what the repeat asked, so it does not come back a third time.
 */
export async function produceBlock(args: Args): Promise<Produced> {
  if (args.figure && args.figure.imagePath === null) throw new Error(`figure ${args.figure.id} has no image`);
  const attempts: Attempt[] = [];
  const figureId = args.figure?.id ?? null;
  let avoid = args.avoid;
  while (attempts.length < MAX_ATTEMPTS) {
    const tried = await attempt({ ...args, avoid });
    attempts.push(tried);
    args.onAttempt?.(tried);
    if (tried.outcome === "served") return { served: tried.block, figureId, attempts, figureUsedUp: false };
    if (tried.outcome === "repeat") {
      if (args.figure && args.figureUsedBefore) return { served: null, figureId, attempts, figureUsedUp: true };
      if (tried.block) avoid = [...avoid, summaryOf(tried.block)];
    }
  }
  return { served: null, figureId, attempts, figureUsedUp: false };
}
