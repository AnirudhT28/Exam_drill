import type { Angle, Cause, Purpose } from "../types.js";
import type { Miss } from "./diagnose.js";
import { foldAngles, foldAngle, MASTERY_SUCCESSES, type AngleRecord, type PartEvidence } from "./learner.js";

/*
 * Which angle the next question is on, what the question is for, and why. A pure function of the history and the time given:
 * the app and the simulation call the same one. Nothing is remembered between calls. What is owed after a miss is worked out
 * from the attempts each time, so a report, a late mark or a late diagnosis needs nothing undone.
 */

/** An angle now on the course's map, with what the choice needs to know of it. Leave out the angles of an excluded type. */
export type SelectorAngle = Pick<Angle, "id" | "typeId" | "name" | "requires"> & {
  topicId: number;
  /** Its question type's share of the exam, on any one scale. */
  share: number;
  /** Whether a question on it can be given now: there is material left, and producing one has not just failed. */
  available: boolean;
};
/** Why one part was missed; a `Miss` is one. */
export type SelectorMiss = Pick<Miss, "questionId" | "label" | "cause" | "description" | "prerequisiteAngleId">;

export type SelectorInput = {
  angles: SelectorAngle[];
  /** Every attempt that counts, in any order: `evidenceOfCourse`. Only this says what was right or wrong. */
  evidence: PartEvidence[];
  /** The causes of the misses: `missesOf`. A missed part not in it has the cause `unknown`. */
  misses: SelectorMiss[];
  /**
   * Committed blocks with every angle they touch, needed only where `evidence` does not show that: a block or a part with no
   * mark that counts. To choose ahead while a block is being answered, add that block here as committed now.
   */
  blocks: Array<{ questionId: number; at: Date; angleIds: number[] }>;
  /** Questions put back unanswered, by the angle they were on. A skip never settles anything; it only lets others go first. */
  skips: Array<{ angleId: number; at: Date }>;
  /** Topic ids; empty for all. */
  focus: number[];
  /** The question type the student asked for: the choice is among its angles alone, whatever the focus. */
  request: number | null;
  now: Date;
};

/** The missed block a follow-up is for. `angleId` is the angle missed, which for a `stepback` is not the target. */
export type Owed = { angleId: number; questionId: number };
export type Target = {
  angleId: number; purpose: Purpose;
  /** For the writer of the question. Fixed for each purpose; the student's own mistakes are not in it. */
  instruction: string;
  /** For the student after the commit. Before it this is a cue, as are the angle and the purpose. */
  reason: string;
  /** Whether it follows up a miss: the only one of these the page may show before the commit. */
  followUp: boolean;
  owed: Owed | null;
};
/** `waiting`: all that is left waits for its recheck, the first at `until`. `unavailable`: something left to do now has no material. */
export type Idle = { kind: "idle"; why: "waiting" | "mastered" | "unavailable"; until: Date | null };
export type Choice = ({ kind: "target" } & Target) | Idle;

export const PURPOSE_INSTRUCTIONS: Record<Purpose, string> = {
  first: "Write a plain question on the target angle: a direct case of the idea, with no extra twist.",
  recognise: "Write situations that look alike on the surface but call for different methods. The only task is to pick the method or rule that applies; ask for no computation.",
  setup: "Use the same idea in a different set-up. Ask only for the set-up, such as the expression, equation or limits to use, and for no long computation.",
  check: "Write one quick question on the target angle with a short computation, where a careless arithmetic, algebra, sign or copying error would show in the answer.",
  stepback: "Write a direct question on the target angle alone. It is an earlier skill the student needs for something else, so do not bring in the later idea.",
  variation: "Write a new variation: the same idea in a different situation, with different numbers and a different question asked, so that remembering an earlier question does not help.",
  recheck: "Write a new variation to test whether the idea has been kept after a break: a different situation at the usual exam difficulty, with no reminder of the method.",
};

/** The deepest cause first: when parts of one block on one angle have different causes, the first of these is answered. Stepping back goes before them all. */
const DEPTH: Cause[] = ["method", "setup", "misread", "slip", "unknown"];
/** What a question on the missed angle itself is for. A missing prerequisite comes here only when there is no stepping back to it. */
const FOLLOW_UPS: Record<Cause, Purpose> = { method: "recognise", setup: "setup", slip: "check", prerequisite: "variation", misread: "variation", unknown: "variation" };
const REASONS: Record<Cause, (name: string) => string> = {
  method: (name) => `You missed "${name}" because it was not clear which method to use, so this question is only about picking it.`,
  setup: (name) => `You missed "${name}" because of the set-up, so this question is only about setting it up.`,
  slip: (name) => `You missed "${name}" through a slip in otherwise right work, so this is one quick check.`,
  prerequisite: (name) => `You missed "${name}" because an earlier skill was missing. This is a new variation of it, not a question on that skill.`,
  misread: (name) => `You missed "${name}" by misreading the question, so this is a new variation.`,
  unknown: (name) => `You missed "${name}" and the cause is not known, so this is a new variation.`,
};

