import { readFileSync } from "node:fs";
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

/** `needs` is the fixture key of the missing earlier skill. */
type Why = { cause: Cause; description: string; needs?: string };

type More = { purpose?: Purpose; reason?: string; followUp?: boolean };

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
    const data = JSON.parse(/<question_data>\n(.*)\n/.exec(text)![1]!) as { parts: Array<{ label: string; prerequisites: Array<{ key: string; name: string }> }> };
    const { needs, ...why } = model.why;
    return { parts: data.parts.map((p) => ({ label: p.label, ...why, confident: true, prerequisite: needs ? p.prerequisites.find((r) => r.name === nameOfKey(needs))!.key : null })) };
  };
  const app = makeApp(db, ask, { now, log: () => {} });
  const call = async (method: string, path: string, body: unknown = {}, id: number | string = courseId) => {
    const res = await app.request(`/api/courses/${id}${path}`, { method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) };
  };
  const angle = (key: string) => anglesOf(db, courseId).find((a) => a.name === (mapped ? nameOfKey(key) : key))!;
  const topicOf = (typeId: number) => mapOf(db, courseId).topics.find((t) => t.types.some((ty) => ty.id === typeId))!.id;
  const serve = (key: string, parts = 1, more: More = {}) => {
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
    answer: async (hours: number, key: string, marks: boolean[], why?: Why, rungs = 0, more: More = {}) => {
      time.hours = hours;
      const questionId = serve(key, marks.length, more);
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

const firstOn = (key: string) => `This is your first question on "${nameOfKey(key)}".`;
const FIRST_ON_F = firstOn(F);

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
  await w.answer(54, F, [true], undefined, 3, { reason: FIRST_ON_F });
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
  it("is a question and nothing about it, before any commit and after one", async () => {
    const w = await world();
    expect((await w.progress()).next).toEqual({ state: "question", followUp: false });
    await w.answer(0, S, [true]);
    expect((await w.progress()).next).toEqual({ state: "question", followUp: false });
  });

  it("says that it is a follow-up, and not of what, why or what for", async () => {
    const w = await world();
    await w.answer(0, D, [false], BACK);
    await w.answer(1, S, [true]);
    expect((await w.progress()).next).toEqual({ state: "question", followUp: true });
    // The mistake was made once, so nothing in the response may hold it.
    expect((await w.call("GET", "/progress")).text).not.toMatch(/item back|recognise|purpose|picking|method/i);
  });

  it("keeps to the focus", async () => {
    const w = await world();
    await w.answer(0, D, [false], BACK);
    await w.answer(1, S, [true]);
    await w.call("PUT", "/focus", { topicIds: [mapOf(w.db, w.courseId).topics[1]!.id] });
    expect((await w.progress()).next).toEqual({ state: "question", followUp: false });
    await w.call("PUT", "/focus", { topicIds: [mapOf(w.db, w.courseId).topics[2]!.id] });
    expect((await w.progress()).next).toEqual({ state: "question", followUp: true });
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
    expect(text).not.toMatch(/SECRET|SETUP|sign|item back|table|purpose|(?<!last)reason|followUp|recheck|slip|method|current/i);
    // What stays is what was there before it was served.
    expect(JSON.parse(text!)).toEqual({ ...before, answering: true, next: null, lastReason: null, mistakes: null, angles: before.angles.map((a) => ({ ...a, recurring: null })) });
  });

  it("the same holds for one put back and opened again, and it all returns after the commit", async () => {
    const w = await world();
    await script(w);
    const id = w.serve(D);
    await w.call("POST", "/skip", { questionId: id });
    expect(await w.progress()).toMatchObject({ answering: false, mistakesPartial: true, mistakes: [{ angleId: w.angle(R).id }] });
    await w.call("POST", "/open", { questionId: id });
    expect(await w.progress()).toMatchObject({ answering: true, next: null, mistakes: null });
    // Looking back at a marked question does not end the one being answered.
    const done = (w.db.prepare("SELECT id FROM question WHERE status = 'committed' LIMIT 1").get() as { id: number }).id;
    await w.call("POST", "/open", { questionId: done });
    expect(await w.progress()).toMatchObject({ answering: true, next: null, mistakes: null });
    await w.call("POST", "/commit", { questionId: id, answers: [{ label: "a", text: "5" }] });
    expect(questionById(w.db, id)!.status).toBe("committed");
    expect(await w.progress()).toMatchObject({ answering: false, mistakesPartial: false, mistakes: [{}, {}], next: { state: "question" } });
  });
});

