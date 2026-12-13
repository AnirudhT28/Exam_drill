import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/drill/produce.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/drill/produce.js")>();
  return { ...real, produceBlock: vi.fn(real.produceBlock) };
});
vi.mock("../src/drill/grade.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/drill/grade.js")>();
  return { ...real, gradeBlock: vi.fn(real.gradeBlock) };
});

import { openDb, type Db } from "../src/db/open.js";
import {
  addPaper, addQuestion, chatOf, commitQuestion, createCourse, focusOf, levelsOf, mapOf, markServed, questionById, questionCount, questionsOf,
  readyQuestions, replaceMap, replaceQuestions, reportQuestion, retestsOf, setFigureExcluded, setLevel, setPartAnswers, setSetting, setTypeExcluded, updateFigure,
} from "../src/db/records.js";
import type { Block, Part } from "../src/drill/block.js";
import { summaryOf } from "../src/drill/generate.js";
import { gradeBlock, type Answer } from "../src/drill/grade.js";
import { produceBlock } from "../src/drill/produce.js";
import {
  hintUse, makeSession, needsRetest, NO_FOCUSED_TOPIC, previewOf, valueText, type Feedback, type NextResult, type QuestionList, type StudentBlock, withHint,
} from "../src/drill/session.js";
import { OverCeiling, ReplyNotJson, StoppedEarly, type Ask, type AskRequest } from "../src/llm/ask.js";
import type { ExtractedFigure } from "../src/types.js";
import { makePng, tmpDir } from "./fixtures.js";

type TopicSpec = { name: string; types: string[] };

/** A course whose topics each have question types with one reference question (a choice part and a value part). */
function world(topics: TopicSpec[] = [{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }], figures = 0) {
  const db = openDb(":memory:");
  const courseId = createCourse(db, "c").id;
  const paper = addPaper(db, { courseId, stem: "p1", kind: "blank", blankId: null, sha256: "aa", pdfPath: "p1.pdf" });
  const typeNames = topics.flatMap((t) => t.types);
  const figure: ExtractedFigure = { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] };
  replaceQuestions(db, paper.id, typeNames.map((name, i) => ({
    ref: String(i + 1), firstNumber: i + 1, setup: `Reference for ${name}.`, figures: Array.from({ length: figures }, () => figure),
    parts: [
      { label: "a", prompt: "Pick one.", kind: "choice" as const, choices: ["x", "y", "z"], points: 1, figures: [] },
      { label: "b", prompt: "Find it.", kind: "value" as const, choices: [], points: 1, figures: [] },
    ],
  })));
  for (const f of questionsOf(db, paper.id).flatMap((q) => q.figures)) updateFigure(db, f.id, { verdict: "ok", imagePath: `/fig${f.id}.png`, description: f.id % 2 ? `Figure ${f.id}.` : null });
  replaceMap(db, courseId, {
    topics: topics.map((t) => ({
      name: t.name, toolkit: [], usualMistakes: [], types: t.types.map((n) => ({ name: n, questionKeys: [`p1:${typeNames.indexOf(n) + 1}`] })),
    })),
  });
  const map = mapOf(db, courseId);
  const topicId = (name: string) => map.topics.find((t) => t.name === name)!.id;
  const typeId = (name: string) => map.topics.flatMap((t) => t.types).find((t) => t.name === name)!.id;
  const figureIds = questionsOf(db, paper.id).flatMap((q) => q.figures.map((f) => f.id));
  return { db, courseId, topicId, typeId, figureIds };
}

/** A clock that moves on one second each time it is read. */
function clock(): () => Date {
  let t = Date.UTC(2026, 11, 10, 9, 0, 0);
  return () => new Date((t += 1000));
}

const textOf = (request: AskRequest) => request.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

/**
 * Answers generate and verify requests by step. Each generated block is new and verifies. Replies can be held back
 * until `release`. `overCeiling` refuses every request as the spend ceiling would, before anything is sent.
 */
class DrillAsk {
  sent: AskRequest[] = [];
  refused = 0;
  inFlight = 0;
  maxInFlight = 0;
  overCeiling = false;
  failTypes = new Set<string>();
  /** Types whose next generated block is a copy of the type's last one. */
  repeatTypes = new Set<string>();
  private last = new Map<string, unknown>();
  /** Types whose verifier answers part b with another value. */
  disagreeTypes = new Set<string>();
  error: Error | null = null;
  /** What a chat request is answered with: thrown when it is an Error. */
  chatReply: unknown = { reply: "CHAT-REPLY" };
  private holding = false;
  private gate: Array<() => void> = [];
  private keys = new Map<string, { value: number; disagree: boolean }>();
  private made = 0;

  get waiting(): number {
    return this.gate.length;
  }
  get generated(): AskRequest[] {
    return this.sent.filter((r) => r.step === "generate");
  }
  get chats(): AskRequest[] {
    return this.sent.filter((r) => r.step === "chat");
  }
  hold(): void {
    this.holding = true;
  }
  release(): void {
    this.holding = false;
    for (const go of this.gate.splice(0)) go();
  }

  ask: Ask = async (request) => {
    if (this.overCeiling) {
      this.refused++;
      throw new OverCeiling("over the ceiling");
    }
    this.sent.push(request);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.holding) await new Promise<void>((go) => this.gate.push(go));
      if (this.error) throw this.error;
      const text = textOf(request);
      if (request.step === "generate") return this.generate(text);
      if (request.step === "verify") return this.verify(text);
      if (request.step === "chat") {
        if (this.chatReply instanceof Error) throw this.chatReply;
        return this.chatReply;
      }
      throw new Error(`unexpected ${request.step} request`);
    } finally {
      this.inFlight--;
    }
  };

  private generate(text: string): unknown {
    const topic = /^Topic: (.*)$/m.exec(text)![1]!;
    const type = /^Question type: (.*)$/m.exec(text)![1]!;
    if (this.failTypes.has(type)) return { setup: "s", parts: [] };
    if (this.repeatTypes.has(type) && this.last.has(type)) return structuredClone(this.last.get(type));
    const n = ++this.made;
    const value = 10 + n;
    const setup = `${topic} block ${n}: a rod of length $L = ${100 + n}$ m and mass $M = ${300 + n}$ kg.`;
    this.keys.set(setup, { value, disagree: this.disagreeTypes.has(type) });
    const base = { steps: [`SECRET-STEP-${n}`], deciding_step: `SECRET-DECIDING-${n}`, hints: [1, 2, 3, 4].map((rung) => `HINT-${n}-${rung}`) };
    const reply = {
      setup,
      parts: [
        {
          ...base, label: "a", prompt: "Which is right?", kind: "choice", choices: ["$3$", "$5$", "$7$"], correct_choice: 2,
          mistakes: [`SECRET-MISTAKE-${n}-1`, "", `SECRET-MISTAKE-${n}-3`], value: null, unit: "", tolerance: null, answer_text: "",
        },
        {
          ...base, label: "b", prompt: "Find the length.", kind: "value", choices: [], correct_choice: null, mistakes: [], value, unit: "m",
          tolerance: 0.02, answer_text: "",
        },
      ],
    };
    this.last.set(type, reply);
    return structuredClone(reply);
  }

  private verify(text: string): unknown {
    const key = this.keys.get(/^Setup: (.*)$/m.exec(text)![1]!)!;
    const value = key.disagree ? key.value + 4321 : key.value;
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
}

function blockOf(result: NextResult): StudentBlock {
  if (result.state !== "block") throw new Error(`expected a block, got ${JSON.stringify(result)}`);
  return result.block;
}

function feedbackOf(result: Feedback | { error: "not current" }): Feedback {
  if ("error" in result) throw new Error("expected feedback, got not current");
  return result;
}

const valueOf = (db: Db, questionId: number): number => {
  const part = questionById(db, questionId)!.block.parts[1]!;
  if (part.kind !== "value") throw new Error("part b is not a value part");
  return part.answer;
};
const right = (db: Db, questionId: number): Answer[] => [{ label: "a", choice: 1 }, { label: "b", text: String(valueOf(db, questionId)) }];
const wrong: Answer[] = [{ label: "a", choice: 0 }, { label: "b", text: "0" }];

/** A session already showing its first block, with the buffer filled. */
async function started(w = world(), fake = new DrillAsk()) {
  const now = clock();
  const session = makeSession(w.db, fake.ask, now);
  session.next(w.courseId);
  await session.idle();
  return { ...w, fake, session, now, first: blockOf(session.next(w.courseId)) };
}

/** Shows the current block, commits it with `answers`, and waits for the buffer. */
async function answer(s: Awaited<ReturnType<typeof started>>, answers: (id: number) => Answer[]) {
  const block = blockOf(s.session.next(s.courseId));
  const feedback = feedbackOf(await s.session.commit(s.courseId, block.questionId, answers(block.questionId)));
  await s.session.idle();
  return { block, feedback };
}

/** A session with no production of its own, and a way to serve and commit hand-made blocks of a topic at exam level. */
function byHand(w: ReturnType<typeof world>) {
  const now = clock();
  const session = makeSession(w.db, new DrillAsk().ask, now);
  const commitBlock = async (topicName: string, typeName: string, block: Block, answers: Answer[]) => {
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId(topicName), typeId: w.typeId(typeName), figureId: null, difficulty: "exam", block,
      secondsToProduce: 1, createdAt: now(),
    });
    markServed(w.db, id, now());
    const feedback = feedbackOf(await session.commit(w.courseId, id, answers));
    await session.idle();
    return { id, feedback };
  };
  return { ...w, session, commitBlock };
}

const pickRight: Part = { kind: "choice", label: "a", prompt: "Pick.", choices: ["$1$", "$2$"], correct: 1, mistakes: ["MISTAKE", null], steps: ["s"], decidingStep: "s" };
const picked = (choice: number): Answer[] => [{ label: "a", choice }];

