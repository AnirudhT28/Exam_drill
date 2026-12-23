import { describe, expect, it, vi } from "vitest";

/** The fake writer: every question asked for is written at once, with one choice part whose first choice is right. */
vi.mock("../src/drill/produce.js", async (importOriginal) => {
  let written = 0;
  const block = () => ({
    setup: `Made-up question ${++written}.`,
    parts: [{ kind: "choice", label: "a", prompt: "Pick.", choices: ["$1$", "$2$"], correct: 0, mistakes: [null, "m"], steps: ["s"], decidingStep: "s" }],
  });
  return { ...(await importOriginal<object>()), produceBlock: async () => ({ served: block(), figureId: null, attempts: [], figureUsedUp: false }) };
});

import { openDb } from "../src/db/open.js";
import { anglesOf, levelsOf, mapOf, questionById, typeForGeneration } from "../src/db/records.js";
import { makeSession } from "../src/drill/session.js";
import { COURSE_TOPICS } from "../src/sim/course.js";
import { draw } from "../src/sim/draw.js";
import { COURSE, previousScheduler } from "../src/sim/strategies.js";
import { seedAngleFixture } from "./angleFixture.js";

type Served = { topicId: number; typeId: number; difficulty: string; retest: boolean };
/** Whether question number `n`, from 0, is answered right, given what is served. */
type Answers = (n: number, served: Served) => boolean;

/** The fixture course with no angle map: 3 topics of 2 types each, so that `makeSession` goes by topics, levels and retests. */
function unmapped() {
  const db = openDb(":memory:");
  const { courseId } = seedAngleFixture(db);
  const topics = mapOf(db, courseId).topics;
  // Places in the fixture, from 1, as the simulation numbers them.
  const topicPlace = new Map(topics.map((t, i) => [t.id, i + 1]));
  const typePlace = new Map(topics.flatMap((t) => t.types).map((t, i) => [t.id, i + 1]));
  return { db, courseId, topics, topicPlace, typePlace };
}

/** What the real session serves to a student who is slower than the writer. */
async function realRun(blocks: number, answers: Answers): Promise<Served[]> {
  const { db, courseId, topicPlace, typePlace } = unmapped();
  let t = Date.UTC(2026, 0, 5, 9);
  const session = makeSession(db, async () => { throw new Error("no request is expected"); }, () => new Date((t += 1000)));
  const served: Served[] = [];
  session.next(courseId);
  for (let n = 0; n < blocks; n++) {
    await session.idle();
    const next = session.next(courseId);
    if (next.state !== "block") throw new Error(`expected a block, got ${JSON.stringify(next)}`);
    const row = questionById(db, next.block.questionId)!;
    served.push({ topicId: topicPlace.get(row.topicId)!, typeId: typePlace.get(row.typeId)!, difficulty: row.difficulty, retest: next.block.retest });
    await session.idle();
    await session.commit(courseId, row.id, [{ label: "a", choice: answers(n, served[n]!) ? 0 : 1 }]);
  }
  await session.idle();
  db.close();
  return served;
}

function simulatedRun(blocks: number, answers: Answers): Array<Served & { angleId: number }> {
  const old = previousScheduler();
  return Array.from({ length: blocks }, (_, n) => {
    const block = old.next();
    const { topicId, typeId } = COURSE.find((a) => a.id === block.angleId)!;
    const served = { topicId, typeId, difficulty: block.difficulty, retest: block.retest };
    expect(block.purpose).toBe(block.retest ? "variation" : "first");
    old.committed(block, answers(n, served));
    return { ...served, angleId: block.angleId };
  });
}

/** Both runs give the same questions; returns them. */
async function same(blocks: number, answers: Answers) {
  const simulated = simulatedRun(blocks, answers);
  expect(simulated.map(({ angleId: _, ...served }) => served)).toEqual(await realRun(blocks, answers));
  return simulated;
}

describe("the previous scheduler against the real session in a course with no angle map", () => {
  it("both have the same topics, shares and types, and no map", () => {
    const { db, courseId, topics, topicPlace, typePlace } = unmapped();
    expect(anglesOf(db, courseId).some((a) => a.mapped)).toBe(false);
    expect(levelsOf(db, courseId).map((l) => topicPlace.get(l.topicId))).toEqual([1, 2, 3]);
    levelsOf(db, courseId).forEach((l, i) => expect(l.share).toBeCloseTo(COURSE_TOPICS[i]!.share, 12));
    expect(topics.map((t) => t.types.map((ty) => ({ id: typePlace.get(ty.id), references: typeForGeneration(db, ty.id)!.references.length }))))
      .toEqual(COURSE_TOPICS.map((t) => t.types.map(({ id, references }) => ({ id, references }))));
  });

  it("all right: the topics take turns for all 90 blocks, 30 each, and no topic is dropped", async () => {
    const served = await same(90, () => true);
    expect(served.map((b) => b.topicId)).toEqual(Array.from({ length: 90 }, (_, n) => (n % 3) + 1));
    expect(served.some((b) => b.retest)).toBe(false);
  }, 60_000);

  it("one miss: the retest is given once its gap has passed, and once", async () => {
    for (let missed = 0; missed < 12; missed++) {
      const served = await same(40, (n) => n !== missed);
      const retests = served.flatMap((b, n) => (b.retest ? [n] : []));
      expect(retests).toHaveLength(1);
      expect(retests[0]).toBeGreaterThan(missed + 2);
      expect(served[retests[0]!]!.typeId).toBe(served[missed]!.typeId);
    }
  }, 60_000);

  it("missed retests, and several types waiting at once", async () => {
    // The first three are missed, and so is each type's first retest.
    const once = (): Answers => {
      const seen = new Set<number>();
      return (n, b) => n >= 3 && (!b.retest || seen.has(b.typeId) || !seen.add(b.typeId));
    };
    const simulated = simulatedRun(60, once());
    expect(simulated.map(({ angleId: _, ...served }) => served)).toEqual(await realRun(60, once()));
    expect(simulated.filter((b) => b.retest)).toHaveLength(6);
  }, 60_000);

  it("everything wrong, and one type never right", async () => {
    await same(60, () => false);
    for (let typeId = 1; typeId <= 6; typeId++) await same(45, (_, b) => b.typeId !== typeId);
  }, 60_000);

  it.each([0.1, 0.3, 0.5, 0.8])("misses at random, %d of the time", async (rate) => {
    for (let seed = 1; seed <= 4; seed++) {
      const served = await same(60, (n) => draw(seed, "parity", rate, n) >= rate);
      expect(served.some((b) => b.retest)).toBe(true);
    }
  }, 60_000);

  it("the angles of a type take turns, as the app gives each new question the angle used least", () => {
    const served = simulatedRun(120, (n) => draw(1, "turns", n) >= 0.3);
    for (const { id } of COURSE_TOPICS.flatMap((t) => t.types)) {
      const angles = COURSE.filter((a) => a.typeId === id).map((a) => a.id);
      const given = served.filter((b) => b.typeId === id).map((b) => b.angleId);
      expect(given).toEqual(given.map((_, i) => angles[i % angles.length]));
    }
  });
});
