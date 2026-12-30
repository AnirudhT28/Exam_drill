import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import {
  addChatExchange, addPaper, addQuestion, commitQuestion, createCourse, figureUses, markServed, latestSet, mapOf, questionsOf, readyQuestions, replaceMap, replaceQuestions, setAsideForSets,
  setFocus, setLevel, setSetting, spentThisMonth, updateFigure, usedUpFigures,
} from "../src/db/records.js";
import { parseBlock, type Block } from "../src/drill/block.js";
import { makeSession } from "../src/drill/session.js";
import { makeSets, planSet, SET_ASIDE_EACH, type SetStatus, type StartResult } from "../src/drill/sets.js";
import { StoppedEarly } from "../src/llm/ask.js";
import { hasRoomFor, OverCeiling, type Ask, type BatchSend, type Reply, type SendBody } from "../src/llm/ask.js";
import type { ExtractedFigure } from "../src/types.js";
import { makePng, tmpDir } from "./fixtures.js";

type TypeSpec = { name: string; refs: Array<"plain" | "figure"> };
type TopicSpec = { name: string; types: TypeSpec[] };

/** A course whose question types have the given references: each a question with a choice part and a value part, with one figure or none. */
async function world(topics: TopicSpec[]) {
  const db = openDb(":memory:");
  const dir = tmpDir();
  const courseId = createCourse(db, "c").id;
  const paper = addPaper(db, { courseId, stem: "p1", kind: "blank", blankId: null, sha256: "aa", pdfPath: "p1.pdf" });
  const figure: ExtractedFigure = { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] };
  const refs = topics.flatMap((t) => t.types.flatMap((ty) => ty.refs.map((kind) => ({ type: ty.name, kind }))));
  replaceQuestions(db, paper.id, refs.map((r, i) => ({
    ref: String(i + 1), firstNumber: i + 1, setup: `Reference ${i + 1} for ${r.type}.`, figures: r.kind === "figure" ? [figure] : [],
    parts: [
      { label: "a", prompt: "Pick one.", kind: "choice" as const, choices: ["x", "y", "z"], points: 1, figures: [] },
      { label: "b", prompt: "Find it.", kind: "value" as const, choices: [], points: 1, figures: [] },
    ],
  })));
  for (const f of questionsOf(db, paper.id).flatMap((q) => q.figures)) {
    const imagePath = join(dir, `fig${f.id}.png`);
    writeFileSync(imagePath, await makePng(8, 8, [[1, 1, 4, 4]]));
    updateFigure(db, f.id, { verdict: "ok", imagePath, description: `Figure ${f.id}.` });
  }
  replaceMap(db, courseId, {
    topics: topics.map((t) => ({
      name: t.name, toolkit: [], usualMistakes: [],
      types: t.types.map((ty) => ({ name: ty.name, questionKeys: refs.flatMap((r, i) => (r.type === ty.name ? [`p1:${i + 1}`] : [])) })),
    })),
  });
  const map = mapOf(db, courseId);
  const topicId = (name: string) => map.topics.find((t) => t.name === name)!.id;
  const typeId = (name: string) => map.topics.flatMap((t) => t.types).find((t) => t.name === name)!.id;
  const typeName = (id: number) => map.topics.flatMap((t) => t.types).find((t) => t.id === id)!.name;
  const figuresOf = (name: string) => questionsOf(db, paper.id).filter((q) => q.typeId === typeId(name)).flatMap((q) => q.figures.map((f) => f.id));
  return { db, courseId, topicId, typeId, typeName, figuresOf };
}

const textOf = (body: SendBody) => body.messages[0]!.content.map((c) => (c.type === "text" ? (c.text as string) : "")).join("\n");
const hasImage = (body: SendBody) => body.messages[0]!.content.some((c) => c.type === "image");
const reply = (json: unknown, over: Partial<Reply> = {}): Reply => ({ text: JSON.stringify(json), stopReason: "end_turn", tokensIn: 1000, tokensOut: 1000, ...over });
/** What one reply of 1000 tokens in and 1000 out costs at the batch price. */
const HALF = (1000 * 4 + 1000 * 20) / 1e6 / 2;