type Missed = Pick<SelectorMiss, "cause" | "description" | "prerequisiteAngleId"> & {
  /** A slip straight after another on the same angle. */
  repeated: boolean;
};
/** What the attempts at one angle leave open. Blocks are named by their place in the history, from 0. */
type Past = {
  /** The last block with a miss, until a later one is answered right without help and with no miss. */
  debt: { block: number; questionId: number; at: number; missed: Missed[] } | null;
  /** The last block answered right without help and with no miss on the angle; -1 for none. */
  settled: number;
};
type HistoryBlock = { questionId: number; at: number; attempts: PartEvidence[]; touches: Set<number> };

/** The committed blocks by time, then by question, as the learner rules order them. */
function historyOf({ evidence, blocks }: SelectorInput): HistoryBlock[] {
  const byQuestion = new Map<number, HistoryBlock>();
  const blockOf = (questionId: number, at: Date): HistoryBlock => {
    let block = byQuestion.get(questionId);
    if (!block) byQuestion.set(questionId, block = { questionId, at: at.getTime(), attempts: [], touches: new Set() });
    return block;
  };
  for (const e of evidence) {
    const block = blockOf(e.questionId, e.at);
    block.attempts.push(e);
    block.touches.add(e.angleId);
  }
  for (const b of blocks) for (const id of b.angleIds) blockOf(b.questionId, b.at).touches.add(id);
  for (const block of byQuestion.values()) block.attempts.sort((a, b) => a.position - b.position);
  return [...byQuestion.values()].sort((a, b) => a.at - b.at || a.questionId - b.questionId);
}

function pastOf(angleId: number, history: HistoryBlock[], causes: Map<string, SelectorMiss>): Past {
  const past: Past = { debt: null, settled: -1 };
  let slips = 0;
  history.forEach((block, index) => {
    const missed: Missed[] = [];
    let success = false;
    for (const part of block.attempts) {
      if (part.angleId !== angleId) continue;
      if (part.right) {
        // Help shows nothing either way, so it neither settles a miss nor ends a run of slips.
        if (!part.helped) { success = true; slips = 0; }
        continue;
      }
      const { cause, description, prerequisiteAngleId } = causes.get(`${part.questionId} ${part.label}`) ?? { cause: "unknown", description: null, prerequisiteAngleId: null };
      slips = cause === "slip" ? slips + 1 : 0;
      missed.push({ cause, description, prerequisiteAngleId, repeated: slips >= 2 });
    }
    if (missed.length > 0) past.debt = { block: index, questionId: block.questionId, at: block.at, missed };
    else if (success) {
      past.debt = null;
      past.settled = index;
    }
  });
  return past;
}

/** Comes before the student's mistake in a reason, which always ends with it. No reason quotes a mistake without this. */
const QUOTE = " What went wrong: ";
const quoted = (description: string | null) => (description === null ? "" : `${QUOTE}${description.replace(/\.$/, "")}.`);

/**
 * What a stored reason may quote: all that follows each `QUOTE` in it. A name or a mistake can hold those words too, so more
 * than one may come back, but what was quoted is always among them. Empty only when the reason quotes nothing.
 */
export const quotesIn = (reason: string | null): string[] => (reason ?? "").split(QUOTE).slice(1).map((_, i, rest) => rest.slice(i).join(QUOTE));

/** Lexicographic. */
function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

/** Best first. Everything from `EarlyRecheck` down is given only when nothing above it can be. */
const enum Rank { FollowUp, Recheck, Practice, EarlyRecheck, EarlyPractice, EarlyFollowUp, BackToBack, Skipped, Unready, Holding, Mastered }

type Survey = { targets: Target[]; idle: Idle };

