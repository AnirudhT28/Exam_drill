import type { Db } from "../db/open.js";
import { angleName, anglesOf, currentQuestion, focusOf, mapOf, typeShares } from "../db/records.js";
import type { Cause } from "../types.js";
import { mistakesOf } from "./diagnose.js";
import { evidenceOfCourse } from "./evidence.js";
import { blocksToMastery, foldAngle, foldAngles, MASTERY_BLOCKS, type AngleState } from "./learner.js";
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
  /** How many different mistakes have been made on it twice or more; null while a question is being answered. */
  recurring: number | null;
};
/** A mistake made twice or more. `angleId` is one of `angles`, or null when its angle is not among them any more. */
export type ProgressMistake = { angleId: number | null; angle: string; cause: Cause; description: string; count: number };
export type Progress = {
  /** Whether the course has an angle map. Without one each question type stands as one angle. */
  mapped: boolean;
  /**
   * Whether a question is being answered. `next`, `mistakes` and each `recurring` are then null, whatever the question is, as
   * any of them could be a cue to it; the rest is what it was before the question was given.
   */
  answering: boolean;
  /** The topics chosen to drill; empty for all. `next` keeps to it, and nothing else here does. */
  focus: number[];
  mastered: number; total: number;
  /** Null while `answering`, and in a course with no map. */
  next: Upcoming | null;
  /** In prerequisite order; see `inOrder`. */
  angles: ProgressAngle[];
  /** The most frequent first. */
  mistakes: ProgressMistake[] | null;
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

/** `upcoming` is what the session says is next. */
export function progressOf(db: Db, courseId: number, now: Date, upcoming: Upcoming | null): Progress {
  const onMap = anglesOf(db, courseId);
  const types = new Map(mapOf(db, courseId).topics.flatMap((topic) => topic.types.map((type) => [type.id, { topic, type }])));
  const shares = typeShares(db, courseId);
  const records = foldAngles(evidenceOfCourse(db, courseId), now);
  const answering = currentQuestion(db, courseId) !== null;
  const mistakes = answering ? null : mistakesOf(db, courseId).filter((m) => m.count >= 2);

  // Those of an excluded type are left out, as in `topicMastery`: no question will be written on them.
  const placed = inOrder(onMap.map((a) => ({ ...a, share: shares.get(a.typeId) ?? 0, listed: !types.get(a.typeId)!.type.excluded })));
  const angles = placed.map((a): ProgressAngle & { left: number } => {
    const { topic, type } = types.get(a.typeId)!;
    const record = records.get(a.id) ?? foldAngle([], now);
    return {
      angleId: a.id, name: a.name, topicId: topic.id, topic: topic.name, typeId: type.id, type: type.name, share: a.share,
      state: record.state, attempts: record.attempts, recurring: mistakes && mistakes.filter((m) => m.angleId === a.id).length, left: blocksToMastery(record),
    };
  });
  const names = new Map(angles.map((a) => [a.angleId, a.name]));
  const needing = (blocks: number) => angles.filter((a) => a.left === blocks).length;
  return {
    mapped: onMap.some((a) => a.mapped), answering, focus: focusOf(db, courseId),
    mastered: angles.filter((a) => a.state === "mastered").length, total: angles.length,
    next: answering ? null : upcoming,
    angles: angles.map(({ left: _, ...angle }) => angle),
    mistakes: mistakes && mistakes.map(({ angleId, cause, description, count }) => ({
      angleId: names.has(angleId) ? angleId : null, angle: names.get(angleId) ?? angleName(db, angleId) ?? "", cause, description, count,
    })),
    lowerBound: { blocks: angles.reduce((n, a) => n + a.left, 0), needTwo: needing(MASTERY_BLOCKS), needOne: needing(1), needNone: needing(0) },
  };
}
