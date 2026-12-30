import { existsSync } from "node:fs";
import type { Db } from "../db/open.js";
import {
  addQuestion, addSet, addSpend, angleKindOf, anglesOf, angleUses, blocksOfType, currentQuestion, figureUses, focusOf, latestSet, levelsOf, mapOf, markFigureUsedUp, openSets, partAnglesOf,
  partAnglesOfQuestion, questionCount, readyQuestions, typeForGeneration, updateSet, usedUpFigures,
} from "../db/records.js";
import {
  BATCH_PRICE, bodyOf, costOf, LIKELY_COST, OverCeiling, readReply, ReplyNotJson, roomLeft, StoppedEarly, type Ask, type BatchSend, type Reply,
  type SendBody, type Step,
} from "../llm/ask.js";
import type { GenerationSource, SetItem, SetRow, SetStage, StoredFigure } from "../types.js";
import { parseBlock, type Block } from "./block.js";
import { recentChatQuestions } from "./chat.js";
import { checkBlock } from "./checks.js";
import { aheadOn, assumeRight, briefFor, materialsOf, selectorInput } from "./choose.js";
import { sourceFor, targetsOf, type PartAngles } from "./figures.js";
import { generateRequest, kindsFor, summaryOf } from "./generate.js";
import { foldAngle } from "./learner.js";
import { isRepeat } from "./repeats.js";
import { chooseAngle, difficultyFor } from "./schedule.js";
import { rankTargets, type Target } from "./select.js";
import { compareBlock, readVerification, verifyRequest } from "./verify.js";

/** The most questions one set may ask for. */
export const SET_MAX = 40;
/** Dollars set aside for each question of a set: one request to write it and one to check it, at the batch price. */
export const SET_ASIDE_EACH = (LIKELY_COST.generate + LIKELY_COST.verify) * BATCH_PRICE;
/** In one set, at most this many questions of a type are written without a figure: they cannot see each other, so more would repeat. */
const PLAIN_PER_TYPE = 2;
/** What a question of a set has cost so far, for the page's estimate. */
export const LIKELY_EACH = 0.06;
/** A set that still cannot move on this long after it started is stopped: the batch service keeps results for 29 days. */
const GIVE_UP_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** A topic the student has mastered, or one with no exam share, still gets a small part of a set. */
const LEAST_NEED = 0.5;
const LEAST_SHARE = 0.01;

/** `planned` is how many questions the set is writing (fewer than asked when the topics cannot carry more); `dropped` did not pass. */
export type SetStatus = {
  id: number; stage: SetStage; asked: number; planned: number; ready: number; dropped: number; startedAt: string; finishedAt: string | null;
};
export type StartResult =
  | SetStatus
  | { error: "already preparing" }
  | { error: "nothing to prepare" }
  /** `fits` is how many questions the spend limit leaves room for. */
  | { error: "over ceiling"; fits: number };
export type Sets = {
  /** How many questions the spend limit leaves room for in a new set, at most SET_MAX. */
  fits(): number;
  /** Plans up to `count` questions across the focused topics and sends them to be written. */
  start(courseId: number, count: number): Promise<StartResult>;
  /** The course's newest set, or null. */
  status(courseId: number): SetStatus | null;
  /** Moves every open set on if its batch has ended. Never throws. */
  tick(): Promise<void>;
};

const statusOf = (set: SetRow): SetStatus => ({
  id: set.id, stage: set.stage, asked: set.asked, planned: set.items.length, ready: set.ready,
  dropped: set.items.filter((i) => i.state === "dropped").length, startedAt: set.createdAt, finishedAt: set.finishedAt,
});

const hasImage = (figure: StoredFigure): boolean => figure.imagePath !== null && existsSync(figure.imagePath);

const partAnglesNow = (db: Db, courseId: number): PartAngles => new Map(partAnglesOf(db, courseId).map((p) => [p.partId, p.angleId]));

/**
 * Up to `count` questions spread over the focused topics (every topic when no focus is set). Each next question goes to the
 * topic with the highest share * (4 - level, at least 0.5) per question it already has in the set, then to that topic's type with
 * the fewest questions stored or planned, for the angle with the fewest among those of the type that still have something to be
 * written from. A figure carries one question per set, and only for an angle it goes with. Questions are stored in this order,
 * which is the order the drill serves them in. A course with an angle map is planned by `planOnMap` instead.
 */