describe("drill session", () => {
  it("the first call says preparing, and the block appears once production finishes", async () => {
    const w = world();
    const fake = new DrillAsk();
    fake.hold();
    const session = makeSession(w.db, fake.ask, clock());
    const first = session.next(w.courseId);
    expect(first).toMatchObject({ state: "preparing", topic: "T1" });
    const second = session.next(w.courseId);
    expect(second).toMatchObject({ state: "preparing", topic: "T1" });
    expect((second as { sinceSeconds: number }).sinceSeconds).toBeGreaterThan((first as { sinceSeconds: number }).sinceSeconds);
    expect(fake.generated).toHaveLength(1);
    expect(questionCount(w.db, w.courseId)).toBe(0);
    fake.release();
    await session.idle();
    const block = blockOf(session.next(w.courseId));
    expect(block).toMatchObject({ topic: "T1", type: "ty1", difficulty: "exam" });
    expect(questionById(w.db, block.questionId)?.status).toBe("served");
  });

  it("a served block is returned again by next until it is committed, with no new generate request", async () => {
    const s = await started();
    await s.session.idle();
    const requests = s.fake.generated.length;
    for (let i = 0; i < 3; i++) expect(blockOf(s.session.next(s.courseId)).questionId).toBe(s.first.questionId);
    await s.session.idle();
    expect(s.fake.generated).toHaveLength(requests);
    await s.session.commit(s.courseId, s.first.questionId, wrong);
    expect(blockOf(s.session.next(s.courseId)).questionId).not.toBe(s.first.questionId);
  });

  it("a new session on the same database returns the same served block and keeps ready blocks", async () => {
    const s = await started();
    await s.session.idle();
    const ready = readyQuestions(s.db, s.courseId).map((q) => q.id);
    expect(ready).toHaveLength(2);

    const fresh = new DrillAsk();
    const again = makeSession(s.db, fresh.ask, clock());
    expect(blockOf(again.next(s.courseId)).questionId).toBe(s.first.questionId);
    expect(readyQuestions(s.db, s.courseId).map((q) => q.id)).toEqual(ready);
    await again.idle();
    expect(fresh.sent).toEqual([]);

    // A production cut off by a restart leaves no row behind; the next session serves the ready blocks in order.
    s.fake.hold();
    await again.commit(s.courseId, s.first.questionId, wrong);
    const shown = blockOf(s.session.next(s.courseId));
    expect(shown.questionId).toBe(ready[0]);
    expect(s.fake.waiting).toBe(1);
    const count = questionCount(s.db, s.courseId);
    const third = makeSession(s.db, new DrillAsk().ask, clock());
    expect(blockOf(third.next(s.courseId)).questionId).toBe(ready[0]);
    expect(questionCount(s.db, s.courseId)).toBe(count);
    expect(readyQuestions(s.db, s.courseId).map((q) => q.id)).toEqual([ready[1]]);
    await again.idle();
    await third.idle();
    s.fake.release();
    await s.session.idle();
  });

  it("the student block has no key, steps, deciding step, mistakes or correct index", async () => {
    const s = await started();
    const row = questionById(s.db, s.first.questionId)!;
    const json = JSON.stringify(s.first);
    for (const part of row.block.parts) {
      for (const secret of [...part.steps, part.decidingStep]) expect(json).not.toContain(secret);
      if (part.kind === "choice") for (const m of part.mistakes) if (m !== null) expect(json).not.toContain(m);
    }
    expect(json).not.toContain("SECRET");
    for (const name of ["correct", "answer", "steps", "decidingStep", "mistakes", "tolerance", "correctChoice", "yourChoice", "correctAnswer", "selfMarked", "yourAnswer"]) expect(json).not.toContain(`"${name}"`);
    expect(s.first).toEqual({
      questionId: row.id, topic: "T1", type: "ty1", difficulty: "exam", figure: null, setup: row.block.setup,
      parts: [
        { label: "a", kind: "choice", prompt: "Which is right?", choices: ["$3$", "$5$", "$7$"], unit: "", hints: { shown: [], left: 4 } },
        { label: "b", kind: "value", prompt: "Find the length.", choices: [], unit: "m", hints: { shown: [], left: 4 } },
      ],
      retest: false, chat: [],
    });
  });

  it("while a block is being answered the buffer fills to two ready blocks on other topics, one production at a time", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }]);
    const fake = new DrillAsk();
    const session = makeSession(w.db, fake.ask, clock());
    session.next(w.courseId);
    await session.idle();
    expect(readyQuestions(w.db, w.courseId)).toHaveLength(2);

    fake.hold();
    const shown = blockOf(session.next(w.courseId));
    // One block now being answered and one ready: a single production for the second ready block is waiting.
    expect(readyQuestions(w.db, w.courseId)).toHaveLength(1);
    expect(fake.waiting).toBe(1);
    expect(fake.inFlight).toBe(1);
    expect(blockOf(session.next(w.courseId)).questionId).toBe(shown.questionId);
    expect(fake.waiting).toBe(1);
    fake.release();
    await session.idle();

    const ready = readyQuestions(w.db, w.courseId);
    expect(ready).toHaveLength(2);
    expect(fake.maxInFlight).toBe(1);
    const topics = [questionById(w.db, shown.questionId)!.topicId, ...ready.map((q) => q.topicId)];
    // The ready blocks are on topics other than the one being answered, and other than each other.
    expect(new Set(topics).size).toBe(3);
    expect(questionById(w.db, shown.questionId)?.status).toBe("served");
  });

  it("the same topic is never served twice in a row when another is usable", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }]);
    // T1 has the most share; T3's only type is excluded, so it is never usable.
    w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.typeId("ty3"));
    const s = await started(w);
    const topics: string[] = [];
    for (let i = 0; i < 6; i++) topics.push((await answer(s, (id) => right(s.db, id))).block.topic);
    expect(topics).not.toContain("T3");
    topics.forEach((t, i) => {
      if (i > 0) expect(t).not.toBe(topics[i - 1]);
    });
  });

  it("commit grades, stores, moves the level and returns the key and steps", async () => {
    const s = await started();
    const a = await answer(s, () => wrong);
    const row = questionById(s.db, a.block.questionId)!;
    const n = /block (\d+)/.exec(row.block.setup)![1];
    expect(a.feedback).toEqual({
      questionId: row.id, evidence: "miss",
      parts: [
        {
          label: "a", right: false, reason: "not the correct choice", yourAnswer: "$3$", correctAnswer: "$5$", mistake: `SECRET-MISTAKE-${n}-1`,
          yourChoice: 0, correctChoice: 1, steps: [`SECRET-STEP-${n}`], decidingStep: `SECRET-DECIDING-${n}`,
        },
        {
          label: "b", right: false, reason: "outside tolerance", yourAnswer: "0", correctAnswer: `${valueOf(s.db, row.id)} m`, mistake: null,
          yourChoice: null, correctChoice: null, steps: [`SECRET-STEP-${n}`], decidingStep: `SECRET-DECIDING-${n}`,
        },
      ],
      level: { topic: "T1", before: 2, after: 2 },
      retestQueued: true,
    });
    expect(row).toMatchObject({ status: "committed", answers: wrong, result: a.feedback });
    expect(row.committedAt).not.toBeNull();

    const b = await answer(s, (id) => right(s.db, id));
    expect(b.block.topic).toBe("T2");
    expect(b.feedback.evidence).toBe("correct");
    expect(b.feedback.parts.map((p) => [p.right, p.mistake])).toEqual([[true, null], [true, null]]);
    expect(b.feedback.level).toEqual({ topic: "T2", before: 2, after: 2 });

    const c = await answer(s, () => wrong);
    expect(c.block.topic).toBe("T1");
    expect(c.feedback.level).toEqual({ topic: "T1", before: 2, after: 1 });
    expect(levelsOf(s.db, s.courseId).find((l) => l.name === "T1")).toMatchObject({ level: 1, streak: [] });
  });

  it("a second commit of the same block returns the first feedback and does not move the level again", async () => {
    const s = await started();
    const a = await answer(s, () => wrong);
    await answer(s, (id) => right(s.db, id));
    const c = blockOf(s.session.next(s.courseId));
    const [one, two] = await Promise.all([
      s.session.commit(s.courseId, c.questionId, wrong),
      s.session.commit(s.courseId, c.questionId, right(s.db, c.questionId)),
    ]);
    expect(feedbackOf(one).level).toEqual({ topic: "T1", before: 2, after: 1 });
    expect(two).toEqual(one);
    const levels = levelsOf(s.db, s.courseId);
    expect(await s.session.commit(s.courseId, c.questionId, right(s.db, c.questionId))).toEqual(one);
    expect(await s.session.commit(s.courseId, a.block.questionId, wrong)).toEqual(a.feedback);
    expect(levelsOf(s.db, s.courseId)).toEqual(levels);
    expect(questionById(s.db, c.questionId)?.answers).toEqual(wrong);
    await s.session.idle();
  });

  it("commit for a block that is not current returns not current", async () => {
    const s = await started();
    const ready = readyQuestions(s.db, s.courseId)[0]!;
    expect(await s.session.commit(s.courseId, ready.id, wrong)).toEqual({ error: "not current" });
    expect(await s.session.commit(s.courseId, 9999, wrong)).toEqual({ error: "not current" });
    expect(await s.session.commit(s.courseId + 1, s.first.questionId, wrong)).toEqual({ error: "not current" });
    expect(s.session.report(s.courseId, s.first.questionId)).toEqual({ ok: true });
    expect(await s.session.commit(s.courseId, s.first.questionId, wrong)).toEqual({ error: "not current" });
    expect(questionById(s.db, ready.id)?.status).toBe("ready");
    expect(levelsOf(s.db, s.courseId).every((l) => l.level === 2 && l.streak.length === 0)).toBe(true);
  });

  it("a production with no block gives failed with reasons, and skipTopic prepares another topic", async () => {
    const topics = [{ name: "T1", types: ["ty1a", "ty1b"] }, { name: "T2", types: ["ty2"] }];
    const failing = async () => {
      const w = world(topics);
      const fake = new DrillAsk();
      fake.failTypes.add("ty1a");
      const session = makeSession(w.db, fake.ask, clock());
      expect(session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
      await session.idle();
      // No block, so production stops rather than trying again on its own.
      expect(fake.generated).toHaveLength(3);
      const failed = session.next(w.courseId);
      expect(failed.state).toBe("failed");
      expect((failed as { reason: string }).reason).toBe([1, 2, 3].map((i) => `attempt ${i}: the reply was not in the expected form`).join("\n"));
      return { w, fake, session };
    };

    const skipped = await failing();
    skipped.session.skipTopic(skipped.w.courseId);
    expect(skipped.session.next(skipped.w.courseId)).toMatchObject({ state: "preparing", topic: "T2" });
    await skipped.session.idle();
    expect(blockOf(skipped.session.next(skipped.w.courseId))).toMatchObject({ topic: "T2", type: "ty2" });

    // Without skipTopic, the next call starts again on the topic with the type that has not failed.
    const retried = await failing();
    expect(retried.session.next(retried.w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
    await retried.session.idle();
    expect(blockOf(retried.session.next(retried.w.courseId))).toMatchObject({ topic: "T1", type: "ty1b" });
  });

  it("an unexpected error while preparing gives failed and is logged, never thrown", async () => {
    const w = world();
    const fake = new DrillAsk();
    fake.error = new Error("disk on fire");
    const lines: string[] = [];
    const session = makeSession(w.db, fake.ask, clock(), (line) => lines.push(line));
    expect(session.next(w.courseId).state).toBe("preparing");
    await session.idle();
    expect(session.next(w.courseId)).toEqual({ state: "failed", reason: "something went wrong while preparing a question" });
    expect(lines.join("\n")).toContain("disk on fire");
    expect(questionCount(w.db, w.courseId)).toBe(0);
  });

  it("over the ceiling, next says so and makes no request; raising the ceiling lets the next call prepare, with no restart", async () => {
    const w = world();
    const fake = new DrillAsk();
    // The fake refuses as the real ask would with this ceiling: no room for a generate request.
    setSetting(w.db, "spend_ceiling", "1");
    fake.overCeiling = true;
    const session = makeSession(w.db, fake.ask, clock());
    session.next(w.courseId);
    await session.idle();
    expect(session.next(w.courseId)).toEqual({ state: "over ceiling" });
    await session.idle();
    expect(session.next(w.courseId)).toEqual({ state: "over ceiling" });
    await session.idle();
    expect(fake.sent).toEqual([]);
    // Only the first production tried; while the ceiling leaves no room, next does not start another.
    expect(fake.refused).toBe(1);
    expect(questionCount(w.db, w.courseId)).toBe(0);

    // The ceiling is raised: the very next call prepares, with no stale over-ceiling state.
    setSetting(w.db, "spend_ceiling", "30");
    fake.overCeiling = false;
    fake.hold();
    expect(session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
    expect(session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
    fake.release();
    await session.idle();
    expect(blockOf(session.next(w.courseId)).topic).toBe("T1");
    await session.idle();
  });

  it("reporting a committed block undoes its effect on the level", async () => {
    const s = await started();
    const a = await answer(s, () => wrong);
    await answer(s, (id) => right(s.db, id));
    const c = await answer(s, () => wrong);
    expect(c.feedback.level.after).toBe(1);

    expect(s.session.report(s.courseId, c.block.questionId)).toEqual({ ok: true });
    expect(questionById(s.db, c.block.questionId)?.status).toBe("reported");
    expect(levelsOf(s.db, s.courseId).find((l) => l.name === "T1")).toMatchObject({
      level: 2, streak: [{ evidence: "miss", typeId: s.typeId("ty1"), difficulty: "exam" }],
    });
    expect(s.session.report(s.courseId, c.block.questionId)).toEqual({ ok: false });
    expect(s.session.report(s.courseId, readyQuestions(s.db, s.courseId)[0]!.id)).toEqual({ ok: false });
    expect(s.session.report(s.courseId + 1, a.block.questionId)).toEqual({ ok: false });

    // Reporting the block being answered moves the session on to another block.
    const d = blockOf(s.session.next(s.courseId));
    expect(s.session.report(s.courseId, d.questionId)).toEqual({ ok: true });
    expect(blockOf(s.session.next(s.courseId)).questionId).not.toBe(d.questionId);
    await s.session.idle();
  });

  it("the earlier blocks of the type are passed to production, newest first", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }]);
    const block = (setup: string): Block => ({
      setup, parts: [{ kind: "value", label: "a", prompt: `Find $x$ for ${setup}.`, steps: ["s"], decidingStep: "s", answer: 1, unit: "", tolerance: 0.02 }],
    });
    const add = (setup: string, n: number) => addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("ty1"), figureId: null, difficulty: "exam", block: block(setup),
      secondsToProduce: 1, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)),
    });
    const older = add("older", 1);
    const newer = add("newer", 2);
    markServed(w.db, older, new Date(Date.UTC(2026, 0, 1, 0, 1, 0)));
    commitQuestion(w.db, older, [], { evidence: "neutral" }, new Date(Date.UTC(2026, 0, 1, 0, 2, 0)));
    markServed(w.db, newer, new Date(Date.UTC(2026, 0, 1, 0, 3, 0)));
    reportQuestion(w.db, newer);
    setLevel(w.db, w.courseId, w.topicId("T1"), 1, []);

    vi.mocked(produceBlock).mockClear();
    const session = makeSession(w.db, new DrillAsk().ask, clock());
    session.next(w.courseId);
    await session.idle();
    const args = vi.mocked(produceBlock).mock.calls[0]![0];
    expect(args.earlier.map((b) => b.setup)).toEqual(["newer", "older"]);
    expect(args.avoid).toEqual([summaryOf(block("older")), summaryOf(block("newer"))]);
    expect(args.difficulty).toBe("easy");
    expect(args.seed).toBe(2 + w.typeId("ty1"));
    expect(args.figure).toBeNull();
    expect(args.courseId).toBe(w.courseId);
  });

  it("figures of the type are used in rotation", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }], 2);
    const s = await started(w);
    const shown = [s.first.figure];
    for (let i = 0; i < 3; i++) {
      await s.session.commit(s.courseId, blockOf(s.session.next(s.courseId)).questionId, wrong);
      await s.session.idle();
      shown.push(blockOf(s.session.next(s.courseId)).figure);
    }
    const [f1, f2] = w.figureIds;
    expect(shown).toEqual([{ id: f1 }, { id: f2 }, { id: f1 }, { id: f2 }]);
  });

  it("a repeat on a used figure costs one request: the figure is used up, nothing is reported, and the type ends when no figure is left", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }], 2);
    const s = await started(w);
    await s.session.idle();
    const [f1, f2] = w.figureIds;
    expect([s.first.figure, ...readyQuestions(w.db, w.courseId).map((q) => ({ id: q.figureId }))]).toEqual([{ id: f1 }, { id: f2 }, { id: f1 }]);
    // From now on every new block of the type copies the last one.
    s.fake.repeatTypes.add("ty1");
    const before = s.fake.generated.length;
    await answer(s, (id) => right(w.db, id));
    await answer(s, (id) => right(w.db, id));
    // Two requests in all: one repeat on each figure, no retries on a figure that has nothing new to give.
    expect(s.fake.generated.length - before).toBe(2);
    expect(s.session.questions(w.courseId).topics[0]!.types[0]).toMatchObject({ canGenerate: false, why: "every figure used" });
    // The block already prepared is still served.
    expect(s.session.next(w.courseId).state).toBe("block");
    // A restart does not pay for the same discovery again.
    const again = makeSession(w.db, s.fake.ask, s.now);
    again.next(w.courseId);
    await again.idle();
    expect(s.fake.generated.length - before).toBe(2);
  });

  it("before commit, nothing of the figure's description leaves the session", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }], 2);
    const s = await started(w);
    const descriptions = w.figureIds.filter((id) => id % 2).map((id) => `Figure ${id}.`);
    expect(descriptions.length).toBeGreaterThan(0);
    for (const block of [s.first, blockOf(s.session.next(s.courseId))]) {
      expect(block.figure).not.toBeNull();
      const json = JSON.stringify(block);
      for (const text of descriptions) expect(json).not.toContain(text);
      expect(json).not.toContain("description");
    }
  });

  it("a ready block whose figure has since been excluded is never shown: it is marked reported and the next one is used", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }], 2);
    const s = await started(w);
    const [f1, f2] = w.figureIds;
    expect(s.first.figure).toEqual({ id: f1 });
    await s.session.idle();
    const ready = readyQuestions(w.db, w.courseId);
    expect(ready.map((q) => q.figureId)).toEqual([f2, f1]);
    setFigureExcluded(w.db, f2!, true);
    await s.session.commit(w.courseId, s.first.questionId, wrong);
    const shown = blockOf(s.session.next(w.courseId));
    expect(shown.questionId).toBe(ready[1]!.id);
    expect(shown.figure).toEqual({ id: f1 });
    expect(questionById(w.db, ready[0]!.id)?.status).toBe("reported");
    await s.session.idle();
    // Production no longer uses the excluded figure.
    expect(readyQuestions(w.db, w.courseId).every((q) => q.figureId === f1)).toBe(true);

    // When every ready block has an excluded figure, a new one is prepared.
    setFigureExcluded(w.db, f2!, false);
    for (const q of readyQuestions(w.db, w.courseId)) expect(q.figureId).toBe(f1);
    setFigureExcluded(w.db, f1!, true);
    await s.session.commit(w.courseId, shown.questionId, wrong);
    const left = readyQuestions(w.db, w.courseId).map((q) => q.id);
    expect(s.session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
    for (const id of left) expect(questionById(w.db, id)?.status).toBe("reported");
    await s.session.idle();
    expect(blockOf(s.session.next(w.courseId)).figure).toEqual({ id: f2 });
  });

  it("failed reasons are category words, with nothing from the discarded block or the verifier's reply", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }]);
    const fake = new DrillAsk();
    fake.disagreeTypes.add("ty1");
    const session = makeSession(w.db, fake.ask, clock());
    session.next(w.courseId);
    await session.idle();
    const failed = session.next(w.courseId);
    expect(failed).toEqual({
      state: "failed", reason: [1, 2, 3].map((i) => `attempt ${i}: the checker disagreed with the answer on part (b)`).join("\n"),
    });
    const reason = (failed as { reason: string }).reason;
    expect(reason).not.toContain("$");
    expect(reason.replace(/^attempt \d+: /gm, "")).not.toMatch(/\d/);
  });

  it("a value's correct answer is written with at most six significant digits and no e-notation", () => {
    expect(valueText(0.00000012, "m")).toBe("$1.2 \\times 10^{-7}$ m");
    expect(valueText(134.0412866, "")).toBe("134.041");
    expect(valueText(5, "kg")).toBe("5 kg");
    expect(valueText(12000000, "")).toBe("$1.2 \\times 10^{7}$");
    expect(valueText(0, " ")).toBe("0");
  });

  it("a ceiling hit while grading leaves the block served and the level unchanged, and a later commit succeeds", async () => {
    const s = await started();
    const levels = levelsOf(s.db, s.courseId);
    vi.mocked(gradeBlock).mockRejectedValueOnce(new OverCeiling("over the ceiling"));
    await expect(s.session.commit(s.courseId, s.first.questionId, wrong)).rejects.toBeInstanceOf(OverCeiling);
    expect(questionById(s.db, s.first.questionId)).toMatchObject({ status: "served", answers: null, result: null });
    expect(levelsOf(s.db, s.courseId)).toEqual(levels);
    expect(blockOf(s.session.next(s.courseId)).questionId).toBe(s.first.questionId);

    const feedback = feedbackOf(await s.session.commit(s.courseId, s.first.questionId, wrong));
    expect(feedback.evidence).toBe("miss");
    expect(questionById(s.db, s.first.questionId)?.status).toBe("committed");
    await s.session.idle();
  });

  describe("a topic with one question type", () => {
    it("goes up after two correct blocks of that one type", async () => {
      const s = byHand(world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2", "ty2b"] }]));
      const block: Block = { setup: "one", parts: [pickRight] };
      await s.commitBlock("T1", "ty1", block, picked(1));
      const second = await s.commitBlock("T1", "ty1", block, picked(1));
      expect(second.feedback.level).toEqual({ topic: "T1", before: 2, after: 3 });
      // A topic with two usable types still needs both.
      await s.commitBlock("T2", "ty2", block, picked(1));
      expect((await s.commitBlock("T2", "ty2", block, picked(1))).feedback.level).toEqual({ topic: "T2", before: 2, after: 2 });
    });

    it("counts only types that are not excluded and can be generated", async () => {
      const w = world([{ name: "T1", types: ["ty1", "ty1x"] }, { name: "T2", types: ["ty2"] }]);
      w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.typeId("ty1x"));
      const s = byHand(w);
      const block: Block = { setup: "one", parts: [pickRight] };
      await s.commitBlock("T1", "ty1", block, picked(1));
      expect((await s.commitBlock("T1", "ty1", block, picked(1))).feedback.level.after).toBe(3);
    });

    it("the level replay after a report uses the same rule", async () => {
      const s = byHand(world([{ name: "T1", types: ["ty1"] }]));
      const block: Block = { setup: "one", parts: [pickRight] };
      const a = await s.commitBlock("T1", "ty1", block, picked(1));
      await s.commitBlock("T1", "ty1", block, picked(1));
      await s.commitBlock("T1", "ty1", block, picked(1));
      const d = await s.commitBlock("T1", "ty1", block, picked(1));
      expect(d.feedback.level).toEqual({ topic: "T1", before: 3, after: 4 });
      expect(s.session.report(s.courseId, a.id)).toEqual({ ok: true });
      // Replayed: b and c go up to 3; d alone does not.
      expect(levelsOf(s.db, s.courseId)[0]).toMatchObject({ level: 3 });
    });
  });

  describe("self-marking", () => {
    const pick: Part = { kind: "choice", label: "a", prompt: "Pick.", choices: ["$1$", "$2$"], correct: 1, mistakes: ["MISTAKE", null], steps: ["s"], decidingStep: "s" };
    const written: Part = { kind: "self_marked", label: "b", prompt: "Explain.", answer: "MODEL-SOLUTION", steps: ["w"], decidingStep: "w" };

    /** A session with no production, and a way to serve and commit a hand-made block on T1. */
    function selfMarkWorld() {
      const w = world([{ name: "T1", types: ["ty1", "ty1b"] }]);
      const now = clock();
      const session = makeSession(w.db, new DrillAsk().ask, now);
      const commitBlock = async (typeName: string, block: Block, answers: Answer[]) => {
        const id = addQuestion(w.db, {
          courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId(typeName), figureId: null, difficulty: "exam", block,
          secondsToProduce: 1, createdAt: now(),
        });
        markServed(w.db, id, now());
        const feedback = feedbackOf(await session.commit(w.courseId, id, answers));
        await session.idle();
        return { id, feedback };
      };
      return { ...w, session, commitBlock };
    }

    it("a self-marked part counts as wrong until the student marks it right, which re-grades the block and its level", async () => {
      const s = selfMarkWorld();
      await s.commitBlock("ty1", { setup: "one", parts: [pick] }, [{ label: "a", choice: 1 }]);
      const { id, feedback } = await s.commitBlock("ty1b", { setup: "two", parts: [pick, written] }, [
        { label: "a", choice: 1 }, { label: "b", text: "my working", selfMark: false },
      ]);
      expect(feedback.evidence).toBe("neutral");
      expect(feedback.parts[1]).toMatchObject({
        label: "b", right: false, yourAnswer: "my working", correctAnswer: "MODEL-SOLUTION", selfMarked: false,
      });
      expect(feedback.parts[0]).not.toHaveProperty("selfMarked");
      expect(feedback.level).toEqual({ topic: "T1", before: 2, after: 2 });

      const marked = s.session.selfMark(s.courseId, id, "b", true);
      expect(marked).toEqual({
        ...feedback, evidence: "correct",
        parts: [feedback.parts[0], { ...feedback.parts[1], right: true, reason: "marked right by the student", selfMarked: true }],
        level: { topic: "T1", before: 2, after: 3 },
      });
      expect(questionById(s.db, id)?.result).toEqual(marked);
      // Two correct blocks of two types at exam level: the replay moves the topic up, as a commit would have.
      expect(levelsOf(s.db, s.courseId)[0]).toMatchObject({ level: 3, streak: [] });

      // Once per part: a second call changes nothing and returns the stored feedback.
      expect(s.session.selfMark(s.courseId, id, "b", false)).toEqual(marked);
      expect(levelsOf(s.db, s.courseId)[0]).toMatchObject({ level: 3 });
    });

    it("marking it wrong keeps the result but uses up the mark", async () => {
      const s = selfMarkWorld();
      const { id, feedback } = await s.commitBlock("ty1", { setup: "one", parts: [pick, written] }, [
        { label: "a", choice: 0 }, { label: "b", text: "x", selfMark: false },
      ]);
      const marked = s.session.selfMark(s.courseId, id, "b", false);
      expect(marked).toEqual({ ...feedback, parts: [feedback.parts[0], { ...feedback.parts[1], selfMarked: true }] });
      expect(s.session.selfMark(s.courseId, id, "b", true)).toEqual(marked);
      expect(levelsOf(s.db, s.courseId)[0]).toMatchObject({ level: 2 });
    });

    it("after a self-mark the level before the block is replayed too", async () => {
      const s = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
      await s.commitBlock("T1", "ty1", { setup: "one", parts: [pick] }, [{ label: "a", choice: 0 }]);
      const x2 = await s.commitBlock("T1", "ty1", { setup: "two", parts: [pick] }, [{ label: "a", choice: 0 }]);
      expect(x2.feedback.level).toEqual({ topic: "T1", before: 2, after: 1 });
      const y = await s.commitBlock("T1", "ty1b", { setup: "three", parts: [pick, written] }, [
        { label: "a", choice: 1 }, { label: "b", text: "x", selfMark: false },
      ]);
      expect(y.feedback.level).toEqual({ topic: "T1", before: 1, after: 1 });
      // The second miss is reported, so the topic was at 2 when this block was answered.
      expect(s.session.report(s.courseId, x2.id)).toEqual({ ok: true });
      const marked = s.session.selfMark(s.courseId, y.id, "b", true);
      expect(marked).toMatchObject({ evidence: "correct", level: { topic: "T1", before: 2, after: 2 } });
    });

    it("a judge failure keeps the block neutral after a self-mark", async () => {
      const s = selfMarkWorld();
      const formula: Part = { kind: "expression", label: "c", prompt: "Write.", answer: "x", steps: ["e"], decidingStep: "e" };
      vi.mocked(gradeBlock).mockResolvedValueOnce({
        parts: [{ label: "c", right: false, reason: "could not be graded" }, { label: "b", right: false, reason: "marked wrong by the student" }],
        evidence: "neutral",
      });
      const { id } = await s.commitBlock("ty1", { setup: "one", parts: [formula, written] }, [{ label: "c", text: "x" }, { label: "b", text: "y", selfMark: false }]);
      const marked = s.session.selfMark(s.courseId, id, "b", true);
      expect(marked).toMatchObject({ evidence: "neutral" });
    });

    it("is not allowed for a block that is not committed, a part that is not self-marked, or another course", async () => {
      const s = selfMarkWorld();
      const { id } = await s.commitBlock("ty1", { setup: "one", parts: [pick, written] }, [{ label: "a", choice: 1 }, { label: "b", text: "x" }]);
      const notAllowed = { error: "not allowed" };
      expect(s.session.selfMark(s.courseId, id, "a", true)).toEqual(notAllowed);
      expect(s.session.selfMark(s.courseId, id, "z", true)).toEqual(notAllowed);
      expect(s.session.selfMark(s.courseId + 1, id, "b", true)).toEqual(notAllowed);
      expect(s.session.selfMark(s.courseId, 9999, "b", true)).toEqual(notAllowed);

      const served = addQuestion(s.db, {
        courseId: s.courseId, topicId: s.topicId("T1"), typeId: s.typeId("ty1"), figureId: null, difficulty: "exam",
        block: { setup: "two", parts: [written] }, secondsToProduce: 1, createdAt: new Date(),
      });
      markServed(s.db, served, new Date());
      expect(s.session.selfMark(s.courseId, served, "b", true)).toEqual(notAllowed);
      expect(s.session.report(s.courseId, id)).toEqual({ ok: true });
      expect(s.session.selfMark(s.courseId, id, "b", true)).toEqual(notAllowed);
      expect(questionById(s.db, served)?.status).toBe("served");
    });
  });

  it("a report that lands while the block is being graded makes that commit not current", async () => {
    const s = await started();
    const levels = levelsOf(s.db, s.courseId);
    let finish: () => void = () => {};
    const real = vi.mocked(gradeBlock).getMockImplementation()!;
    vi.mocked(gradeBlock).mockImplementationOnce(async (args) => {
      await new Promise<void>((go) => (finish = go));
      return real(args);
    });
    const commit = s.session.commit(s.courseId, s.first.questionId, wrong);
    await Promise.resolve();
    expect(s.session.report(s.courseId, s.first.questionId)).toEqual({ ok: true });
    finish();
    expect(await commit).toEqual({ error: "not current" });
    expect(questionById(s.db, s.first.questionId)).toMatchObject({ status: "reported", answers: null, result: null });
    expect(levelsOf(s.db, s.courseId)).toEqual(levels);
    await s.session.idle();
  });
  describe("choosing what to drill", () => {
    const four = [{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }, { name: "T4", types: ["ty4"] }];
    const rowsOf = (list: QuestionList) => list.topics.flatMap((t) => t.types.flatMap((ty) => ty.questions.map((q) => ({ ...q, topic: t.name, type: ty.name }))));
    const opened = (r: ReturnType<ReturnType<typeof makeSession>["open"]>) => {
      if (!("state" in r)) throw new Error(`expected an opened question, got ${JSON.stringify(r)}`);
      return r;
    };

    it("skip puts the served block back as skipped, costs nothing, and moves on; it is never served on its own again", async () => {
      const s = await started();
      const levels = levelsOf(s.db, s.courseId);
      const asked = s.fake.sent.length;
      const after = s.session.skip(s.courseId, s.first.questionId);
      expect("state" in after && after.state).toBe("block");
      const second = blockOf(after as NextResult);
      expect(second.questionId).not.toBe(s.first.questionId);
      expect(questionById(s.db, s.first.questionId)).toMatchObject({ status: "ready", answers: null, result: null });
      expect(questionById(s.db, s.first.questionId)?.skippedAt).not.toBeNull();
      // No evidence: the level and streak are as they were.
      expect(levelsOf(s.db, s.courseId)).toEqual(levels);
      await s.session.idle();
      // Twice, or for a question that is not the served one, is not current.
      expect(s.session.skip(s.courseId, s.first.questionId)).toEqual({ error: "not current" });
      expect(s.session.skip(s.courseId, readyQuestions(s.db, s.courseId).find((q) => q.skippedAt === null)!.id)).toEqual({ error: "not current" });
      expect(s.session.skip(s.courseId + 1, second.questionId)).toEqual({ error: "not current" });
      expect(s.session.skip(s.courseId, 9999)).toEqual({ error: "not current" });

      // Answering on through the buffer never brings the skipped block back.
      for (let i = 0; i < 4; i++) expect((await answer(s, () => wrong)).block.questionId).not.toBe(s.first.questionId);
      expect(questionById(s.db, s.first.questionId)?.status).toBe("ready");
      // The skip itself made no model request; only the buffer refilled.
      expect(s.fake.sent.slice(asked).every((r) => r.step === "generate" || r.step === "verify")).toBe(true);

      // It is listed as skipped and can be opened.
      expect(rowsOf(s.session.questions(s.courseId)).find((q) => q.questionId === s.first.questionId)?.status).toBe("skipped");
      expect(opened(s.session.open(s.courseId, s.first.questionId))).toMatchObject({ state: "block", block: { questionId: s.first.questionId } });
      expect(blockOf(s.session.next(s.courseId)).questionId).toBe(s.first.questionId);
      await s.session.idle();
    });

    it("skipped ready blocks do not count toward the two kept ready", async () => {
      const s = await started();
      s.session.skip(s.courseId, s.first.questionId);
      await s.session.idle();
      const ready = readyQuestions(s.db, s.courseId);
      expect(ready.filter((q) => q.skippedAt === null)).toHaveLength(2);
      expect(ready).toHaveLength(3);
    });

    it("a focus limits the automatic choice to its topics, the same topic may come twice in a row, and it survives a restart", async () => {
      const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }]);
      const first = makeSession(w.db, new DrillAsk().ask, clock());
      first.setFocus(w.courseId, [w.topicId("T2")]);
      expect(focusOf(w.db, w.courseId)).toEqual([w.topicId("T2")]);
      // A new session on the same database: the focus was stored.
      const s = await started(w);
      expect(s.first.topic).toBe("T2");
      const topics = [s.first.topic];
      for (let i = 0; i < 3; i++) topics.push((await answer(s, () => wrong)).block.topic);
      expect(topics).toEqual(["T2", "T2", "T2", "T2"]);
      expect(readyQuestions(w.db, w.courseId).every((q) => q.topicId === w.topicId("T2"))).toBe(true);

      // Two topics in focus: they alternate, and the third topic never comes.
      s.session.setFocus(w.courseId, [w.topicId("T1"), w.topicId("T3")]);
      const more: string[] = [];
      // Nothing in the new focus is ready yet, so the first one is prepared.
      expect(s.session.next(w.courseId).state).toBe("preparing");
      for (let i = 0; i < 6; i++) {
        s.session.next(w.courseId);
        await s.session.idle();
        more.push((await answer(s, () => wrong)).block.topic);
      }
      // The two T2 blocks already ready when the focus changed are not served on their own.
      expect(more).not.toContain("T2");
      expect(new Set(more)).toEqual(new Set(["T1", "T3"]));
      expect(readyQuestions(w.db, w.courseId).filter((q) => q.topicId === w.topicId("T2"))).toHaveLength(2);
      await first.idle();
    });

    it("changing the focus keeps the served block, and an out-of-focus ready block is listed and can be opened", async () => {
      const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }]);
      const s = await started(w);
      expect(s.first.topic).toBe("T1");
      const outside = readyQuestions(w.db, w.courseId).find((q) => q.topicId === w.topicId("T2"))!;
      s.session.setFocus(w.courseId, [w.topicId("T1"), w.topicId("T3")]);
      expect(blockOf(s.session.next(w.courseId)).questionId).toBe(s.first.questionId);
      for (let i = 0; i < 4; i++) expect((await answer(s, () => wrong)).block.topic).not.toBe("T2");
      expect(questionById(w.db, outside.id)?.status).toBe("ready");
      const listed = rowsOf(s.session.questions(w.courseId)).find((q) => q.questionId === outside.id)!;
      expect(listed).toMatchObject({ status: "new", topic: "T2" });
      expect(s.session.questions(w.courseId).topics.map((t) => [t.name, t.focused])).toEqual(expect.arrayContaining([["T2", false], ["T1", true], ["T3", true]]));
      expect(opened(s.session.open(w.courseId, outside.id)).state).toBe("block");
      expect(blockOf(s.session.next(w.courseId))).toMatchObject({ questionId: outside.id, topic: "T2" });
      await s.session.idle();
    });

    it("a focus on topics that cannot produce a question gives failed with a reason the page can show", async () => {
      const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }]);
      w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.typeId("ty2"));
      const fake = new DrillAsk();
      const session = makeSession(w.db, fake.ask, clock());
      session.setFocus(w.courseId, [w.topicId("T2")]);
      expect(session.next(w.courseId)).toEqual({ state: "failed", reason: NO_FOCUSED_TOPIC });
      expect(NO_FOCUSED_TOPIC).toBe("None of the topics you picked can produce a question right now.");
      expect(fake.sent).toEqual([]);
      // Clearing the focus lets every topic be used again.
      session.setFocus(w.courseId, []);
      expect(session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T1" });
      await session.idle();
    });

    it("open on a ready block serves it and puts the served one back as skipped", async () => {
      const s = await started();
      await s.session.idle();
      const ready = readyQuestions(s.db, s.courseId)[1]!;
      const r = opened(s.session.open(s.courseId, ready.id));
      expect(r).toMatchObject({ state: "block", block: { questionId: ready.id } });
      expect(JSON.stringify(r)).not.toContain("SECRET");
      expect(questionById(s.db, ready.id)?.status).toBe("served");
      expect(questionById(s.db, s.first.questionId)).toMatchObject({ status: "ready" });
      expect(questionById(s.db, s.first.questionId)?.skippedAt).not.toBeNull();
      expect(blockOf(s.session.next(s.courseId)).questionId).toBe(ready.id);
      // Opening the served block returns it as it is.
      expect(opened(s.session.open(s.courseId, ready.id))).toEqual(r);
      expect(questionById(s.db, s.first.questionId)?.status).toBe("ready");
      await s.session.idle();
    });

    it("open on a done block returns it with the stored feedback and changes nothing", async () => {
      const s = await started();
      const a = await answer(s, () => wrong);
      const current = blockOf(s.session.next(s.courseId));
      const before = questionById(s.db, a.block.questionId);
      const levels = levelsOf(s.db, s.courseId);
      const r = opened(s.session.open(s.courseId, a.block.questionId));
      expect(r).toEqual({ state: "done", block: a.block, feedback: a.feedback });
      expect(questionById(s.db, a.block.questionId)).toEqual(before);
      expect(levelsOf(s.db, s.courseId)).toEqual(levels);
      expect(blockOf(s.session.next(s.courseId)).questionId).toBe(current.questionId);
      await s.session.idle();
    });

    it("open of a reported question, another course's question or an unknown one is not found", async () => {
      const s = await started();
      const ready = readyQuestions(s.db, s.courseId)[0]!;
      expect(s.session.open(s.courseId + 1, ready.id)).toEqual({ error: "not found" });
      expect(s.session.open(s.courseId, 9999)).toEqual({ error: "not found" });
      s.session.report(s.courseId, s.first.questionId);
      expect(s.session.open(s.courseId, s.first.questionId)).toEqual({ error: "not found" });
      expect(questionById(s.db, ready.id)?.status).toBe("ready");
      await s.session.idle();
    });

    it("a requested type is produced next, ignoring the focus; a new request replaces a queued one; its block is served first", async () => {
      const w = world(four);
      const fake = new DrillAsk();
      const session = makeSession(w.db, fake.ask, clock());
      session.setFocus(w.courseId, [w.topicId("T1")]);
      session.next(w.courseId);
      await session.idle();
      const first = blockOf(session.next(w.courseId));
      await session.idle();
      const olderReady = readyQuestions(w.db, w.courseId).map((q) => q.id);
      expect(olderReady).toHaveLength(2);

      fake.hold();
      // With a question being answered, it stays current.
      expect(blockOf(session.request(w.courseId, w.typeId("ty2")) as NextResult).questionId).toBe(first.questionId);
      expect(fake.waiting).toBe(1);
      // Asked while that production runs: queued, and the later ask replaces it.
      session.request(w.courseId, w.typeId("ty3"));
      session.request(w.courseId, w.typeId("ty4"));
      expect(session.questions(w.courseId).preparing).toEqual({ typeId: w.typeId("ty2"), topicId: w.topicId("T2") });
      fake.release();
      await session.idle();
      const generated = fake.generated.map((r) => /^Topic: (.*)$/m.exec(textOf(r))![1]);
      expect(generated.slice(-2)).toEqual(["T2", "T4"]);
      expect(generated).not.toContain("T3");

      await session.commit(w.courseId, first.questionId, wrong);
      expect(blockOf(session.next(w.courseId)).topic).toBe("T2");
      await session.commit(w.courseId, blockOf(session.next(w.courseId)).questionId, wrong);
      expect(blockOf(session.next(w.courseId)).topic).toBe("T4");
      await session.commit(w.courseId, blockOf(session.next(w.courseId)).questionId, wrong);
      expect(blockOf(session.next(w.courseId)).questionId).toBe(olderReady[0]);
      await session.idle();
    });

    it("a request with nothing being answered says preparing for that topic, even with other blocks ready", async () => {
      const w = world(four);
      const s = await started(w);
      await s.session.commit(w.courseId, s.first.questionId, wrong);
      await s.session.idle();
      expect(readyQuestions(w.db, w.courseId).length).toBeGreaterThan(0);
      s.fake.hold();
      expect(s.session.request(w.courseId, w.typeId("ty3"))).toMatchObject({ state: "preparing", topic: "T3" });
      expect(s.session.next(w.courseId)).toMatchObject({ state: "preparing", topic: "T3" });
      s.fake.release();
      await s.session.idle();
      expect(blockOf(s.session.next(w.courseId))).toMatchObject({ topic: "T3", type: "ty3", difficulty: "exam" });
      await s.session.idle();
    });

    it("a requested production with no block is reported as failed once, then the drill goes on", async () => {
      const w = world(four);
      const s = await started(w);
      await s.session.commit(w.courseId, s.first.questionId, wrong);
      await s.session.idle();
      s.fake.failTypes.add("ty4");
      expect(s.session.request(w.courseId, w.typeId("ty4"))).toMatchObject({ state: "preparing", topic: "T4" });
      await s.session.idle();
      const failed = s.session.next(w.courseId);
      expect(failed).toEqual({ state: "failed", reason: [1, 2, 3].map((i) => `attempt ${i}: the reply was not in the expected form`).join("\n") });
      expect(blockOf(s.session.next(w.courseId)).topic).not.toBe("T4");
      await s.session.idle();
    });

    it("a request for an excluded type, one that cannot be generated, or another course's type is refused", async () => {
      const w = world([{ name: "T1", types: ["ty1", "ty1x"] }]);
      w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.typeId("ty1x"));
      const other = world();
      const fake = new DrillAsk();
      const session = makeSession(w.db, fake.ask, clock());
      expect(session.request(w.courseId, w.typeId("ty1x"))).toEqual({ error: "bad type" });
      expect(session.request(w.courseId, 9999)).toEqual({ error: "bad type" });
      expect(session.request(w.courseId + 1, w.typeId("ty1"))).toEqual({ error: "bad type" });
      expect(fake.sent).toEqual([]);
      void other;
    });

    it("the list shows every status with previews, types with why they cannot generate, and nothing from any key", async () => {
      const w = world([{ name: "T1", types: ["ty1", "ty1x"] }, { name: "T2", types: ["ty2"] }]);
      w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.typeId("ty1x"));
      const s = await started(w);
      const done = await answer(s, () => wrong);
      const skipped = blockOf(s.session.next(w.courseId));
      s.session.skip(w.courseId, skipped.questionId);
      const current = blockOf(s.session.next(w.courseId));
      await s.session.idle();
      const reported = readyQuestions(w.db, w.courseId).find((q) => q.skippedAt === null)!;
      markServed(w.db, reported.id, new Date());
      reportQuestion(w.db, reported.id);
      const list = s.session.questions(w.courseId);
      const rows = rowsOf(list);
      const statusOf = (id: number) => rows.find((q) => q.questionId === id)?.status;
      expect(statusOf(done.block.questionId)).toBe("done");
      expect(statusOf(skipped.questionId)).toBe("skipped");
      expect(statusOf(current.questionId)).toBe("current");
      expect(statusOf(reported.id)).toBe("reported");
      expect(rows.some((q) => q.status === "new")).toBe(true);
      expect(rows.find((q) => q.questionId === done.block.questionId)).toMatchObject({ evidence: "miss", difficulty: "exam" });
      expect(rows.find((q) => q.questionId === done.block.questionId)?.committedAt).not.toBeNull();
      for (const q of rows.filter((r) => r.status !== "done")) expect(q).toMatchObject({ evidence: null, committedAt: null });
      for (const q of rows) {
        const setup = questionById(w.db, q.questionId)!.block.setup;
        expect(q.preview).toBe(setup.length <= 140 ? setup : expect.stringMatching(/…$/));
      }
      // Newest first within a type.
      for (const type of list.topics.flatMap((t) => t.types)) {
        const times = type.questions.map((q) => q.createdAt);
        expect(times).toEqual([...times].sort().reverse());
      }
      const t1 = list.topics.find((t) => t.name === "T1")!;
      const stored = levelsOf(w.db, w.courseId).find((l) => l.name === "T1")!;
      expect(t1).toMatchObject({ topicId: w.topicId("T1"), level: stored.level, share: stored.share, focused: false });
      // Exam-share order: T1 has two reference questions to T2's one.
      expect(list.topics.map((t) => t.name)).toEqual(["T1", "T2"]);
      expect(t1.types.map((t) => [t.name, t.canGenerate, t.why])).toEqual([["ty1", true, null], ["ty1x", false, "excluded"]]);
      expect(list.preparing).toBeNull();
      const json = JSON.stringify(list);
      expect(json).not.toContain("SECRET");
      for (const name of ["correct", "answer", "answers", "steps", "decidingStep", "mistakes", "tolerance", "correctChoice", "correctAnswer", "description", "block", "result", "parts"]) {
        expect(json).not.toContain(`"${name}"`);
      }
    });

    it("a preview is the start of the setup, or of the first prompt when the setup is empty, never cut inside maths", () => {
      const s = byHand(world([{ name: "T1", types: ["ty1"] }]));
      const add = (setup: string, prompt = "Pick.") => addQuestion(s.db, {
        courseId: s.courseId, topicId: s.topicId("T1"), typeId: s.typeId("ty1"), figureId: null, difficulty: "exam",
        block: { setup, parts: [{ ...pickRight, prompt }] }, secondsToProduce: 1, createdAt: new Date(),
      });
      const long = `${"word ".repeat(26)}then $\\int_0^1 x^2 \\, dx$ and more.`;
      const ids = [add("Short setup."), add("  ", "The prompt with $x$."), add(long)];
      const previews = new Map(rowsOf(s.session.questions(s.courseId)).map((q) => [q.questionId, q.preview]));
      expect(previews.get(ids[0]!)).toBe("Short setup.");
      expect(previews.get(ids[1]!)).toBe("The prompt with $x$.");
      const cut = previews.get(ids[2]!)!;
      expect(cut.endsWith("…")).toBe(true);
      expect(cut.length).toBeLessThanOrEqual(141);
      expect((cut.match(/\$/g) ?? []).length % 2).toBe(0);
      expect(cut.startsWith("word word")).toBe(true);
    });
    it("after a restart, a finished asked-for block is still served first", async () => {
      const w = world(four);
      const s = await started(w);
      await s.session.idle();
      s.session.request(w.courseId, w.typeId("ty4"));
      await s.session.idle();
      const asked = readyQuestions(w.db, w.courseId).find((q) => q.requested)!;
      expect(asked.topicId).toBe(w.topicId("T4"));
      // Older ready blocks exist, and the asked-for one is the newest.
      expect(readyQuestions(w.db, w.courseId)[0]!.id).not.toBe(asked.id);

      const again = makeSession(w.db, new DrillAsk().ask, clock());
      await again.commit(w.courseId, s.first.questionId, wrong);
      expect(blockOf(again.next(w.courseId)).questionId).toBe(asked.id);
      await again.idle();
    });

    it("after a restart, skipped blocks are still listed as skipped and not served on their own", async () => {
      const w = world(four);
      const s = await started(w);
      s.session.skip(w.courseId, s.first.questionId);
      await s.session.idle();
      const again = makeSession(w.db, new DrillAsk().ask, clock());
      expect(rowsOf(again.questions(w.courseId)).find((q) => q.questionId === s.first.questionId)?.status).toBe("skipped");
      const shown: number[] = [];
      for (let i = 0; i < 4; i++) {
        again.next(w.courseId);
        await again.idle();
        const b = blockOf(again.next(w.courseId));
        shown.push(b.questionId);
        await again.commit(w.courseId, b.questionId, wrong);
        await again.idle();
      }
      expect(shown).not.toContain(s.first.questionId);
      expect(questionById(w.db, s.first.questionId)?.status).toBe("ready");
    });

    it("open is not current while the served block's answers are being graded, and swaps nothing", async () => {
      const s = await started();
      await s.session.idle();
      const ready = readyQuestions(s.db, s.courseId)[0]!;
      let finish: () => void = () => {};
      const real = vi.mocked(gradeBlock).getMockImplementation()!;
      vi.mocked(gradeBlock).mockImplementationOnce(async (args) => {
        await new Promise<void>((go) => (finish = go));
        return real(args);
      });
      const commit = s.session.commit(s.courseId, s.first.questionId, wrong);
      await Promise.resolve();
      expect(s.session.open(s.courseId, ready.id)).toEqual({ error: "not current" });
      expect(questionById(s.db, ready.id)?.status).toBe("ready");
      expect(questionById(s.db, s.first.questionId)?.status).toBe("served");
      finish();
      expect(feedbackOf(await commit).questionId).toBe(s.first.questionId);
      await s.session.idle();
    });

    it("open on a ready block whose figure has since been excluded is not found, and the block is reported", async () => {
      const w = world([{ name: "T1", types: ["ty1"] }], 2);
      const s = await started(w);
      await s.session.idle();
      const ready = readyQuestions(w.db, w.courseId)[0]!;
      setFigureExcluded(w.db, ready.figureId!, true);
      expect(s.session.open(w.courseId, ready.id)).toEqual({ error: "not found" });
      expect(questionById(w.db, ready.id)?.status).toBe("reported");
      expect(blockOf(s.session.next(w.courseId)).questionId).toBe(s.first.questionId);
      await s.session.idle();
    });

    it("after an asked-for type fails this run, the list says it cannot produce a question just now and a new ask is refused", async () => {
      const w = world(four);
      const s = await started(w);
      s.fake.failTypes.add("ty4");
      s.session.request(w.courseId, w.typeId("ty4"));
      await s.session.idle();
      const ty4 = s.session.questions(w.courseId).topics.flatMap((t) => t.types).find((t) => t.name === "ty4")!;
      expect(ty4).toMatchObject({ canGenerate: false, why: "could not produce a question just now" });
      const asked = s.fake.generated.length;
      expect(s.session.request(w.courseId, w.typeId("ty4"))).toEqual({ error: "bad type" });
      expect(s.fake.generated).toHaveLength(asked);
      // A new server run may try it again.
      const again = makeSession(w.db, new DrillAsk().ask, clock());
      expect(again.questions(w.courseId).topics.flatMap((t) => t.types).find((t) => t.name === "ty4")).toMatchObject({ canGenerate: true, why: null });
    });

    it("a preview is never longer than 200 characters: a first formula too long for that is left out", () => {
      const of = (setup: string) => previewOf({ setup, parts: [{ ...pickRight }] });
      const long = `$${"x + ".repeat(60)}y$ and then words.`;
      expect(of(long)).toBe("…");
      expect(of(`Given ${long}`)).toBe("Given…");
      const fits = `$${"x + ".repeat(40)}y$ and then words that run on ${"and on ".repeat(10)}`;
      const kept = of(fits);
      expect(kept.startsWith("$x + x")).toBe(true);
      expect(kept.endsWith("…")).toBe(true);
      for (const text of [long, `Given ${long}`, fits, "a".repeat(500)]) expect(of(text).length).toBeLessThanOrEqual(201);
    });
  });
});

