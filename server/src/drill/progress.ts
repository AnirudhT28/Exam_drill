import type { Db } from "../db/open.js";
import { allAnglesOf, angleName, anglesOf, currentQuestion, diagnosesOf, focusOf, mapOf, partAnglesOfQuestion, questionsOfCourse, typeShares } from "../db/records.js";
import type { Cause, QuestionRow } from "../types.js";
import { groupMistakes, meaningOf, missesOf, type Mistake } from "./diagnose.js";
import { evidenceOfCourse } from "./evidence.js";
import { blocksToMastery, foldAngle, foldAngles, MASTERY_BLOCKS, type AngleState } from "./learner.js";
import { quotesIn } from "./select.js";
import type { Upcoming } from "./session.js";

/*
 * Where the student stands in a whole course: every angle, the mistakes that come back, and what is next. Worked out from the
 * record each time; nothing is stored and no request is made.
 */

export type ProgressAngle = {
  angleId: number; name: string; topicId: number; topic: string; typeId: number; type: string;
  /** Its question type's share of the exam. Angles of one type have the same, so these do not add up to 1. */
  share: number;
  state: AngleState;
  /** The parts answered on it that have a mark. */
  attempts: number;
  /**
   * How many of `mistakes` are on it. Null while a question is being answered; and, while `mistakesPartial`, on every angle with
   * none to show, as a null on those with something held back alone would give away which they are.
   */
  recurring: number | null;
};
/** A mistake made twice or more. `angleId` is one of `angles`, or null when its angle is not among them any more. */
export type ProgressMistake = { angleId: number | null; angle: string; cause: Cause; description: string; count: number };
export type Progress = {
  /** Whether the course has an angle map. Without one each question type stands as one angle. */
  mapped: boolean;
  /**
   * Whether a question is being answered. `next`, `lastReason`, `mistakes` and each `recurring` are then null, whatever the
   * question is, as any of them could be a cue to it; the rest is what it was before the question was given.
   */
  answering: boolean;
  /** The topics chosen to drill; empty for all. `next` keeps to it, and nothing else here does. */
  focus: number[];
  mastered: number; total: number;
  /** Null while `answering`, and in a course with no map. */
  next: Upcoming | null;
  /**
   * Why the last committed question was given, as its feedback says. Null while `answering`, when there is none or it has no reason
   * on record, and when it could be a cue to a question put aside or cannot be shown not to be.
   */
  lastReason: string | null;
  /** In prerequisite order; see `inOrder`. */
  angles: ProgressAngle[];
  /** The most frequent first. */
  mistakes: ProgressMistake[] | null;
  /**
   * Whether a question put aside can still be answered, so `mistakes` leaves out any that could be a cue to it. It does not say
   * that there is one, nor on which angle. False while `answering`, when all are left out.
   */
  mistakesPartial: boolean;
  /** The fewest blocks that could give mastery of every angle, were each part from now on right and without help; and how many angles need two, one and none. */
  lowerBound: { blocks: number; needTwo: number; needOne: number; needNone: number };
};

/**
 * The listed angles, each after those it requires, and the one with the highest share first (then the lowest id) among those
 * that can come next. An angle that is not listed holds nothing up: what it requires itself still counts.
 */
export function inOrder<T extends { id: number; share: number; requires: number[]; listed: boolean }>(angles: T[]): T[] {
  // One not listed takes its place as soon as it can, so the angles that need it wait for no more than its own prerequisites.
  const waiting = [...angles].sort((a, b) => Number(a.listed) - Number(b.listed) || b.share - a.share || a.id - b.id);
  const left = new Set(angles.map((a) => a.id));
  const ordered: T[] = [];
  while (waiting.length > 0) {
    // A map has no cycle; were there one, its first angle would go on without its prerequisite.
    const [angle] = waiting.splice(Math.max(0, waiting.findIndex((a) => !a.requires.some((id) => left.has(id)))), 1);
    left.delete(angle!.id);
    if (angle!.listed) ordered.push(angle!);
  }
  return ordered;
}

/** What may be shown of the student's mistakes and of the last committed question, for the questions put aside and not yet answered. */
type Shown = { mistakes: Mistake[]; lastReason: string | null; partial: boolean };

/**
 * A question put aside can be opened again and answered for credit, so nothing its feedback would say may be shown until then.
 * That holds for every mistake, however often made, on an angle it has to do with, and for the same mistake on any other.
 *
 * A stored reason outlives what it was drawn from: a diagnosis that is declined leaves no words behind, and a reported block's
 * no longer counts. So once anything has been taken back, a reason that quotes a mistake is not shown beside a question put
 * aside, as nothing can then tell whether the two share it.
 */