export function planSet(db: Db, courseId: number, count: number, now: Date = new Date()): SetItem[] {
  if (anglesOf(db, courseId).some((a) => a.mapped)) return planOnMap(db, courseId, count, now);
  const focus = new Set(focusOf(db, courseId));
  const angles = anglesOf(db, courseId);
  const partAngles = partAnglesNow(db, courseId);
  const angleCount = angleUses(db, courseId);
  const planned = new Map<number, number>();
  const levels = new Map(levelsOf(db, courseId).map((l) => [l.topicId, l]));
  const topics = mapOf(db, courseId).topics
    .filter((topic) => focus.size === 0 || focus.has(topic.id))
    .map((topic) => {
      const l = levels.get(topic.id);
      return {
        id: topic.id, weight: Math.max(l?.share ?? 0, LEAST_SHARE) * Math.max(4 - (l?.level ?? 2), LEAST_NEED), level: l?.level ?? 2, assigned: 0,
        types: topic.types.filter((t) => !t.excluded).flatMap((t) => {
          const source = typeForGeneration(db, t.id);
          if (source === null || source.references.length === 0) return [];
          return [{
            // A figure whose image file is missing cannot be written on.
            source: { ...source, figures: source.figures.filter(hasImage) },
            uses: figureUses(db, courseId, t.id), usedUp: usedUpFigures(db, t.id), taken: new Set<number>(), plain: 0, assigned: 0,
            stored: blocksOfType(db, courseId, t.id).length,
          }];
        }),
      };
    });
  type Topic = (typeof topics)[number];
  type Type = Topic["types"][number];
  const open = (type: Type) => targetsOf(type.source, angles, partAngles, type.uses, type.usedUp, type.taken)
    .filter((t) => t.figure !== null || type.plain < PLAIN_PER_TYPE);
  const seedBase = questionCount(db, courseId);
  const items: SetItem[] = [];
  while (items.length < count) {
    // The highest score wins; on a tie, a topic other than the last one planned, so the set alternates where it can.
    const last = items[items.length - 1]?.topicId ?? null;
    const score = (t: Topic) => t.weight / (t.assigned + 1);
    let topic: Topic | null = null;
    for (const t of topics) {
      if (!t.types.some((type) => open(type).length > 0)) continue;
      if (topic === null || score(t) > score(topic) + 1e-12 || (Math.abs(score(t) - score(topic)) <= 1e-12 && topic.id === last)) topic = t;
    }
    if (topic === null) break;
    const type = topic.types.filter((t) => open(t).length > 0).sort((a, b) =>
      a.stored + a.assigned - (b.stored + b.assigned) || b.source.references.length - a.source.references.length || a.source.typeId - b.source.typeId)[0]!;
    const targets = open(type);
    const turnOf = (angleId: number) => planned.get(angleId) ?? 0;
    const angleId = chooseAngle(targets.map((t) => ({ angleId: t.angle.id, uses: (angleCount.get(t.angle.id) ?? 0) + turnOf(t.angle.id) })));
    const { figure } = targets.find((t) => t.angle.id === angleId)!;
    items.push({
      key: `q${items.length + 1}`, topicId: topic.id, typeId: type.source.typeId, figureId: figure?.id ?? null,
      plain: figure === null && type.source.needsFigure, difficulty: difficultyFor(topic.level), seed: (seedBase + items.length) * 1000 + type.source.typeId,
      angleId, turn: turnOf(angleId), state: "writing", why: null, block: null, order: null, questionId: null,
    });
    planned.set(angleId, turnOf(angleId) + 1);
    if (figure) type.taken.add(figure.id);
    else type.plain++;
    type.assigned++;
    topic.assigned++;
  }
  return items;
}

/**
 * Up to `count` questions for a course with an angle map, each with what it is for. What the student will miss is not known
 * yet, so an angle's questions are the ones wanted if every answer is right: the one the selector wants now, then its
 * practice and its recheck. Ready questions that fit count as planned. Every angle in the focus gets one before any gets a
 * second, in the selector's order and then those that wait for others first. The figure and repeat limits are those of `planSet`.
 */
