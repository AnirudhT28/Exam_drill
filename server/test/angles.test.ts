import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addQuestion, angleUses, anglesOf, courseByName, createCourse, levelsOf, mapOf, partAnglesOf, partAnglesOfQuestion, questionById, questionsOf, papersOf,
  replaceMap, replaceQuestions, retestsOf, chatOf, focusOf, setPartAnswers, setSetting, spentThisMonth, storeAngles, latestSet, type TypeAngles,
} from "../src/db/records.js";
import type { Block } from "../src/drill/block.js";
import { AngleMapRejected, buildAngles, findCycle } from "../src/ingest/angles.js";
import { makeAsk, OverCeiling, type Ask, type AskRequest, type Send } from "../src/llm/ask.js";
import { ANGLES, PART_ANGLES, QUESTIONS, seedAngleFixture, TOPICS, type SeededAngleFixture } from "./angleFixture.js";
import { fixtureReply, inputOf } from "./angleModel.js";
import { tmpDir } from "./fixtures.js";

const TYPES = TOPICS.flatMap((t) => t.types);
const block = (setup: string): Block => ({
  setup, parts: ["a", "b"].map((label) => ({ kind: "value" as const, label, prompt: "p", steps: ["s"], decidingStep: "s", answer: 1, unit: "", tolerance: 0.02 })),
});
const TABLES = ["angle", "angle_requires", "source_part", "question", "question_part_angle", "step_done"];
/** Every row the angle map touches, to show that nothing was stored. */
const dump = (db: Db) => Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]));

/** The fixture's model, with `change` able to alter its reply to the type named. */
function model(change: (reply: any, type: string) => unknown = (r) => r) {
  const requests: AskRequest[] = [];
  const ask: Ask = async (request) => {
    requests.push(request);
    return change(fixtureReply(request), inputOf(request).question_type);
  };
  return { ask, requests, types: () => requests.map((r) => inputOf(r).question_type) };
}

/** The stored map in the fixture's own words. */
function storedMap(db: Db, courseId: number) {
  const angles = anglesOf(db, courseId);
  const nameOf = (id: number) => angles.find((a) => a.id === id)!.name;
  const typeNames = new Map(mapOf(db, courseId).topics.flatMap((t) => t.types).map((t) => [t.id, t.name]));
  return {
    angles: angles.map((a) => ({ type: typeNames.get(a.typeId), name: a.name, description: a.description, mistakes: a.mistakes, requires: a.requires.map(nameOf).sort() })),
    parts: partAnglesOf(db, courseId).map((p) => [p.partId, nameOf(p.angleId)]),
  };
}
const nameOfKey = (key: string) => ANGLES.find((a) => a.key === key)!.name;

describe("a course with no angle map", () => {
  it("treats each question type as one angle, whose id stays the same", () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const angles = anglesOf(db, s.courseId);
    expect(angles.map((a) => [a.typeId, a.name, a.mapped, a.requires])).toEqual(TYPES.map((t) => [s.typeIds[t], t, false, []]));
    expect(anglesOf(db, s.courseId)).toEqual(angles);
    const ofType = new Map(angles.map((a) => [a.typeId, a.id]));
    expect(partAnglesOf(db, s.courseId)).toEqual(s.parts.map((p) => ({
      partId: p.partId, angleId: ofType.get(s.typeIds[QUESTIONS.find((q) => `${q.paper}:${q.ref}` === p.question)!.type]!),
    })));
  });

  it("assigns a generated question and each of its parts to the type's one angle", () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const [angle] = anglesOf(db, s.courseId);
    const topicId = mapOf(db, s.courseId).topics[0]!.id;
    const id = addQuestion(db, {
      courseId: s.courseId, topicId, typeId: angle!.typeId, figureId: null, difficulty: "exam", block: block("x"), secondsToProduce: 1, createdAt: new Date(),
    });
    expect(questionById(db, id)!.angleId).toBe(angle!.id);
    expect(partAnglesOfQuestion(db, id)).toEqual({ a: angle!.id, b: angle!.id });
    expect(angleUses(db, s.courseId)).toEqual(new Map([[angle!.id, 1]]));
  });
});

