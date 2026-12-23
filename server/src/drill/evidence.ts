import type { Db } from "../db/open.js";
import { anglesOf, mapOf, partAnglesOfQuestion, questionsOfCourse } from "../db/records.js";
import type { QuestionRow } from "../types.js";
import { HELP_RUNG } from "./block.js";
import { NOT_GRADED } from "./grade.js";
import { foldAngle, foldAngles, type AngleRecord, type PartEvidence } from "./learner.js";
import type { Feedback } from "./session.js";

/*
 * What a student's committed blocks say about each angle. It is read from the blocks every time and never stored beside
 * them, so a report or a late mark on a self-marked part needs nothing undone, and the two cannot disagree.
 */

/**
 * Whether a part of a committed block has a mark that counts: it could be graded, and a part the student marks has been
 * marked since the commit. A mark sent with the answers was made before the model answer was shown, and is not one.
 */
export function isMarked(question: Pick<QuestionRow, "block">, part: Feedback["parts"][number]): boolean {
  return part.reason !== NOT_GRADED && (part.selfMarked === true || !isSelfMarked(question, part.label));
}

export const isSelfMarked = (question: Pick<QuestionRow, "block">, label: string): boolean =>
  question.block.parts.some((p) => p.label === label && p.kind === "self_marked");

/**
 * The attempts of one committed block, a part each, leaving out those with no mark that counts.
 *
 * Help is judged part by part: hint rung 3 or 4 on the part itself, or any chat reply the student had before the commit, as
 * the whole block shares one chat. The stored result says whether there was one, and not the stored chat, which also holds a
 * reply that came after the answers were sent.
 */
function attemptsOf(question: QuestionRow, angles: Record<string, number>): PartEvidence[] {
  const result = question.result as Partial<Feedback> | null;
  return (result?.parts ?? []).flatMap((part, position) => {
    const angleId = angles[part.label];
    if (angleId === undefined || !isMarked(question, part)) return [];
    return [{
      angleId, questionId: question.id, label: part.label, position, at: new Date(question.committedAt!), purpose: question.purpose, right: part.right,
      helped: result?.chat === true || (question.hintsShown[part.label] ?? 0) >= HELP_RUNG,
    }];
  });
}

/** Every attempt that counts in the course, each on the angle its part was written for, whether or not that is still on the map. */
export function evidenceOfCourse(db: Db, courseId: number): PartEvidence[] {
  return questionsOfCourse(db, courseId).filter((q) => q.status === "committed").flatMap((q) => attemptsOf(q, partAnglesOfQuestion(db, q.id)));
}

/**
 * The student's record of every angle on the course's map, seen or not, and of any other angle they have attempted: one a
 * later map dropped, or the one that stood for a whole question type before it was mapped. In a course with no map, those
 * whole-type angles are the map.
 */
export function angleRecords(db: Db, courseId: number, now: Date): Map<number, AngleRecord> {
  const records = foldAngles(evidenceOfCourse(db, courseId), now);
  for (const angle of anglesOf(db, courseId)) if (!records.has(angle.id)) records.set(angle.id, foldAngle([], now));
  return records;
}

export type Mastery = { mastered: number; total: number };

/**
 * For each topic, how many of the angles now on its map are mastered; null when the course has no angle map. A question type
 * the map has nothing for counts as one angle. An excluded type's angles are left out, as no question will be written on them.
 */
export function topicMastery(db: Db, courseId: number, now: Date): Map<number, Mastery> | null {
  const angles = anglesOf(db, courseId);
  if (!angles.some((a) => a.mapped)) return null;
  const records = angleRecords(db, courseId, now);
  return new Map(mapOf(db, courseId).topics.map((topic) => {
    const types = new Set(topic.types.filter((t) => !t.excluded).map((t) => t.id));
    const ofTopic = angles.filter((a) => types.has(a.typeId));
    return [topic.id, { mastered: ofTopic.filter((a) => records.get(a.id)!.state === "mastered").length, total: ofTopic.length }];
  }));
}
