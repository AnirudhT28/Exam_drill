import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addQuestion, anglesOf, latestSet, mapOf, partAnglesOfQuestion, questionsOfCourse, readyQuestions, replaceMap, setFocus, setPartAnswers, updateSet,
} from "../src/db/records.js";
import type { Block } from "../src/drill/block.js";
import { chooseAngle } from "../src/drill/schedule.js";
import { makeSession } from "../src/drill/session.js";
import { makeSets, planSet } from "../src/drill/sets.js";
import { makeApp } from "../src/http/app.js";
import { buildAngles } from "../src/ingest/angles.js";
import type { Ask, AskRequest, BatchSend, Content } from "../src/llm/ask.js";
import { ANGLES, seedAngleFixture, TOPICS } from "./angleFixture.js";
import { fixtureReply } from "./angleModel.js";

const textOf = (content: Content | Array<Record<string, unknown>>) => content.map((c) => ("text" in c ? String(c.text) : "")).join("\n");
const TARGET = "Every part must test this one idea";
const OWN = { label: "a", prompt: "Find the value.", kind: "value", choices: [], correct_choice: null, mistakes: [], unit: "m", tolerance: 0.02, answer_text: "" };

/** Writes blocks that differ in all their numbers, and checks them with the answer they were given. */
class Writer {
  sent: AskRequest[] = [];
  private n = 0;
  reply(text: string): unknown {
    if (!text.includes("Write one new exam question block")) {
      const n = Number(/Setup: Case (\d+)/.exec(text)![1]);
      return { parts: ["a", "b"].map((label, i) => ({ label, status: "answered", rule: "r", giveaway: false, own_answer: "", choice: null, choice_text: "", value: n * 7 + i, answer_text: "" })), figure_conflict: "" };
    }
    const n = ++this.n;
    const word = String.fromCharCode(97 + (n % 26)).repeat(9);
    return {
      setup: `Case ${n}: the ${word} device has length ${n * 113} m, ${word} mass ${n * 217} kg and ${word} height ${n * 331} m.`,
      parts: ["a", "b"].map((label, i) => ({ ...OWN, label, value: n * 7 + i, steps: ["One step."], deciding_step: "One step.", hints: ["Look at it.", "A direct problem.", "Use the rule.", "Write the rule down."] })),
    };
  }
  ask: Ask = async (request) => {
    this.sent.push(request);
    return this.reply(textOf(request.content));
  };
  written(): string[] {
    return this.sent.filter((r) => r.step === "generate").map((r) => textOf(r.content));
  }
}

const ofType = (db: Db, courseId: number, typeId: number) => anglesOf(db, courseId).filter((a) => a.typeId === typeId);

async function course(mapped: boolean) {
  const db = openDb(":memory:");
  const s = seedAngleFixture(db);
  if (mapped) await buildAngles(db, s.courseId, async (r) => fixtureReply(r));
  return { db, ...s };
}