function written(n: number, over: { setup?: string } = {}) {
  const base = { steps: ["s"], deciding_step: "s", hints: ["h1", "h2", "h3", "h4"] };
  return {
    setup: over.setup ?? `Block ${n}: a rod of length $L = ${100 + n}$ m and mass $M = ${300 + n}$ kg.`,
    parts: [
      { ...base, label: "a", prompt: "Which is right?", kind: "choice", choices: ["$3$", "$5$", "$7$"], correct_choice: 2, mistakes: ["m1", "", "m3"], value: null, unit: "", tolerance: null, answer_text: "" },
      { ...base, label: "b", prompt: "Find the length.", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 10 + n, unit: "m", tolerance: 0.02, answer_text: "" },
    ],
  };
}

function checked(text: string, value: number) {
  const letter = /^([A-Z])\. \$5\$$/m.exec(text)![1]!;
  const common = { status: "answered", rule: "r", giveaway: false };
  return {
    parts: [
      { ...common, label: "a", own_answer: "5", choice: letter, choice_text: "$5$", value: null, answer_text: "" },
      { ...common, label: "b", own_answer: String(value), choice: null, choice_text: "", value, answer_text: "" },
    ],
    figure_conflict: "",
  };
}

/**
 * The batch service in memory. A batch ends when `end` is called; its replies come from `write` and `check`, which get each
 * request's key and text and may return null for a request with no reply.
 */
class FakeBatch {
  batches: Array<{ id: string; requests: Array<{ key: string; body: SendBody }>; ended: boolean }> = [];
  failing: Error | null = null;
  write: (key: string, text: string, n: number) => Reply | null = (_k, _t, n) => reply(written(n));
  check: (key: string, text: string) => Reply | null = (_k, text) => reply(checked(text, Number(/^Setup: Block (\d+):/m.exec(text)![1]) + 10));
  private made = 0;
  send: BatchSend = {
    create: async (requests) => {
      if (this.failing) throw this.failing;
      const id = `batch_${this.batches.length + 1}`;
      this.batches.push({ id, requests, ended: false });
      return id;
    },
    ended: async (id) => {
      if (this.failing) throw this.failing;
      return this.batches.find((b) => b.id === id)!.ended;
    },
    results: async (id) => this.batches.find((b) => b.id === id)!.requests.map((r) => {
      const text = textOf(r.body);
      return { key: r.key, reply: text.includes("Write one new exam question block") ? this.write(r.key, text, ++this.made) : this.check(r.key, text) };
    }),
  };
  end(): void {
    for (const b of this.batches) b.ended = true;
  }
  get last() {
    return this.batches[this.batches.length - 1]!;
  }
}

const noAsk: Ask = async (request) => {
  throw new Error(`unexpected ${request.step} request`);
};

function clock(start = Date.UTC(2026, 11, 11, 20, 0, 0)) {
  let t = start;
  const now = () => new Date((t += 1000));
  return Object.assign(now, { skip: (ms: number) => void (t += ms) });
}

const started = (r: StartResult): SetStatus => {
  if ("error" in r) throw new Error(`expected a set, got ${r.error}`);
  return r;
};

const plain3: TopicSpec[] = [
  { name: "T1", types: [{ name: "a1", refs: ["plain", "plain", "plain"] }, { name: "a2", refs: ["plain"] }] },
  { name: "T2", types: [{ name: "b1", refs: ["plain", "plain"] }] },
];