function shownOf(db: Db, courseId: number): Shown {
  const rows = questionsOfCourse(db, courseId);
  const misses = missesOf(db, courseId);
  const all = allAnglesOf(db, courseId);
  const typeOf = new Map(all.map((a) => [a.id, a.typeId]));
  const onMap = new Set(anglesOf(db, courseId).map((a) => a.id));

  /**
   * The angles a question has to do with: its own and those of its parts, the ones missed for want of any of those, which a step
   * back goes back from, and the ones its stored reason names, as why they were missed may have been taken back since.
   */
  const anglesFor = (row: QuestionRow): Set<number> => {
    const own = new Set([row.angleId, ...Object.values(partAnglesOfQuestion(db, row.id))]);
    return new Set([
      ...own,
      ...misses.filter((m) => m.prerequisiteAngleId !== null && own.has(m.prerequisiteAngleId)).map((m) => m.angleId),
      ...all.filter((a) => row.reason?.includes(`"${a.name}"`)).map((a) => a.id),
    ]);
  };
  const skipped = rows.filter((q) => q.status === "ready" && q.skippedAt !== null);
  const aside = new Set(skipped.flatMap((q) => [...anglesFor(q)]));
  // An angle off the map may be the same idea as any other of its question type.
  const isAside = (id: number) => aside.has(id) || [...aside].some((other) => typeOf.get(other) === typeOf.get(id) && !(onMap.has(other) && onMap.has(id)));

  const mistakes = groupMistakes(misses);
  const said = new Set([...mistakes.filter((m) => isAside(m.angleId)).map((m) => m.description), ...skipped.flatMap((q) => quotesIn(q.reason))].map(meaningOf));
  const isHeld = (m: Mistake) => isAside(m.angleId) || said.has(meaningOf(m.description));

  const last = rows.filter((q) => q.status === "committed")
    .reduce<QuestionRow | null>((a, b) => (a === null || b.committedAt! > a.committedAt! || (b.committedAt === a.committedAt && b.id > a.id) ? b : a), null);
  const about = last === null ? new Set<number>() : anglesFor(last);
  const counted = new Set(misses.map((m) => `${m.questionId} ${m.label}`));
  /** Whether a mistake that was once on record is so no longer, or may be: its part was declined, reported or marked right since. */
  const takenBack = () => rows.some((q) => [...diagnosesOf(db, q.id)].some(([label, d]) =>
    d.state === "declined" || (d.description !== null && !counted.has(`${q.id} ${label}`))));
  const quotes = quotesIn(last?.reason ?? null);
  const lastIsSafe = ![...about].some(isAside) && !mistakes.some((m) => about.has(m.angleId) && isHeld(m))
    && (quotes.length === 0 || skipped.length === 0 || (!quotes.some((q) => said.has(meaningOf(q))) && !takenBack()));
  return { mistakes: mistakes.filter((m) => !isHeld(m)), lastReason: lastIsSafe ? last?.reason ?? null : null, partial: aside.size > 0 };
}

/** `upcoming` is what the session says is next. */
export function progressOf(db: Db, courseId: number, now: Date, upcoming: Upcoming | null): Progress {
  const onMap = anglesOf(db, courseId);
  const types = new Map(mapOf(db, courseId).topics.flatMap((topic) => topic.types.map((type) => [type.id, { topic, type }])));
  const shares = typeShares(db, courseId);
  const records = foldAngles(evidenceOfCourse(db, courseId), now);
  const answering = currentQuestion(db, courseId) !== null;
  const mapped = onMap.some((a) => a.mapped);
  const shown = answering ? null : shownOf(db, courseId);
  const mistakes = shown && shown.mistakes.filter((m) => m.count >= 2);
  // A course with no map has no mistakes on record, so none to leave out.
  const mistakesPartial = mapped && shown !== null && shown.partial;
  const recurringOn = (angleId: number): number | null => {
    const count = mistakes === null ? null : mistakes.filter((m) => m.angleId === angleId).length;
    return count === 0 && mistakesPartial ? null : count;
  };

  // Those of an excluded type are left out, as in `topicMastery`: no question will be written on them.
  const placed = inOrder(onMap.map((a) => ({ ...a, share: shares.get(a.typeId) ?? 0, listed: !types.get(a.typeId)!.type.excluded })));
  const angles = placed.map((a): ProgressAngle & { left: number } => {
    const { topic, type } = types.get(a.typeId)!;
    const record = records.get(a.id) ?? foldAngle([], now);
    return {
      angleId: a.id, name: a.name, topicId: topic.id, topic: topic.name, typeId: type.id, type: type.name, share: a.share,
      state: record.state, attempts: record.attempts, recurring: recurringOn(a.id), left: blocksToMastery(record),
    };
  });
  const names = new Map(angles.map((a) => [a.angleId, a.name]));
  const needing = (blocks: number) => angles.filter((a) => a.left === blocks).length;
  return {
    mapped, answering, focus: focusOf(db, courseId),
    mastered: angles.filter((a) => a.state === "mastered").length, total: angles.length,
    next: answering ? null : upcoming,
    lastReason: shown && shown.lastReason,
    angles: angles.map(({ left: _, ...angle }) => angle),
    mistakes: mistakes && mistakes.map(({ angleId, cause, description, count }) => ({
      angleId: names.has(angleId) ? angleId : null, angle: names.get(angleId) ?? angleName(db, angleId) ?? "", cause, description, count,
    })),
    mistakesPartial,
    lowerBound: { blocks: angles.reduce((n, a) => n + a.left, 0), needTwo: needing(MASTERY_BLOCKS), needOne: needing(1), needNone: needing(0) },
  };
}