function client(db: Db, writer: Writer, courseId: number) {
  const app = makeApp(db, writer.ask, { log: () => {} });
  const seen: string[] = [];
  const call = async (method: string, path: string, body: unknown = {}) => {
    const res = await app.request(`/api/courses/${courseId}${path}`, { method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const text = await res.text();
    seen.push(text);
    return JSON.parse(text);
  };
  const next = async () => {
    for (let i = 0; i < 200; i++) {
      const r = await call("POST", "/next");
      if (r.state === "block") return r.block as { questionId: number };
      if (r.state !== "preparing") throw new Error(JSON.stringify(r));
      await new Promise((go) => setTimeout(go, 5));
    }
    throw new Error("no block");
  };
  return { call, next, seen };
}

describe("chooseAngle", () => {
  it("takes the angle with the fewest questions, the first of those that tie", () => {
    expect(chooseAngle([{ angleId: 5, uses: 1 }, { angleId: 7, uses: 0 }, { angleId: 9, uses: 0 }])).toBe(7);
    expect(chooseAngle([{ angleId: 5, uses: 0 }])).toBe(5);
    expect(() => chooseAngle([])).toThrow();
  });
});

describe("live questions", () => {
  it("in a mapped course each is written for one angle, stored on it with all its parts, and the angles of a type take turns", async () => {
    const w = await course(true);
    const writer = new Writer();
    const { call, next } = client(w.db, writer, w.courseId);
    const typeId = w.typeIds[TOPICS[0]!.types[0]!]!;
    for (let i = 0; i < 4; i++) {
      await call("POST", "/request", { typeId });
      const { questionId } = await next();
      await call("POST", "/commit", { questionId, answers: [] });
    }
    const rows = questionsOfCourse(w.db, w.courseId);
    const angles = anglesOf(w.db, w.courseId);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const q of rows) {
      const angle = angles.find((a) => a.id === q.angleId)!;
      expect(angle).toMatchObject({ typeId: q.typeId, mapped: true });
      expect(partAnglesOfQuestion(w.db, q.id)).toEqual({ a: angle.id, b: angle.id });
      // The request the question came from named that angle.
      const n = Number(/^Case (\d+)/.exec(q.block.setup)![1]);
      const request = writer.written()[n - 1]!;
      expect(request).toContain(TARGET);
      expect(request).toContain(`${angle.name}: ${angle.description}`);
    }
    const uses = ofType(w.db, w.courseId, typeId).map((a) => rows.filter((q) => q.angleId === a.id).length);
    expect(Math.max(...uses) - Math.min(...uses)).toBeLessThanOrEqual(1);
  });

  it("in a course with no map the request says nothing of angles and the question is on the whole-type angle", async () => {
    const w = await course(false);
    const writer = new Writer();
    const { next } = client(w.db, writer, w.courseId);
    const { questionId } = await next();
    const row = questionsOfCourse(w.db, w.courseId).find((q) => q.id === questionId)!;
    expect(row.angleId).toBe(ofType(w.db, w.courseId, row.typeId)[0]!.id);
    expect(writer.written().join()).not.toContain(TARGET);
  });

  it("no response names an angle or says there is one, before the commit or after", async () => {
    const w = await course(true);
    const { call, next, seen } = client(w.db, new Writer(), w.courseId);
    const { questionId } = await next();
    await call("POST", "/hint", { questionId, label: "a" });
    await call("GET", "/map");
    await call("GET", "/questions");
    await call("PUT", "/focus", { topicIds: [] });
    await call("POST", "/open", { questionId });
    await call("POST", "/commit", { questionId, answers: [] });
    await call("POST", "/open", { questionId });
    const all = seen.join("\n");
    expect(all).not.toMatch(/angle/i);
    for (const a of ANGLES) for (const text of [a.name, a.description, ...a.mistakes]) expect(all).not.toContain(text);
  });
});

describe("prepared questions", () => {
  /** A batch service that answers everything at once. */
  function batchOf(writer: Writer) {
    const sent: Array<Array<{ key: string; text: string }>> = [];
    const batch: BatchSend = {
      create: async (requests) => String(sent.push(requests.map((r) => ({ key: r.key, text: textOf(r.body.messages[0]!.content) }))) - 1),
      ended: async () => true,
      results: async (id) => sent[Number(id)]!.map((r) => ({ key: r.key, reply: { text: JSON.stringify(writer.reply(r.text)), stopReason: "end_turn", tokensIn: 1, tokensOut: 1 } })),
    };
    return { batch, sent };
  }
  const refuse: Ask = async () => {
    throw new Error("no direct request expected");
  };

  it("are planned over the angles of each type, written for them and stored ready on them", async () => {
    const w = await course(true);
    const { batch, sent } = batchOf(new Writer());
    const sets = makeSets(w.db, refuse, batch);
    expect(await sets.start(w.courseId, 12)).toMatchObject({ planned: 12 });
    const items = latestSet(w.db, w.courseId)!.items;
    // Twelve questions over six types of two angles, two to a type at most: every angle once.
    expect(items.map((i) => i.angleId).sort((a, b) => a! - b!)).toEqual(anglesOf(w.db, w.courseId).map((a) => a.id));
    for (const item of items) {
      const angle = anglesOf(w.db, w.courseId).find((a) => a.id === item.angleId)!;
      expect(angle.typeId).toBe(item.typeId);
      expect(sent[0]!.find((r) => r.key === item.key)!.text).toContain(`${angle.name}: ${angle.description}`);
    }
    await sets.tick();
    await sets.tick();
    const ready = readyQuestions(w.db, w.courseId);
    expect(ready).toHaveLength(12);
    for (const item of latestSet(w.db, w.courseId)!.items) {
      expect(ready.find((q) => q.id === item.questionId)!.angleId).toBe(item.angleId);
      expect(partAnglesOfQuestion(w.db, item.questionId!)).toEqual({ a: item.angleId, b: item.angleId });
    }
    expect(JSON.stringify(sets.status(w.courseId))).not.toMatch(/angle/i);
  });

  it("counts the questions an angle already has", async () => {
    const w = await course(true);
    const typeId = w.typeIds[TOPICS[0]!.types[0]!]!;
    const [first, second] = ofType(w.db, w.courseId, typeId);
    const topicId = mapOf(w.db, w.courseId).topics[0]!.id;
    const block: Block = { setup: "x", parts: [{ kind: "value", label: "a", prompt: "p", steps: ["s"], decidingStep: "s", answer: 1, unit: "", tolerance: 0.02 }] };
    addQuestion(w.db, { courseId: w.courseId, topicId, typeId, angleId: first!.id, figureId: null, difficulty: "exam", block, secondsToProduce: 1, createdAt: new Date() });
    setFocus(w.db, w.courseId, [topicId]);
    expect(planSet(w.db, w.courseId, 4).find((i) => i.typeId === typeId)!.angleId).toBe(second!.id);
  });

  it("a set already out keeps its angles when the map is rebuilt, and one sent before angles existed goes on the whole-type angle", async () => {
    const w = await course(true);
    const { batch } = batchOf(new Writer());
    const sets = makeSets(w.db, refuse, batch);
    await sets.start(w.courseId, 12);
    const set = latestSet(w.db, w.courseId)!;
    const target = set.items[0]!;
    const old = set.items[1]!;
    delete old.angleId; // as stored by the code before this feature
    updateSet(w.db, set.id, { stage: "writing", remoteId: set.remoteId, items: set.items, ready: 0, reserve: set.reserve });
    // The target's angle comes back from the rebuild as another idea, so it is no longer on the map.
    const typeName = Object.keys(w.typeIds).find((n) => w.typeIds[n] === target.typeId)!;
    const changed = w.parts.find((p) => ANGLES.find((a) => a.key === p.angle)!.type === typeName)!;
    setPartAnswers(w.db, changed.partId, { officialAnswer: "another" });
    await buildAngles(w.db, w.courseId, async (r) => {
      const reply = fixtureReply(r);
      for (const a of reply.angles) if (ANGLES.find((x) => x.key === a.key)!.type === typeName) a.description = "Reworded.";
      return reply;
    });
    expect(anglesOf(w.db, w.courseId).map((a) => a.id)).not.toContain(target.angleId);
    await sets.tick();
    await sets.tick();
    const ready = readyQuestions(w.db, w.courseId);
    const stored = latestSet(w.db, w.courseId)!.items;
    expect(ready.find((q) => q.id === stored[0]!.questionId)!.angleId).toBe(target.angleId);
    const whole = w.db.prepare("SELECT id FROM angle WHERE type_id = ? AND kind = 'type'").get(old.typeId) as { id: number };
    expect(ready.find((q) => q.id === stored[1]!.questionId)!.angleId).toBe(whole.id);
  });

  it("a set that is out when the topics are reversed and mapped again puts no question on another angle", async () => {
    const w = await course(true);
    const { batch } = batchOf(new Writer());
    const sets = makeSets(w.db, refuse, batch);
    await sets.start(w.courseId, 12);
    const before = new Set(anglesOf(w.db, w.courseId).map((a) => a.id));
    await remap(w.db, w.courseId);
    // The new map's angles are none of the old ones, though the question types' ids come round again.
    expect(anglesOf(w.db, w.courseId).filter((a) => before.has(a.id))).toEqual([]);
    await sets.tick();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 0, dropped: 12 });
    expect(questionsOfCourse(w.db, w.courseId)).toEqual([]);
  });
});