describe("upgrading a database made before angles", () => {
  it("keeps every row and gives each type, question and part its whole-type angle", () => {
    const dir = tmpDir();
    const real = fileURLToPath(new URL("../src/db/migrations/", import.meta.url));
    const before = join(dir, "migrations");
    mkdirSync(before);
    for (const f of readdirSync(real).filter((f) => Number(f.slice(0, 3)) <= 6)) copyFileSync(join(real, f), join(before, f));
    const path = join(dir, "old.db");
    const old = openDb(path, before);
    const part = (label: string) => ({ label, prompt: "p", kind: "value", answer: 1 });
    old.exec(`INSERT INTO course (id, name, created_at) VALUES (1, 'c', 't'), (2, 'd', 't');
      INSERT INTO topic (id, course_id, name, toolkit_json, usual_mistakes_json) VALUES (1, 1, 'T', '[]', '[]'), (2, 2, 'U', '[]', '[]');
      INSERT INTO question_type (id, topic_id, name) VALUES (1, 1, 'one'), (2, 1, 'two'), (3, 2, 'three');
      INSERT INTO paper (id, course_id, stem, kind, sha256, pdf_path) VALUES (1, 1, 's', 'blank', 'h', 'p.pdf');
      INSERT INTO source_question (id, paper_id, position, ref, first_number, setup, type_id) VALUES (1, 1, 0, '1', 1, 'x', 2), (2, 1, 1, '2', 2, 'y', NULL);
      INSERT INTO source_part (id, question_id, position, label, prompt, kind, choices_json, official_answer) VALUES (1, 1, 0, 'a', 'p', 'value', '[]', '7'), (2, 2, 0, 'a', 'p', 'value', '[]', NULL);
      INSERT INTO topic_level (course_id, topic_id, level, streak_json) VALUES (1, 1, 4, '[]');
      INSERT INTO course_focus (course_id, topic_id) VALUES (1, 1);
      INSERT INTO step_done (course_id, scope, step, signature) VALUES (1, 'course', 'map', 'sig');
      INSERT INTO spend (at, course_id, step, tokens_in, tokens_out, dollars) VALUES ('2026-12-01T00:00:00.000Z', 1, 'map', 1, 1, 0.5);
      INSERT INTO prepared_set (id, course_id, stage, items_json, asked, reserve, created_at) VALUES
        (1, 1, 'checking', '[{"key":"q1","typeId":2,"block":{"setup":"s"},"order":[[1,0]]},{"key":"q2","typeId":1,"block":null}]', 3, 0.2, 't')`);
    const insert = old.prepare(`INSERT INTO question (id, course_id, topic_id, type_id, difficulty, block_json, status, created_at, seconds_to_produce, answers_json, result_json, hints_json)
      VALUES (?, 1, 1, ?, 'exam', ?, ?, 't1', 4, ?, ?, '{"a":2}')`);
    insert.run(1, 1, JSON.stringify({ setup: "s", parts: [part("a"), part("b")] }), "committed", "[1]", '{"evidence":"miss"}');
    insert.run(2, 2, JSON.stringify({ setup: "r", parts: [part("(i)")] }), "ready", null, null);
    old.exec(`INSERT INTO retest (course_id, type_id, question_id) VALUES (1, 1, 1);
      INSERT INTO chat_exchange (question_id, asked, reply, at, before_commit) VALUES (1, 'why?', 'because', 't', 1)`);
    const tables = (old.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
    const rows = (db: Db) => Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]));
    const kept = rows(old);
    old.close();

    const db = openDb(path);
    expect(db.pragma("user_version", { simple: true })).toBe(10);
    for (const t of tables.filter((t) => t !== "prepared_set")) expect(rows(db)[t], t).toMatchObject(kept[t] as object[]);
    for (const t of tables) expect(rows(db)[t], t).toHaveLength(kept[t]!.length);
    const angles = anglesOf(db, 1);
    expect(angles.map((a) => [a.typeId, a.name, a.mapped])).toEqual([[1, "one", false], [2, "two", false]]);
    expect(anglesOf(db, 2).map((a) => a.name)).toEqual(["three"]);
    expect([1, 2].map((id) => questionById(db, id)!.angleId)).toEqual(angles.map((a) => a.id));
    expect(partAnglesOfQuestion(db, 1)).toEqual({ a: angles[0]!.id, b: angles[0]!.id });
    expect(partAnglesOfQuestion(db, 2)).toEqual({ "(i)": angles[1]!.id });
    expect(partAnglesOf(db, 1)).toEqual([{ partId: 1, angleId: angles[1]!.id }]);
    expect([levelsOf(db, 1)[0]!.level, focusOf(db, 1), retestsOf(db, 1).length, chatOf(db, 1).length, latestSet(db, 1)!.stage]).toEqual([4, [1], 1, 1, "checking"]);
    // A set already out is tied to the angles its question types have now, and is otherwise as it was.
    expect(latestSet(db, 1)!.items).toEqual([
      { key: "q1", typeId: 2, block: { setup: "s" }, order: [[1, 0]], angleId: angles[1]!.id }, { key: "q2", typeId: 1, block: null, angleId: angles[0]!.id },
    ]);
    db.close();

    const again = openDb(path);
    expect(anglesOf(again, 1)).toEqual(angles);
    again.close();
  });
});

