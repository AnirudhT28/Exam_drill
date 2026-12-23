import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addPaper, addQuestion, anglesOf, createCourse, mapOf, markServed, papersOf, questionById, questionsOf, replaceMap, replaceQuestions, setTypeExcluded, storeAngles,
} from "../src/db/records.js";
import type { Part } from "../src/drill/block.js";
import { topicMastery } from "../src/drill/evidence.js";
import { inOrder, type Progress } from "../src/drill/progress.js";
import { makeApp } from "../src/http/app.js";
import { buildAngles } from "../src/ingest/angles.js";
import type { Ask } from "../src/llm/ask.js";
import type { Cause, Purpose } from "../src/types.js";
import { ANGLES, seedAngleFixture } from "./angleFixture.js";
import { fixtureReply } from "./angleModel.js";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const value = (label: string): Part => ({ kind: "value", label, prompt: "p", answer: 5, unit: "", tolerance: 0.02, steps: ["SECRET-STEP"], decidingStep: "SECRET-STEP", hints: ["one", "two", "three", "four"] });
const nameOfKey = (key: string) => ANGLES.find((a) => a.key === key)!.name;

type Why = { cause: Cause; description: string };

/** A course driven through the routes alone, with a clock the test sets. A new question is never finished; a diagnosis is as told. */
async function world(mapped = true, db: Db = openDb(":memory:"), name?: string) {
  const seeded = seedAngleFixture(db, name);
  const { courseId } = seeded;
  if (mapped) await buildAngles(db, courseId, async (r) => fixtureReply(r));
  const time = { hours: 0 };
  const now = () => new Date(START + time.hours * HOUR);
  const model: { why: Why; steps: string[] } = { why: { cause: "unknown", description: "" }, steps: [] };
  const ask: Ask = async (request) => {
    model.steps.push(request.step);
    if (request.step !== "diagnose") return new Promise(() => {});
    const text = request.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    const data = JSON.parse(/<question_data>\n(.*)\n/.exec(text)![1]!) as { parts: Array<{ label: string }> };
    return { parts: data.parts.map((p) => ({ label: p.label, ...model.why, confident: true, prerequisite: null })) };
  };
  const app = makeApp(db, ask, { now, log: () => {} });
  const call = async (method: string, path: string, body: unknown = {}, id: number | string = courseId) => {
    const res = await app.request(`/api/courses/${id}${path}`, { method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  };
  const angle = (key: string) => anglesOf(db, courseId).find((a) => a.name === (mapped ? nameOfKey(key) : key))!;
  const topicOf = (typeId: number) => mapOf(db, courseId).topics.find((t) => t.types.some((ty) => ty.id === typeId))!.id;
  const serve = (key: string, parts = 1, more: { purpose?: Purpose; reason?: string; followUp?: boolean } = {}) => {
    const { id: angleId, typeId } = angle(key);
    const block = { setup: "SETUP", parts: ["a", "b", "c"].slice(0, parts).map(value) };
    const id = addQuestion(db, { courseId, topicId: topicOf(typeId), typeId, angleId, figureId: null, difficulty: "exam", block, secondsToProduce: 1, createdAt: now(), ...more });
    markServed(db, id, now());
    return id;
  };
  const w = {
    ...seeded, db, time, now, model, app, call, angle, serve,
    progress: async (): Promise<Progress> => (await call("GET", "/progress")).json,
    /** Answers a block at `hours`, a mark per part, and has its misses diagnosed when `why` is given. */
    answer: async (hours: number, key: string, marks: boolean[], why?: Why, rungs = 0) => {
      time.hours = hours;
      const questionId = serve(key, marks.length);
      for (let i = 0; i < rungs; i++) await call("POST", "/hint", { questionId, label: "a" });
      expect((await call("POST", "/commit", { questionId, answers: marks.map((right, i) => ({ label: "abc"[i], text: right ? "5" : "1" })) })).status).toBe(200);
      if (why) {
        model.why = why;
        const lines = Object.fromEntries(marks.flatMap((right, i) => (right ? [] : [["abc"[i]!, "I guessed"]])));
        expect((await call("POST", "/diagnose", { questionId, lines })).status).toBe(200);
      }
      return questionId;
    },
  };
  return w;
}
type World = Awaited<ReturnType<typeof world>>;

const [S, V, G, R, F, D] = ["successive-changes", "reverse-percentage", "growth-periods", "rate-from-two-points", "fixed-part", "without-replacement"] as const;
const SIGN: Why = { cause: "slip", description: "Drops the sign." };
const BACK: Why = { cause: "method", description: "Puts the item back." };
const TABLE: Why = { cause: "misread", description: "Misread the table." };

/** Ten blocks that leave one angle mastered, one with a success, one shaky, and three with none; six angles are not seen. */
async function script(w: World) {
  await w.answer(0, S, [true, true]);
  await w.answer(1, R, [true, false], SIGN);
  await w.answer(2, D, [false, false], BACK);
  await w.answer(3, R, [false, false], { ...SIGN, description: "drops the sign" });
  await w.answer(4, G, [true, true]);
  await w.answer(48, S, [true]);
  await w.answer(49, V, [true]);
  await w.answer(52, G, [true]);
  await w.answer(53, G, [false], TABLE);
  await w.answer(54, F, [true], undefined, 3);
}

/** Attempts and state of every mapped angle, counted from the rows with none of the app's rules. */
function tally(db: Db) {
  const rows = db.prepare(
    `SELECT a.angle_id AS angle, q.id AS block, q.committed_at AS at, json_extract(p.value, '$.right') AS right, COALESCE(json_extract(q.hints_json, '$.' || a.label), 0) AS rungs
     FROM question q, json_each(q.result_json, '$.parts') p JOIN question_part_angle a ON a.question_id = q.id AND a.label = json_extract(p.value, '$.label')
     WHERE q.status = 'committed' ORDER BY q.committed_at, q.id, p.key`,
  ).all() as Array<{ angle: number; block: number; at: string; right: number; rungs: number }>;
  const ids = (db.prepare("SELECT id FROM angle WHERE kind = 'mapped' ORDER BY id").all() as Array<{ id: number }>).map((a) => a.id);
  return new Map(ids.map((id) => {
    const mine = rows.filter((r) => r.angle === id);
    const run = mine.slice(mine.findLastIndex((r) => !r.right) + 1).filter((r) => r.rungs < 3);
    const mastered = run.length >= 3 && new Set(run.map((r) => r.block)).size >= 2 && Date.parse(run.at(-1)!.at) - Date.parse(run[0]!.at) >= 48 * HOUR;
    return [id, { attempts: mine.length, mastered, blocks: mastered ? 0 : run.length > 0 ? 1 : 2 }];
  }));
}

describe("the course's progress", () => {
  it("after a scripted history has the counts of a direct tally, and of the topic list", async () => {
    const w = await world();
    await script(w);
    const p = await w.progress();
    const direct = tally(w.db);
    expect(p).toMatchObject({ mapped: true, answering: false, mastered: 1, total: 12 });
    expect(p.mastered).toBe([...direct.values()].filter((a) => a.mastered).length);
    expect(p.total).toBe(direct.size);
    expect(new Map(p.angles.map((a) => [a.angleId, a.attempts]))).toEqual(new Map([...direct].map(([id, a]) => [id, a.attempts])));
    expect(p.angles.filter((a) => a.state === "mastered").map((a) => a.angleId)).toEqual([...direct].flatMap(([id, a]) => (a.mastered ? [id] : [])));
    expect(p.lowerBound.blocks).toBe([...direct.values()].reduce((n, a) => n + a.blocks, 0));
    const topics = [...topicMastery(w.db, w.courseId, w.now())!];
    expect(topics.map(([topicId]) => {
      const rows = p.angles.filter((a) => a.topicId === topicId);
      return [topicId, { mastered: rows.filter((a) => a.state === "mastered").length, total: rows.length }];
    })).toEqual(topics);
    // And as worked by hand.
    const rows = Object.fromEntries(p.angles.map((a) => [a.name, [a.state, a.attempts, a.recurring]]));
    expect([S, V, G, R, F, D].map((k) => rows[nameOfKey(k)])).toEqual([
      ["mastered", 3, 0], ["learning", 1, 0], ["shaky", 4, 0], ["learning", 4, 1], ["learning", 1, 0], ["learning", 2, 1],
    ]);
    expect(p.angles.filter((a) => a.state === "unseen" && a.attempts === 0)).toHaveLength(6);
  });

  it("lists the angles in prerequisite order, the higher exam share first among those that can come next", async () => {
    const w = await world();
    const { angles } = await w.progress();
    expect(angles.map((a) => a.name)).toEqual([
      S, V, R, F, G, "solve-time", "build-quadratic", "best-within-limits", D, "at-least-one", "total-chance", "reverse-condition",
    ].map(nameOfKey));
    expect(angles[0]).toEqual({
      angleId: w.angle(S).id, name: nameOfKey(S), topicId: mapOf(w.db, w.courseId).topics[0]!.id, topic: "Percentages and growth",
      typeId: w.angle(S).typeId, type: "Price after percentage changes", share: 3 / 14, state: "unseen", attempts: 0, recurring: 0,
    });
  });

  it("lists recurring mistakes, the most frequent first, each with its angle; one made once is not among them", async () => {
    const w = await world();
    await script(w);
    expect((await w.progress()).mistakes).toEqual([
      { angleId: w.angle(R).id, angle: nameOfKey(R), cause: "slip", description: "Drops the sign.", count: 3 },
      { angleId: w.angle(D).id, angle: nameOfKey(D), cause: "method", description: "Puts the item back.", count: 2 },
    ]);
  });

  it("a reported block leaves the counts and the mistakes", async () => {
    const w = await world();
    await w.answer(0, R, [false], SIGN);
    const second = await w.answer(1, R, [false], SIGN);
    expect((await w.progress()).mistakes).toHaveLength(1);
    await w.call("POST", "/report", { questionId: second });
    const p = await w.progress();
    expect(p.mistakes).toEqual([]);
    expect(p.angles.find((a) => a.angleId === w.angle(R).id)).toMatchObject({ attempts: 1, recurring: 0 });
  });

  it("a mistake on an angle that is no longer on the map is kept, with its name and no link", async () => {
    const w = await world();
    await w.answer(0, R, [false, false], SIGN);
    setTypeExcluded(w.db, w.angle(R).typeId, true);
    const p = await w.progress();
    expect(p.total).toBe(10);
    expect(p.angles.map((a) => a.angleId)).not.toContain(w.angle(R).id);
    expect(p.mistakes).toEqual([{ angleId: null, angle: nameOfKey(R), cause: "slip", description: "Drops the sign.", count: 2 }]);
  });

  it("makes no request, writes nothing, and answers 404 for an unknown course", async () => {
    const w = await world();
    await script(w);
    const changes = () => w.db.prepare("SELECT total_changes() AS n").get();
    const [steps, before] = [w.model.steps.length, changes()];
    const first = await w.call("GET", "/progress");
    expect((await w.call("GET", "/progress")).text).toBe(first.text);
    expect(w.model.steps).toHaveLength(steps);
    expect(changes()).toEqual(before);
    for (const id of [999, "x", "1.5"]) expect((await w.call("GET", "/progress", {}, id)).status).toBe(404);
  });

  it("holds nothing of another course", async () => {
    const db = openDb(":memory:");
    const w = await world(true, db);
    const other = await world(true, db, "Other");
    const before = (await other.call("GET", "/progress")).text;
    await script(w);
    w.serve(D);
    other.time.hours = w.time.hours;
    expect((await other.call("GET", "/progress")).text).toBe(before);
  });
});

describe("the fewest blocks to mastery", () => {
  it("fresh: twelve angles at two blocks each", async () => {
    const w = await world();
    expect((await w.progress()).lowerBound).toEqual({ blocks: 24, needTwo: 12, needOne: 0, needNone: 0 });
  });

  it("mixed: ten angles with nothing that counts since a miss, one with a success, one mastered", async () => {
    const w = await world();
    await script(w);
    expect((await w.progress()).lowerBound).toEqual({ blocks: 21, needTwo: 10, needOne: 1, needNone: 1 });
  });

  it("mastered: none; and from fresh it falls by one with each right block, so it can be reached", async () => {
    const w = await world();
    let left = 24;
    for (const [hours, marks] of [[0, [true, true]], [60, [true]]] as Array<[number, boolean[]]>) {
      for (const a of ANGLES) {
        await w.answer(hours, a.key, marks);
        expect((await w.progress()).lowerBound.blocks).toBe(--left);
      }
    }
    expect(await w.progress()).toMatchObject({ mastered: 12, total: 12, next: { state: "mastered" }, lowerBound: { blocks: 0, needTwo: 0, needOne: 0, needNone: 12 } });
  });

  it("is of the whole course, whatever the focus", async () => {
    const w = await world();
    const topicId = mapOf(w.db, w.courseId).topics[2]!.id;
    await w.call("PUT", "/focus", { topicIds: [topicId] });
    expect(await w.progress()).toMatchObject({ focus: [topicId], total: 12, lowerBound: { blocks: 24 } });
  });
});

describe("what is next", () => {
  it("before any commit is an angle with no reason, and after one has the reason", async () => {
    const w = await world();
    expect((await w.progress()).next).toEqual({ state: "angle", angleId: w.angle(S).id, name: nameOfKey(S), followUp: false, reason: null });
    await w.answer(0, S, [true]);
    expect((await w.progress()).next).toEqual({ state: "angle", angleId: w.angle(R).id, name: nameOfKey(R), followUp: false, reason: `This is your first question on "${nameOfKey(R)}".` });
  });

  it("names the follow-up due, with the mistake it answers", async () => {
    const w = await world();
    await w.answer(0, D, [false], BACK);
    await w.answer(1, S, [true]);
    expect((await w.progress()).next).toMatchObject({ state: "angle", angleId: w.angle(D).id, followUp: true, reason: expect.stringContaining("Puts the item back") });
  });

  it("stays in the focus", async () => {
    const w = await world();
    await w.call("PUT", "/focus", { topicIds: [mapOf(w.db, w.courseId).topics[2]!.id] });
    expect((await w.progress()).next).toMatchObject({ state: "angle", angleId: w.angle(D).id });
  });
});

describe("while a question is being answered", () => {
  it("nothing of it, no named mistake and nothing next is in the response, whichever angle it is on and whatever it is for", async () => {
    const w = await world();
    await script(w);
    const before = await w.progress();
    const id = w.serve(S);
    const seen = new Set<string>();
    const set = w.db.prepare("UPDATE question SET angle_id = ?, type_id = ?, topic_id = ?, purpose = ?, reason = ?, follow_up = ? WHERE id = ?");
    for (const a of before.angles) {
      for (const [purpose, followUp] of [["first", 0], ["recognise", 1], ["stepback", 1], ["recheck", 0]] as const) {
        set.run(a.angleId, a.typeId, a.topicId, purpose, "SECRET-REASON", followUp, id);
        w.db.prepare("UPDATE question_part_angle SET angle_id = ? WHERE question_id = ?").run(a.angleId, id);
        seen.add((await w.call("GET", "/progress")).text);
      }
    }
    // One and the same response for all 48, so it cannot tell them apart.
    expect(seen.size).toBe(1);
    const [text] = [...seen];
    expect(text).not.toMatch(/SECRET|SETUP|sign|item back|table|purpose|reason|followUp|recheck|slip|method|current/i);
    // What stays is what was there before it was served.
    expect(JSON.parse(text!)).toEqual({ ...before, answering: true, next: null, mistakes: null, angles: before.angles.map((a) => ({ ...a, recurring: null })) });
  });

  it("the same holds for one put back and opened again, and it all returns after the commit", async () => {
    const w = await world();
    await script(w);
    const id = w.serve(D);
    await w.call("POST", "/skip", { questionId: id });
    expect(await w.progress()).toMatchObject({ answering: false, mistakes: [{}, {}] });
    await w.call("POST", "/open", { questionId: id });
    expect(await w.progress()).toMatchObject({ answering: true, next: null, mistakes: null });
    // Looking back at a marked question does not end the one being answered.
    const done = (w.db.prepare("SELECT id FROM question WHERE status = 'committed' LIMIT 1").get() as { id: number }).id;
    await w.call("POST", "/open", { questionId: done });
    expect(await w.progress()).toMatchObject({ answering: true, next: null, mistakes: null });
    await w.call("POST", "/commit", { questionId: id, answers: [{ label: "a", text: "5" }] });
    expect(questionById(w.db, id)!.status).toBe("committed");
    expect(await w.progress()).toMatchObject({ answering: false, mistakes: [{}, {}], next: { state: "angle", reason: expect.any(String) } });
  });
});

describe("courses of every size and age", () => {
  it("one with no angles at all", async () => {
    const w = await world();
    const empty = createCourse(w.db, "Empty").id;
    expect((await w.call("GET", "/progress", {}, empty)).json).toEqual({
      mapped: false, answering: false, focus: [], mastered: 0, total: 0, next: null, angles: [], mistakes: [], lowerBound: { blocks: 0, needTwo: 0, needOne: 0, needNone: 0 },
    });
  });

  it("a mapped one whose types are all excluded", async () => {
    const w = await world();
    for (const typeId of Object.values(w.typeIds)) setTypeExcluded(w.db, typeId, true);
    expect(await w.progress()).toMatchObject({ mapped: true, total: 0, angles: [], next: { state: "unavailable" } });
  });

  it("one with no map: each question type stands as one angle, and nothing is recommended", async () => {
    const w = await world(false);
    const type = "Price after percentage changes";
    await w.answer(0, type, [true, true]);
    await w.answer(48, type, [true]);
    const p = await w.progress();
    expect(p).toMatchObject({ mapped: false, answering: false, mastered: 1, total: 6, next: null, mistakes: [], lowerBound: { blocks: 10, needTwo: 5, needOne: 0, needNone: 1 } });
    expect(p.angles[0]).toMatchObject({ name: type, type, state: "mastered", attempts: 3 });
    w.serve(type);
    expect(await w.progress()).toMatchObject({ mapped: false, answering: true, next: null, mistakes: null });
  });

  it("the course list says which have a map, one with a map for only one of its types included", async () => {
    const db = openDb(":memory:");
    const w = await world(false, db);
    await world(true, db, "Mapped");
    createCourse(db, "Empty");
    const mapped = async () => ((await (await w.app.request("/api/courses")).json()) as Array<{ mapped: boolean }>).map((c) => c.mapped);
    expect(await mapped()).toEqual([false, true, false]);
    storeAngles(db, w.courseId, [{ typeId: Object.values(w.typeIds)[0]!, parts: [], angles: [{ ref: "n", name: "n", description: "D.", mistakes: [], requires: [] }] }]);
    expect(await mapped()).toEqual([true, true, false]);
    expect(await w.progress()).toMatchObject({ mapped: true, total: 6 });
  });

  it("one with 200 angles", async () => {
    const w = await world();
    const { db } = w;
    const courseId = createCourse(db, "Large").id;
    const paper = addPaper(db, { courseId, stem: "p", kind: "blank", blankId: null, sha256: "large", pdfPath: "p.pdf" });
    const types = Array.from({ length: 40 }, (_, i) => i);
    replaceQuestions(db, paper.id, types.map((i) => ({
      ref: `${i}`, firstNumber: i, setup: "s", figures: [], parts: ["a", "b", "c", "d", "e"].map((label) => ({ label, prompt: "p", kind: "value" as const, choices: [], points: null, figures: [] })),
    })));
    replaceMap(db, courseId, { topics: [0, 1, 2, 3, 4].map((t) => ({ name: `T${t}`, toolkit: [], usualMistakes: [], types: types.filter((i) => i % 5 === t).map((i) => ({ name: `Y${i}`, questionKeys: [`p:${i}`] })) })) });
    const idOf = new Map(mapOf(db, courseId).topics.flatMap((t) => t.types.map((ty) => [ty.name, ty.id])));
    const parts = questionsOf(db, papersOf(db, courseId)[0]!.id).map((q) => q.parts);
    // A chain in each type, and each type's first angle needs the last of the type after it.
    storeAngles(db, courseId, types.map((i) => ({
      typeId: idOf.get(`Y${i}`)!, parts: parts[i]!.map((p, k) => ({ partId: p.id, ref: `${i}-${k}` })),
      angles: [0, 1, 2, 3, 4].map((k) => ({ ref: `${i}-${k}`, name: `A${i}-${k}`, description: "D.", mistakes: [], requires: k > 0 ? [`${i}-${k - 1}`] : i < 39 ? [`${i + 1}-4`] : [] })),
    })));
    const p: Progress = (await w.call("GET", "/progress", {}, courseId)).json;
    expect(p).toMatchObject({ mapped: true, mastered: 0, total: 200, next: { state: "angle", name: "A39-0" }, lowerBound: { blocks: 400, needTwo: 200 } });
    expect(p.angles.map((a) => a.name)).toEqual(types.toReversed().flatMap((i) => [0, 1, 2, 3, 4].map((k) => `A${i}-${k}`)));
  });
});

describe("prerequisite order", () => {
  const angle = (id: number, share: number, requires: number[] = [], listed = true) => ({ id, share, requires, listed });
  it("goes by share, then by id, among the angles whose prerequisites are placed", () => {
    expect(inOrder([angle(1, 0.1), angle(2, 0.5, [1]), angle(3, 0.2), angle(4, 0.2)]).map((a) => a.id)).toEqual([3, 4, 1, 2]);
  });
  it("sees through an angle that is not listed to what it needs", () => {
    expect(inOrder([angle(1, 0.1), angle(2, 0.1, [1], false), angle(3, 0.9, [2])]).map((a) => a.id)).toEqual([1, 3]);
  });
  it("ignores a prerequisite that is not there, and lists every angle once even if the links went round", () => {
    expect(inOrder([angle(1, 0.1, [2]), angle(2, 0.2, [1]), angle(3, 0.3, [99])]).map((a) => a.id)).toEqual([3, 2, 1]);
  });
});
