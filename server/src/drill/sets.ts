import type { Db } from "../db/open.js";
import {
  addQuestion, addSet, addSpend, blocksOfType, figureUses, focusOf, latestSet, levelsOf, mapOf, markFigureUsedUp, openSets, questionCount,
  typeForGeneration, updateSet, usedUpFigures,
} from "../db/records.js";
import {
  BATCH_PRICE, bodyOf, costOf, LIKELY_COST, OverCeiling, readReply, ReplyNotJson, roomLeft, StoppedEarly, type Ask, type BatchSend, type Reply,
  type SendBody, type Step,
} from "../llm/ask.js";
import type { GenerationSource, SetItem, SetRow, SetStage, StoredFigure } from "../types.js";
import { parseBlock, type Block } from "./block.js";
import { checkBlock } from "./checks.js";
import { chooseMaterial, plainSource } from "./figures.js";
import { generateRequest, summaryOf } from "./generate.js";
import { isRepeat } from "./repeats.js";
import { difficultyFor } from "./schedule.js";
import { compareBlock, readVerification, verifyRequest } from "./verify.js";

/** The most questions one set may ask for. */
export const SET_MAX = 40;
/** Dollars set aside for each question of a set: one request to write it and one to check it, at the batch price. */
export const SET_ASIDE_EACH = (LIKELY_COST.generate + LIKELY_COST.verify) * BATCH_PRICE;
/** In one set, at most this many questions of a type are written without a figure: they cannot see each other, so more would repeat. */
const PLAIN_PER_TYPE = 2;
/** What a question of a set has cost so far, for the page's estimate. */
export const LIKELY_EACH = 0.05;
/** A set that still cannot move on this long after it started is stopped; a batch's results are long gone by then. */
const GIVE_UP_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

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

const rotated = <T>(items: T[], by: number): T[] => (items.length === 0 ? items : [...items.slice(by % items.length), ...items.slice(0, by % items.length)]);

/**
 * Up to `count` questions spread over the focused topics (every topic when no focus is set). Each next question goes to the
 * topic with the highest share * (4 - min(level, 4)) per question it already has in the set, then to that topic's type with
 * the fewest questions stored or planned. A figure carries one question per set. Questions are stored in this order, which
 * is the order the drill serves them in.
 */
export function planSet(db: Db, courseId: number, count: number): SetItem[] {
  const focus = new Set(focusOf(db, courseId));
  const levels = new Map(levelsOf(db, courseId).map((l) => [l.topicId, l]));
  const topics = mapOf(db, courseId).topics
    .filter((topic) => focus.size === 0 || focus.has(topic.id))
    .map((topic) => {
      const l = levels.get(topic.id);
      return {
        id: topic.id, weight: (l?.share ?? 0) * (4 - Math.min(l?.level ?? 2, 4)), level: l?.level ?? 2, assigned: 0,
        types: topic.types.filter((t) => !t.excluded).flatMap((t) => {
          const source = typeForGeneration(db, t.id);
          if (source === null || source.references.length === 0) return [];
          return [{
            source, uses: figureUses(db, courseId, t.id), usedUp: usedUpFigures(db, t.id), taken: new Set<number>(), plain: 0, assigned: 0,
            stored: blocksOfType(db, courseId, t.id).length,
          }];
        }),
      };
    });
  type Topic = (typeof topics)[number];
  type Type = Topic["types"][number];
  const materialOf = (type: Type) => {
    const material = chooseMaterial(type.source, type.uses, type.usedUp, type.taken);
    return material && material.figure === null && type.plain >= PLAIN_PER_TYPE ? null : material;
  };
  const seedBase = questionCount(db, courseId);
  const items: SetItem[] = [];
  while (items.length < count) {
    // The highest score wins; on a tie, a topic other than the last one planned, so the set alternates where it can.
    const last = items[items.length - 1]?.topicId ?? null;
    const score = (t: Topic) => t.weight / (t.assigned + 1);
    let topic: Topic | null = null;
    for (const t of topics) {
      if (!t.types.some((type) => materialOf(type) !== null)) continue;
      if (topic === null || score(t) > score(topic) + 1e-12 || (Math.abs(score(t) - score(topic)) <= 1e-12 && topic.id === last)) topic = t;
    }
    if (topic === null) break;
    const type = topic.types.filter((t) => materialOf(t) !== null).sort((a, b) =>
      a.stored + a.assigned - (b.stored + b.assigned) || b.source.references.length - a.source.references.length || a.source.typeId - b.source.typeId)[0]!;
    const material = materialOf(type)!;
    items.push({
      key: `q${items.length + 1}`, topicId: topic.id, typeId: type.source.typeId, figureId: material.figure?.id ?? null,
      plain: material.figure === null && type.source.needsFigure, difficulty: difficultyFor(topic.level), seed: (seedBase + items.length) * 1000 + type.source.typeId,
      turn: type.assigned, state: "writing", why: null, block: null, order: null, questionId: null,
    });
    if (material.figure) type.taken.add(material.figure.id);
    else type.plain++;
    type.assigned++;
    topic.assigned++;
  }
  return items;
}