describe("retests after a miss", () => {
  const three = [{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }];
  type Started = Awaited<ReturnType<typeof started>>;
  const waiting = (s: { db: Db; courseId: number; typeId: (name: string) => number }) =>
    retestsOf(s.db, s.courseId).map((r) => r.typeId);
  const listed = (s: Started, name: string) => s.session.questions(s.courseId).topics.flatMap((t) => t.types).find((t) => t.name === name)!;
  /** Commits right answers until a retest is shown, at most `limit` blocks; returns the blocks committed and the retest. */
  async function untilRetest(s: Started, limit = 8) {
    const before: StudentBlock[] = [];
    for (let i = 0; i < limit; i++) {
      const block = blockOf(s.session.next(s.courseId));
      if (block.retest) return { before, retest: block };
      before.push(block);
      await s.session.commit(s.courseId, block.questionId, right(s.db, block.questionId));
      await s.session.idle();
    }
    throw new Error(`no retest within ${limit} blocks`);
  }

  it("any wrong part asks for a retest; a part not graded, or not yet marked by the student, does not", () => {
    const part = (right: boolean, reason = "r", selfMarked?: boolean) => ({ right, reason, selfMarked });
    expect(needsRetest([part(true), part(true)])).toBe(false);
    expect(needsRetest([part(true), part(true), part(false)])).toBe(true);
    expect(needsRetest([part(true), part(false, "could not be graded")])).toBe(false);
    expect(needsRetest([part(true), part(false, "marked wrong by the student", false)])).toBe(false);
    expect(needsRetest([part(true), part(false, "marked wrong by the student", true)])).toBe(true);
  });

  it("a block with one wrong part queues its type, and the retest is a new block of the type after two blocks on other topics", async () => {
    const s = await started(world(three));
    expect(s.first).toMatchObject({ type: "ty1", retest: false });
    // One part of two right: neutral evidence, and still a retest.
    const missed = await answer(s, (id) => [{ label: "a", choice: 1 }, { label: "b", text: String(valueOf(s.db, id) + 99) }]);
    expect(missed.feedback).toMatchObject({ evidence: "neutral", retestQueued: true });
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    expect(listed(s, "ty1").retest).toBe(true);
    expect(listed(s, "ty2").retest).toBe(false);

    const { before, retest } = await untilRetest(s);
    expect(before.filter((b) => b.topic !== "T1")).toHaveLength(2);
    expect(before.every((b) => !b.retest)).toBe(true);
    expect(retest).toMatchObject({ topic: "T1", type: "ty1", retest: true });
    expect(retest.questionId).not.toBe(missed.block.questionId);
    // Served: the type stays on the queue until the retest is committed, but no retest is "waiting" while it is answered.
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    expect(listed(s, "ty1").retest).toBe(false);
    expect(blockOf(s.session.next(s.courseId))).toEqual(retest);
    expect(JSON.stringify(retest)).not.toContain("SECRET");

    // A retest is evidence like any other block, and a correct one queues nothing.
    const done = feedbackOf(await s.session.commit(s.courseId, retest.questionId, right(s.db, retest.questionId)));
    expect(done).toMatchObject({ evidence: "correct", retestQueued: false });
    expect(waiting(s)).toEqual([]);
    await s.session.idle();
    expect(blockOf(s.session.next(s.courseId)).retest).toBe(false);
    await s.session.idle();
  });

  it("a correct block queues nothing", async () => {
    const s = await started(world(three));
    const a = await answer(s, (id) => right(s.db, id));
    expect(a.feedback.retestQueued).toBe(false);
    expect(waiting(s)).toEqual([]);
  });

  it("a type is on the queue once, and a missed retest queues it again", async () => {
    const s = await started(world([{ name: "T1", types: ["ty1"] }]));
    await answer(s, () => wrong);
    await answer(s, () => wrong);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    // One topic only: due after two blocks of any kind, here the second miss and one more.
    const third = await answer(s, (id) => right(s.db, id));
    expect(third.block.retest).toBe(false);
    const retest = await answer(s, () => wrong);
    expect(retest.block.retest).toBe(true);
    expect(retest.feedback.retestQueued).toBe(true);
    // Exactly one row, now for the missed retest block.
    expect(retestsOf(s.db, s.courseId)).toEqual([{ typeId: s.typeId("ty1"), topicId: s.topicId("T1"), questionId: retest.block.questionId }]);
    const next = await untilRetest(s);
    expect(next.before).toHaveLength(2);
  });

  it("with one topic in the focus, the retest is due after two blocks of any kind", async () => {
    const s = await started(world(three));
    s.session.setFocus(s.courseId, [s.topicId("T1")]);
    await answer(s, () => wrong);
    const { before, retest } = await untilRetest(s);
    expect(before.map((b) => b.topic)).toEqual(["T1", "T1"]);
    expect(retest.type).toBe("ty1");
  });

  it("the queue is in the database: a new session serves a retest that is past its gap first", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    let others = 0;
    while (others < 2) {
      const a = await answer(s, (id) => right(s.db, id));
      expect(a.block.retest).toBe(false);
      if (a.block.topic !== "T1") others++;
    }
    const again = makeSession(s.db, new DrillAsk().ask, clock());
    expect(blockOf(again.next(s.courseId))).toMatchObject({ type: "ty1", retest: true });
    await again.idle();
    // And a third session still shows it as a retest.
    expect(blockOf(makeSession(s.db, new DrillAsk().ask, clock()).next(s.courseId))).toMatchObject({ type: "ty1", retest: true });
  });

  it("a block for the retest is prepared ahead, once, and is not the missed block", async () => {
    const s = await started(world(three));
    await s.session.idle();
    const made = () => questionCount(s.db, s.courseId);
    const before = made();
    expect(readyQuestions(s.db, s.courseId).every((q) => q.typeId !== s.typeId("ty1"))).toBe(true);
    const missed = await answer(s, () => wrong);
    const ready = readyQuestions(s.db, s.courseId).filter((q) => q.typeId === s.typeId("ty1"));
    expect(ready).toHaveLength(1);
    expect(ready[0]!.id).toBeGreaterThan(missed.block.questionId);
    expect(ready[0]!.requested).toBe(false);
    // The buffer was full, so the only block made after the miss is the retest's.
    expect(made()).toBe(before + 1);
    for (let i = 0; i < 3; i++) s.session.next(s.courseId);
    await s.session.idle();
    expect(readyQuestions(s.db, s.courseId).filter((q) => q.typeId === s.typeId("ty1"))).toHaveLength(1);
  });

  it("a retest that cannot be produced waits: one attempt, no failure shown, and other blocks go on", async () => {
    const s = await started(world(three));
    s.fake.failTypes.add("ty1");
    vi.mocked(produceBlock).mockClear();
    await answer(s, () => wrong);
    const tries = () => vi.mocked(produceBlock).mock.calls.filter(([args]) => args.source.typeId === s.typeId("ty1")).length;
    expect(tries()).toBe(1);
    for (let i = 0; i < 5; i++) {
      const a = await answer(s, (id) => right(s.db, id));
      expect(a.block).toMatchObject({ retest: false });
      expect(a.block.type).not.toBe("ty1");
    }
    expect(tries()).toBe(1);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
  });

  it("a retest of a type with nothing left to write a question from waits and costs nothing", async () => {
    const w = world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }], 1);
    const s = await started(w);
    expect(s.first.type).toBe("ty1");
    // The type's only figure gives a repeat: it is used up, and the type has nothing left.
    s.fake.repeatTypes.add("ty1");
    await answer(s, () => wrong);
    expect(listed(s, "ty1")).toMatchObject({ canGenerate: false, why: "every figure used", retest: true });
    const sent = () => s.fake.generated.filter((r) => /^Question type: ty1$/m.test(textOf(r))).length;
    const asked = sent();
    for (let i = 0; i < 4; i++) expect((await answer(s, (id) => right(s.db, id))).block.type).not.toBe("ty1");
    expect(sent()).toBe(asked);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
  });

  it("an excluded type's retest waits until the type is included again", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    expect(listed(s, "ty1").retest).toBe(true);
    setTypeExcluded(s.db, s.typeId("ty1"), true);
    // Nothing is said to be waiting on a type that is left out.
    expect(listed(s, "ty1")).toMatchObject({ why: "excluded", retest: false });
    for (let i = 0; i < 4; i++) expect((await answer(s, (id) => right(s.db, id))).block.retest).toBe(false);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    setTypeExcluded(s.db, s.typeId("ty1"), false);
    expect((await untilRetest(s)).retest.type).toBe("ty1");
  });

  it("over the spend limit the retest waits, and is served once there is room", async () => {
    const s = await started(world(three));
    await s.session.idle();
    setSetting(s.db, "spend_ceiling", "1");
    s.fake.overCeiling = true;
    await answer(s, () => wrong);
    expect(s.fake.refused).toBe(1);
    await answer(s, (id) => right(s.db, id));
    await answer(s, (id) => right(s.db, id));
    expect(s.session.next(s.courseId)).toEqual({ state: "over ceiling" });
    expect(s.fake.refused).toBe(1);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    setSetting(s.db, "spend_ceiling", "30");
    s.fake.overCeiling = false;
    s.session.next(s.courseId);
    await s.session.idle();
    expect(blockOf(s.session.next(s.courseId))).toMatchObject({ type: "ty1", retest: true });
    await s.session.idle();
  });

  it("a retest on a topic outside the focus waits, with no block made for it, until the focus allows it", async () => {
    const s = await started(world(three));
    s.session.setFocus(s.courseId, [s.topicId("T2"), s.topicId("T3")]);
    await answer(s, () => wrong);
    for (let i = 0; i < 4; i++) expect((await answer(s, (id) => right(s.db, id))).block.topic).not.toBe("T1");
    expect(readyQuestions(s.db, s.courseId).filter((q) => q.typeId === s.typeId("ty1"))).toEqual([]);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    s.session.setFocus(s.courseId, []);
    await s.session.idle();
    expect(blockOf(s.session.next(s.courseId))).toMatchObject({ type: "ty1", retest: true });
    await s.session.idle();
  });

  it("a block the student asked for is served before a due retest", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    let others = 0;
    while (others < 2) {
      const block = blockOf(s.session.next(s.courseId));
      if (block.topic !== "T1") others++;
      if (others === 2) s.session.request(s.courseId, s.typeId("ty3"));
      await s.session.commit(s.courseId, block.questionId, right(s.db, block.questionId));
      await s.session.idle();
    }
    const asked = await answer(s, (id) => right(s.db, id));
    expect(asked.block).toMatchObject({ type: "ty3", retest: false });
    expect(questionById(s.db, asked.block.questionId)?.requested).toBe(true);
    expect(blockOf(s.session.next(s.courseId))).toMatchObject({ type: "ty1", retest: true });
    await s.session.idle();
  });

  it("a skipped block is not used as the retest", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    const kept = readyQuestions(s.db, s.courseId).find((q) => q.typeId === s.typeId("ty1"))!;
    blockOf(s.session.open(s.courseId, kept.id) as NextResult);
    s.session.skip(s.courseId, kept.id);
    await s.session.idle();
    const { retest } = await untilRetest(s);
    expect(retest.type).toBe("ty1");
    expect(retest.questionId).not.toBe(kept.id);
    expect(questionById(s.db, kept.id)).toMatchObject({ status: "ready", retest: false });
  });

  it("a served retest that is skipped is still owed: it comes back as another block, and leaves the queue only when committed", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    const first = (await untilRetest(s)).retest;
    const after = s.session.skip(s.courseId, first.questionId) as NextResult;
    // The skipped block is an ordinary skipped one, and what comes next is not that block again.
    expect(questionById(s.db, first.questionId)).toMatchObject({ status: "ready", retest: false });
    expect(questionById(s.db, first.questionId)!.skippedAt).not.toBeNull();
    expect(blockOf(after).questionId).not.toBe(first.questionId);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    await s.session.idle();
    const second = (await untilRetest(s)).retest;
    expect(second).toMatchObject({ type: "ty1", retest: true });
    expect(second.questionId).not.toBe(first.questionId);
    // One retest at a time: none is prepared while this one is being answered.
    await s.session.idle();
    expect(readyQuestions(s.db, s.courseId).filter((q) => q.typeId === s.typeId("ty1") && q.skippedAt === null)).toEqual([]);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    await s.session.commit(s.courseId, second.questionId, right(s.db, second.questionId));
    expect(waiting(s)).toEqual([]);
    await s.session.idle();
    // The skipped one, opened by choice, is an ordinary block.
    expect(blockOf(s.session.open(s.courseId, first.questionId) as NextResult).retest).toBe(false);
    await s.session.idle();
  });

  it("a served retest that is swapped out by opening another question, or reported, is still owed", async () => {
    const s = await started(world(three));
    await answer(s, () => wrong);
    const first = (await untilRetest(s)).retest;
    const other = readyQuestions(s.db, s.courseId).find((q) => q.typeId !== s.typeId("ty1"))!;
    expect(blockOf(s.session.open(s.courseId, other.id) as NextResult).retest).toBe(false);
    expect(questionById(s.db, first.questionId)).toMatchObject({ status: "ready", retest: false });
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    await s.session.idle();
    await s.session.commit(s.courseId, other.id, right(s.db, other.id));
    await s.session.idle();
    const second = (await untilRetest(s)).retest;
    expect(second.questionId).not.toBe(first.questionId);
    expect(s.session.report(s.courseId, second.questionId)).toEqual({ ok: true });
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    await s.session.idle();
    const third = (await untilRetest(s)).retest;
    expect(third).toMatchObject({ type: "ty1", retest: true });
    expect([first.questionId, second.questionId]).not.toContain(third.questionId);
    await s.session.idle();
  });

  it("a ready block of the type made before the miss is used as the retest, and none is produced for it", async () => {
    const s = await started(world(three));
    await s.session.idle();
    const older = addQuestion(s.db, {
      courseId: s.courseId, topicId: s.topicId("T1"), typeId: s.typeId("ty1"), figureId: null, difficulty: "exam",
      block: questionById(s.db, s.first.questionId)!.block, secondsToProduce: 1, createdAt: s.now(),
    });
    const missed = addQuestion(s.db, {
      courseId: s.courseId, topicId: s.topicId("T1"), typeId: s.typeId("ty1"), figureId: null, difficulty: "exam",
      block: questionById(s.db, s.first.questionId)!.block, secondsToProduce: 1, createdAt: s.now(),
    });
    s.session.open(s.courseId, missed);
    await s.session.commit(s.courseId, missed, wrong);
    await s.session.idle();
    const ofType = () => s.session.questions(s.courseId).topics.flatMap((t) => t.types).find((t) => t.name === "ty1")!.questions.length;
    const before = ofType();
    const { retest } = await untilRetest(s);
    expect(retest.questionId).toBe(older);
    expect(ofType()).toBe(before);
  });

  it("help followed by a skip is not free: rung 3, or a chat message, then a skip or a swap queues a retest of the type", async () => {
    const s = await started(world(three));
    const id = s.first.questionId;
    // Two rungs are not help, so the skip costs nothing.
    const free = await started(world(three));
    free.session.hint(free.courseId, free.first.questionId, "a");
    free.session.hint(free.courseId, free.first.questionId, "a");
    free.session.skip(free.courseId, free.first.questionId);
    await free.session.idle();
    expect(retestsOf(free.db, free.courseId)).toEqual([]);

    for (let i = 0; i < 3; i++) s.session.hint(s.courseId, id, "b");
    const after = blockOf(s.session.skip(s.courseId, id) as NextResult);
    expect(retestsOf(s.db, s.courseId)).toEqual([{ typeId: s.typeId("ty1"), topicId: s.topicId("T1"), questionId: id }]);
    expect(questionById(s.db, id)).toMatchObject({ status: "ready", retest: false });
    await s.session.idle();
    expect(after.questionId).not.toBe(id);
    const { before, retest } = await untilRetest(s);
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(retest).toMatchObject({ type: "ty1", retest: true });
    expect(retest.questionId).not.toBe(id);
    await s.session.commit(s.courseId, retest.questionId, right(s.db, retest.questionId));
    expect(waiting(s)).toEqual([]);
    await s.session.idle();

    // The side chat, then swapped out by opening another question.
    const c = await started(world(three));
    expect(await c.session.chat(c.courseId, c.first.questionId, "What is a rod?")).toHaveProperty("reply");
    const other = readyQuestions(c.db, c.courseId)[0]!;
    c.session.open(c.courseId, other.id);
    expect(retestsOf(c.db, c.courseId)).toEqual([{ typeId: c.typeId("ty1"), topicId: c.topicId("T1"), questionId: c.first.questionId }]);
    await c.session.idle();
  });

  it("reporting the first missed block keeps the type queued for a later miss, and not for one a retest already answered for", async () => {
    const s = await started(world([{ name: "T1", types: ["ty1"] }]));
    const a = await answer(s, () => wrong);
    const b = await answer(s, () => wrong);
    expect(retestsOf(s.db, s.courseId).map((r) => r.questionId)).toEqual([a.block.questionId]);
    s.session.report(s.courseId, a.block.questionId);
    expect(retestsOf(s.db, s.courseId).map((r) => r.questionId)).toEqual([b.block.questionId]);
    // The retest of the type is committed right: it answers for the miss before it.
    const { retest } = await untilRetest(s);
    await s.session.commit(s.courseId, retest.questionId, right(s.db, retest.questionId));
    await s.session.idle();
    expect(waiting(s)).toEqual([]);
    const c = await answer(s, () => wrong);
    expect(c.block.retest).toBe(false);
    expect(retestsOf(s.db, s.courseId).map((r) => r.questionId)).toEqual([c.block.questionId]);
    s.session.report(s.courseId, c.block.questionId);
    expect(waiting(s)).toEqual([]);
  });

  it("reporting the missed block removes its retest", async () => {
    const s = await started(world(three));
    const missed = await answer(s, () => wrong);
    expect(waiting(s)).toEqual([s.typeId("ty1")]);
    expect(s.session.report(s.courseId, missed.block.questionId)).toEqual({ ok: true });
    expect(waiting(s)).toEqual([]);
    for (let i = 0; i < 5; i++) expect((await answer(s, (id) => right(s.db, id))).block.retest).toBe(false);
  });

  describe("self-marking", () => {
    const written: Part = { kind: "self_marked", label: "b", prompt: "Explain.", answer: "MODEL", steps: ["w"], decidingStep: "w" };
    const block: Block = { setup: "own mark", parts: [pickRight, written] };
    const answers = (selfMark: boolean): Answer[] => [{ label: "a", choice: 1 }, { label: "b", text: "mine", selfMark }];

    it("a part waiting for the student's mark queues nothing; marking it wrong queues the type", async () => {
      const s = byHand(world());
      const { id, feedback } = await s.commitBlock("T1", "ty1", block, answers(false));
      expect(feedback.retestQueued).toBe(false);
      expect(waiting(s)).toEqual([]);
      const marked = s.session.selfMark(s.courseId, id, "b", false) as Feedback;
      expect(marked.retestQueued).toBe(true);
      expect(questionById(s.db, id)?.result).toEqual(marked);
      expect(waiting(s)).toEqual([s.typeId("ty1")]);
      await s.session.idle();
      expect(readyQuestions(s.db, s.courseId).some((q) => q.typeId === s.typeId("ty1") && q.id > id)).toBe(true);
    });

    it("marking it right queues nothing, and another wrong part still does", async () => {
      const s = byHand(world());
      const good = await s.commitBlock("T1", "ty1", block, answers(false));
      expect((s.session.selfMark(s.courseId, good.id, "b", true) as Feedback).retestQueued).toBe(false);
      expect(waiting(s)).toEqual([]);
      const bad = await s.commitBlock("T2", "ty2", block, [{ label: "a", choice: 0 }, { label: "b", text: "mine", selfMark: false }]);
      expect(bad.feedback.retestQueued).toBe(true);
      expect((s.session.selfMark(s.courseId, bad.id, "b", true) as Feedback).retestQueued).toBe(true);
      expect(waiting(s)).toEqual([s.typeId("ty2")]);
      await s.session.idle();
    });
  });});