function survey(input: SelectorInput): Survey {
  const { now, request } = input;
  const focus = new Set(input.focus);
  const wanted = input.angles.filter((a) => (request !== null ? a.typeId === request : focus.size === 0 || focus.has(a.topicId)));
  const scope = new Map(wanted.filter((a) => a.available).map((a) => [a.id, a]));
  const onMap = new Map(input.angles.map((a) => [a.id, a]));
  const records = foldAngles(input.evidence, now);
  const recordOf = (id: number): AngleRecord => records.get(id) ?? foldAngle([], now);

  const history = historyOf(input);
  const causes = new Map(input.misses.map((m) => [`${m.questionId} ${m.label}`, m]));
  const pasts = new Map([...scope.keys()].map((id) => [id, pastOf(id, history, causes)]));
  const last = history.at(-1);
  const isLast = (id: number) => last?.touches.has(id) === true;
  const lastTouch = (id: number) => history.findLastIndex((b) => b.touches.has(id));

  /** When the angle was skipped, if no block has been committed since; otherwise null. */
  const skippedAt = (id: number): number | null => {
    const at = Math.max(...input.skips.filter((s) => s.angleId === id).map((s) => s.at.getTime()));
    return at === -Infinity || (last && last.at > at) ? null : at;
  };

  /** The prerequisite a miss on the angle still waits for: one that can be given and has not been answered since. */
  const missingFor = (id: number): number | null => {
    const debt = pasts.get(id)!.debt;
    const miss = debt?.missed.find((m) => {
      const needed = m.cause === "prerequisite" ? m.prerequisiteAngleId : null;
      return needed !== null && needed !== id && scope.has(needed) && pasts.get(needed)!.settled <= debt.block;
    });
    return miss?.prerequisiteAngleId ?? null;
  };
  /** The same, or null when following it leads back to the angle, which would then wait for itself. */
  const stepbackFrom = (id: number): number | null => {
    const first = missingFor(id);
    const seen = new Set<number>();
    for (let next = first; next !== null && !seen.has(next); next = missingFor(next)) {
      if (next === id) return null;
      seen.add(next);
    }
    return first;
  };

  /**
   * Whether the angles that need this one can go on: it is mastered, or has two right attempts without help since the last
   * miss. That is as much as "probably known" shows, but counts after a miss or help too, so that recovering from one does
   * not hold them up until the recheck. It is a rule about order only: the angle's own state and mastery are as they were.
   */
  const known = (id: number) => recordOf(id).state === "mastered" || recordOf(id).successes >= MASTERY_SUCCESSES - 1;
  /** Whether an angle needed first is still to be learned. One that cannot be given is looked through to what it needs itself. */
  const isUnready = (angle: SelectorAngle, seen = new Set([angle.id])): boolean => angle.requires.some((id) => {
    const needed = onMap.get(id);
    if (!needed || seen.has(id) || known(id)) return false;
    return scope.has(id) || isUnready(needed, seen.add(id));
  });

  const found: Array<{ key: number[]; target: Target }> = [];
  const add = (rank: Rank, order: number[], target: Omit<Target, "instruction">) => {
    const skipped = rank < Rank.Skipped ? skippedAt(target.angleId) : null;
    const key = [rank, ...order, target.angleId];
    found.push({ key: skipped === null ? key : [Rank.Skipped, skipped, ...key], target: { ...target, instruction: PURPOSE_INSTRUCTIONS[target.purpose] } });
  };
  const scoreOf = (angle: SelectorAngle) => angle.share * needOf(recordOf(angle.id));

  const steppedTo = new Set<number>();
  for (const angle of scope.values()) {
    const debt = pasts.get(angle.id)!.debt;
    if (!debt) continue;
    const needed = stepbackFrom(angle.id);
    // A miss on the prerequisite itself is followed by its own cause, and settling that settles this wait too.
    if (needed !== null && pasts.get(needed)!.debt) continue;
    const followUp = { followUp: true, owed: { angleId: angle.id, questionId: debt.questionId } };
    const target = needed === null
      ? { ...followUp, angleId: angle.id, ...answerTo(angle, debt.missed, returnedFrom(debt)) }
      : {
        ...followUp, angleId: needed, purpose: "stepback" as const,
        reason: `You missed "${angle.name}" because an earlier skill was missing, so this goes back to that skill: "${scope.get(needed)!.name}".`
          + quoted(debt.missed.find((m) => m.prerequisiteAngleId === needed)!.description),
      };
    if (needed !== null) steppedTo.add(needed);
    const rank = isLast(target.angleId) ? Rank.BackToBack : isLast(angle.id) ? Rank.EarlyFollowUp : Rank.FollowUp;
    add(rank, [debt.at, debt.questionId, -scoreOf(angle)], target);
  }

  /** The prerequisite whose answer brings the student back to a missed angle, if there was one. */
  function returnedFrom(debt: NonNullable<Past["debt"]>): SelectorAngle | null {
    const miss = debt.missed.find((m) => m.prerequisiteAngleId !== null && (pasts.get(m.prerequisiteAngleId)?.settled ?? -1) > debt.block);
    return miss ? scope.get(miss.prerequisiteAngleId!)! : null;
  }

  let until: number | null = null;
  for (const angle of scope.values()) {
    // An angle a stepback goes to waits for its turn as one, and is not served as anything else in the gap.
    if (pasts.get(angle.id)!.debt || steppedTo.has(angle.id)) continue;
    const record = recordOf(angle.id);
    const rest = { angleId: angle.id, followUp: false, owed: null };
    const order = [-scoreOf(angle), -needOf(record), lastTouch(angle.id)];
    const variation = { ...rest, purpose: "variation" as const, reason: `More practice on "${angle.name}", in a new variation.` };
    if (record.recheckAt && record.recheckDue) {
      add(isLast(angle.id) ? Rank.EarlyRecheck : Rank.Recheck, [record.recheckAt.getTime(), ...order], {
        ...rest, purpose: "recheck", reason: `You answered "${angle.name}" right without help earlier. This checks that you still can after a break.`,
      });
    } else if (record.state === "mastered") {
      if (request !== null) add(Rank.Mastered, order, variation);
    } else if (record.recheckAt) {
      until = Math.min(until ?? Infinity, record.recheckAt.getTime());
      if (request !== null) add(Rank.Holding, order, variation);
    } else if (record.state === "unseen") {
      const unready = isUnready(angle);
      if (unready && request === null) continue;
      add(unready ? Rank.Unready : isLast(angle.id) ? Rank.EarlyPractice : Rank.Practice, order, { ...rest, purpose: "first", reason: `This is your first question on "${angle.name}".` });
    } else {
      add(isLast(angle.id) ? Rank.EarlyPractice : Rank.Practice, order, variation);
    }
  }

  found.sort((a, b) => compareKeys(a.key, b.key));
  const taken = new Set<number>();
  const targets = found.map((f) => f.target).filter((t) => !taken.has(t.angleId) && taken.add(t.angleId));
  const mastered = wanted.length > 0 && wanted.every((a) => recordOf(a.id).state === "mastered");
  /** Whether there is something to do on the angle now: it is not mastered, and not merely waiting for its recheck. */
  const outstanding = ({ id }: SelectorAngle) => {
    const { state, recheckAt, recheckDue } = recordOf(id);
    return pastOf(id, history, causes).debt !== null || (state !== "mastered" && (recheckAt === null || recheckDue));
  };
  const waiting = until !== null && !wanted.some((a) => !a.available && outstanding(a));
  return { targets, idle: { kind: "idle", why: waiting ? "waiting" : mastered ? "mastered" : "unavailable", until: waiting ? new Date(until!) : null } };
}