/** Replaces the topic map with the same topics and types in reverse, and builds the angle map again. */
async function remap(db: Db, courseId: number) {
  const { topics } = mapOf(db, courseId);
  replaceMap(db, courseId, { topics: [...topics].reverse().map((t) => ({ ...t, types: [...t.types].reverse() })) });
  await buildAngles(db, courseId, async (r) => fixtureReply(r));
}

describe("a live question that is being written when the topics are reversed and mapped again", () => {
  it.each([["chosen by the drill", false], ["asked for by its type", true]])("%s: is not stored on another angle", async (_name, asked) => {
    const w = await course(true);
    const writer = new Writer();
    let release = () => {};
    const held = new Promise<void>((go) => (release = go));
    let first = true;
    const session = makeSession(w.db, async (request) => {
      if (first) {
        first = false;
        await held;
      }
      return writer.ask(request);
    });
    if (asked) session.request(w.courseId, w.typeIds[TOPICS[0]!.types[0]!]!);
    else session.next(w.courseId);
    await remap(w.db, w.courseId);
    release();
    await session.idle();
    if (asked) expect(session.next(w.courseId)).toMatchObject({ state: "failed" });
    for (let i = 0; i < 3; i++) {
      session.next(w.courseId);
      await session.idle();
    }
    const rows = questionsOfCourse(w.db, w.courseId);
    expect(rows.length).toBeGreaterThan(0);
    const angles = anglesOf(w.db, w.courseId);
    for (const q of rows) {
      // The request the question came from named the angle it is stored on.
      const angle = angles.find((a) => a.id === q.angleId)!;
      const n = Number(/^Case (\d+)/.exec(q.block.setup)![1]);
      expect(writer.written()[n - 1]).toContain(`${angle.name}: ${angle.description}`);
    }
  });
});