describe("storeAngles", () => {
  const one = (typeId: number, partIds: number[], requires: string[] = []): TypeAngles => ({
    typeId, angles: [{ ref: "n", name: "N", description: "D.", mistakes: ["m"], requires }], parts: partIds.map((partId) => ({ partId, ref: "n" })),
  });

  it("refuses a prerequisite, a type or a part from another course, and stores nothing", () => {
    const db = openDb(":memory:");
    const a = seedAngleFixture(db);
    const b = seedAngleFixture(db, "Other");
    const type = a.typeIds[TYPES[0]!]!;
    const other = anglesOf(db, b.courseId)[0]!;
    const before = dump(db);
    expect(() => storeAngles(db, a.courseId, [one(type, [], [`angle:${other.id}`])])).toThrow(/prerequisite/);
    expect(() => storeAngles(db, a.courseId, [one(other.typeId, [])])).toThrow(/course/);
    expect(() => storeAngles(db, a.courseId, [one(type, [b.parts[0]!.partId])])).toThrow(/part/);
    expect(dump(db)).toEqual(before);
  });
});

describe("addQuestion with an angle", () => {
  it("refuses an angle of another question type", () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const [first, second] = anglesOf(db, s.courseId);
    const topicId = mapOf(db, s.courseId).topics[0]!.id;
    expect(() => addQuestion(db, {
      courseId: s.courseId, topicId, typeId: first!.typeId, angleId: second!.id, figureId: null, difficulty: "exam", block: block("x"), secondsToProduce: 1, createdAt: new Date(),
    })).toThrow(/angle/);
    expect(db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 0 });
  });
});

describe("findCycle", () => {
  it("finds a cycle that runs through several angles, and none in a graph that only joins again", () => {
    expect(findCycle(new Map([["a", ["b", "c"]], ["b", ["d"]], ["c", ["d"]], ["d", []]]))).toBeNull();
    expect(findCycle(new Map([["x", ["a"]], ["a", ["b"]], ["b", ["c"]], ["c", ["a"]]]))).toEqual(["a", "b", "c", "a"]);
    expect(findCycle(new Map([["a", ["a"]]]))).toEqual(["a", "a"]);
  });
});

describe("buildAngles on a fresh course", () => {
  it("asks once per question type and stores the fixture's angles, links and part assignments", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const m = model();
    const report = await buildAngles(db, s.courseId, m.ask);
    expect(m.types()).toEqual(TYPES);
    expect(m.requests.every((r) => r.step === "angles" && r.courseId === s.courseId)).toBe(true);
    expect(report).toMatchObject({ courseId: s.courseId, types: 6, asked: TYPES, withoutReferences: [], angles: 12, links: 9, parts: PART_ANGLES.length });
    const stored = storedMap(db, s.courseId);
    expect(stored.angles).toEqual(ANGLES.map((a) => ({
      type: a.type, name: a.name, description: a.description, mistakes: a.mistakes, requires: a.requires.map(nameOfKey).sort(),
    })));
    // Every reference part is assigned exactly once, to the angle written by hand.
    expect(stored.parts).toEqual(s.parts.map((p) => [p.partId, nameOfKey(p.angle)]));
    expect(findCycle(new Map(anglesOf(db, s.courseId).map((a) => [String(a.id), a.requires.map(String)])))).toBeNull();
  });

  it("shows the type's own questions with their answers, and every other type's parts, without answers, as possible prerequisites", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const m = model();
    await buildAngles(db, s.courseId, m.ask);
    m.requests.forEach((request, i) => {
      const input = inputOf(request);
      expect(input.questions.map((q) => q.setup).sort()).toEqual(QUESTIONS.filter((q) => q.type === TYPES[i]).map((q) => q.setup).sort());
      expect(input.other_types.map((t) => t.question_type)).toEqual(TYPES.filter((t) => t !== TYPES[i]));
      const others = input.other_types.flatMap((t) => t.questions.flatMap((q) => q.parts));
      expect(others.map((p) => p.id).sort()).toEqual(
        s.parts.filter((p) => ANGLES.find((a) => a.key === p.angle)!.type !== TYPES[i]).map((p) => `x${p.partId}`).sort());
      for (const p of others) expect(p).not.toHaveProperty("answer");
      for (const p of input.questions.flatMap((q) => q.parts)) expect(p.answer).toBeTruthy();
    });
  });

  it("makes no request the second time, after reopening too, and changes nothing", async () => {
    const path = join(tmpDir(), "a.db");
    const db = openDb(path);
    const s = seedAngleFixture(db);
    await buildAngles(db, s.courseId, model().ask);
    const before = dump(db);
    db.close();
    const again = openDb(path);
    const m = model();
    expect(await buildAngles(again, s.courseId, m.ask)).toMatchObject({ asked: [], angles: 12, links: 9, parts: PART_ANGLES.length });
    expect(m.requests).toEqual([]);
    expect(dump(again)).toEqual(before);
    again.close();
  });

  it("leaves another course in the same database as it was", async () => {
    const db = openDb(":memory:");
    const a = seedAngleFixture(db);
    const b = seedAngleFixture(db, "Other");
    const before = [anglesOf(db, b.courseId), partAnglesOf(db, b.courseId)];
    await buildAngles(db, a.courseId, model().ask);
    expect([anglesOf(db, b.courseId), partAnglesOf(db, b.courseId)]).toEqual(before);
    await buildAngles(db, b.courseId, model().ask);
    const ids = [a, b].map((c) => new Set(anglesOf(db, c.courseId).map((x) => x.id)));
    for (const [i, c] of [a, b].entries()) for (const x of anglesOf(db, c.courseId)) for (const r of x.requires) expect(ids[i]!.has(r)).toBe(true);
    expect([...ids[0]!].filter((id) => ids[1]!.has(id))).toEqual([]);
  });

  it("refuses a course with no reference questions, before any request", async () => {
    const db = openDb(":memory:");
    const m = model();
    await expect(buildAngles(db, createCourse(db, "empty").id, m.ask)).rejects.toThrow(/no question type with reference questions/);
    expect(m.requests).toEqual([]);
  });

  it("keeps a type without reference questions as one angle beside the mapped ones", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const last = TYPES[5]!;
    db.prepare("UPDATE source_question SET type_id = NULL WHERE type_id = ?").run(s.typeIds[last]);
    const m = model();
    expect(await buildAngles(db, s.courseId, m.ask)).toMatchObject({ withoutReferences: [last], angles: 10 });
    expect(m.types()).toEqual(TYPES.slice(0, 5));
    expect(anglesOf(db, s.courseId).filter((a) => a.typeId === s.typeIds[last])).toMatchObject([{ name: last, mapped: false }]);
  });
});