describe("while a question put aside can still be answered", () => {
  const rowOf = (p: Progress, w: World, key: string) => p.angles.find((a) => a.angleId === w.angle(key).id)!;
  const skip = async (w: World, id: number) => expect((await w.call("POST", "/skip", { questionId: id })).status).toBe(200);
  const PICK: More = { purpose: "recognise", reason: "SECRET-REASON", followUp: true };

  it.each([["the whole course", null], ["its own topic", 2], ["another topic", 1]] as const)("its reason and mistake are not in the response, with %s in focus, and it then counts", async (_, focus) => {
    const w = await world();
    await w.answer(0, R, [false, false], SIGN);
    await w.answer(1, D, [false, false], BACK);
    await w.answer(2, S, [true]);
    if (focus !== null) await w.call("PUT", "/focus", { topicIds: [mapOf(w.db, w.courseId).topics[focus]!.id] });
    const id = w.serve(D, 1, PICK);
    await skip(w, id);

    const { text, json } = await w.call("GET", "/progress");
    expect(text).not.toMatch(/SECRET|item back|recognise|picking|purpose|"reason"/i);
    const p = json as Progress;
    expect(p.mistakes).toEqual([{ angleId: w.angle(R).id, angle: nameOfKey(R), cause: "slip", description: "Drops the sign.", count: 2 }]);
    expect(p).toMatchObject({ answering: false, mistakesPartial: true });
    // The angle it is on would be a cue too: it looks like every other with nothing to show.
    expect(p.angles.filter((a) => a.recurring !== null).map((a) => [a.angleId, a.recurring])).toEqual([[w.angle(R).id, 1]]);

    const opened = await w.call("POST", "/open", { questionId: id });
    expect(opened.json).toMatchObject({ state: "block", block: { questionId: id, followUp: true } });
    const marked = await w.call("POST", "/commit", { questionId: id, answers: [{ label: "a", text: "5" }] });
    expect(marked.json).toMatchObject({ evidence: "correct", blockReason: expect.stringContaining("Puts the item back") });
    const after = await w.progress();
    expect(after).toMatchObject({ mistakesPartial: false, mistakes: [{}, {}] });
    expect(rowOf(after, w, D).recurring).toBe(1);
    expect(rowOf(after, w, S).recurring).toBe(0);
  });

  it("the mistake on a later angle that a step back goes back from is not either, whatever its purpose is by then", async () => {
    for (const purpose of ["stepback", "first"] as const) {
      const w = await world();
      await w.answer(0, R, [false, false], SIGN);
      await w.answer(1, V, [false, false], { cause: "prerequisite", description: "Adds the percentages.", needs: S });
      await w.answer(2, D, [true]);
      expect((await w.progress()).mistakes).toHaveLength(2);
      const id = w.serve(S, 1, { purpose, reason: "SECRET-REASON", followUp: true });
      await skip(w, id);
      const { text, json } = await w.call("GET", "/progress");
      expect(text).not.toMatch(/SECRET|percentages\./);
      expect((json as Progress).mistakes!.map((m) => m.angleId)).toEqual([w.angle(R).id]);
      await w.call("POST", "/open", { questionId: id });
      const { json: marked } = await w.call("POST", "/commit", { questionId: id, answers: [{ label: "a", text: "5" }] });
      if (purpose === "stepback") expect(marked.blockReason).toContain("Adds the percentages");
      expect((await w.progress()).mistakes).toHaveLength(2);
    }
  });

  it("nor is one on the angle of any of its parts, nor the same mistake where it was made on an angle that has nothing to do with it", async () => {
    const w = await world();
    await w.answer(0, D, [false, false], BACK);
    await w.answer(1, R, [false, false], { ...BACK, description: "puts the item back" });
    await w.answer(2, G, [false, false], TABLE);
    await w.answer(3, F, [false, false], SIGN);
    const id = w.serve(D, 2);
    w.db.prepare("UPDATE question_part_angle SET angle_id = ? WHERE question_id = ? AND label = 'b'").run(w.angle(G).id, id);
    await skip(w, id);
    expect((await w.progress()).mistakes!.map((m) => m.angleId)).toEqual([w.angle(F).id]);
  });

  it("the response is the same whether or not there was a mistake to hide", async () => {
    const seen = await Promise.all([true, false].map(async (recurs) => {
      const w = await world();
      await w.answer(0, R, [false, false], SIGN);
      await w.answer(1, D, [false, false], recurs ? BACK : { cause: "unknown", description: "" });
      await skip(w, w.serve(D));
      return w.progress();
    }));
    expect(seen[0]).toEqual(seen[1]);
  });

  it("holds once its angle has left the map, for all of its question type and nothing else", async () => {
    const w = await world();
    await w.answer(0, D, [false, false], BACK);
    await w.answer(1, R, [false, false], SIGN);
    const id = w.serve(D);
    await skip(w, id);
    const { typeId } = w.angle(D);
    storeAngles(w.db, w.courseId, [{ typeId, parts: [], angles: [{ ref: "n", name: "Renamed", description: "D.", mistakes: [], requires: [] }] }]);
    const renamed = anglesOf(w.db, w.courseId).find((a) => a.name === "Renamed")!;
    const made = await w.answer(2, S, [false, false], TABLE);
    w.db.prepare("UPDATE question_part_angle SET angle_id = ? WHERE question_id = ?").run(renamed.id, made);
    const p = await w.progress();
    expect(p.mistakes!.map((m) => m.angleId)).toEqual([w.angle(R).id]);
    expect(p.mistakesPartial).toBe(true);
  });

  it("the mistakes come back when it is reported, and those of another course are never held back", async () => {
    const db = openDb(":memory:");
    const w = await world(true, db);
    const other = await world(true, db, "Other");
    await w.answer(0, D, [false, false], BACK);
    await other.answer(0, D, [false, false], BACK);
    const id = w.serve(D);
    await skip(w, id);
    expect(await w.progress()).toMatchObject({ mistakesPartial: true, mistakes: [] });
    expect(await other.progress()).toMatchObject({ mistakesPartial: false, mistakes: [{}] });
    await w.call("POST", "/open", { questionId: id });
    await w.call("POST", "/report", { questionId: id });
    expect(await w.progress()).toMatchObject({ mistakesPartial: false, mistakes: [{}] });
  });
});

