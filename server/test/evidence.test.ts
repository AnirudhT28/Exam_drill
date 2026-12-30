import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addQuestion, anglesOf, levelsOf, mapOf, markServed, questionById, setPartAnswers, setTypeExcluded, storeAngles,
} from "../src/db/records.js";
import type { Block, Part } from "../src/drill/block.js";
import { angleRecords, evidenceOfCourse, topicMastery } from "../src/drill/evidence.js";
import type { Answer } from "../src/drill/grade.js";
import type { Feedback } from "../src/drill/session.js";
import { makeSession } from "../src/drill/session.js";
import { makeApp } from "../src/http/app.js";
import { buildAngles } from "../src/ingest/angles.js";
import type { Ask } from "../src/llm/ask.js";
import { ANGLES, seedAngleFixture, TOPICS } from "./angleFixture.js";
import { fixtureReply } from "./angleModel.js";
import { tmpDir } from "./fixtures.js";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const common = { steps: ["SECRET-STEP"], decidingStep: "SECRET-STEP", hints: ["one", "two", "three", "four"] };
const value = (label: string): Part => ({ ...common, kind: "value", label, prompt: "p", answer: 5, unit: "", tolerance: 0.02 });
const written: Part = { ...common, kind: "self_marked", label: "w", prompt: "Explain.", answer: "SECRET-ANSWER" };
const expression: Part = { ...common, kind: "expression", label: "e", prompt: "Give it.", answer: "x" };
const RIGHT = { a: "5", b: "5" };

/**
 * A course with hand-made blocks and a clock the test sets. No block is ever produced: every request but a chat fails, and
 * a chat waits while `held`.
 */
