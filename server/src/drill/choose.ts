import type { Db } from "../db/open.js";
import {
  anglesOf, figureUses, focusOf, mapOf, partAnglesOf, partAnglesOfQuestion, questionsOfCourse, typeForGeneration, typeShares, usedUpFigures,
} from "../db/records.js";
import type { Cause, GenerationSource, Purpose, QuestionRow } from "../types.js";
import { mistakesOf, missesOf, type Mistake } from "./diagnose.js";
import { evidenceOfCourse } from "./evidence.js";
import { targetsOf } from "./figures.js";
import { foldAngle } from "./learner.js";
import { rankTargets, selectNext, type Idle, type Owed, type SelectorInput, type Target } from "./select.js";

/*
 * Between the stored course and the selector of `select.ts`: what the selector is given, and what is done with its ranking
 * when some targets have a question ready and others would have to be written. Used by courses with an angle map.
 */

/** The question types of the course a question can be written from: none that is excluded, or gone. */
export type Materials = Map<number, { topicId: number; topicName: string; source: GenerationSource }>;

export function materialsOf(db: Db, courseId: number): Materials {
  const materials: Materials = new Map();
  for (const topic of mapOf(db, courseId).topics) {
    for (const type of topic.types) {
      const source = type.excluded ? null : typeForGeneration(db, type.id);
      if (source) materials.set(type.id, { topicId: topic.id, topicName: topic.name, source });
    }
  }
  return materials;
}

/**
 * What the selector chooses from now: the student's whole history in this course and no other, the focus, and the angles on
 * the map, leaving out those of excluded types. An angle is available when it has material left to write a question from.
 */
export function selectorInput(db: Db, courseId: number, now: Date, materials: Materials = materialsOf(db, courseId)): SelectorInput {
  const angles = anglesOf(db, courseId);
  const partAngles = new Map(partAnglesOf(db, courseId).map((p) => [p.partId, p.angleId]));
  const shares = typeShares(db, courseId);
  const open = new Set([...materials].flatMap(([typeId, { source }]) =>
    targetsOf(source, angles, partAngles, figureUses(db, courseId, typeId), usedUpFigures(db, typeId)).map((t) => t.angle.id)));
  const rows = questionsOfCourse(db, courseId);
  return {
    angles: angles.flatMap((a) => {
      const material = materials.get(a.typeId);
      return material
        ? [{ id: a.id, typeId: a.typeId, topicId: material.topicId, name: a.name, requires: a.requires, share: shares.get(a.typeId) ?? 0, available: open.has(a.id) }]
        : [];
    }),
    evidence: evidenceOfCourse(db, courseId),
    misses: missesOf(db, courseId),
    blocks: rows.filter((q) => q.status === "committed")
      .map((q) => ({ questionId: q.id, at: new Date(q.committedAt!), angleIds: Object.values(partAnglesOfQuestion(db, q.id)) })),
    skips: rows.flatMap((q) => (q.skippedAt === null ? [] : [{ angleId: q.angleId, at: new Date(q.skippedAt) }])),
    focus: focusOf(db, courseId), request: null, now,
  };
}

/**
 * The input as it will be once a question with a part on each of `angleIds` has been answered, all right and without help.
 * Blocks of one time are ordered by question id, and a ready question may be older than the one answered before it. So the
 * question stands under an id above every one in the history, and calls made one after another keep their order.
 */
export function assumeRight(input: SelectorInput, question: { questionId: number; angleIds: number[]; purpose: Purpose }): SelectorInput {
  const { angleIds, purpose } = question;
  const questionId = [...input.evidence, ...input.blocks].reduce((id, b) => Math.max(id, b.questionId + 1), question.questionId);
  return {
    ...input,
    evidence: [...input.evidence, ...angleIds.map((angleId, position) => ({ angleId, questionId, label: `${position}`, position, at: input.now, purpose, right: true, helped: false }))],
  };
}