describe("hints", () => {
  const three = [{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }];
  const rungs = (n: number, upTo: number) => Array.from({ length: upTo }, (_, i) => `HINT-${n}-${i + 1}`);
  const numberOf = (db: Db, questionId: number) => Number(/block (\d+)/.exec(questionById(db, questionId)!.block.setup)![1]);
  const hinted = (label: string, hints?: string[]): Part => ({ ...pickRight, label, ...(hints ? { hints } : {}) });
  type Started = Awaited<ReturnType<typeof started>>;
  /** Asks for `count` rungs on part `label` of the block being answered. */
  const ask = (s: Started, questionId: number, label: string, count: number) => {
    for (let i = 0; i < count; i++) s.session.hint(s.courseId, questionId, label);
  };

  it("each ask shows the next rung of that part only, with the ones before it, and makes no request", async () => {
    const s = await started();
    const id = s.first.questionId;
    const n = numberOf(s.db, id);
    const sent = s.fake.sent.length;
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ label: "a", shown: rungs(n, 1), left: 3, more: true });
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ label: "a", shown: rungs(n, 2), left: 2, more: true });
    expect(s.session.hint(s.courseId, id, "b")).toEqual({ label: "b", shown: rungs(n, 1), left: 3, more: true });
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ label: "a", shown: rungs(n, 3), left: 1, more: true });
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ label: "a", shown: rungs(n, 4), left: 0, more: false });
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ label: "a", shown: rungs(n, 4), left: 0, more: false });
    expect(s.fake.sent).toHaveLength(sent);
    expect(questionById(s.db, id)?.hintsShown).toEqual({ a: 4, b: 1 });
  });

  it("the block carries the rungs shown and how many are left, and nothing of the others, also in a new session", async () => {
    const s = await started();
    const id = s.first.questionId;
    const n = numberOf(s.db, id);
    expect(JSON.stringify(s.first)).not.toContain("HINT-");
    ask(s, id, "b", 2);
    const again = makeSession(s.db, new DrillAsk().ask, clock());
    for (const session of [s.session, again]) {
      const block = blockOf(session.next(s.courseId));
      expect(block.parts.map((p) => p.hints)).toEqual([{ shown: [], left: 4 }, { shown: rungs(n, 2), left: 2 }]);
      expect(JSON.stringify(block)).not.toContain(`HINT-${n}-3`);
      expect(JSON.stringify(block)).not.toContain("SECRET");
    }
    expect(again.hint(s.courseId, id, "b")).toMatchObject({ shown: rungs(n, 3), left: 1 });
  });

  it("only the block being answered gives hints, and only for its own parts", async () => {
    const s = await started();
    const id = s.first.questionId;
    const ready = readyQuestions(s.db, s.courseId)[0]!.id;
    expect(s.session.hint(s.courseId, id, "z")).toEqual({ error: "bad label" });
    expect(s.session.hint(s.courseId, ready, "a")).toEqual({ error: "not current" });
    expect(s.session.hint(s.courseId + 1, id, "a")).toEqual({ error: "not current" });
    expect(s.session.hint(s.courseId, 9999, "a")).toEqual({ error: "not current" });
    await s.session.commit(s.courseId, id, wrong);
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ error: "not current" });
    expect(questionById(s.db, ready)?.hintsShown).toEqual({});
    expect(questionById(s.db, id)?.hintsShown).toEqual({});
    await s.session.idle();
  });

  it("a part with no hints, as on a question stored before them, gives none", async () => {
    const w = byHand(world());
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("ty1"), figureId: null, difficulty: "exam",
      block: { setup: "old", parts: [pickRight] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    expect(blockOf(w.session.next(w.courseId)).parts[0]!.hints).toEqual({ shown: [], left: 0 });
    expect(w.session.hint(w.courseId, id, "a")).toEqual({ label: "a", shown: [], left: 0, more: false });
    expect(questionById(w.db, id)?.hintsShown).toEqual({});
    const feedback = feedbackOf(await w.session.commit(w.courseId, id, picked(1)));
    expect(feedback).not.toHaveProperty("hint");
    expect(feedback.retestQueued).toBe(false);
  });

  it("a skipped block keeps its rungs when it is opened again", async () => {
    const s = await started();
    const id = s.first.questionId;
    const n = numberOf(s.db, id);
    ask(s, id, "a", 3);
    s.session.skip(s.courseId, id);
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ error: "not current" });
    const opened = s.session.open(s.courseId, id);
    expect(opened).toMatchObject({ state: "block", block: { questionId: id, parts: [{ hints: { shown: rungs(n, 3), left: 1 } }, { hints: { shown: [], left: 4 } }] } });
    const done = feedbackOf(await s.session.commit(s.courseId, id, right(s.db, id)));
    expect(done.hint).toEqual({ rung: 3, label: "a" });
    await s.session.idle();
  });

  it("rungs 1 and 2 are free: the deepest is stored, and nothing else changes", async () => {
    const s = await started(world(three));
    ask(s, s.first.questionId, "b", 2);
    ask(s, s.first.questionId, "a", 1);
    const a = await answer(s, (id) => right(s.db, id));
    expect(a.feedback).toMatchObject({ evidence: "correct", retestQueued: false, hint: { rung: 2, label: "b" } });
    expect(questionById(s.db, a.block.questionId)?.result).toEqual(a.feedback);
    expect(retestsOf(s.db, s.courseId)).toEqual([]);
    expect(levelsOf(s.db, s.courseId).find((l) => l.name === "T1")?.streak).toEqual([{ evidence: "correct", typeId: s.typeId("ty1"), difficulty: "exam" }]);
    const plain = await answer(s, (id) => right(s.db, id));
    expect(plain.feedback).not.toHaveProperty("hint");
  });

  it("the retest rule takes the hint: a block answered with one needs a retest whatever its parts", () => {
    const part = (right: boolean) => ({ right, reason: "r" });
    expect(needsRetest([part(true)], false)).toBe(false);
    expect(needsRetest([part(true)], true)).toBe(true);
    expect(needsRetest([part(false)], true)).toBe(true);
    expect(hintUse({ setup: "s", parts: [hinted("a", ["1", "2", "3", "4"]), hinted("b", ["1", "2", "3", "4"]), hinted("c")] }, { a: 2, b: 2, c: 3, z: 4 }))
      .toEqual({ rung: 2, label: "a" });
    expect(hintUse({ setup: "s", parts: [hinted("a", ["1", "2"])] }, { a: 4 })).toEqual({ rung: 2, label: "a" });
    expect(hintUse({ setup: "s", parts: [hinted("a", ["1", "2", "3", "4"])] }, {})).toBeNull();
    expect([withHint({ hint: { rung: 2, label: "a" } }), withHint({ hint: { rung: 3, label: "a" } }), withHint({}), withHint(null)]).toEqual([false, true, false, false]);
  });

  it("a block answered right after rung 3 queues a retest of its type, which comes back as a new block", async () => {
    const s = await started(world(three));
    ask(s, s.first.questionId, "a", 3);
    const a = await answer(s, (id) => right(s.db, id));
    expect(a.feedback).toMatchObject({ evidence: "correct", retestQueued: true, hint: { rung: 3, label: "a" } });
    expect(retestsOf(s.db, s.courseId).map((r) => r.typeId)).toEqual([s.typeId("ty1")]);
    expect(levelsOf(s.db, s.courseId).find((l) => l.name === "T1")?.streak).toEqual([
      { evidence: "correct", typeId: s.typeId("ty1"), difficulty: "exam", hint: true },
    ]);
    let retest: StudentBlock | null = null;
    for (let i = 0; i < 8 && retest === null; i++) {
      const block = blockOf(s.session.next(s.courseId));
      if (block.retest) retest = block;
      else await answer(s, (id) => right(s.db, id));
    }
    expect(retest).toMatchObject({ type: "ty1", retest: true });
    expect(retest!.questionId).not.toBe(a.block.questionId);
    // Answered without a hint, the retest queues nothing.
    const done = await answer(s, (id) => right(s.db, id));
    expect(done.feedback).toMatchObject({ retestQueued: false });
    expect(done.feedback).not.toHaveProperty("hint");
    expect(retestsOf(s.db, s.courseId)).toEqual([]);
  });

  const helped = ["look", "kind", "rule", "first step"];
  /** Serves a hand-made one-part block of the type on T1, shows `shown` rungs, and commits the right answer. */
  async function byHandWith(w: ReturnType<typeof byHand>, typeName: string, setup: string, shown: number) {
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId(typeName), figureId: null, difficulty: "exam",
      block: { setup, parts: [hinted("a", helped)] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    for (let i = 0; i < shown; i++) w.session.hint(w.courseId, id, "a");
    const feedback = feedbackOf(await w.session.commit(w.courseId, id, picked(1)));
    await w.session.idle();
    return { id, feedback };
  }
  const levelOfT1 = (w: ReturnType<typeof byHand>) => levelsOf(w.db, w.courseId).find((l) => l.name === "T1")!.level;

  it("two correct blocks go up when at most one used a hint, and not when both did", async () => {
    const one = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
    await byHandWith(one, "ty1", "one", 4);
    expect((await byHandWith(one, "ty1b", "two", 2)).feedback.level).toEqual({ topic: "T1", before: 2, after: 3 });

    const both = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
    await byHandWith(both, "ty1", "one", 3);
    expect((await byHandWith(both, "ty1b", "two", 3)).feedback.level).toEqual({ topic: "T1", before: 2, after: 2 });
    expect((await byHandWith(both, "ty1", "three", 0)).feedback.level).toEqual({ topic: "T1", before: 2, after: 3 });
  });

  it("moving to level 4 needs both blocks without a hint", async () => {
    const w = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
    setLevel(w.db, w.courseId, w.topicId("T1"), 3, []);
    await byHandWith(w, "ty1", "one", 0);
    expect((await byHandWith(w, "ty1b", "two", 3)).feedback.level.after).toBe(3);
    expect((await byHandWith(w, "ty1b", "three", 0)).feedback.level.after).toBe(4);
  });

  it("a report replays the level with each block's stored hint", async () => {
    const w = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
    const first = await byHandWith(w, "ty1", "one", 3);
    await byHandWith(w, "ty1b", "two", 3);
    const third = await byHandWith(w, "ty1", "three", 0);
    expect(levelOfT1(w)).toBe(3);
    // Without the block answered alone, the two with a hint do not carry the level.
    expect(w.session.report(w.courseId, third.id)).toEqual({ ok: true });
    expect(levelOfT1(w)).toBe(2);
    expect(levelsOf(w.db, w.courseId).find((l) => l.name === "T1")!.streak.map((e) => e.hint)).toEqual([true, true]);
    // Reporting a block answered with a hint takes its retest off the queue.
    expect(retestsOf(w.db, w.courseId).map((r) => r.questionId)).toContain(first.id);
    w.session.report(w.courseId, first.id);
    expect(retestsOf(w.db, w.courseId).map((r) => r.questionId)).not.toContain(first.id);
  });

  it("a self-mark keeps the block's hint: its retest stays, and the replayed level counts it as helped", async () => {
    const w = byHand(world([{ name: "T1", types: ["ty1", "ty1b"] }]));
    const written: Part = { kind: "self_marked", label: "b", prompt: "Explain.", answer: "MODEL-SOLUTION", steps: ["w"], decidingStep: "w", hints: helped };
    await byHandWith(w, "ty1", "one", 3);
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("ty1b"), figureId: null, difficulty: "exam",
      block: { setup: "two", parts: [pickRight, written] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    for (let i = 0; i < 4; i++) w.session.hint(w.courseId, id, "b");
    await w.session.commit(w.courseId, id, [{ label: "a", choice: 1 }, { label: "b", text: "mine", selfMark: false }]);
    const marked = w.session.selfMark(w.courseId, id, "b", true) as Feedback;
    expect(marked).toMatchObject({ evidence: "correct", retestQueued: true, hint: { rung: 4, label: "b" }, level: { before: 2, after: 2 } });
    expect(retestsOf(w.db, w.courseId).map((r) => r.typeId)).toContain(w.typeId("ty1b"));
    await w.session.idle();
  });

  it("no rung is shown while the block's answers are being graded", async () => {
    const s = await started();
    const id = s.first.questionId;
    let release = () => {};
    vi.mocked(gradeBlock).mockImplementationOnce(async (args) => {
      await new Promise<void>((go) => (release = go));
      return (await vi.importActual<typeof import("../src/drill/grade.js")>("../src/drill/grade.js")).gradeBlock(args);
    });
    const committing = s.session.commit(s.courseId, id, right(s.db, id));
    expect(s.session.hint(s.courseId, id, "a")).toEqual({ error: "not current" });
    release();
    expect(feedbackOf(await committing)).not.toHaveProperty("hint");
    await s.session.idle();
  });
});

