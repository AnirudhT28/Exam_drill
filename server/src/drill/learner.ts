import type { Purpose } from "../types.js";

/**
 * Where a student stands on each angle, worked out from their attempts alone. Everything here is a pure function of the
 * attempts and the time given: nothing is remembered between calls, so taking an attempt away or changing one is the same as
 * never having had it otherwise.
 */

/** One graded part of a committed block. */
export type PartEvidence = {
  angleId: number; questionId: number; label: string;
  /** The part's place in its block, from 0. */
  position: number;
  /** When the block was committed. */
  at: Date;
  purpose: Purpose; right: boolean;
  /** Whether the student had help with the part: such an attempt never counts towards mastery. */
  helped: boolean;
};

export type AngleState = "unseen" | "learning" | "shaky" | "mastered";
export type AngleRecord = {
  state: AngleState;
  /** The student's first two attempts were right without help and none has been wrong: leave it until `recheckAt`. Only while `learning`. */
  probablyKnown: boolean;
  attempts: number;
  /** Right attempts without help since the last miss. */
  successes: number;
  /** The earliest time at which one more success could give mastery. Null when mastered, or when more than one is still needed. */
  recheckAt: Date | null;
  /** Whether `recheckAt` has come. */
  recheckDue: boolean;
};

export const MASTERY_SUCCESSES = 3;
export const MASTERY_BLOCKS = 2;
/** Two days, as elapsed time, so neither the calendar nor the time zone matters. */
export const MASTERY_SPAN_MS = 48 * 60 * 60 * 1000;

/** By time; attempts at one time by block, then by the part's place in it. */
const inOrder = (a: PartEvidence, b: PartEvidence) => a.at.getTime() - b.at.getTime() || a.questionId - b.questionId || a.position - b.position;

/**
 * The record of one angle after `attempts` at it, given in any order.
 *
 * An angle is mastered by three right attempts without help since the last miss, on two different blocks or more, the last
 * at least two days after the first. A miss, with help or without, starts that count again and makes a mastered angle shaky,
 * which it stays until it is mastered again. A right attempt with help is seen but changes nothing else.
 */
export function foldAngle(attempts: PartEvidence[], now: Date): AngleRecord {
  let state: AngleState = "unseen";
  let successes: PartEvidence[] = [];
  let firstTwoRight = false;
  [...attempts].sort(inOrder).forEach((attempt, i) => {
    if (state === "unseen") state = "learning";
    if (!attempt.right) {
      successes = [];
      firstTwoRight = false;
      if (state === "mastered") state = "shaky";
      return;
    }
    if (attempt.helped) return;
    successes.push(attempt);
    if (i === 1 && successes.length === 2) firstTwoRight = true;
    const span = attempt.at.getTime() - successes[0]!.at.getTime();
    const blocks = new Set(successes.map((s) => s.questionId)).size;
    if (successes.length >= MASTERY_SUCCESSES && blocks >= MASTERY_BLOCKS && span >= MASTERY_SPAN_MS) state = "mastered";
  });
  const waiting = (state as AngleState) !== "mastered" && successes.length >= MASTERY_SUCCESSES - 1;
  const recheckAt = waiting ? new Date(successes[0]!.at.getTime() + MASTERY_SPAN_MS) : null;
  return {
    state, probablyKnown: (state as AngleState) === "learning" && firstTwoRight, attempts: attempts.length, successes: successes.length,
    recheckAt, recheckDue: recheckAt !== null && now.getTime() >= recheckAt.getTime(),
  };
}

/**
 * The fewest blocks in which the angle can still be mastered: every part of them right without help, as many parts as it takes,
 * and two days waited where they are needed. One block is enough only to finish successes that began on another.
 */
export function blocksToMastery({ state, successes }: Pick<AngleRecord, "state" | "successes">): number {
  return state === "mastered" ? 0 : successes > 0 ? MASTERY_BLOCKS - 1 : MASTERY_BLOCKS;
}

/** The record of every angle there is an attempt at. */
export function foldAngles(evidence: PartEvidence[], now: Date): Map<number, AngleRecord> {
  const byAngle = new Map<number, PartEvidence[]>();
  for (const e of evidence) {
    const attempts = byAngle.get(e.angleId);
    if (attempts) attempts.push(e);
    else byAngle.set(e.angleId, [e]);
  }
  return new Map([...byAngle].map(([angleId, attempts]) => [angleId, foldAngle(attempts, now)]));
}