/** What an item is written from, read afresh; null when its type or figure is no longer there. */
function materialFor(db: Db, item: SetItem): { source: GenerationSource; figure: StoredFigure | null } | null {
  const whole = typeForGeneration(db, item.typeId);
  if (whole === null) return null;
  let figure: StoredFigure | null = null;
  if (item.figureId !== null) {
    figure = whole.figures.find((f) => f.id === item.figureId) ?? null;
    if (figure === null || figure.imagePath === null) return null;
  }
  const source = item.plain ? plainSource(whole) : whole;
  if (source.references.length === 0) return null;
  return { source: { ...source, references: rotated(source.references, item.turn) }, figure };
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
      const material = materialFor(db, item);
      if (material === null) {
        drop("question type or figure no longer there");
        continue;
      }
      const { source, figure } = material;
      if (checkBlock(parsed.block, { kinds: source.kinds, hasFigure: figure !== null, slots: figure?.slots ?? [] }).length > 0) {
        drop("failed a format check");
        continue;
      }
      const mine = accepted.get(item.typeId) ?? [];
      if (isRepeat(parsed.block, [...blocksOfType(db, set.courseId, item.typeId), ...mine]).repeat) {
        drop("repeated an earlier question");
        if (figure && (figureUses(db, set.courseId, item.typeId).get(figure.id) ?? 0) > 0) usedUp.push({ typeId: item.typeId, figureId: figure.id });
        continue;
      }
      accepted.set(item.typeId, [...mine, parsed.block]);
      const { request, order } = verifyRequest({ block: parsed.block, figurePath: figure?.imagePath ?? null, seed: item.seed, courseId: set.courseId });
      item.block = parsed.block;
      item.order = order;
      item.state = "checking";
      requests.push({ key: item.key, body: await bodyOf(request) });
    }
    const remoteId = requests.length > 0 ? await batch.create(requests) : null;
    db.transaction(() => {
      record(set.courseId, "generate", paid);
      for (const u of usedUp) markFigureUsedUp(db, u.typeId, u.figureId);
      if (remoteId === null) finish(set, items, 0, "done");
      else updateSet(db, set.id, { stage: "checking", remoteId, items, ready: 0, reserve: requests.length * LIKELY_COST.verify * BATCH_PRICE });
    })();
  }

  /** The checker's answers are compared with each key in code; the questions it agrees with are stored as ready. */
  async function afterChecking(set: SetRow, replies: Map<string, Reply | null>): Promise<void> {
    const items = set.items.map((i) => ({ ...i }));
    const paid: Reply[] = [];
    for (const item of items) {
      if (item.state !== "checking") continue;
      const drop = (why: string) => {
        item.state = "dropped";
        item.why = why;
      };
      const reply = replies.get(item.key) ?? null;
      if (reply === null || item.block === null || item.order === null) {
        drop("got no reply from the checker");
        continue;
      }
      paid.push(reply);
      const raw = jsonOf("verify", reply);
      if (raw === null) {
        drop("checker's reply not in the expected form");
        continue;
      }
      // Written answers go to the judge now, as ordinary requests: they are small, and the set is nearly done.
      const comparison = await compareBlock({ block: item.block, verification: readVerification(raw, item.order), courseId: set.courseId, ask });
      if (comparison.agrees) item.state = "ready";
      else drop("checker disagreed with the answer");
    }
    db.transaction(() => {
      record(set.courseId, "verify", paid);
      let ready = 0;
      for (const item of items) {
        if (item.state !== "ready" || item.block === null) continue;
        item.questionId = addQuestion(db, {
          courseId: set.courseId, topicId: item.topicId, typeId: item.typeId, figureId: item.figureId, difficulty: item.difficulty, block: item.block,
          secondsToProduce: 0, createdAt: now(),
        });
        ready++;
      }
      finish(set, items, ready, "done");
    })();
  }

  async function advance(set: SetRow): Promise<void> {
    if (set.remoteId === null) return finish(set, set.items, set.ready, "stopped", "the set had no batch to wait for");
    if (!(await batch.ended(set.remoteId))) return;
    const replies = new Map((await batch.results(set.remoteId)).map((r) => [r.key, r.reply]));
    if (set.stage === "writing") await afterWriting(set, replies);
    else await afterChecking(set, replies);
  }

  async function start(courseId: number, count: number): Promise<StartResult> {
    if (starting.has(courseId) || openSets(db).some((s) => s.courseId === courseId)) return { error: "already preparing" };
    starting.add(courseId);
    try {
      const items = planSet(db, courseId, Math.min(count, SET_MAX));
      if (items.length === 0) return { error: "nothing to prepare" };
      if (items.length > fits()) return { error: "over ceiling", fits: fits() };
      const requests: Array<{ key: string; body: SendBody }> = [];
      for (const item of items) {
        const material = materialFor(db, item);
        if (material === null) throw new Error(`set item ${item.key} has nothing to be written from`);
        const avoid = blocksOfType(db, courseId, item.typeId).map(summaryOf).reverse();
        requests.push({
          key: item.key,
          body: await bodyOf(generateRequest({ source: material.source, figure: material.figure, difficulty: item.difficulty, avoid, courseId })),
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
            finish(set, set.items.map((i) => (i.state === "ready" ? i : { ...i, state: "dropped" as const, why: i.why ?? "set stopped" })), 0, "stopped", "it could not be finished in three days");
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