/** The fixture's topics, and the types in each, the other way round: every type now comes before those it builds on. */
function reversed(db: Db): SeededAngleFixture {
  const s = seedAngleFixture(db);
  const { topics } = mapOf(db, s.courseId);
  replaceMap(db, s.courseId, { topics: [...topics].reverse().map((t) => ({ ...t, types: [...t.types].reverse() })) });
  const types = mapOf(db, s.courseId).topics.flatMap((t) => t.types);
  return { ...s, typeIds: Object.fromEntries(types.map((t) => [t.name, t.id])) };
}
const byName = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));

describe("types in an order other than teaching order", () => {
  it("one request per type still stores every link, and a second run makes none", async () => {
    const db = openDb(":memory:");
    const s = reversed(db);
    const m = model();
    expect(await buildAngles(db, s.courseId, m.ask)).toMatchObject({ asked: [...TYPES].reverse(), angles: 12, links: 9, parts: PART_ANGLES.length });
    expect(m.requests).toHaveLength(6);
    const stored = storedMap(db, s.courseId);
    expect(byName(stored.angles)).toEqual(byName(ANGLES.map((a) => ({
      type: a.type, name: a.name, description: a.description, mistakes: a.mistakes, requires: a.requires.map(nameOfKey).sort(),
    }))));
    expect(stored.parts).toEqual(s.parts.map((p) => [p.partId, nameOfKey(p.angle)]));

    const before = dump(db);
    const again = model();
    expect(await buildAngles(db, s.courseId, again.ask)).toMatchObject({ asked: [], links: 9 });
    expect(again.requests).toEqual([]);
    expect(dump(db)).toEqual(before);
  });

  it("two parts on the same angle make one link", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const both = s.parts.filter((p) => p.angle === "successive-changes").map((p) => `x${p.partId}`);
    expect(both.length).toBeGreaterThan(1);
    const m = model((r, type) => {
      if (type === TYPES[1]) r.angles[0].requires = both;
      return r;
    });
    expect(await buildAngles(db, s.courseId, m.ask)).toMatchObject({ links: 9 });
  });

  it("a cycle through two types is found over the whole graph, naming its angles, and nothing is stored", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const before = dump(db);
    // The first type requires a part of the second, before anything is known of the second, which requires the first.
    const later = s.parts.find((p) => p.angle === "growth-periods")!;
    const m = model((r, type) => {
      if (type === TYPES[0]) r.angles[0].requires = [`x${later.partId}`];
      return r;
    });
    const failure = await buildAngles(db, s.courseId, m.ask).then(() => null, (e: unknown) => e as Error);
    expect(failure).toBeInstanceOf(AngleMapRejected);
    expect(failure!.message).toMatch(/cycle/);
    for (const key of ["successive-changes", "growth-periods"]) expect(failure!.message).toContain(nameOfKey(key));
    // Found as soon as both replies are in, before the next is paid for.
    expect(m.requests).toHaveLength(2);
    expect(dump(db)).toEqual(before);
  });

  it("a cycle between a new reply and a type that was not asked again is found too", async () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    await buildAngles(db, s.courseId, model().ask);
    setPartAnswers(db, s.parts[0]!.partId, { officialAnswer: "61.20 crowns" });
    const before = dump(db);
    const later = s.parts.find((p) => p.angle === "growth-periods")!;
    const m = model((r) => ((r.angles[0].requires = [`x${later.partId}`]), r));
    await expect(buildAngles(db, s.courseId, m.ask)).rejects.toThrow(/cycle/);
    expect(m.types()).toEqual([TYPES[0]]);
    expect(dump(db)).toEqual(before);
  });

  it("tells a later request which parts already need the type's own, so that it can avoid a circle", async () => {
    const db = openDb(":memory:");
    const s = reversed(db);
    const m = model();
    await buildAngles(db, s.courseId, m.ask);
    // Compound growth was asked first and needs a part of the percentage type, which is asked after it.
    const input = inputOf(m.requests.find((r) => inputOf(r).question_type === TYPES[0])!);
    const parts = input.other_types.find((t) => t.question_type === TYPES[1])!.questions.flatMap((q) => q.parts);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(p.needs?.length).toBeGreaterThan(0);
    expect(input.other_types.find((t) => t.question_type === TYPES[2])!.questions.flatMap((q) => q.parts).every((p) => p.needs === undefined)).toBe(true);
  });
});