describe("side chat", () => {
  const KEY_WORDS = /correct choice|correct answer|model answer|worked steps|deciding step|mistake|tolerance|official/i;
  const said = (r: Awaited<ReturnType<ReturnType<typeof makeSession>["chat"]>>) => {
    if ("error" in r) throw new Error(`expected a reply, got ${r.error}`);
    return r;
  };
  const one = [{ name: "T1", types: ["ty1", "ty1b"] }];
  const streakOf = (w: { db: Db; courseId: number }) => levelsOf(w.db, w.courseId).find((l) => l.name === "T1")!.streak;

  it("before the commit the request holds what the student sees and nothing of the key, the hints or the references' answers", async () => {
    const w = world(undefined, 1);
    const file = join(tmpDir(), "fig.png");
    writeFileSync(file, await makePng(8, 8, [[1, 1, 4, 4]]));
    for (const id of w.figureIds) updateFigure(w.db, id, { imagePath: file });
    w.db.transaction(() => {
      for (const part of questionsOf(w.db, 1).flatMap((q) => q.parts)) setPartAnswers(w.db, part.id, { officialAnswer: "SECRET-OFFICIAL", officialSteps: ["SECRET-OFFICIAL-STEP"] });
    })();
    const s = await started(w);
    const id = s.first.questionId;
    expect(s.first.chat).toEqual([]);
    // Every hint of part (a) is on the page; none of them goes to the chat.
    for (let i = 0; i < 4; i++) s.session.hint(s.courseId, id, "a");
    const result = said(await s.session.chat(s.courseId, id, "What does length mean here?"));
    expect(result).toEqual({
      reply: "CHAT-REPLY",
      exchanges: [{ role: "student", text: "What does length mean here?", beforeCommit: true }, { role: "tutor", text: "CHAT-REPLY", beforeCommit: true }],
    });
    expect(JSON.stringify(result)).not.toMatch(/SECRET|HINT-/);
    const request = s.fake.chats[0]!;
    expect(request).toMatchObject({ step: "chat", courseId: s.courseId, effort: "low", maxTokens: 2000 });
    expect(request.content[0]).toEqual({ type: "image", path: file });
    const text = textOf(request);
    const row = questionById(s.db, id)!;
    for (const piece of [row.block.setup, "Which is right?", "$3$", "$5$", "$7$", "Find the length.", "answered in m", "What does length mean here?"]) expect(text).toContain(piece);
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("HINT-");
    expect(text).not.toMatch(KEY_WORDS);
    expect(text).not.toContain(String(valueOf(s.db, id)));
    for (const part of row.block.parts) {
      for (const secret of [...part.steps, part.decidingStep, ...(part.hints ?? [])]) expect(text).not.toContain(secret);
    }
  });

  it("after the commit the request holds the key, the steps, the mistakes and the student's marked answers", async () => {
    const s = await started();
    const id = s.first.questionId;
    await s.session.commit(s.courseId, id, wrong);
    const result = said(await s.session.chat(s.courseId, id, "Why is $3$ wrong?"));
    expect(result.exchanges).toEqual([{ role: "student", text: "Why is $3$ wrong?", beforeCommit: false }, { role: "tutor", text: "CHAT-REPLY", beforeCommit: false }]);
    const text = textOf(s.fake.chats[0]!);
    for (const piece of [
      "SECRET-STEP-1", "SECRET-DECIDING-1", "SECRET-MISTAKE-1-1", "SECRET-MISTAKE-1-3", "Correct choice: 2. $5$", `Correct answer: ${valueOf(s.db, id)} m`,
      "The student answered: $3$", "Marked: wrong", "Why is $3$ wrong?",
    ]) expect(text).toContain(piece);
    await s.session.idle();
  });

  it("a message before the commit counts as help: the level rule takes it as a hint and the type is retested", async () => {
    const s = await started(world([{ name: "T1", types: ["ty1"] }, { name: "T2", types: ["ty2"] }, { name: "T3", types: ["ty3"] }]));
    said(await s.session.chat(s.courseId, s.first.questionId, "What is a rod?"));
    const a = await answer(s, (id) => right(s.db, id));
    expect(a.feedback).toMatchObject({ evidence: "correct", retestQueued: true, chat: true });
    expect(a.feedback).not.toHaveProperty("hint");
    expect(retestsOf(s.db, s.courseId).map((r) => r.typeId)).toEqual([s.typeId("ty1")]);
    expect(streakOf(s)).toEqual([{ evidence: "correct", typeId: s.typeId("ty1"), difficulty: "exam", hint: true }]);
    expect(withHint(questionById(s.db, a.block.questionId)!.result)).toBe(true);
    expect([withHint({ chat: true }), withHint({ chat: false }), withHint({ hint: { rung: 2, label: "a" }, chat: true })]).toEqual([true, false, true]);
  });

  /** Serves a hand-made block of the type on T1, sends a chat message before or after committing the right answer. */
  async function chatted(w: ReturnType<typeof byHand>, typeName: string, setup: string, when: "before" | "after" | "never") {
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId(typeName), figureId: null, difficulty: "exam",
      block: { setup, parts: [pickRight] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    if (when === "before") said(await w.session.chat(w.courseId, id, `asked on ${setup}`));
    const feedback = feedbackOf(await w.session.commit(w.courseId, id, picked(1)));
    if (when === "after") said(await w.session.chat(w.courseId, id, `asked on ${setup}`));
    await w.session.idle();
    return { id, feedback };
  }

  it("two correct blocks that both asked the chat first do not raise the level; a hint and a chat on one block are both reported", async () => {
    const w = byHand(world(one));
    await chatted(w, "ty1", "one", "before");
    expect((await chatted(w, "ty1b", "two", "before")).feedback.level).toEqual({ topic: "T1", before: 2, after: 2 });
    expect((await chatted(w, "ty1", "three", "never")).feedback.level).toEqual({ topic: "T1", before: 2, after: 3 });
    // A report replays the level from the stored results, which keep the chat flag.
    const helped = ["look", "kind", "rule", "first step"];
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("ty1"), figureId: null, difficulty: "exam",
      block: { setup: "four", parts: [{ ...pickRight, hints: helped }] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    w.session.hint(w.courseId, id, "a");
    said(await w.session.chat(w.courseId, id, "and this?"));
    expect(feedbackOf(await w.session.commit(w.courseId, id, picked(1)))).toMatchObject({ hint: { rung: 1, label: "a" }, chat: true, retestQueued: true });
    await w.session.idle();
  });

  it("a message after the commit changes nothing: no retest, the same stored result, the same level and streak", async () => {
    const w = byHand(world(one));
    const done = await chatted(w, "ty1", "one", "after");
    expect(done.feedback).toMatchObject({ evidence: "correct", retestQueued: false });
    expect(done.feedback).not.toHaveProperty("chat");
    expect(questionById(w.db, done.id)!.result).toEqual(done.feedback);
    expect(retestsOf(w.db, w.courseId)).toEqual([]);
    expect(streakOf(w)).toEqual([{ evidence: "correct", typeId: w.typeId("ty1"), difficulty: "exam" }]);
    expect(chatOf(w.db, done.id).map((e) => e.beforeCommit)).toEqual([false]);
    // Asked after the commit on both blocks, the level still goes up as for two blocks answered alone.
    expect((await chatted(w, "ty1b", "two", "after")).feedback.level).toEqual({ topic: "T1", before: 2, after: 3 });
  });

  it("the chat belongs to its block: shown again by next, open and a new session, and empty on another block", async () => {
    const s = await started();
    const id = s.first.questionId;
    said(await s.session.chat(s.courseId, id, "first"));
    s.fake.chatReply = { reply: "SECOND-REPLY" };
    said(await s.session.chat(s.courseId, id, "second"));
    const turns = [
      { role: "student", text: "first", beforeCommit: true }, { role: "tutor", text: "CHAT-REPLY", beforeCommit: true },
      { role: "student", text: "second", beforeCommit: true }, { role: "tutor", text: "SECOND-REPLY", beforeCommit: true },
    ];
    expect(blockOf(s.session.next(s.courseId)).chat).toEqual(turns);
    // The second request carried the first exchange.
    expect(textOf(s.fake.chats[1]!)).toContain("Student: first\nYou: CHAT-REPLY");
    const again = makeSession(s.db, s.fake.ask, s.now);
    expect(blockOf(again.next(s.courseId)).chat).toEqual(turns);
    await again.commit(s.courseId, id, right(s.db, id));
    said(await again.chat(s.courseId, id, "third"));
    const after = [...turns, { role: "student", text: "third", beforeCommit: false }, { role: "tutor", text: "SECOND-REPLY", beforeCommit: false }];
    expect(again.open(s.courseId, id)).toMatchObject({ state: "done", block: { questionId: id, chat: after } });
    const next = blockOf(again.next(s.courseId));
    expect(next.questionId).not.toBe(id);
    expect(next.chat).toEqual([]);
    await again.idle();
  });

  it("only the last six turns of the block's chat go with a message", async () => {
    const s = await started();
    for (let i = 1; i <= 5; i++) said(await s.session.chat(s.courseId, s.first.questionId, `MESSAGE-${i}`));
    const text = textOf(s.fake.chats[4]!);
    expect(text).not.toContain("MESSAGE-1");
    for (const i of [2, 3, 4, 5]) expect(text).toContain(`MESSAGE-${i}`);
  });

  it("only a block being answered or committed can be asked about, in its own course", async () => {
    const s = await started();
    const id = s.first.questionId;
    const ready = readyQuestions(s.db, s.courseId)[0]!.id;
    for (const [courseId, questionId] of [[s.courseId, ready], [s.courseId + 1, id], [s.courseId, 9999]] as const) {
      expect(await s.session.chat(courseId, questionId, "hello")).toEqual({ error: "not allowed" });
    }
    await s.session.commit(s.courseId, id, right(s.db, id));
    s.session.report(s.courseId, id);
    expect(await s.session.chat(s.courseId, id, "hello")).toEqual({ error: "not allowed" });
    expect(s.fake.chats).toEqual([]);
    await s.session.idle();
  });

  it("one message at a time per block, and none while its answers are being graded", async () => {
    const s = await started();
    const id = s.first.questionId;
    s.fake.hold();
    const first = s.session.chat(s.courseId, id, "first");
    expect(await s.session.chat(s.courseId, id, "second")).toEqual({ error: "busy" });
    s.fake.release();
    said(await first);
    expect(chatOf(s.db, id).map((e) => e.asked)).toEqual(["first"]);

    let release = () => {};
    vi.mocked(gradeBlock).mockImplementationOnce(async (args) => {
      await new Promise<void>((go) => (release = go));
      return (await vi.importActual<typeof import("../src/drill/grade.js")>("../src/drill/grade.js")).gradeBlock(args);
    });
    const committing = s.session.commit(s.courseId, id, right(s.db, id));
    expect(await s.session.chat(s.courseId, id, "during")).toEqual({ error: "busy" });
    release();
    await committing;
    said(await s.session.chat(s.courseId, id, "after"));
    await s.session.idle();
  });

  it("over the spend ceiling, or with a reply that is cut short, not JSON or empty, nothing is stored and nothing counts", async () => {
    const s = await started();
    const id = s.first.questionId;
    s.fake.overCeiling = true;
    expect(await s.session.chat(s.courseId, id, "hello")).toEqual({ error: "over ceiling" });
    s.fake.overCeiling = false;
    for (const bad of [new StoppedEarly("max_tokens"), new ReplyNotJson("not JSON"), { reply: "  " }, { answer: "x" }]) {
      s.fake.chatReply = bad;
      expect(await s.session.chat(s.courseId, id, "hello")).toEqual({ error: "bad reply" });
    }
    s.fake.chatReply = new Error("network down");
    await expect(s.session.chat(s.courseId, id, "hello")).rejects.toThrow("network down");
    expect(chatOf(s.db, id)).toEqual([]);
    // Failed messages are no help, and the block can be asked about again.
    s.fake.chatReply = { reply: "fine" };
    const a = await answer(s, (q) => right(s.db, q));
    expect(a.feedback).not.toHaveProperty("chat");
    expect(a.feedback.retestQueued).toBe(false);
    said(await s.session.chat(s.courseId, id, "hello"));
  });

  it("a commit that overtakes a message: the reply is kept as sent before the commit, and the graded block is not changed", async () => {
    const s = await started();
    const id = s.first.questionId;
    await s.session.idle();
    s.fake.hold();
    const asking = s.session.chat(s.courseId, id, "too late");
    const feedback = feedbackOf(await s.session.commit(s.courseId, id, right(s.db, id)));
    expect(feedback).toMatchObject({ evidence: "correct", retestQueued: false });
    expect(feedback).not.toHaveProperty("chat");
    s.fake.release();
    expect(said(await asking).exchanges).toEqual([{ role: "student", text: "too late", beforeCommit: true }, { role: "tutor", text: "CHAT-REPLY", beforeCommit: true }]);
    // The request was the one without the key.
    expect(textOf(s.fake.chats[0]!)).not.toContain("SECRET");
    await s.session.idle();
    expect(questionById(s.db, id)!.result).toEqual(feedback);
    expect(retestsOf(s.db, s.courseId)).toEqual([]);
    expect(streakOf(s)).toEqual([{ evidence: "correct", typeId: s.typeId("ty1"), difficulty: "exam" }]);
  });

  it("the writer of the next block on the topic is told what the student asked, and the writer of another topic is not", async () => {
    const w = world();
    const fake = new DrillAsk();
    const session = makeSession(w.db, fake.ask, clock());
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId("T1"), typeId: w.typeId("ty1"), figureId: null, difficulty: "exam",
      block: { setup: "by hand", parts: [pickRight] }, secondsToProduce: 1, createdAt: new Date(),
    });
    markServed(w.db, id, new Date());
    said(await session.chat(w.courseId, id, "What is\n a flux integral?"));
    await session.commit(w.courseId, id, picked(1));
    said(await session.chat(w.courseId, id, "Why the minus sign?"));
    await session.idle();
    for (let i = 0; i < 4; i++) {
      const block = blockOf(session.next(w.courseId));
      await session.commit(w.courseId, block.questionId, right(w.db, block.questionId));
      await session.idle();
    }
    const heading = "What this student asked the chat on this topic recently (write a question that exercises what they were unsure about; do not mention the chat):";
    const of = (topic: string) => fake.generated.map(textOf).filter((t) => t.includes(`Topic: ${topic}\n`));
    expect(of("T1").length).toBeGreaterThan(0);
    expect(of("T2").length).toBeGreaterThan(0);
    // The first T1 block was planned at the commit, before the second message; later ones have both, the newest first.
    for (const text of of("T1")) expect(text).toContain(`${heading}\n`);
    expect(of("T1")[0]).toContain(`${heading}\n  - What is a flux integral?\n\nDifficulty:`);
    expect(of("T1").length).toBeGreaterThan(1);
    expect(of("T1").at(-1)).toContain(`${heading}\n  - Why the minus sign?\n  - What is a flux integral?\n\nDifficulty:`);
    for (const text of of("T2")) expect(text).not.toContain("asked the chat");
  });
});