describe("why the last question was given", () => {
  const WHY = `You missed "${nameOfKey(D)}" because it was not clear which method to use, so this question is only about picking it. What went wrong: Puts the item back.`;

  it("is of the last one committed, whatever comes next, and null before any and for one with no reason on record", async () => {
    const w = await world();
    expect((await w.progress()).lastReason).toBeNull();
    await w.answer(0, S, [true], undefined, 0, { reason: firstOn(S) });
    expect((await w.progress()).lastReason).toBe(firstOn(S));
    const id = await w.answer(1, R, [true], undefined, 0, { reason: firstOn(R) });
    expect((await w.progress()).lastReason).toBe(firstOn(R));
    await w.call("POST", "/report", { questionId: id });
    expect((await w.progress()).lastReason).toBe(firstOn(S));
    await w.answer(2, G, [true]);
    expect((await w.progress()).lastReason).toBeNull();
  });

  it("is held back while a question is answered, and while one put aside is on an angle it names or speaks of", async () => {
    const w = await world();
    await w.answer(0, D, [false, false], BACK);
    await w.answer(1, D, [true], undefined, 0, { purpose: "recognise", reason: WHY, followUp: true });
    expect((await w.progress()).lastReason).toBe(WHY);
    const unrelated = w.serve(R);
    expect((await w.progress()).lastReason).toBeNull();
    await w.call("POST", "/skip", { questionId: unrelated });
    expect((await w.progress()).lastReason).toBe(WHY);
    const same = w.serve(D);
    await w.call("POST", "/skip", { questionId: same });
    expect(await w.progress()).toMatchObject({ lastReason: null, mistakesPartial: true });
    await w.call("POST", "/open", { questionId: same });
    await w.call("POST", "/report", { questionId: same });
    expect((await w.progress()).lastReason).toBe(WHY);
  });

  it("is held back when it names the angle of the one put aside, though the cause that tied them has been taken back", async () => {
    const w = await world();
    const missed = await w.answer(0, V, [false], { cause: "prerequisite", description: "Adds the percentages.", needs: S });
    await w.answer(1, S, [true], undefined, 0, { purpose: "stepback", reason: `You missed "${nameOfKey(V)}" because an earlier skill was missing.`, followUp: true });
    await w.call("POST", "/diagnose/decline", { questionId: missed, label: "a" });
    const id = w.serve(V);
    await w.call("POST", "/skip", { questionId: id });
    expect((await w.progress()).lastReason).toBeNull();
  });

  it("is held back when the mistake it quotes was made on the angle of the one put aside as well", async () => {
    const w = await world();
    await w.answer(0, D, [false], BACK);
    await w.answer(1, R, [false], BACK);
    const reason = `You missed "${nameOfKey(R)}" because it was not clear which method to use. What went wrong: Puts the item back.`;
    await w.answer(2, R, [true], undefined, 0, { purpose: "recognise", reason, followUp: true });
    expect((await w.progress()).lastReason).toBe(reason);
    await w.call("POST", "/skip", { questionId: w.serve(D) });
    expect((await w.progress()).lastReason).toBeNull();
  });

  const missed = (key: string, said: string) => `You missed "${nameOfKey(key)}" because it was not clear which method to use, so this question is only about picking it. What went wrong: ${said}.`;
  const follow = (key: string, said: string): More => ({ purpose: "recognise", reason: missed(key, said), followUp: true });
  const TAKE_BACK = [
    ["declined", (w: World, questionId: number) => w.call("POST", "/diagnose/decline", { questionId, label: "a" })],
    ["reported", (w: World, questionId: number) => w.call("POST", "/report", { questionId })],
  ] as const;
  const skipped = async (w: World, key: string, more: More) => {
    const questionId = w.serve(key, 1, more);
    expect((await w.call("POST", "/skip", { questionId })).status).toBe(200);
    return questionId;
  };

  describe.each(TAKE_BACK)("when a diagnosis it may rest on was %s", (_, takeBack) => {
    it.each([["its own", 1], ["that of the question put aside", 0]] as const)("is held back while it quotes the mistake of one put aside: %s", async (_name, which) => {
      const w = await world();
      const ids = [await w.answer(0, D, [false], BACK), await w.answer(1, R, [false], BACK)];
      await w.answer(2, R, [true], undefined, 0, follow(R, "Puts the item back"));
      expect((await takeBack(w, ids[which]!)).status).toBe(200);
      expect((await w.progress()).lastReason).toBe(missed(R, "Puts the item back"));
      const id = await skipped(w, D, follow(D, "Puts the item back"));
      const { text, json } = await w.call("GET", "/progress");
      expect(text).not.toMatch(/item back/i);
      expect(json).toMatchObject({ answering: false, lastReason: null, mistakesPartial: true });
      await w.call("POST", "/open", { questionId: id });
      await w.call("POST", "/commit", { questionId: id, answers: [{ label: "a", text: "5" }] });
      expect((await w.progress()).lastReason).not.toBeNull();
    });

    it("the same mistake is not listed on another angle either, when the one put aside still quotes it in other words", async () => {
      const w = await world();
      const source = await w.answer(0, D, [false], BACK);
      await w.answer(1, R, [false, false], { ...BACK, description: "puts item back" });
      await w.answer(2, G, [false, false], TABLE);
      await skipped(w, D, follow(D, "Puts the item back"));
      await takeBack(w, source);
      const { text, json } = await w.call("GET", "/progress");
      expect(text).not.toMatch(/item back/i);
      expect((json as Progress).mistakes!.map((m) => m.angleId)).toEqual([w.angle(G).id]);
    });

    it("one that quotes is held back when nothing ties it to the one put aside, and one that quotes nothing is not", async () => {
      const w = await world();
      const source = await w.answer(0, D, [false], BACK);
      await w.answer(1, R, [false], SIGN);
      await takeBack(w, source);
      await w.answer(2, R, [true], undefined, 0, follow(R, "Drops the sign"));
      await skipped(w, D, {});
      expect((await w.progress()).lastReason).toBeNull();
      await w.answer(3, S, [true], undefined, 0, { reason: firstOn(S) });
      expect(await w.progress()).toMatchObject({ lastReason: firstOn(S), mistakesPartial: true });
    });
  });

  it("is held back when the quoted text itself holds the words that open a quote", async () => {
    const w = await world();
    const odd = "Stops early. What went wrong: nothing";
    await w.answer(0, R, [false], { ...BACK, description: odd });
    await w.answer(1, R, [true], undefined, 0, follow(R, odd));
    const id = await skipped(w, G, {});
    expect((await w.progress()).lastReason).toBe(missed(R, odd));
    await w.call("POST", "/open", { questionId: id });
    await w.call("POST", "/report", { questionId: id });
    await skipped(w, D, follow(D, odd));
    expect((await w.progress()).lastReason).toBeNull();
  });
});

describe("the saved response the page is tested with", () => {
  it("is what the server sends after the scripted history", async () => {
    const w = await world();
    await script(w);
    const saved = JSON.parse(readFileSync(new URL("./scriptedProgress.json", import.meta.url), "utf8")) as Progress;
    expect((await w.call("GET", "/progress")).json).toStrictEqual(saved);
  });
});

describe("courses of every size and age", () => {
  it("one with no angles at all", async () => {
    const w = await world();
    const empty = createCourse(w.db, "Empty").id;
    expect((await w.call("GET", "/progress", {}, empty)).json).toEqual({
      mapped: false, answering: false, focus: [], mastered: 0, total: 0, next: null, lastReason: null, angles: [], mistakes: [], mistakesPartial: false, lowerBound: { blocks: 0, needTwo: 0, needOne: 0, needNone: 0 },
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
    expect(p).toMatchObject({ mapped: true, mastered: 0, total: 200, next: { state: "question", followUp: false }, lowerBound: { blocks: 400, needTwo: 200 } });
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