describe("planSet", () => {
  it("spreads the questions over topics by share and level, and over each topic's types, two figure-less questions of a type at most", async () => {
    const w = await world(plain3);
    // T1 has 4 of 6 reference questions, T2 has 2: weights 2/3 and 1/3 at the same level.
    const items = planSet(w.db, w.courseId, 5);
    expect(items.map((i) => w.typeName(i.typeId))).toEqual(["a1", "b1", "a2", "a1", "b1"]);
    expect(items.map((i) => i.key)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    expect(items.every((i) => i.state === "writing" && i.figureId === null && !i.plain && i.difficulty === "exam")).toBe(true);
    // The second question of a type leads with another reference.
    expect(items.filter((i) => w.typeName(i.typeId) === "a1").map((i) => i.turn)).toEqual([0, 1]);
    expect(new Set(items.map((i) => i.seed)).size).toBe(5);
    // Six is all these three types can carry in one set.
    expect(planSet(w.db, w.courseId, 40)).toHaveLength(6);
  });

  it("keeps to the focused topics, and uses the topic's level for the difficulty", async () => {
    const w = await world(plain3);
    setFocus(w.db, w.courseId, [w.topicId("T2")]);
    setLevel(w.db, w.courseId, w.topicId("T2"), 4, []);
    const items = planSet(w.db, w.courseId, 5);
    expect(items.map((i) => w.typeName(i.typeId))).toEqual(["b1", "b1"]);
    expect(items.every((i) => i.difficulty === "stretch")).toBe(true);
  });

  it("a topic the student has mastered still gets a small part of the set", async () => {
    const w = await world(plain3);
    setLevel(w.db, w.courseId, w.topicId("T1"), 5, []);
    // T1: share 2/3 at the least need 0.5; T2: share 1/3 at need 2. T2 leads, T1 is not left out.
    expect(planSet(w.db, w.courseId, 3).map((i) => w.typeName(i.typeId))).toEqual(["b1", "a1", "b1"]);
  });

  it("gives each figure one question per set; a type with figure-less references goes on without a figure, a figure-only type stops", async () => {
    const w = await world([{ name: "T1", types: [{ name: "mixed", refs: ["figure", "plain"] }, { name: "pure", refs: ["figure", "figure"] }] }]);
    const items = planSet(w.db, w.courseId, 40);
    const of = (name: string) => items.filter((i) => w.typeName(i.typeId) === name);
    expect(of("pure").map((i) => i.figureId)).toEqual(w.figuresOf("pure"));
    expect(of("mixed").map((i) => [i.figureId, i.plain])).toEqual([[w.figuresOf("mixed")[0], false], [null, true], [null, true]]);
  });

  it("does not plan on a used-up figure, nor reuse a figure of a type that has figure-less references", async () => {
    const w = await world([{ name: "T1", types: [{ name: "mixed", refs: ["figure", "plain"] }, { name: "pure", refs: ["figure", "figure"] }] }]);
    const [p1, p2] = w.figuresOf("pure");
    w.db.prepare("INSERT INTO figure_used_up (type_id, figure_id) VALUES (?, ?)").run(w.typeId("pure"), p1);
    addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("mixed"), figureId: w.figuresOf("mixed")[0]!, difficulty: "exam",
      block: (parseBlock(written(99)) as { block: Block }).block, secondsToProduce: 1, createdAt: new Date(),
    });
    const items = planSet(w.db, w.courseId, 40);
    expect(items.filter((i) => w.typeName(i.typeId) === "pure").map((i) => i.figureId)).toEqual([p2]);
    expect(items.filter((i) => w.typeName(i.typeId) === "mixed").map((i) => i.figureId)).toEqual([null, null]);
  });
});