/** `write`: the best target has no ready question that fits. `held`: all that is left waits for what is in `held`. */
export type Picked = { kind: "serve"; target: Target; row: QuestionRow } | { kind: "write"; target: Target } | { kind: "held"; target: Target } | Idle;
export type Supply = {
  /** Questions that may be served by themselves, the first to serve first. */
  ready: QuestionRow[];
  /** The angles a new question can be written for now. */
  writable: Set<number>;
  /** Missed questions whose follow-up must not be given yet, by id. */
  held: Set<number>;
  /** Those of `held` that have waited long enough: their follow-up is given when nothing else can be. */
  overdue?: Set<number>;
  /** A topic left out unless nothing else can be given. */
  passOver: number | null;
};

/**
 * The best target that can be given, and the ready question for it when one fits by angle and purpose both. A target with no
 * such question that cannot be written either counts as unavailable, and the choice is made again without it, so an angle
 * waiting for it does not wait for ever.
 */
export function pickNext(input: SelectorInput, supply: Supply): Picked {
  const { ready, writable, held, overdue, passOver } = supply;
  const attempt = (skipTopic: number | null): Picked => {
    let left: SelectorInput = {
      ...input, angles: input.angles.map((a) => ({ ...a, available: a.topicId !== skipTopic && (writable.has(a.id) || ready.some((q) => q.angleId === a.id)) })),
    };
    for (;;) {
      const targets = rankTargets(left);
      const target = targets.find((t) => t.owed === null || !held.has(t.owed.questionId)) ?? targets.find((t) => overdue?.has(t.owed!.questionId));
      if (!target) return targets[0] ? { kind: "held", target: targets[0] } : (selectNext(left) as Idle);
      const row = ready.find((q) => q.angleId === target.angleId && q.purpose === target.purpose);
      if (row) return { kind: "serve", target, row };
      if (writable.has(target.angleId)) return { kind: "write", target };
      left = { ...left, angles: left.angles.map((a) => (a.id === target.angleId ? { ...a, available: false } : a)) };
    }
  };
  if (passOver !== null) {
    const elsewhere = attempt(passOver);
    if (elsewhere.kind === "serve" || elsewhere.kind === "write") return elsewhere;
  }
  return attempt(null);
}

/**
 * What a question on the angle would be for once its turn comes, whatever has to come before it; null when the angle is
 * mastered. For planning ahead: one waiting for its recheck gives the recheck.
 */
export function aheadOn(input: SelectorInput, angle: { id: number; typeId: number }): Target | null {
  const record = foldAngle(input.evidence.filter((e) => e.angleId === angle.id), input.now);
  if (record.state === "mastered") return null;
  const then = { ...input, now: record.recheckAt !== null && record.recheckAt > input.now ? record.recheckAt : input.now };
  const on = (targets: Target[]) => targets.find((t) => t.angleId === angle.id);
  return on(rankTargets(then)) ?? on(rankTargets({ ...then, request: angle.typeId })) ?? null;
}

/** What the writer is told a question is for, with the student's own mistakes on its angle. */
export type Brief = { purpose: Purpose; mistakes: Array<{ cause: Cause; description: string; count: number }> };

/** The most mistakes the writer is given. */
const MISTAKES_MAX = 10;

/** The brief for a target: the mistakes on that angle in this course alone, those of the block it follows up first. */
export function briefFor(db: Db, courseId: number, target: { angleId: number; purpose: Purpose; owed: Owed | null }): Brief {
  const mistakes = mistakesOf(db, courseId, target.angleId);
  const owed = (m: Mistake) => m.occurrences.some((o) => o.questionId === target.owed?.questionId);
  return {
    purpose: target.purpose,
    mistakes: [...mistakes.filter(owed), ...mistakes.filter((m) => !owed(m))].slice(0, MISTAKES_MAX).map(({ cause, description, count }) => ({ cause, description, count })),
  };
}