function planOnMap(db: Db, courseId: number, count: number, now: Date): SetItem[] {
  const materials = materialsOf(db, courseId);
  const angles = anglesOf(db, courseId);
  const partAngles = partAnglesNow(db, courseId);
  const levels = new Map(levelsOf(db, courseId).map((l) => [l.topicId, l.level]));
  const types = new Map([...materials].map(([typeId, m]) => [typeId, {
    ...m, source: { ...m.source, figures: m.source.figures.filter(hasImage) },
    uses: figureUses(db, courseId, typeId), usedUp: usedUpFigures(db, typeId), taken: new Set<number>(), plain: 0,
  }]));
  let input = selectorInput(db, courseId, now, materials);
  const planned = new Map<number, number>();
  const plannedOn = (angleId: number) => planned.get(angleId) ?? 0;
  const take = (angleId: number, question: Parameters<typeof assumeRight>[1], from = input) => {
    input = { ...assumeRight(from, question), now };
    planned.set(angleId, plannedOn(angleId) + 1);
  };
  const waiting = [currentQuestion(db, courseId), ...readyQuestions(db, courseId).filter((q) => q.skippedAt === null)].flatMap((q) => q ?? []);
  for (const q of waiting) {
    const angle = input.angles.find((a) => a.id === q.angleId);
    if (!angle || (q.status === "ready" && aheadOn(input, angle)?.purpose !== q.purpose)) continue;
    take(angle.id, { questionId: q.id, angleIds: Object.values(partAnglesOfQuestion(db, q.id)), purpose: q.purpose });
  }
  const ranking = new Map(rankTargets(input).map((t, i) => [t.angleId, i]));
  const place = (id: number) => ranking.get(id) ?? Infinity;
  const inFocus = input.angles.filter((a) => input.focus.length === 0 || input.focus.includes(a.topicId))
    .sort((a, b) => (place(a.id) === place(b.id) ? b.share - a.share || a.id - b.id : place(a.id) - place(b.id)));
  const seedBase = questionCount(db, courseId);
  const items: SetItem[] = [];

  /** The next item on the angle, or null when it wants none or the set can hold no more on its type. */
  const itemOn = (angle: (typeof inFocus)[number]): { item: SetItem; target: Target; at: Date; parts: number } | null => {
    const type = types.get(angle.typeId)!;
    const material = targetsOf(type.source, angles, partAngles, type.uses, type.usedUp, type.taken).find((t) => t.angle.id === angle.id);
    if (!material || (material.figure === null && type.plain >= PLAIN_PER_TYPE)) return null;
    const target = aheadOn(input, angle);
    if (!target) return null;
    const { figure } = material;
    return {
      target, at: target.purpose === "recheck" ? recheckTime(angle.id) : now, parts: type.source.references[0]?.parts.length ?? 1,
      item: {
        key: `q${items.length + 1}`, topicId: type.topicId, typeId: angle.typeId, figureId: figure?.id ?? null, plain: figure === null && type.source.needsFigure,
        difficulty: difficultyFor(levels.get(type.topicId) ?? 2, target.purpose), seed: (seedBase + items.length) * 1000 + angle.typeId, angleId: angle.id,
        purpose: target.purpose, reason: target.reason, turn: items.filter((i) => i.angleId === angle.id).length,
        state: "writing", why: null, block: null, order: null, questionId: null,
      },
    };
  };
  const recheckTime = (angleId: number): Date => {
    const { recheckAt } = foldAngle(input.evidence.filter((e) => e.angleId === angleId), now);
    return recheckAt !== null && recheckAt > now ? recheckAt : now;
  };
  while (items.length < count) {
    // The sort is stable, so angles with as many planned stay in the selector's order.
    let next: ReturnType<typeof itemOn> = null;
    for (const angle of [...inFocus].sort((a, b) => plannedOn(a.id) - plannedOn(b.id))) if ((next = itemOn(angle))) break;
    if (!next) break;
    const { item, at, parts, target } = next;
    items.push(item);
    const type = types.get(item.typeId)!;
    if (item.figureId !== null) type.taken.add(item.figureId);
    else type.plain++;
    take(item.angleId!, { questionId: PLANNED_IDS + items.length, angleIds: Array<number>(parts).fill(item.angleId!), purpose: target.purpose }, { ...input, now: at });
  }
  return items;
}
/** Stands in for the ids of questions not yet written; above any real one, so they come after it. */
const PLANNED_IDS = 2 ** 50;