/** How much of what mastery takes is still to be shown, from 0 to 1. */
const needOf = (record: AngleRecord) => Math.max(0, MASTERY_SUCCESSES - record.successes) / MASTERY_SUCCESSES;

/** What a question on the missed angle itself is for. `back` is the prerequisite answered since, if the student was sent to one. */
function answerTo(angle: SelectorAngle, missed: Missed[], back: SelectorAngle | null): { purpose: Purpose; reason: string } {
  // A prerequisite that is settled, or cannot be given, asks for no more than a variation, so it yields to a deeper cause.
  const depth = (m: Missed) => DEPTH.indexOf(m.cause === "prerequisite" ? "misread" : m.repeated ? "setup" : m.cause);
  const miss = missed.reduce((deepest, m) => (depth(m) < depth(deepest) ? m : deepest));
  const said = quoted(miss.description);
  if (back && miss.prerequisiteAngleId === back.id) {
    return { purpose: "variation", reason: `You have now answered "${back.name}" right without help, so this returns to "${angle.name}", which you missed because you needed it.${said}` };
  }
  if (miss.repeated) return { purpose: "setup", reason: `You slipped twice running on "${angle.name}", so this question is only about setting it up.${said}` };
  return { purpose: FOLLOW_UPS[miss.cause], reason: REASONS[miss.cause](angle.name) + said };
}

/**
 * Every angle a question can be given on now, the best first, each at most once. The caller serves the first, and goes down
 * the list only when it cannot be produced. Empty when `selectNext` is idle.
 *
 * Due follow-ups come first (the oldest miss first), then due rechecks (the longest due first), then practice by exam share
 * times what is still to be shown. A follow-up is due once the last block touches neither the missed angle nor the target.
 * After those come the ones that would be early or back to back, and last the ones just skipped.
 */
export const rankTargets = (input: SelectorInput): Target[] => survey(input).targets;

/** What to give next, or why there is nothing to give. */
export function selectNext(input: SelectorInput): Choice {
  const { targets, idle } = survey(input);
  return targets[0] ? { kind: "target", ...targets[0] } : idle;
}