describe("prepared sets", () => {
  it("writes, checks and stores a set in two batches at half price, and the drill then serves it with no request of its own", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const now = clock();
    const sets = makeSets(w.db, noAsk, batch.send, now);
    expect(sets.status(w.courseId)).toBeNull();

    const set = started(await sets.start(w.courseId, 4));
    expect(set).toMatchObject({ stage: "writing", asked: 4, planned: 4, ready: 0, dropped: 0, finishedAt: null });
    expect(batch.batches).toHaveLength(1);
    expect(batch.last.requests.map((r) => r.key)).toEqual(["q1", "q2", "q3", "q4"]);
    expect(batch.last.requests.map((r) => /^Question type: (.*)$/m.exec(textOf(r.body))![1])).toEqual(["a1", "b1", "a2", "a1"]);
    expect(batch.last.requests[0]!.body).toMatchObject({ model: "claude-opus-5-5", max_tokens: 16000, output_config: { effort: "medium" } });
    // The two a1 requests lead with different references.
    const firstRef = (i: number) => /^Reference 1:\nSetup: (.*)$/m.exec(textOf(batch.last.requests[i]!.body))![1];
    expect(firstRef(0)).not.toBe(firstRef(3));
    // Nothing is spent yet, but the set's likely cost is set aside.
    expect(spentThisMonth(w.db, now())).toBe(0);
    expect(setAsideForSets(w.db)).toBeCloseTo(4 * SET_ASIDE_EACH);

    await sets.tick();
    expect(batch.batches).toHaveLength(1);
    expect(sets.status(w.courseId)?.stage).toBe("writing");

    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "checking", ready: 0, dropped: 0 });
    expect(batch.batches).toHaveLength(2);
    expect(batch.last.requests.map((r) => r.key)).toEqual(["q1", "q2", "q3", "q4"]);
    expect(textOf(batch.last.requests[0]!.body)).toMatch(/^Solve the exam question below\./);
    expect(textOf(batch.last.requests[0]!.body)).not.toContain("m1");
    expect(spentThisMonth(w.db, now())).toBeCloseTo(4 * HALF);
    expect(setAsideForSets(w.db)).toBeCloseTo(4 * 0.04);
    expect(readyQuestions(w.db, w.courseId)).toHaveLength(0);

    await sets.tick();
    expect(sets.status(w.courseId)?.stage).toBe("checking");
    batch.end();
    await sets.tick();
    const done = sets.status(w.courseId)!;
    expect(done).toMatchObject({ stage: "done", planned: 4, ready: 4, dropped: 0 });
    expect(done.finishedAt).not.toBeNull();
    expect(spentThisMonth(w.db, now())).toBeCloseTo(8 * HALF);
    expect(setAsideForSets(w.db)).toBe(0);
    expect(w.db.prepare("SELECT step, count(*) AS n FROM spend GROUP BY step ORDER BY step").all()).toEqual([{ step: "generate", n: 4 }, { step: "verify", n: 4 }]);
    const ready = readyQuestions(w.db, w.courseId);
    expect(ready.map((q) => w.typeName(q.typeId))).toEqual(["a1", "b1", "a2", "a1"]);
    expect(ready.every((q) => q.status === "ready" && q.difficulty === "exam" && !q.requested)).toBe(true);
    const stored = latestSet(w.db, w.courseId)!;
    expect(stored.items.map((i) => i.questionId)).toEqual(ready.map((q) => q.id));
    expect(stored.items.every((i) => i.block === null && i.order === null)).toBe(true);

    // A finished set is not looked at again, and another may be started.
    await sets.tick();
    expect(batch.batches).toHaveLength(2);

    const session = makeSession(w.db, noAsk, now);
    const next = session.next(w.courseId);
    expect(next).toMatchObject({ state: "block", block: { questionId: ready[0]!.id } });
    await session.idle();
  });

  it("tells the writer what the student asked the chat on each question's topic, and nothing where nothing was asked", async () => {
    const w = await world(plain3);
    const at = new Date(Date.UTC(2026, 11, 11, 19, 0, 0));
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("a1"), figureId: null, difficulty: "exam", block: (parseBlock(written(90)) as { block: Block }).block, secondsToProduce: 1, createdAt: at,
    });
    markServed(w.db, id, at);
    commitQuestion(w.db, id, [], {}, at);
    addChatExchange(w.db, { questionId: id, asked: "ASKED-ABOUT-RODS", reply: "REPLY-NOT-SENT", at, beforeCommit: true });
    const batch = new FakeBatch();
    started(await makeSets(w.db, noAsk, batch.send, clock()).start(w.courseId, 3));
    const texts = batch.last.requests.map((r) => textOf(r.body));
    const onT1 = texts.filter((t) => t.includes("Topic: T1\n"));
    const onT2 = texts.filter((t) => t.includes("Topic: T2\n"));
    expect([onT1.length, onT2.length]).toEqual([2, 1]);
    for (const text of onT1) expect(text).toContain("What this student asked the chat on this topic recently (write a question that exercises what they were unsure about; do not mention the chat):\n  - ASKED-ABOUT-RODS\n");
    for (const text of onT2) expect(text).not.toContain("asked the chat");
    for (const text of texts) expect(text).not.toContain("REPLY-NOT-SENT");
  });

  it("drops a question with no reply, one cut off, one in the wrong form and one repeating another, and pays only for replies", async () => {
    const w = await world([{ name: "T1", types: [{ name: "a1", refs: ["plain"] }, { name: "a2", refs: ["plain"] }, { name: "a3", refs: ["plain"] }] }]);
    const batch = new FakeBatch();
    const lines: string[] = [];
    const now = clock();
    const sets = makeSets(w.db, noAsk, batch.send, now, (line) => lines.push(line));
    started(await sets.start(w.courseId, 6));
    expect(batch.last.requests.map((r) => /^Question type: (.*)$/m.exec(textOf(r.body))![1])).toEqual(["a1", "a2", "a3", "a1", "a2", "a3"]);
    batch.write = (key, _text, n) => ({
      q1: reply(written(n)),
      q2: null,
      q3: reply(written(n), { stopReason: "max_tokens" }),
      q4: reply(written(n, { setup: "Block 1: a rod of length $L = 101$ m and mass $M = 301$ kg." })),
      q5: reply({ setup: "s", parts: [] }),
      q6: reply(written(n)),
    })[key]!;
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "checking", planned: 6, dropped: 4 });
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.why)).toEqual([
      null, "got no reply", "not in the expected form", "repeated an earlier question", "not in the expected form", null,
    ]);
    expect(batch.last.requests.map((r) => r.key)).toEqual(["q1", "q6"]);
    expect(spentThisMonth(w.db, now())).toBeCloseTo(5 * HALF);
    expect(setAsideForSets(w.db)).toBeCloseTo(2 * 0.04);

    // The checker disagrees with one key and gives no reply for the other.
    batch.check = (key, text) => (key === "q1" ? reply(checked(text, 999)) : null);
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 0, dropped: 6 });
    expect(readyQuestions(w.db, w.courseId)).toHaveLength(0);
    expect(spentThisMonth(w.db, now())).toBeCloseTo(6 * HALF);
    expect(lines[lines.length - 1]).toMatch(/^set 1: 0 of 6 questions ready; not kept: /);
  });

  it("drops a question written without hints, or with a hint that fails a check, like any other format failure", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 3));
    const without = (n: number) => {
      const block = written(n);
      return { ...block, parts: block.parts.map(({ hints: _hints, ...part }) => part) };
    };
    const short = (n: number) => {
      const block = written(n);
      return { ...block, parts: block.parts.map((part) => ({ ...part, hints: ["h1", "h2", "h3"] })) };
    };
    batch.write = (key, _text, n) => ({ q1: reply(without(n)), q2: reply(short(n)), q3: reply(written(n)) })[key]!;
    batch.end();
    await sets.tick();
    const items = latestSet(w.db, w.courseId)!.items;
    expect(items.map((i) => i.state)).toEqual(["dropped", "dropped", "checking"]);
    expect(items[0]!.why).toBe(items[1]!.why);
    expect(items[0]!.why).not.toBeNull();
    expect(batch.last.requests.map((r) => r.key)).toEqual(["q3"]);
    // The check request carries no hint.
    expect(JSON.stringify(batch.last.requests[0]!.body)).not.toMatch(/"h[1-4]"|\bh[1-4]\b/);
  });

  it("finishes without a second batch when nothing written passes", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 2));
    batch.write = () => null;
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 0, dropped: 2 });
    expect(batch.batches).toHaveLength(1);
    expect(setAsideForSets(w.db)).toBe(0);
  });

  it("sends a figure's image to the writer and the checker, and a repeat on a figure used before marks it used up", async () => {
    const w = await world([{ name: "T1", types: [{ name: "pure", refs: ["figure", "figure"] }] }]);
    const [f1, f2] = w.figuresOf("pure");
    const earlier = (parseBlock(written(50)) as { block: Block }).block;
    addQuestion(w.db, { courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("pure"), figureId: f1!, difficulty: "exam", block: earlier, secondsToProduce: 1, createdAt: new Date() });
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 2));
    // The unused figure first.
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.figureId)).toEqual([f2, f1]);
    expect(batch.last.requests.every((r) => hasImage(r.body))).toBe(true);
    expect(textOf(batch.last.requests[1]!.body)).toContain("Block 50: a rod");
    batch.write = (key, _text, n) => reply(key === "q2" ? written(50) : written(n));
    batch.end();
    await sets.tick();
    expect(batch.last.requests.map((r) => [r.key, hasImage(r.body)])).toEqual([["q1", true]]);
    expect([...usedUpFigures(w.db, w.typeId("pure"))]).toEqual([f1]);
    batch.end();
    await sets.tick();
    expect(readyQuestions(w.db, w.courseId).map((q) => q.figureId).sort()).toEqual([f1, f2]);
    expect(figureUses(w.db, w.courseId, w.typeId("pure")).get(f2!)).toBe(1);
    // Nothing is left to write on: f1 is used up, and f2 is free again only in a later set.
    expect(planSet(w.db, w.courseId, 5).map((i) => i.figureId)).toEqual([f2]);
  });

  it("asks the judge about a written answer with an ordinary request, and waits when the spend limit refuses it", async () => {
    const w = await world([{ name: "T1", types: [{ name: "a1", refs: ["plain"] }] }]);
    w.db.prepare("UPDATE source_part SET kind = 'expression' WHERE label = 'b'").run();
    const batch = new FakeBatch();
    const expr = (n: number) => {
      const block = written(n) as { setup: string; parts: Array<Record<string, unknown>> };
      block.parts[1] = { ...block.parts[1]!, kind: "expression", value: null, unit: "", tolerance: null, answer_text: `$x^${n}$` };
      return block;
    };
    batch.write = (_k, _t, n) => reply(expr(n));
    batch.check = (_k, text) => {
      const base = checked(text, 0) as { parts: Array<Record<string, unknown>>; figure_conflict: string };
      base.parts[1] = { ...base.parts[1]!, value: null, answer_text: "$x \\cdot x$" };
      return reply(base);
    };
    let refuse = true;
    const judged: string[] = [];
    const ask: Ask = async (request) => {
      if (request.step !== "judge") throw new Error("only the judge is asked directly");
      if (refuse) throw new OverCeiling("over");
      judged.push(request.content.map((c) => (c.type === "text" ? c.text : "")).join(""));
      return { equivalent: true, reason: "same" };
    };
    const lines: string[] = [];
    const now = clock();
    const sets = makeSets(w.db, ask, batch.send, now, (line) => lines.push(line));
    started(await sets.start(w.courseId, 1));
    batch.end();
    await sets.tick();
    batch.end();
    await sets.tick();
    // Refused: the set stays open, and nothing of the second batch is recorded yet.
    expect(sets.status(w.courseId)?.stage).toBe("checking");
    expect(lines[lines.length - 1]).toBe("set 1 could not move on: the spend limit is reached");
    expect(spentThisMonth(w.db, now())).toBeCloseTo(HALF);
    refuse = false;
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 1 });
    expect(judged).toHaveLength(1);
    expect(judged[0]).toContain("$x \\cdot x$");
    expect(spentThisMonth(w.db, now())).toBeCloseTo(2 * HALF);
  });

  it("a judge request that fails is not paid for again: a cut-off reply drops its question, and verdicts already reached are kept for the retry", async () => {
    const w = await world([{ name: "T1", types: [{ name: "a1", refs: ["plain"] }, { name: "a2", refs: ["plain"] }, { name: "a3", refs: ["plain"] }] }]);
    w.db.prepare("UPDATE source_part SET kind = 'expression' WHERE label = 'b'").run();
    const batch = new FakeBatch();
    batch.write = (_k, _t, n) => {
      const block = written(n) as { setup: string; parts: Array<Record<string, unknown>> };
      block.parts[1] = { ...block.parts[1]!, kind: "expression", value: null, unit: "", tolerance: null, answer_text: `$x^${n}$` };
      return reply(block);
    };
    batch.check = (_k, text) => {
      const base = checked(text, 0) as { parts: Array<Record<string, unknown>>; figure_conflict: string };
      base.parts[1] = { ...base.parts[1]!, value: null, answer_text: "$x \\cdot x$" };
      return reply(base);
    };
    // The first judge request answers, the second is cut off, the third fails as a dropped connection would, once.
    const calls: string[] = [];
    let network = true;
    const ask: Ask = async (request) => {
      const text = request.content.map((c) => (c.type === "text" ? c.text : "")).join("");
      const n = /Block (\d+):/.exec(text)![1]!;
      calls.push(n);
      if (n === "2") throw new StoppedEarly("max_tokens");
      if (n === "3" && network) {
        network = false;
        throw new Error("socket hang up");
      }
      return { equivalent: true, reason: "same" };
    };
    const now = clock();
    const sets = makeSets(w.db, ask, batch.send, now);
    started(await sets.start(w.courseId, 3));
    batch.end();
    await sets.tick();
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)?.stage).toBe("checking");
    expect(calls).toEqual(["1", "2", "3"]);
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.agreed)).toEqual([true, false, undefined]);
    await sets.tick();
    // Only the request that failed is made again.
    expect(calls).toEqual(["1", "2", "3", "3"]);
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 2, dropped: 1 });
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.why)).toEqual([null, "checker disagreed with the answer", null]);
    expect(spentThisMonth(w.db, now())).toBeCloseTo(6 * HALF);
  });

  it("when the checks cannot be sent, what was written is recorded once and the checks are sent on the next look", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const now = clock();
    const sets = makeSets(w.db, noAsk, batch.send, now);
    started(await sets.start(w.courseId, 2));
    batch.end();
    const create = batch.send.create;
    batch.send.create = async () => {
      throw new Error("no network");
    };
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "checking", dropped: 0 });
    expect(latestSet(w.db, w.courseId)!.remoteId).toBeNull();
    expect(spentThisMonth(w.db, now())).toBeCloseTo(2 * HALF);
    await sets.tick();
    expect(spentThisMonth(w.db, now())).toBeCloseTo(2 * HALF);
    batch.send.create = create;
    await sets.tick();
    expect(batch.batches).toHaveLength(2);
    expect(latestSet(w.db, w.courseId)!.remoteId).toBe("batch_2");
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 2 });
    expect(spentThisMonth(w.db, now())).toBeCloseTo(4 * HALF);
  });

  it("a question whose type went, or that the drill wrote in the meantime, is dropped at the end and the rest of the set is stored", async () => {
    const w = await world([{ name: "T1", types: [{ name: "a1", refs: ["plain"] }, { name: "a2", refs: ["plain"] }, { name: "a3", refs: ["plain"] }] }]);
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 3));
    batch.end();
    await sets.tick();
    // While the checks are out: type a1 is deleted, and the drill stores the same question the set wrote for a2.
    w.db.prepare("DELETE FROM question_type WHERE id = ?").run(w.typeId("a1"));
    addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("a2"), figureId: null, difficulty: "exam",
      block: latestSet(w.db, w.courseId)!.items[1]!.block!, secondsToProduce: 1, createdAt: new Date(0),
    });
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", ready: 1, dropped: 2 });
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.why)).toEqual(["question type or figure no longer there", "repeated an earlier question", null]);
    expect(readyQuestions(w.db, w.courseId).map((q) => w.typeName(q.typeId))).toEqual(["a2", "a3"]);
  });

  it("a figure whose image file is missing is left out of a set, and one that goes missing later drops only its own question", async () => {
    const w = await world([{ name: "T1", types: [{ name: "pure", refs: ["figure", "figure", "figure"] }] }]);
    const [f1, f2, f3] = w.figuresOf("pure");
    const fileOf = (id: number) => (w.db.prepare("SELECT image_path AS p FROM figure WHERE id = ?").get(id) as { p: string }).p;
    rmSync(fileOf(f1!));
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 3));
    const { items } = latestSet(w.db, w.courseId)!;
    expect(items.map((i) => i.figureId)).toEqual([f2, f3]);
    rmSync(fileOf(f2!));
    batch.end();
    await sets.tick();
    expect(batch.last.requests.map((r) => r.key)).toEqual([items[1]!.key]);
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "done", planned: 2, ready: 1, dropped: 1 });
  });

  it("a repeat of another question in the same set does not mark the figure used up", async () => {
    const w = await world([{ name: "T1", types: [{ name: "pure", refs: ["figure", "figure"] }] }]);
    const [f1, f2] = w.figuresOf("pure");
    for (const [figureId, n] of [[f1!, 50], [f2!, 51]] as const) {
      addQuestion(w.db, {
        courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("pure"), figureId, difficulty: "exam",
        block: (parseBlock(written(n)) as { block: Block }).block, secondsToProduce: 1, createdAt: new Date(0),
      });
    }
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    started(await sets.start(w.courseId, 2));
    batch.write = () => reply(written(7));
    batch.end();
    await sets.tick();
    expect(latestSet(w.db, w.courseId)!.items.map((i) => i.why)).toEqual([null, "repeated an earlier question"]);
    expect(usedUpFigures(w.db, w.typeId("pure")).size).toBe(0);
  });

  it("refuses a second set while one is open, a set with nothing to write, and one the spend limit has no room for", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const now = clock();
    const sets = makeSets(w.db, noAsk, batch.send, now);
    // $1 is held back: a $1.30 limit leaves room for three questions at 8 cents set aside each.
    setSetting(w.db, "spend_ceiling", "1.3");
    expect(sets.fits()).toBe(3);
    expect(await sets.start(w.courseId, 4)).toEqual({ error: "over ceiling", fits: 3 });
    expect(batch.batches).toHaveLength(0);
    started(await sets.start(w.courseId, 3));
    expect(sets.fits()).toBe(0);
    // What is set aside counts as spent for the drill's own requests too.
    expect(hasRoomFor(w.db, "generate", now())).toBe(false);
    expect(await sets.start(w.courseId, 1)).toEqual({ error: "already preparing" });
    expect(batch.batches).toHaveLength(1);

    const empty = await world([{ name: "T1", types: [{ name: "pure", refs: ["figure"] }] }]);
    empty.db.prepare("INSERT INTO figure_used_up (type_id, figure_id) VALUES (?, ?)").run(empty.typeId("pure"), empty.figuresOf("pure")[0]);
    expect(await makeSets(empty.db, noAsk, batch.send, now).start(empty.courseId, 5)).toEqual({ error: "nothing to prepare" });
    expect(batch.batches).toHaveLength(1);
  });

  it("two starts at once make one set", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    const results = await Promise.all([sets.start(w.courseId, 2), sets.start(w.courseId, 2)]);
    expect(results.filter((r) => "error" in r)).toEqual([{ error: "already preparing" }]);
    expect(batch.batches).toHaveLength(1);
  });

  it("a set whose batch cannot be sent is not stored, and nothing stays set aside", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    batch.failing = new Error("no network");
    const sets = makeSets(w.db, noAsk, batch.send, clock());
    await expect(sets.start(w.courseId, 2)).rejects.toThrow("no network");
    expect(sets.status(w.courseId)).toBeNull();
    expect(setAsideForSets(w.db)).toBe(0);
    batch.failing = null;
    started(await sets.start(w.courseId, 2));
  });

  it("a set left open by an earlier run is picked up; one that cannot be read keeps being tried, and is stopped only after thirty days", async () => {
    const w = await world(plain3);
    const batch = new FakeBatch();
    const now = clock();
    started(await makeSets(w.db, noAsk, batch.send, now).start(w.courseId, 2));
    const lines: string[] = [];
    const sets = makeSets(w.db, noAsk, batch.send, now, (line) => lines.push(line));
    batch.failing = new Error("no network");
    await sets.tick();
    expect(sets.status(w.courseId)?.stage).toBe("writing");
    expect(lines[0]).toContain("set 1 could not move on: Error: no network");
    batch.failing = null;
    batch.end();
    await sets.tick();
    expect(sets.status(w.courseId)?.stage).toBe("checking");

    // Three days later the results are still there to collect, so the set stays open.
    batch.failing = new Error("gone");
    now.skip(3 * 24 * 60 * 60 * 1000);
    await sets.tick();
    expect(sets.status(w.courseId)?.stage).toBe("checking");
    now.skip(28 * 24 * 60 * 60 * 1000);
    await sets.tick();
    expect(sets.status(w.courseId)).toMatchObject({ stage: "stopped", ready: 0, dropped: 2 });
    expect(setAsideForSets(w.db)).toBe(0);
    expect(readyQuestions(w.db, w.courseId)).toHaveLength(0);
  });
});