describe("a reply that cannot be used", () => {
  const second = TYPES[1]!;
  /** Each bad reply is the second type's, so a good reply is already in hand when it comes. */
  const cases: Array<[name: string, change: (r: any) => unknown, message: RegExp]> = [
    ["not an object", () => "text", /not an object/],
    ["null", () => null, /not an object/],
    ["no angles", (r) => ({ ...r, angles: [] }), /no angles/],
    ["angles missing", (r) => ({ parts: r.parts }), /no angles/],
    ["parts missing", (r) => ({ angles: r.angles }), /no list of parts/],
    ["an angle that is not an object", (r) => ({ ...r, angles: [null, ...r.angles] }), /angle 1 is not an object/],
    ["an empty name", (r) => ((r.angles[0].name = " "), r), /angle 1 has no name/],
    ["an empty description", (r) => ((r.angles[0].description = ""), r), /has no description/],
    ["no mistakes", (r) => ((r.angles[0].mistakes = []), r), /names no mistakes/],
    ["a mistake that is not text", (r) => ((r.angles[0].mistakes = [3]), r), /names no mistakes/],
    ["prerequisites that are not a list", (r) => ((r.angles[0].requires = "x1"), r), /requires must be a list/],
    ["the same key twice", (r) => ((r.angles[1].key = r.angles[0].key), r), /key ".*" is used twice/],
    ["the id of another type's part as a key", (r) => ((r.angles[0].key = "x1"), r), /key "x1" is used twice/],
    ["the same name twice", (r) => ((r.angles[1].name = r.angles[0].name.toUpperCase()), r), /name ".*" is used twice/],
    ["an unknown prerequisite", (r) => ((r.angles[0].requires = ["nowhere"]), r), /requires unknown angle "nowhere"/],
    ["a repeated prerequisite", (r) => ((r.angles[0].requires = ["x1", "x1"]), r), /requires "x1" twice/],
    ["an angle that requires itself", (r) => ((r.angles[0].requires = [r.angles[0].key]), r), /cycle/],
    ["a cycle", (r) => ((r.angles[0].requires = [r.angles[1].key]), (r.angles[1].requires = [r.angles[0].key]), r), /cycle: .* → .* → /],
    ["a part left out", (r) => (r.parts.pop(), r), /part ".*" has no angle/],
    ["a part given twice", (r) => (r.parts.push(r.parts[0]), r), /part ".*" is assigned twice/],
    ["an unknown part", (r) => (r.parts.push({ id: "p99", angle: r.angles[0].key }), r), /unknown part "p99"/],
    ["a part on an unknown angle", (r) => ((r.parts[0].angle = "nowhere"), r), /unknown angle "nowhere"/],
    ["a part on another type's angle", (r) => ((r.parts[0].angle = "x1"), r), /angle "x1"/],
    ["an angle no part tests", (r) => (r.angles.push({ key: "spare", name: "Spare", description: "S.", mistakes: ["m"], requires: [] }), r), /"Spare" is tested by no part/],
  ];
  it.each(cases)("%s: is rejected with a clear message and nothing is stored", async (_name, change, message) => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    const before = dump(db);
    const m = model((r, type) => (type === second ? change(r) : r));
    const failure = await buildAngles(db, s.courseId, m.ask).then(() => null, (e: unknown) => e as Error);
    expect(failure).toBeInstanceOf(AngleMapRejected);
    expect(failure!.message).toMatch(message);
    expect(failure!.message).toContain(second);
    expect(m.requests).toHaveLength(2);
    expect(dump(db)).toEqual(before);
  });

  const seeded = () => {
    const db = openDb(":memory:");
    return { db, s: seedAngleFixture(db) };
  };
  const sender = (reply: (n: number, text: string) => { text: string; stopReason?: string }): { send: Send; sent: () => number } => {
    let n = 0;
    return {
      sent: () => n,
      send: async (body) => ({ stopReason: "end_turn", ...reply(++n, body.messages[0]!.content[0]!.text as string), tokensIn: 1000, tokensOut: 1000 }),
    };
  };
  const good = (text: string) => ({ text: JSON.stringify(fixtureReply({ content: [{ type: "text", text }] })) });

  it.each([
    ["is not JSON", () => ({ text: "sorry" }), /not JSON/],
    ["was cut short", () => ({ text: "{", stopReason: "max_tokens" }), /max_tokens/],
    ["has the wrong shape", () => ({ text: "{}" }), /no angles/],
  ])("the money spent stays recorded when a reply %s, and a later run starts again", async (_name, bad, message) => {
    const { db, s } = seeded();
    const before = dump(db);
    const broken = sender((n, text) => (n === 3 ? bad() : good(text)));
    await expect(buildAngles(db, s.courseId, makeAsk(db, broken.send))).rejects.toThrow(message);
    expect(dump(db)).toEqual(before);
    expect(db.prepare("SELECT step, count(*) AS n FROM spend GROUP BY step").all()).toEqual([{ step: "angles", n: 3 }]);
    expect(spentThisMonth(db, new Date())).toBeCloseTo(3 * 0.024, 9);

    const works = sender((_n, text) => good(text));
    expect(await buildAngles(db, s.courseId, makeAsk(db, works.send))).toMatchObject({ requests: 6, angles: 12 });
    expect(works.sent()).toBe(6);
    expect(spentThisMonth(db, new Date())).toBeCloseTo(9 * 0.024, 9);
  });

  it("stops at the spend limit without sending or storing anything", async () => {
    const { db, s } = seeded();
    setSetting(db, "spend_ceiling", "1");
    const before = dump(db);
    const never = sender((_n, text) => good(text));
    await expect(buildAngles(db, s.courseId, makeAsk(db, never.send))).rejects.toBeInstanceOf(OverCeiling);
    expect(never.sent()).toBe(0);
    expect(dump(db)).toEqual(before);
  });

  it("sends nothing when the limit has room for some of the requests but not all", async () => {
    const { db, s } = seeded();
    setSetting(db, "spend_ceiling", "1.5");
    const send = sender((_n, text) => good(text));
    await expect(buildAngles(db, s.courseId, makeAsk(db, send.send))).rejects.toThrow(/6 angles requests could cost \$0\.90; ceiling \$1\.50/);
    expect(send.sent()).toBe(0);
    setSetting(db, "spend_ceiling", "1.9");
    expect(await buildAngles(db, s.courseId, makeAsk(db, send.send))).toMatchObject({ angles: 12 });
    // With nothing to ask, a spent limit does not matter.
    setSetting(db, "spend_ceiling", "1");
    expect(await buildAngles(db, s.courseId, makeAsk(db, send.send))).toMatchObject({ asked: [] });
  });

  it("counts the types that may have to be asked again because of a change", async () => {
    const { db, s } = seeded();
    await buildAngles(db, s.courseId, model().ask);
    setPartAnswers(db, s.parts[0]!.partId, { officialAnswer: "61.20 crowns" });
    // The percentage type changed, and compound growth builds on it: two requests at $0.15.
    setSetting(db, "spend_ceiling", "1.2");
    const m = model();
    await expect(buildAngles(db, s.courseId, m.ask)).rejects.toThrow(/2 angles requests could cost \$0\.30/);
    expect(m.requests).toEqual([]);
    setSetting(db, "spend_ceiling", "1.3");
    expect(await buildAngles(db, s.courseId, m.ask)).toMatchObject({ asked: [TYPES[0]] });
  });

  it("each request is still held to the limit on its own, when replies cost more than was set aside", async () => {
    const { db, s } = seeded();
    setSetting(db, "spend_ceiling", "1.9");
    let n = 0;
    const dear: Send = async (body) => {
      n++;
      return { stopReason: "end_turn", ...good(body.messages[0]!.content[0]!.text as string), tokensIn: 0, tokensOut: 20_000 };
    };
    await expect(buildAngles(db, s.courseId, makeAsk(db, dear))).rejects.toBeInstanceOf(OverCeiling);
    expect(n).toBe(2);
    expect(anglesOf(db, s.courseId).some((a) => a.mapped)).toBe(false);
  });

  it("stores nothing when the course changed while the requests were out", async () => {
    const { db, s } = seeded();
    const m = model((r, type) => {
      if (type === TYPES[5]) setPartAnswers(db, s.parts[0]!.partId, { officialAnswer: "changed" });
      return r;
    });
    await expect(buildAngles(db, s.courseId, m.ask)).rejects.toThrow(/changed while/);
    expect(anglesOf(db, s.courseId).some((a) => a.mapped)).toBe(false);
  });
});