/** What an item is written from, read afresh; null when its type, its angle, its figure or the figure's image file is no longer there. */
function materialFor(db: Db, courseId: number, item: SetItem): { source: GenerationSource; figure: StoredFigure | null } | null {
  const whole = typeForGeneration(db, item.typeId);
  const kind = item.angleId === undefined ? "type" : angleKindOf(db, item.angleId, item.typeId);
  if (whole === null || kind === null) return null;
  let figure: StoredFigure | null = null;
  if (item.figureId !== null) {
    figure = whole.figures.find((f) => f.id === item.figureId) ?? null;
    if (figure === null || !hasImage(figure)) return null;
  }
  // A type that has gained its first figure since: the question was written without one, from every reference.
  const from = item.plain || figure ? whole : { ...whole, needsFigure: false };
  const source = sourceFor(from, { id: item.angleId ?? 0, mapped: kind !== "type" }, partAnglesNow(db, courseId), figure, item.turn);
  return source.references.length === 0 ? null : { source, figure };
}

export function makeSets(db: Db, ask: Ask, batch: BatchSend, now: () => Date = () => new Date(), log: (line: string) => void = () => {}): Sets {
  const starting = new Set<number>();
  let ticking = false;

  const record = (courseId: number, step: Step, replies: Reply[]) => {
    for (const reply of replies) {
      addSpend(db, { at: now(), courseId, step, tokensIn: reply.tokensIn, tokensOut: reply.tokensOut, dollars: costOf(reply, BATCH_PRICE) });
    }
  };

  /** The reply's JSON, or null for a reply cut short or not JSON. */
  const jsonOf = (step: Step, reply: Reply): unknown => {
    try {
      return readReply(step, reply);
    } catch (error) {
      if (error instanceof StoppedEarly || error instanceof ReplyNotJson) return null;
      throw error;
    }
  };

  const finish = (set: SetRow, items: SetItem[], ready: number, stage: "done" | "stopped", note: string | null = null) => {
    // The blocks are in the question table now; the set keeps only what happened to each.
    updateSet(db, set.id, {
      stage, remoteId: null, items: items.map((i) => ({ ...i, block: null, order: null })), ready, reserve: 0, finishedAt: now(), note,
    });
    const dropped = items.filter((i) => i.state === "dropped");
    const reasons = [...new Set(dropped.map((i) => i.why ?? "dropped"))].map((why) => `${dropped.filter((i) => (i.why ?? "dropped") === why).length} ${why}`);
    log(`set ${set.id}: ${ready} of ${items.length} questions ready${reasons.length > 0 ? `; not kept: ${reasons.join(", ")}` : ""}${note ? `; ${note}` : ""}`);
  };

  /** The written questions are parsed and checked in code; the ones that pass go to the checker as a second batch. */
  async function afterWriting(set: SetRow, replies: Map<string, Reply | null>): Promise<void> {
    const items = set.items.map((i) => ({ ...i }));
    const paid: Reply[] = [];
    const usedUp: Array<{ typeId: number; figureId: number }> = [];
    const accepted = new Map<number, Block[]>();
    const requests: Array<{ key: string; body: SendBody }> = [];
    for (const item of items) {
      if (item.state !== "writing") continue;
      const drop = (why: string) => {
        item.state = "dropped";
        item.why = why;
      };
      const reply = replies.get(item.key) ?? null;
      if (reply === null) {
        drop("got no reply");
        continue;
      }
      paid.push(reply);
      const raw = jsonOf("generate", reply);
      const parsed = raw === null ? null : parseBlock(raw);
      if (parsed === null || "problems" in parsed) {
        drop("not in the expected form");
        continue;
      }
      const material = materialFor(db, set.courseId, item);
      if (material === null) {
        drop("question type or figure no longer there");
        continue;
      }
      const { source, figure } = material;
      if (checkBlock(parsed.block, { kinds: kindsFor(source.kinds, item.purpose), hasFigure: figure !== null, slots: figure?.slots ?? [] }).length > 0) {
        drop("failed a format check");
        continue;
      }
      const stored = blocksOfType(db, set.courseId, item.typeId);
      const mine = accepted.get(item.typeId) ?? [];
      if (isRepeat(parsed.block, [...stored, ...mine]).repeat) {
        drop("repeated an earlier question");
        // Only a repeat of a stored question says the figure has no more to give; one of this set's own could not be seen.
        if (figure && isRepeat(parsed.block, stored).repeat && (figureUses(db, set.courseId, item.typeId).get(figure.id) ?? 0) > 0) {
          usedUp.push({ typeId: item.typeId, figureId: figure.id });
        }
        continue;
      }
      accepted.set(item.typeId, [...mine, parsed.block]);
      item.block = parsed.block;
      item.order = verifyRequest({ block: parsed.block, figurePath: figure?.imagePath ?? null, seed: item.seed, courseId: set.courseId }).order;
      item.state = "checking";
    }
    // What was written is paid for and stored before the checks are sent, so a failure to send them cannot record it twice.
    const checking = items.filter((i) => i.state === "checking").length;
    db.transaction(() => {
      record(set.courseId, "generate", paid);
      for (const u of usedUp) markFigureUsedUp(db, u.typeId, u.figureId);
      if (checking === 0) finish(set, items, 0, "done");
      else updateSet(db, set.id, { stage: "checking", remoteId: null, items, ready: 0, reserve: checking * LIKELY_COST.verify * BATCH_PRICE });
    })();
    if (checking > 0) await sendChecks({ ...set, stage: "checking", remoteId: null, items });
  }

  /** Sends the check requests of a set whose written questions are stored. Run again by `tick` if it fails. */
  async function sendChecks(set: SetRow): Promise<void> {
    const items = set.items.map((i) => ({ ...i }));
    const requests: Array<{ key: string; body: SendBody }> = [];
    for (const item of items) {
      if (item.state !== "checking" || item.block === null) continue;
      const material = materialFor(db, set.courseId, item);
      if (material === null) {
        item.state = "dropped";
        item.why = "question type or figure no longer there";
        continue;
      }
      const { request } = verifyRequest({ block: item.block, figurePath: material.figure?.imagePath ?? null, seed: item.seed, courseId: set.courseId });
      requests.push({ key: item.key, body: await bodyOf(request) });
    }
    if (requests.length === 0) return finish(set, items, 0, "done");
    const remoteId = await batch.create(requests);
    updateSet(db, set.id, { stage: "checking", remoteId, items, ready: 0, reserve: requests.length * LIKELY_COST.verify * BATCH_PRICE });
  }

  /** The checker's answers are compared with each key in code; the questions it agrees with are stored as ready. */
  async function afterChecking(set: SetRow, replies: Map<string, Reply | null>): Promise<void> {
    const items = set.items.map((i) => ({ ...i }));
    const paid: Reply[] = [];
    const verdicts = new Map<string, boolean>();
    const drop = (item: SetItem, why: string) => {
      item.state = "dropped";
      item.why = why;
    };
    for (const item of items) {
      if (item.state !== "checking") continue;
      const reply = replies.get(item.key) ?? null;
      if (reply === null || item.block === null || item.order === null) {
        drop(item, "got no reply from the checker");
        continue;
      }
      paid.push(reply);
      const raw = jsonOf("verify", reply);
      if (raw === null) {
        drop(item, "checker's reply not in the expected form");
        continue;
      }
      if (item.agreed === undefined) {
        // Written answers go to the judge now, as ordinary requests: they are small, and the set is nearly done. Each
        // verdict is saved as it is reached, so when a later request fails and the set is tried again, none is asked twice.
        try {
          item.agreed = (await compareBlock({ block: item.block, verification: readVerification(raw, item.order), courseId: set.courseId, ask })).agrees;
        } catch (error) {
          if (!(error instanceof StoppedEarly) && !(error instanceof ReplyNotJson)) throw error;
          item.agreed = false;
        }
        verdicts.set(item.key, item.agreed);
        updateSet(db, set.id, {
          stage: "checking", remoteId: set.remoteId, ready: 0, reserve: set.reserve,
          items: set.items.map((old) => (verdicts.has(old.key) ? { ...old, agreed: verdicts.get(old.key) } : old)),
        });
      }
      if (!item.agreed) drop(item, "checker disagreed with the answer");
    }
    db.transaction(() => {
      record(set.courseId, "verify", paid);
      let ready = 0;
      for (const item of items) {
        if (item.state !== "checking" || item.block === null) continue;
        // Read again at the last moment: the type or figure may have gone, or the drill may have stored the same question, while the set was out.
        if (materialFor(db, set.courseId, item) === null) {
          drop(item, "question type or figure no longer there");
        } else if (isRepeat(item.block, blocksOfType(db, set.courseId, item.typeId)).repeat) {
          drop(item, "repeated an earlier question");
        } else {
          item.questionId = addQuestion(db, {
            courseId: set.courseId, topicId: item.topicId, typeId: item.typeId, ...(item.angleId === undefined ? {} : { angleId: item.angleId }), figureId: item.figureId,
            difficulty: item.difficulty, block: item.block, secondsToProduce: 0, createdAt: now(),
            ...(item.purpose ? { purpose: item.purpose } : {}), ...(item.reason === undefined ? {} : { reason: item.reason }),
          });
          item.state = "ready";
          ready++;
        }
      }
      finish(set, items, ready, "done");
    })();
  }

  async function advance(set: SetRow): Promise<void> {
    if (set.remoteId === null) {
      // The written questions are stored but their checks were never sent.
      if (set.stage === "checking") return sendChecks(set);
      return finish(set, set.items.map((i) => ({ ...i, state: "dropped" as const, why: "set stopped" })), 0, "stopped", "the set had no batch to wait for");
    }
    if (!(await batch.ended(set.remoteId))) return;
    const replies = new Map((await batch.results(set.remoteId)).map((r) => [r.key, r.reply]));
    if (set.stage === "writing") await afterWriting(set, replies);
    else await afterChecking(set, replies);
  }

  async function start(courseId: number, count: number): Promise<StartResult> {
    if (starting.has(courseId) || openSets(db).some((s) => s.courseId === courseId)) return { error: "already preparing" };
    starting.add(courseId);
    try {
      // All read with the plan, before anything is awaited, so each item is written for the angle, and from the figure and
      // references, it was planned on.
      const angles = anglesOf(db, courseId);
      const plan = planSet(db, courseId, Math.min(count, SET_MAX), now()).flatMap((item) => {
        const material = materialFor(db, courseId, item);
        return material ? [{ item, ...material, angle: angles.find((a) => a.id === item.angleId) }] : [];
      });
      const items = plan.map((p) => p.item);
      if (items.length === 0) return { error: "nothing to prepare" };
      if (items.length > fits()) return { error: "over ceiling", fits: fits() };
      const requests: Array<{ key: string; body: SendBody }> = [];
      for (const { item, source, figure, angle } of plan) {
        const avoid = blocksOfType(db, courseId, item.typeId).map(summaryOf).reverse();
        requests.push({
          key: item.key,
          body: await bodyOf(generateRequest({
            source, figure, difficulty: item.difficulty, avoid, courseId, asked: recentChatQuestions(db, courseId, item.topicId), ...(angle ? { angle } : {}),
            ...(item.purpose && item.angleId !== undefined ? { brief: briefFor(db, courseId, { angleId: item.angleId, purpose: item.purpose, owed: null }) } : {}),
          })),
        });
      }
      const remoteId = await batch.create(requests);
      addSet(db, { courseId, remoteId, items, asked: count, reserve: items.length * SET_ASIDE_EACH, createdAt: now() });
      log(`set started: ${items.length} questions sent to be written`);
      return statusOf(latestSet(db, courseId)!);
    } finally {
      starting.delete(courseId);
    }
  }

  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      for (const set of openSets(db)) {
        try {
          await advance(set);
        } catch (error) {
          // Left open: the batch's results stay available, so the next tick tries again.
          const why = error instanceof OverCeiling ? "the spend limit is reached" : error instanceof Error ? error.stack ?? error.message : String(error);
          log(`set ${set.id} could not move on: ${why}`);
          if (now().getTime() - new Date(set.createdAt).getTime() > GIVE_UP_AFTER_MS) {
            finish(set, set.items.map((i) => ({ ...i, state: "dropped" as const, why: i.why ?? "set stopped" })), 0, "stopped", "it could not be finished in thirty days");
          }
        }
      }
    } finally {
      ticking = false;
    }
  }

  const status = (courseId: number): SetStatus | null => {
    const set = latestSet(db, courseId);
    return set ? statusOf(set) : null;
  };

  const fits = () => Math.min(SET_MAX, Math.floor((roomLeft(db, now()) + 1e-9) / SET_ASIDE_EACH));

  return { fits, start, status, tick };
}