async function world(mapped = true, db: Db = openDb(":memory:")) {
  const seeded = seedAngleFixture(db);
  if (mapped) await buildAngles(db, seeded.courseId, async (r) => fixtureReply(r));
  const time = { hours: 0 };
  const now = () => new Date(START + time.hours * HOUR);
  const chat: { held: Promise<void> | null } = { held: null };
  const ask: Ask = async (request) => {
    if (request.step !== "chat") throw new Error("no model here");
    await chat.held;
    return { reply: "Think about it." };
  };
  const { courseId } = seeded;
  const session = makeSession(db, ask, now);
  const typeId = seeded.typeIds[TOPICS[0]!.types[0]!]!;
  const topicId = mapOf(db, courseId).topics[0]!.id;
  const angle = anglesOf(db, courseId).find((a) => a.typeId === typeId)!;
  const serve = (parts: Part[] = [value("a")], angleId = angle.id) => {
    const block: Block = { setup: "SETUP", parts };
    const id = addQuestion(db, { courseId, topicId, typeId, angleId, figureId: null, difficulty: "exam", block, secondsToProduce: 1, createdAt: now() });
    markServed(db, id, now());
    return id;
  };
  const commit = async (id: number, texts: Record<string, string> = RIGHT) =>
    (await session.commit(courseId, id, Object.entries(texts).map(([label, text]) => ({ label, text })))) as Feedback;
  /** Answers one block at `hours`. */
  const answer = async (hours: number, texts?: Record<string, string>, parts?: Part[], angleId?: number) => {
    time.hours = hours;
    const id = serve(parts, angleId);
    await commit(id, texts);
    return id;
  };
  const record = (angleId = angle.id) => angleRecords(db, courseId, now()).get(angleId)!;
  const app = makeApp(db, ask, { now, log: () => {} });
  const call = async (method: string, path: string, body: unknown = {}) => {
    const res = await app.request(`/api/courses/${courseId}${path}`, { method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const text = await res.text();
    return { text, json: JSON.parse(text) };
  };
  return { ...seeded, db, session, time, now, chat, ask, typeId, topicId, angle, serve, commit, answer, record, call };
}

const summary = (db: Db, courseId: number) => evidenceOfCourse(db, courseId).map((e) => [e.questionId, e.label, e.right, e.helped]);

describe("the evidence of a committed block", () => {
  it("is one attempt per part, with its time, block, angle, purpose and result, and a repeated commit or a look back adds none", async () => {
    const w = await world();
    const id = await w.answer(3, { a: "5", b: "9" }, [value("a"), value("b")]);
    const one = { questionId: id, angleId: w.angle.id, at: w.now(), purpose: "first", helped: false };
    const want = [{ ...one, position: 0, label: "a", right: true }, { ...one, position: 1, label: "b", right: false }];
    expect(evidenceOfCourse(w.db, w.courseId)).toEqual(want);
    w.time.hours = 90;
    await w.commit(id, RIGHT);
    expect(w.session.open(w.courseId, id)).toMatchObject({ state: "done" });
    await w.commit(id, RIGHT);
    expect(evidenceOfCourse(w.db, w.courseId)).toEqual(want);
  });

  it("is not there before the commit, and a skipped block opened again counts once, with the help taken before the skip", async () => {
    const w = await world();
    const id = w.serve();
    for (let i = 0; i < 3; i++) w.session.hint(w.courseId, id, "a");
    w.session.skip(w.courseId, id);
    expect(summary(w.db, w.courseId)).toEqual([]);
    w.session.open(w.courseId, id);
    await w.commit(id);
    expect(summary(w.db, w.courseId)).toEqual([[id, "a", true, true]]);
  });

  it("hint rungs 1 and 2 are not help, 3 and 4 are, on the part they were shown on only", async () => {
    const w = await world();
    for (const [rungs, helped] of [[1, false], [2, false], [3, true], [4, true]] as const) {
      const id = w.serve([value("a"), value("b")]);
      for (let i = 0; i < rungs; i++) w.session.hint(w.courseId, id, "b");
      await w.commit(id);
      expect(evidenceOfCourse(w.db, w.courseId).filter((e) => e.questionId === id).map((e) => e.helped), `rung ${rungs}`).toEqual([false, helped]);
    }
  });

  it("a chat reply before the commit is help on every part; a chat after it, or a reply that lands after it, is not", async () => {
    const w = await world();
    const parts = [value("a"), value("b")];
    const helped = (id: number) => evidenceOfCourse(w.db, w.courseId).filter((e) => e.questionId === id).map((e) => e.helped);
    const before = w.serve(parts);
    await w.session.chat(w.courseId, before, "How?");
    await w.commit(before);
    expect(helped(before)).toEqual([true, true]);

    const after = w.serve(parts);
    await w.commit(after);
    await w.session.chat(w.courseId, after, "Why?");
    expect(helped(after)).toEqual([false, false]);

    const late = w.serve(parts);
    let release = () => {};
    w.chat.held = new Promise<void>((go) => (release = go));
    const reply = w.session.chat(w.courseId, late, "How?");
    await w.commit(late);
    release();
    expect(await reply).toMatchObject({ exchanges: [{ beforeCommit: true }, { beforeCommit: true }] });
    expect(helped(late)).toEqual([false, false]);
  });

  it("leaves out a part that could not be graded and keeps the block's others", async () => {
    const w = await world();
    const id = await w.answer(0, { a: "5", e: "x" }, [value("a"), expression]);
    expect(questionById(w.db, id)!.result).toMatchObject({ evidence: "neutral" });
    expect(summary(w.db, w.courseId)).toEqual([[id, "a", true, false]]);
  });

  it("a self-marked part waits for the mark made after the commit, whatever the answers said, and then counts at the time of the commit", async () => {
    const w = await world();
    const send = async (hours: number, selfMark: boolean) => {
      w.time.hours = hours;
      const id = w.serve([written]);
      const answers: Answer[] = [{ label: "w", text: "mine", selfMark }];
      await w.session.commit(w.courseId, id, answers);
      return id;
    };
    const first = await send(0, true);
    const second = await send(1, false);
    const third = await send(2, true);
    expect(summary(w.db, w.courseId)).toEqual([]);
    expect(w.record()).toMatchObject({ state: "unseen", attempts: 0 });

    // Marking late does not spread the attempts over two days.
    w.time.hours = 60;
    for (const id of [third, first, second]) w.session.selfMark(w.courseId, id, "w", true);
    expect(w.record()).toMatchObject({ state: "learning", attempts: 3, successes: 3, recheckDue: true });
    expect(evidenceOfCourse(w.db, w.courseId).map((e) => (e.at.getTime() - START) / HOUR).sort()).toEqual([0, 1, 2]);
  });

  it("a late mark takes its place in time: a miss marked after mastery, on a block before it, resets only what came before", async () => {
    const w = await world();
    await w.answer(0);
    w.time.hours = 1;
    const pending = w.serve([written]);
    await w.session.commit(w.courseId, pending, []);
    await w.answer(2);
    await w.answer(48);
    expect(w.record().state).toBe("mastered");
    w.session.selfMark(w.courseId, pending, "w", false);
    expect(w.record()).toMatchObject({ state: "learning", successes: 2 });
    await w.answer(50);
    expect(w.record().state).toBe("mastered");
  });
});

describe("the record of an angle", () => {
  it("reporting a block takes its evidence away and the rest is counted again", async () => {
    const w = await world();
    const first = await w.answer(0);
    await w.answer(1);
    await w.answer(48);
    expect(w.record().state).toBe("mastered");
    const missed = await w.answer(60, { a: "1" });
    expect(w.record().state).toBe("shaky");
    w.session.report(w.courseId, missed);
    expect(w.record()).toMatchObject({ state: "mastered", attempts: 3 });
    w.session.report(w.courseId, first);
    expect(w.record()).toMatchObject({ state: "learning", attempts: 2, successes: 2, probablyKnown: true });
    expect(evidenceOfCourse(w.db, w.courseId).map((e) => e.questionId)).not.toContain(first);
  });

  it("survives a restart", async () => {
    const path = join(tmpDir(), "drill.db");
    const w = await world(true, openDb(path));
    const helped = w.serve();
    for (let i = 0; i < 4; i++) w.session.hint(w.courseId, helped, "a");
    await w.commit(helped);
    const asked = w.serve();
    await w.session.chat(w.courseId, asked, "How?");
    await w.commit(asked);
    await w.answer(1);
    await w.answer(2);
    await w.answer(49);
    const evidence = evidenceOfCourse(w.db, w.courseId);
    const records = angleRecords(w.db, w.courseId, w.now());
    expect(records.get(w.angle.id)).toMatchObject({ state: "mastered", attempts: 5, successes: 3 });
    w.db.close();
    const again = openDb(path);
    expect(evidenceOfCourse(again, w.courseId)).toEqual(evidence);
    expect(angleRecords(again, w.courseId, w.now())).toEqual(records);
    again.close();
  });

  it("each course has its own, and every angle now on its map is there", async () => {
    const w = await world();
    const other = seedAngleFixture(w.db, "Other");
    await w.answer(0);
    expect([...angleRecords(w.db, w.courseId, w.now()).keys()].sort((a, b) => a - b)).toEqual(anglesOf(w.db, w.courseId).map((a) => a.id));
    expect(evidenceOfCourse(w.db, other.courseId)).toEqual([]);
    expect([...angleRecords(w.db, other.courseId, w.now()).values()].map((r) => r.state)).toEqual(Array(6).fill("unseen"));
  });

  it("in a course with no map is kept on the angle of the whole type; a map made later starts its angles unseen", async () => {
    const w = await world(false);
    for (const hours of [0, 1, 48]) await w.answer(hours);
    expect(w.angle.mapped).toBe(false);
    expect(w.record().state).toBe("mastered");
    expect(topicMastery(w.db, w.courseId, w.now())).toBeNull();
    await buildAngles(w.db, w.courseId, async (r) => fixtureReply(r));
    expect(w.record().state).toBe("mastered");
    for (const a of anglesOf(w.db, w.courseId)) expect(w.record(a.id).state).toBe("unseen");
    expect(topicMastery(w.db, w.courseId, w.now())!.get(w.topicId)).toEqual({ mastered: 0, total: 4 });
  });

  it("stays with an angle the map no longer has, gives its successor nothing, and counts again if the angle comes back", async () => {
    const w = await world();
    for (const hours of [0, 1, 48]) await w.answer(hours);
    expect(topicMastery(w.db, w.courseId, w.now())!.get(w.topicId)).toEqual({ mastered: 1, total: 4 });
    const typeName = TOPICS[0]!.types[0]!;
    const parts = w.parts.filter((p) => ANGLES.find((a) => a.key === p.angle)!.type === typeName);
    const rebuilt = async (description: string | null, answer: string) => {
      setPartAnswers(w.db, parts[0]!.partId, { officialAnswer: answer });
      await buildAngles(w.db, w.courseId, async (r) => {
        const reply = fixtureReply(r);
        for (const a of reply.angles) if (description !== null && a.name === w.angle.name) a.description = description;
        return reply;
      });
    };
    await rebuilt("Reworded.", "one");
    const active = anglesOf(w.db, w.courseId);
    expect(active.map((a) => a.id)).not.toContain(w.angle.id);
    expect(w.record().state).toBe("mastered");
    expect(active.map((a) => w.record(a.id).state)).toEqual(Array(12).fill("unseen"));
    expect(topicMastery(w.db, w.courseId, w.now())!.get(w.topicId)).toEqual({ mastered: 0, total: 4 });
    await rebuilt(null, "two");
    expect(anglesOf(w.db, w.courseId).map((a) => a.id)).toContain(w.angle.id);
    expect(topicMastery(w.db, w.courseId, w.now())!.get(w.topicId)).toEqual({ mastered: 1, total: 4 });
  });

  it("the topic totals leave out an excluded type, and count a type the map has nothing for as one angle", async () => {
    const w = await world(false);
    const [first, second] = TOPICS[0]!.types.map((n) => w.typeIds[n]!);
    const partIds = w.parts.filter((p) => ANGLES.find((a) => a.key === p.angle)!.type === TOPICS[0]!.types[0]).map((p) => p.partId);
    storeAngles(w.db, w.courseId, [{
      typeId: first!, parts: partIds.map((partId) => ({ partId, ref: "n" })),
      angles: ["n", "m"].map((ref) => ({ ref, name: ref, description: "D.", mistakes: [], requires: [] })),
    }]);
    const totals = () => [...topicMastery(w.db, w.courseId, w.now())!.values()].map((m) => m.total);
    expect(totals()).toEqual([3, 2, 2]);
    setTypeExcluded(w.db, second!, true);
    expect(totals()).toEqual([2, 2, 2]);
  });
});

describe("the map and focus responses", () => {
  it("give a mapped course's topics their counts, which move on a commit and on a report and are equal to a direct count", async () => {
    const w = await world();
    const other = anglesOf(w.db, w.courseId).filter((a) => a.typeId === w.typeId)[1]!;
    const mastery = async () => {
      const [map, focus] = [await w.call("GET", "/map"), await w.call("PUT", "/focus", { topicIds: [] })];
      expect(focus.json).toEqual(map.json);
      return map.json.topics.map((t: { mastery: unknown }) => t.mastery);
    };
    const none = { mastered: 0, total: 4 };
    expect(await mastery()).toEqual([none, none, none]);
    for (const hours of [0, 1, 48]) await w.answer(hours);
    for (const hours of [50, 51]) await w.answer(hours, RIGHT, [value("a")], other.id);
    w.time.hours = 98;
    const last = w.serve([value("a")], other.id);
    expect(await mastery()).toEqual([{ mastered: 1, total: 4 }, none, none]);
    await w.commit(last);
    expect(await mastery()).toEqual([{ mastered: 2, total: 4 }, none, none]);
    await w.call("POST", "/report", { questionId: last });
    expect(await mastery()).toEqual([{ mastered: 1, total: 4 }, none, none]);
    // The level is still there, moved by its own rule.
    expect((await w.call("GET", "/map")).json.topics[0]).toEqual({ topicId: w.topicId, name: TOPICS[0]!.name, share: 5 / 14, level: levelsOf(w.db, w.courseId)[0]!.level, mastery: { mastered: 1, total: 4 } });
  });

  it("are exactly as before in a course with no map", async () => {
    const w = await world(false);
    await w.answer(0);
    for (const r of [await w.call("GET", "/map"), await w.call("PUT", "/focus", { topicIds: [] })]) {
      expect(Object.keys(r.json).sort()).toEqual(["ceiling", "focus", "spentThisMonth", "topics"]);
      for (const t of r.json.topics) expect(Object.keys(t).sort()).toEqual(["level", "name", "share", "topicId"]);
    }
  });

  it("while a block is being answered carry only the counts: no angle, state, purpose or key", async () => {
    const w = await world();
    await w.answer(0, { a: "1" });
    const id = w.serve();
    w.session.hint(w.courseId, id, "a");
    const all = [await w.call("GET", "/map"), await w.call("PUT", "/focus", { topicIds: [w.topicId] })].map((r) => r.text).join("\n");
    expect(all).not.toMatch(/angle|state|shaky|learning|unseen|known|purpose|recheck|attempt|SECRET|SETUP/i);
    for (const a of ANGLES) for (const text of [a.name, a.description, ...a.mistakes]) expect(all).not.toContain(text);
    const block = (await w.call("POST", "/open", { questionId: id })).text;
    expect(block).not.toMatch(/angle|purpose|mastery|SECRET/i);
  });

  it("no time sent by the page is used: three commits in one hour that claim to be days apart earn nothing", async () => {
    const w = await world();
    for (const [i, claimed] of ["2026-12-01T09:00:00Z", "2026-12-05T09:00:00Z", "2027-01-05T09:00:00Z"].entries()) {
      w.time.hours = i / 3;
      const questionId = w.serve();
      const times = { at: claimed, now: claimed, time: claimed, committedAt: claimed, committed_at: claimed };
      await w.call("POST", "/commit", { questionId, ...times, answers: [{ label: "a", text: "5", ...times }] });
      expect(questionById(w.db, questionId)!.committedAt).toBe(w.now().toISOString());
    }
    expect(w.record()).toMatchObject({ state: "learning", successes: 3, recheckDue: false });
    expect((await w.call("GET", "/map")).json.topics[0].mastery).toEqual({ mastered: 0, total: 4 });
  });
});

describe("upgrading a database with a drill history", () => {
  it.each([6, 7])("made at version %i: its committed parts are evidence, on the same terms, and nothing is lost", (version) => {
    const dir = tmpDir();
    const real = fileURLToPath(new URL("../src/db/migrations/", import.meta.url));
    const before = join(dir, "migrations");
    mkdirSync(before);
    for (const f of readdirSync(real).filter((f) => Number(f.slice(0, 3)) <= version)) copyFileSync(join(real, f), join(before, f));
    const path = join(dir, "old.db");
    const old = openDb(path, before);
    old.exec(`INSERT INTO course (id, name, created_at) VALUES (1, 'c', 't');
      INSERT INTO topic (id, course_id, name, toolkit_json, usual_mistakes_json) VALUES (1, 1, 'T', '[]', '[]');
      INSERT INTO question_type (id, topic_id, name) VALUES (1, 1, 'one')`);
    if (version >= 7) old.exec("INSERT INTO angle (id, type_id, kind, name, description, mistakes_json) VALUES (5, 1, 'type', 'one', '', '[]')");
    const insert = old.prepare(`INSERT INTO question (id, course_id, topic_id, type_id, difficulty, block_json, status, created_at, committed_at, seconds_to_produce, result_json, hints_json)
      VALUES (?, 1, 1, 1, 'exam', ?, ?, 't', ?, 1, ?, ?)`);
    const add = (id: number, status: string, day: number, parts: Array<{ label: string; kind: string }>, result: object | null, hints = {}) => {
      insert.run(id, JSON.stringify({ setup: "s", parts }), status, `2026-12-0${day}T09:00:00.000Z`, result === null ? null : JSON.stringify(result), JSON.stringify(hints));
      if (version >= 7) {
        old.prepare("UPDATE question SET angle_id = 5 WHERE id = ?").run(id);
        for (const p of parts) old.prepare("INSERT INTO question_part_angle (question_id, label, angle_id) VALUES (?, ?, 5)").run(id, p.label);
      }
    };
    const a = { label: "a", kind: "value" };
    const good = { label: "a", right: true, reason: "within tolerance" };
    add(1, "committed", 1, [a], { evidence: "correct", parts: [good] });
    add(2, "committed", 1, [a], { evidence: "correct", parts: [good], hint: { rung: 3, label: "a" } }, { a: 3 });
    add(3, "committed", 2, [a], { evidence: "correct", parts: [good], chat: true });
    // A self-marked part of a result stored before the mark was kept with it is one the student has not marked.
    add(4, "committed", 2, [a, { label: "b", kind: "self_marked" }], { evidence: "neutral", parts: [good, { label: "b", right: false, reason: "no answer" }] });
    add(5, "reported", 2, [a], { evidence: "miss", parts: [{ ...good, right: false }] });
    add(6, "committed", 2, [a], { evidence: "miss" });
    add(7, "committed", 3, [a], { evidence: "correct", parts: [good] });
    const kept = old.prepare("SELECT * FROM question ORDER BY id").all();
    old.close();

    const db = openDb(path);
    expect(db.prepare("SELECT * FROM question ORDER BY id").all()).toMatchObject(kept as object[]);
    expect(questionById(db, 1)!.purpose).toBe("first");
    const evidence = evidenceOfCourse(db, 1);
    expect(evidence.map((e) => [e.questionId, e.label, e.right, e.helped, e.purpose]).sort()).toEqual([
      [1, "a", true, false, "first"], [2, "a", true, true, "first"], [3, "a", true, true, "first"], [4, "a", true, false, "first"], [7, "a", true, false, "first"],
    ]);
    const [angle] = anglesOf(db, 1);
    expect(angleRecords(db, 1, new Date("2026-12-10T00:00:00Z")).get(angle!.id)).toMatchObject({ state: "mastered", attempts: 5, successes: 3 });
    db.close();
  });
});