describe("rebuilding after the input changed", () => {
  async function built() {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    // A question written before the map existed.
    const topicId = mapOf(db, s.courseId).topics[0]!.id;
    const typeId = s.typeIds[TYPES[0]!]!;
    const add = (angleId?: number) => addQuestion(db, {
      courseId: s.courseId, topicId, typeId, figureId: null, difficulty: "exam", block: block("x"), secondsToProduce: 1, createdAt: new Date(), ...(angleId ? { angleId } : {}),
    });
    const early = add();
    const whole = questionById(db, early)!.angleId;
    await buildAngles(db, s.courseId, model().ask);
    const angle = (key: string) => anglesOf(db, s.courseId).find((a) => a.name === nameOfKey(key))!;
    return { db, s, add, early, whole, angle, touch: (answer: string) => setPartAnswers(db, s.parts[0]!.partId, { officialAnswer: answer }) };
  }

  it("leaves a question written before the map on its whole-type angle", async () => {
    const w = await built();
    expect(questionById(w.db, w.early)!.angleId).toBe(w.whole);
    expect(partAnglesOfQuestion(w.db, w.early)).toEqual({ a: w.whole, b: w.whole });
    expect(anglesOf(w.db, w.s.courseId).map((a) => a.id)).not.toContain(w.whole);
  });

  it("asks only for the type that changed, shows it its present angles, and keeps the ids of the ones it repeats", async () => {
    const w = await built();
    const before = anglesOf(w.db, w.s.courseId);
    w.touch("61.20 crowns");
    const m = model();
    expect(await buildAngles(w.db, w.s.courseId, m.ask)).toMatchObject({ asked: [TYPES[0]] });
    expect(inputOf(m.requests[0]!).present_angles.map((a) => a.name)).toEqual(ANGLES.filter((a) => a.type === TYPES[0]).map((a) => a.name));
    expect(anglesOf(w.db, w.s.courseId)).toEqual(before);
    expect((await buildAngles(w.db, w.s.courseId, model().ask)).asked).toEqual([]);
  });

  it("does not move questions to a new angle: one that is dropped keeps its own, off the map, and types that required it are asked again", async () => {
    const w = await built();
    const gone = w.angle("successive-changes").id;
    const kept = w.angle("reverse-percentage").id;
    const onGone = w.add(gone);
    w.touch("61.20 crowns");
    // The same name with another meaning is another angle.
    const m = model((r, type) => {
      if (type === TYPES[0]) r.angles[0].description = "Something else entirely.";
      return r;
    });
    const report = await buildAngles(w.db, w.s.courseId, m.ask);
    // Compound growth required the dropped angle; nothing else did.
    expect(report.asked).toEqual([TYPES[0], TYPES[1]]);
    const after = anglesOf(w.db, w.s.courseId);
    expect(after.map((a) => a.id)).not.toContain(gone);
    expect(after.map((a) => a.id)).toContain(kept);
    const fresh = after.find((a) => a.description === "Something else entirely.")!;
    expect(after.find((a) => a.id === kept)!.requires).toEqual([fresh.id]);
    expect(w.angle("growth-periods").requires).toEqual([fresh.id]);
    expect(questionById(w.db, onGone)!.angleId).toBe(gone);
    expect(partAnglesOfQuestion(w.db, onGone)).toEqual({ a: gone, b: gone });
    expect(angleUses(w.db, w.s.courseId).get(fresh.id)).toBeUndefined();
    // Asked for again in the same words, the old angle comes back with its question.
    w.touch("61.2 crowns");
    await buildAngles(w.db, w.s.courseId, model().ask);
    expect(w.angle("successive-changes").id).toBe(gone);
  });

  it("a rejected rebuild leaves the stored map as it was", async () => {
    const w = await built();
    w.touch("61.20 crowns");
    const before = dump(w.db);
    await expect(buildAngles(w.db, w.s.courseId, model(() => ({})).ask)).rejects.toBeInstanceOf(AngleMapRejected);
    expect(dump(w.db)).toEqual(before);
  });

  it("asks again when a paper read again has lost its assignments, though its text is the same", async () => {
    const w = await built();
    const paper = papersOf(w.db, w.s.courseId)[0]!;
    const old = questionsOf(w.db, paper.id);
    replaceQuestions(w.db, paper.id, old.map((q) => ({ ...q, figures: [], parts: q.parts.map((p) => ({ ...p, figures: [] })) })));
    questionsOf(w.db, paper.id).forEach((q, i) => {
      w.db.prepare("UPDATE source_question SET type_id = ? WHERE id = ?").run(old[i]!.typeId, q.id);
      q.parts.forEach((p, j) => {
        const { officialAnswer, officialSteps, mistakes } = old[i]!.parts[j]!;
        setPartAnswers(w.db, p.id, { officialAnswer, officialSteps, mistakes });
      });
    });
    const before = anglesOf(w.db, w.s.courseId);
    expect((await buildAngles(w.db, w.s.courseId, model().ask)).asked).toEqual(TYPES);
    expect(anglesOf(w.db, w.s.courseId)).toEqual(before);
    expect(partAnglesOf(w.db, w.s.courseId)).toHaveLength(PART_ANGLES.length);
  });

  it("reports the angles a rebuild takes off the map, with the questions that stay on them", async () => {
    const w = await built();
    const gone = w.angle("successive-changes").id;
    w.add(gone);
    w.add(gone);
    w.touch("61.20 crowns");
    const lines: string[] = [];
    const m = model((r, type) => {
      if (type === TYPES[0]) for (const a of r.angles) a.description = "Reworded.";
      return r;
    });
    const report = await buildAngles(w.db, w.s.courseId, m.ask, (line) => lines.push(line));
    expect(report.retired).toEqual([
      { type: TYPES[0], name: nameOfKey("successive-changes"), questions: 2 }, { type: TYPES[0], name: nameOfKey("reverse-percentage"), questions: 0 },
    ]);
    expect(lines.filter((l) => /no longer on the map/.test(l))).toHaveLength(2);
    expect(lines.join("\n")).toContain(`"${nameOfKey("successive-changes")}" is no longer on the map; 2 questions`);
    expect((await buildAngles(w.db, w.s.courseId, model().ask)).retired).toEqual([]);
  });

  it.each([["excluded", "UPDATE paper SET excluded = 1 WHERE id = ?"], ["not readable", "UPDATE paper SET error = 'x' WHERE id = ?"]])(
    "a paper that is %s has no assignments, before a rebuild or after", async (_name, sql) => {
      const w = await built();
      const paper = papersOf(w.db, w.s.courseId)[0]!;
      const left = PART_ANGLES.length - questionsOf(w.db, paper.id).flatMap((q) => q.parts).length;
      w.db.prepare(sql).run(paper.id);
      expect(partAnglesOf(w.db, w.s.courseId)).toHaveLength(left);
      const m = model((r) => {
        // An angle only the lost paper tested goes.
        const used = new Set(r.parts.map((p: any) => p.angle));
        r.angles = r.angles.filter((a: any) => used.has(a.key));
        for (const a of r.angles) a.requires = a.requires.filter((k: string) => used.has(k) || /^x\d/.test(k));
        return r;
      });
      expect((await buildAngles(w.db, w.s.courseId, m.ask)).parts).toBe(left);
      const onMap = new Set(anglesOf(w.db, w.s.courseId).map((a) => a.id));
      const listed = partAnglesOf(w.db, w.s.courseId);
      expect(listed).toHaveLength(left);
      expect(listed.every((p) => onMap.has(p.angleId))).toBe(true);
      // Counted again without a rebuild, the paper's parts have no angle yet: they are not put on one that is off the map.
      w.db.prepare("UPDATE paper SET excluded = 0, error = NULL").run();
      expect(partAnglesOf(w.db, w.s.courseId)).toEqual(listed);
    });

  it("a new topic map starts again with whole-type angles", () => {
    const db = openDb(":memory:");
    const s = seedAngleFixture(db);
    replaceMap(db, s.courseId, { topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "only", questionKeys: [] }] }] });
    expect(anglesOf(db, s.courseId)).toMatchObject([{ name: "only", mapped: false }]);
    expect(courseByName(db, "Larkmoor practical maths")).not.toBeNull();
  });
});
