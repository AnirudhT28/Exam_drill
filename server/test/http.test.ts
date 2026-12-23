import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/drill/session.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/drill/session.js")>();
  return { ...real, makeSession: vi.fn(real.makeSession) };
});

import { openDb, type Db } from "../src/db/open.js";
import {
  addPaper, addQuestion, addSpend, chatOf, commitQuestion, createCourse, focusOf, getSetting, mapOf, markServed, questionById, questionsOf, questionsOfCourse, replaceMap,
  replaceQuestions, reportQuestion, setSetting, updateFigure,
} from "../src/db/records.js";
import { makeSession } from "../src/drill/session.js";
import type { Feedback, NextResult } from "../src/drill/session.js";
import type { SetStatus, Sets, StartResult } from "../src/drill/sets.js";
import { makeApp } from "../src/http/app.js";
import { makeAsk, OverCeiling, StoppedEarly, type Ask, type AskRequest, type Send } from "../src/llm/ask.js";
import type { ExtractedFigure } from "../src/types.js";
import { makePng, tmpDir } from "./fixtures.js";

const textOf = (request: AskRequest) => request.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

/** Generates one new block per request (SECRET text in every key field) and verifies it. */
class FakeDrill {
  overCeiling = false;
  asked = 0;
  failGenerate = false;
  /** Every chat request's text, and what the next one is answered with (thrown when it is an Error). */
  chats: string[] = [];
  chatReply: unknown = { reply: "CHAT-REPLY with $x^2$" };
  /** While set, a chat request waits for it. */
  chatGate: Promise<void> | null = null;
  private made = 0;
  private keys = new Map<string, number>();
  ask: Ask = async (request) => {
    this.asked++;
    if (this.overCeiling) throw new OverCeiling("over");
    const text = textOf(request);
    if (request.step === "chat") {
      this.chats.push(text);
      if (this.chatGate) await this.chatGate;
      if (this.chatReply instanceof Error) throw this.chatReply;
      return this.chatReply;
    }
    if (request.step === "generate" && this.failGenerate) return { setup: "SECRET-SETUP", parts: [] };
    if (request.step === "generate") {
      const n = ++this.made;
      const setup = `Block ${n}: a rod of length $L = ${100 + n}$ m.`;
      this.keys.set(setup, 10 + n);
      const base = { steps: [`SECRET-STEP-${n}`], deciding_step: `SECRET-DECIDING-${n}`, hints: [1, 2, 3, 4].map((rung) => `HINT-${n}-${rung}`) };
      return {
        setup,
        parts: [
          {
            ...base, label: "a", prompt: "Which is right?", kind: "choice", choices: ["$3$", "$5$", "$7$"], correct_choice: 2,
            mistakes: [`SECRET-MISTAKE-${n}-1`, "", `SECRET-MISTAKE-${n}-3`], value: null, unit: "", tolerance: null, answer_text: "",
          },
          {
            ...base, label: "b", prompt: "Find the length.", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 10 + n,
            unit: "m", tolerance: 0.02, answer_text: "",
          },
        ],
      };
    }
    if (request.step === "verify") {
      const value = this.keys.get(/^Setup: (.*)$/m.exec(text)![1]!)!;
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
    throw new Error(`unexpected ${request.step}`);
  };
}

async function world(imagePath: string | null = "/fig.png") {
  const db = openDb(":memory:");
  const courseId = createCourse(db, "c").id;
  const paper = addPaper(db, { courseId, stem: "p1", kind: "blank", blankId: null, sha256: "aa", pdfPath: "p1.pdf" });
  const figure: ExtractedFigure = { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] };
  replaceQuestions(db, paper.id, [{
    ref: "1", firstNumber: 1, setup: "Reference.", figures: [figure],
    parts: [
      { label: "a", prompt: "Pick one.", kind: "choice" as const, choices: ["x", "y", "z"], points: 1, figures: [] },
      { label: "b", prompt: "Find it.", kind: "value" as const, choices: [], points: 1, figures: [] },
    ],
  }]);
  const figureId = questionsOf(db, paper.id).flatMap((q) => q.figures)[0]!.id;
  updateFigure(db, figureId, { verdict: "ok", imagePath, description: "A bowl closed by a flat disc." });
  replaceMap(db, courseId, { topics: [{ name: "T1", toolkit: [], usualMistakes: [], types: [{ name: "ty1", questionKeys: ["p1:1"] }] }] });
  return { db, courseId, figureId, typeId: mapOf(db, courseId).topics[0]!.types[0]!.id, topicId: mapOf(db, courseId).topics[0]!.id };
}

type World = Awaited<ReturnType<typeof world>>;

function setup(w: World, fake = new FakeDrill(), opts: { webDir?: string; port?: number; dataDir?: string; sets?: Sets } = {}) {
  const logs: string[] = [];
  const app = makeApp(w.db, fake.ask, { ...opts, log: (line) => logs.push(line) });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method, ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    });
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null, res };
  };
  return { app, call, logs, fake };
}

/** Polls next until a block shows. */
async function block(call: ReturnType<typeof setup>["call"], courseId: number) {
  for (let i = 0; i < 200; i++) {
    const r = await call("POST", `/courses/${courseId}/next`);
    if (r.json.state === "block") return r;
    await new Promise((go) => setTimeout(go, 5));
  }
  throw new Error("no block");
}

describe("http api", () => {
  it("lists courses with their topic and question counts", async () => {
    const w = await world();
    const r = await setup(w).call("GET", "/courses");
    expect(r.status).toBe(200);
    expect(r.json).toEqual([{ id: w.courseId, name: "c", topics: 1, questions: 1, mapped: false }]);
  });

  it("gives the map with levels, spend and ceiling", async () => {
    const w = await world();
    const r = await setup(w).call("GET", `/courses/${w.courseId}/map`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ topics: [{ topicId: w.topicId, name: "T1", share: 1, level: 2 }], spentThisMonth: 0, ceiling: 20, focus: [] });
  });

  it("next says preparing, then a block with no key material, and the same block again", async () => {
    const w = await world();
    const s = setup(w);
    const first = await s.call("POST", `/courses/${w.courseId}/next`);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ state: "preparing", topic: "T1" });
    const shown = await block(s.call, w.courseId);
    const row = questionById(w.db, shown.json.block.questionId)!;
    expect(shown.text).not.toContain("SECRET");
    for (const part of row.block.parts) for (const secret of [...part.steps, part.decidingStep]) expect(shown.text).not.toContain(secret);
    for (const name of ["correct", "answer", "steps", "decidingStep", "mistakes", "tolerance", "correctChoice", "yourChoice", "correctAnswer", "selfMarked", "yourAnswer"]) expect(shown.text).not.toContain(`"${name}"`);
    // The figure's description can name what each panel shows, so none of it leaves before commit.
    expect(shown.json.block.figure).toEqual({ id: w.figureId });
    expect(shown.text).not.toContain("A bowl closed by a flat disc.");
    expect(shown.text).not.toContain("description");
    const again = await s.call("POST", `/courses/${w.courseId}/next`);
    expect(again.json.block.questionId).toBe(shown.json.block.questionId);
  });

  it("hint shows one rung per call for the question being answered, and never anything from the key", async () => {
    const w = await world();
    const s = setup(w);
    const shown = await block(s.call, w.courseId);
    const id = shown.json.block.questionId as number;
    expect(shown.text).not.toContain("HINT-");
    expect(shown.json.block.parts.map((p: { hints: unknown }) => p.hints)).toEqual([{ shown: [], left: 4 }, { shown: [], left: 4 }]);
    await (vi.mocked(makeSession).mock.results.at(-1)!.value as ReturnType<typeof makeSession>).idle();
    const asked = s.fake.asked;
    const path = `/courses/${w.courseId}/hint`;
    const replies = [];
    for (let i = 0; i < 5; i++) replies.push(await s.call("POST", path, { questionId: id, label: "a" }));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(replies.map((r) => r.json)).toEqual([
      { label: "a", shown: ["HINT-1-1"], left: 3, more: true },
      { label: "a", shown: ["HINT-1-1", "HINT-1-2"], left: 2, more: true },
      { label: "a", shown: ["HINT-1-1", "HINT-1-2", "HINT-1-3"], left: 1, more: true },
      { label: "a", shown: ["HINT-1-1", "HINT-1-2", "HINT-1-3", "HINT-1-4"], left: 0, more: false },
      { label: "a", shown: ["HINT-1-1", "HINT-1-2", "HINT-1-3", "HINT-1-4"], left: 0, more: false },
    ]);
    // A hint is read from the stored question: no model request.
    expect(s.fake.asked).toBe(asked);
    const row = questionById(w.db, id)!;
    for (const r of replies) {
      expect(r.text).not.toContain("SECRET");
      for (const part of row.block.parts) for (const secret of [...part.steps, part.decidingStep]) expect(r.text).not.toContain(secret);
      for (const name of ["correct", "answer", "steps", "decidingStep", "mistakes", "tolerance", "hints"]) expect(r.text).not.toContain(`"${name}"`);
    }
    // The block shown again carries the rungs asked for and nothing of part b's.
    const again = await s.call("POST", `/courses/${w.courseId}/next`);
    expect(again.json.block.parts.map((p: { hints: unknown }) => p.hints)).toEqual([
      { shown: ["HINT-1-1", "HINT-1-2", "HINT-1-3", "HINT-1-4"], left: 0 }, { shown: [], left: 4 },
    ]);
    expect(again.text).not.toContain("SECRET");
  });

  it("two hint requests at once show two rungs, in order, with none skipped", async () => {
    const w = await world();
    const s = setup(w);
    const id = (await block(s.call, w.courseId)).json.block.questionId as number;
    const body = { questionId: id, label: "b" };
    const both = await Promise.all([1, 2, 3].map(() => s.call("POST", `/courses/${w.courseId}/hint`, body)));
    expect(both.map((r) => r.json.shown.length).sort()).toEqual([1, 2, 3]);
    expect(questionById(w.db, id)!.hintsShown).toEqual({ b: 3 });
    expect((await s.call("POST", `/courses/${w.courseId}/hint`, body)).json).toMatchObject({ shown: ["HINT-1-1", "HINT-1-2", "HINT-1-3", "HINT-1-4"], more: false });
  });

  it("hint refuses a question that is not being answered, an unknown part and a malformed body", async () => {
    const w = await world();
    const s = setup(w);
    const id = (await block(s.call, w.courseId)).json.block.questionId as number;
    const path = `/courses/${w.courseId}/hint`;
    expect((await s.call("POST", path, { questionId: id, label: "z" })).status).toBe(400);
    expect((await s.call("POST", path, { questionId: id })).status).toBe(400);
    expect((await s.call("POST", path, { questionId: "1", label: "a" })).status).toBe(400);
    expect((await s.call("POST", `/courses/999/hint`, { questionId: id, label: "a" })).status).toBe(404);
    const other = await s.call("POST", path, { questionId: id + 999, label: "a" });
    expect([other.status, other.json]).toEqual([409, { error: "not current" }]);
    await s.call("POST", path, { questionId: id, label: "a" });
    await s.call("POST", path, { questionId: id, label: "a" });
    await s.call("POST", path, { questionId: id, label: "a" });
    const value = (questionById(w.db, id)!.block.parts[1] as { answer: number }).answer;
    const done = await s.call("POST", `/courses/${w.courseId}/commit`, { questionId: id, answers: [{ label: "a", choice: 1 }, { label: "b", text: String(value) }] });
    expect(done.json).toMatchObject({ evidence: "correct", hint: { rung: 3, label: "a" }, retestQueued: true });
    const after = await s.call("POST", path, { questionId: id, label: "a" });
    expect([after.status, after.json]).toEqual([409, { error: "not current" }]);
    expect(after.text).not.toContain("HINT-");
  });

  describe("side chat", () => {
    const rightAnswers = (w: World, id: number) => {
      const value = (questionById(w.db, id)!.block.parts[1] as { answer: number }).answer;
      return { questionId: id, answers: [{ label: "a", choice: 1 }, { label: "b", text: String(value) }] };
    };

    it("answers a message about the question being answered with the reply and the whole chat, and nothing from the key", async () => {
      const w = await world();
      const s = setup(w);
      const shown = await block(s.call, w.courseId);
      const id = shown.json.block.questionId as number;
      expect(shown.json.block.chat).toEqual([]);
      const path = `/courses/${w.courseId}/chat`;
      const one = await s.call("POST", path, { questionId: id, message: "  What is a rod?  " });
      expect(one.status).toBe(200);
      expect(one.json).toEqual({
        reply: "CHAT-REPLY with $x^2$",
        exchanges: [{ role: "student", text: "What is a rod?", beforeCommit: true }, { role: "tutor", text: "CHAT-REPLY with $x^2$", beforeCommit: true }],
      });
      const two = await s.call("POST", path, { questionId: id, message: "And a length?" });
      expect(two.json.exchanges.map((t: { text: string }) => t.text)).toEqual(["What is a rod?", "CHAT-REPLY with $x^2$", "And a length?", "CHAT-REPLY with $x^2$"]);
      const again = await s.call("POST", `/courses/${w.courseId}/next`);
      expect(again.json.block.chat).toEqual(two.json.exchanges);
      for (const r of [one, two, again]) {
        expect(r.text).not.toMatch(/SECRET|HINT-/);
        for (const name of ["correct", "answer", "steps", "decidingStep", "mistakes", "tolerance"]) expect(r.text).not.toContain(`"${name}"`);
      }
      // What was sent for them held no key either.
      expect(s.fake.chats).toHaveLength(2);
      for (const text of s.fake.chats) expect(text).not.toMatch(/SECRET|HINT-/);
      expect(s.fake.chats[1]).toContain("Student: What is a rod?");
    });

    it("a message before the commit makes the question one answered with help; the chat survives a restart and is read back with the marking", async () => {
      const w = await world();
      const s = setup(w);
      const id = (await block(s.call, w.courseId)).json.block.questionId as number;
      await s.call("POST", `/courses/${w.courseId}/chat`, { questionId: id, message: "before" });
      const done = await s.call("POST", `/courses/${w.courseId}/commit`, rightAnswers(w, id));
      expect(done.json).toMatchObject({ evidence: "correct", chat: true, retestQueued: true });
      const after = await s.call("POST", `/courses/${w.courseId}/chat`, { questionId: id, message: "after" });
      expect(after.status).toBe(200);
      expect(s.fake.chats[1]).toContain("SECRET-STEP-1");
      // A new server on the same database.
      const restarted = setup(w, s.fake);
      const opened = await restarted.call("POST", `/courses/${w.courseId}/open`, { questionId: id });
      expect(opened.json).toMatchObject({ state: "done", feedback: { chat: true } });
      expect(opened.json.block.chat).toEqual([
        { role: "student", text: "before", beforeCommit: true }, { role: "tutor", text: "CHAT-REPLY with $x^2$", beforeCommit: true },
        { role: "student", text: "after", beforeCommit: false }, { role: "tutor", text: "CHAT-REPLY with $x^2$", beforeCommit: false },
      ]);
      const more = await restarted.call("POST", `/courses/${w.courseId}/chat`, { questionId: id, message: "once more" });
      expect(more.json.exchanges).toHaveLength(6);
    });

    it("refuses a malformed body with 400, an unknown course with 404 and a question that cannot be asked about with 409", async () => {
      const w = await world();
      const s = setup(w);
      const id = (await block(s.call, w.courseId)).json.block.questionId as number;
      await (vi.mocked(makeSession).mock.results.at(-1)!.value as ReturnType<typeof makeSession>).idle();
      const path = `/courses/${w.courseId}/chat`;
      for (const body of [{ questionId: id }, { questionId: id, message: "   " }, { questionId: id, message: 7 }, { questionId: id, message: "x".repeat(1001) }, { questionId: "1", message: "hello" }, { message: "hello" }]) {
        expect((await s.call("POST", path, body)).status).toBe(400);
      }
      expect((await s.call("POST", path, { questionId: id, message: ` ${"x".repeat(1000)} ` })).status).toBe(200);
      expect((await s.call("POST", "/courses/999/chat", { questionId: id, message: "hello" })).status).toBe(404);
      const ready = questionsOfCourse(w.db, w.courseId).find((q) => q.status === "ready")!.id;
      for (const questionId of [ready, id + 999]) {
        const r = await s.call("POST", path, { questionId, message: "hello" });
        expect([r.status, r.json]).toEqual([409, { error: "not allowed" }]);
      }
      reportQuestion(w.db, id);
      expect((await s.call("POST", path, { questionId: id, message: "hello" })).status).toBe(409);
      expect(s.fake.chats).toHaveLength(1);
    });

    it("a second message while the first is on its way is 409, and only the first is stored", async () => {
      const w = await world();
      const s = setup(w);
      const id = (await block(s.call, w.courseId)).json.block.questionId as number;
      let open = () => {};
      s.fake.chatGate = new Promise<void>((go) => (open = go));
      const path = `/courses/${w.courseId}/chat`;
      const first = s.call("POST", path, { questionId: id, message: "first" });
      const second = await s.call("POST", path, { questionId: id, message: "second" });
      expect([second.status, second.json]).toEqual([409, { error: "busy" }]);
      open();
      expect((await first).status).toBe(200);
      expect(chatOf(w.db, id).map((e) => e.asked)).toEqual(["first"]);
    });

    it("over the spend ceiling is 402, a reply cut short or without text is 502 with a fixed error, and neither stores or counts anything", async () => {
      const w = await world();
      const s = setup(w);
      const id = (await block(s.call, w.courseId)).json.block.questionId as number;
      await (vi.mocked(makeSession).mock.results.at(-1)!.value as ReturnType<typeof makeSession>).idle();
      const path = `/courses/${w.courseId}/chat`;
      s.fake.overCeiling = true;
      const over = await s.call("POST", path, { questionId: id, message: "hello" });
      expect([over.status, over.json]).toEqual([402, { error: "over ceiling" }]);
      s.fake.overCeiling = false;
      for (const bad of [new StoppedEarly("max_tokens"), { reply: "" }, { text: "SECRET-SHAPED" }]) {
        s.fake.chatReply = bad;
        const r = await s.call("POST", path, { questionId: id, message: "hello" });
        expect([r.status, r.json]).toEqual([502, { error: "the chat gave no usable reply" }]);
      }
      s.fake.chatReply = new Error("SECRET network detail");
      const broken = await s.call("POST", path, { questionId: id, message: "hello" });
      expect([broken.status, broken.json]).toEqual([500, { error: "something went wrong" }]);
      expect(chatOf(w.db, id)).toEqual([]);
      const done = await s.call("POST", `/courses/${w.courseId}/commit`, rightAnswers(w, id));
      expect(done.json).toMatchObject({ evidence: "correct", retestQueued: false });
      expect(done.json).not.toHaveProperty("chat");
    });

    it("the real spend ceiling stops a chat request $1 short, and a chat request is recorded as spend", async () => {
      const w = await world();
      const replies: Send = async () => ({ text: JSON.stringify({ reply: "fine" }), stopReason: "end_turn", tokensIn: 1000, tokensOut: 100, });
      const id = addQuestion(w.db, {
        courseId: w.courseId, topicId: w.topicId, typeId: w.typeId, figureId: null, difficulty: "exam",
        block: { setup: "s", parts: [{ kind: "value", label: "a", prompt: "p", answer: 1, unit: "", tolerance: 0.02, steps: ["s"], decidingStep: "s" }] },
        secondsToProduce: 1, createdAt: new Date(),
      });
      markServed(w.db, id, new Date());
      const logs: string[] = [];
      const app = makeApp(w.db, makeAsk(w.db, replies), { log: (line) => logs.push(line) });
      const send = () => app.request(`/api/courses/${w.courseId}/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ questionId: id, message: "hello" }),
      });
      addSpend(w.db, { at: new Date(), courseId: w.courseId, step: "generate", tokensIn: 0, tokensOut: 0, dollars: 18.96 });
      expect((await send()).status).toBe(200);
      expect(w.db.prepare("SELECT step, dollars FROM spend ORDER BY id DESC LIMIT 1").get()).toEqual({ step: "chat", dollars: 1000 * 4 / 1e6 + 100 * 20 / 1e6 });
      addSpend(w.db, { at: new Date(), courseId: w.courseId, step: "generate", tokensIn: 0, tokensOut: 0, dollars: 0.03 });
      const over = await send();
      expect([over.status, await over.json()]).toEqual([402, { error: "over ceiling" }]);
      expect(chatOf(w.db, id)).toHaveLength(1);
    });
  });

  it("commit gives feedback, twice with identical bodies", async () => {
    const w = await world();
    const s = setup(w);
    const shown = await block(s.call, w.courseId);
    const id = shown.json.block.questionId as number;
    const value = (questionById(w.db, id)!.block.parts[1] as { answer: number }).answer;
    const body = { questionId: id, answers: [{ label: "a", choice: 1 }, { label: "b", text: String(value) }] };
    const one = await s.call("POST", `/courses/${w.courseId}/commit`, body);
    expect(one.status).toBe(200);
    const feedback = one.json as Feedback;
    expect(feedback).toMatchObject({ questionId: id, evidence: "correct", level: { topic: "T1", before: 2 } });
    expect(feedback.parts[0]!.steps[0]).toContain("SECRET-STEP");
    expect(feedback.parts.map((p) => [p.yourChoice, p.correctChoice])).toEqual([[1, 1], [null, null]]);
    const two = await s.call("POST", `/courses/${w.courseId}/commit`, { ...body, answers: [{ label: "a", choice: 0 }] });
    expect(two.status).toBe(200);
    expect(two.text).toBe(one.text);
  });

  it("commit of a question that is not current is 409", async () => {
    const w = await world();
    const s = setup(w);
    await block(s.call, w.courseId);
    const r = await s.call("POST", `/courses/${w.courseId}/commit`, { questionId: 9999, answers: [] });
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "not current" });
  });

  it("commit that hits the spend ceiling is 402 and the block stays current", async () => {
    const w = await world();
    const fake = new FakeDrill();
    const s = setup(w, fake);
    const shown = await block(s.call, w.courseId);
    const id = shown.json.block.questionId as number;
    // A typed formula is graded by a model request, which the ceiling refuses.
    const row = questionById(w.db, id)!;
    expect(row.status).toBe("served");
    const session = vi.mocked(makeSession).mock.results.at(-1)!.value as ReturnType<typeof makeSession>;
    vi.spyOn(session, "commit").mockRejectedValueOnce(new OverCeiling("over"));
    const r = await s.call("POST", `/courses/${w.courseId}/commit`, { questionId: id, answers: [{ label: "a", choice: 1 }] });
    expect(r.status).toBe(402);
    expect(r.json).toEqual({ error: "over ceiling" });
    expect(questionById(w.db, id)!.status).toBe("served");
  });

  it("self-mark re-grades a committed self-marked part once, and is 409 for anything else", async () => {
    const w = await world();
    const s = setup(w);
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId, typeId: w.typeId, figureId: null, difficulty: "exam", secondsToProduce: 1, createdAt: new Date(),
      block: {
        setup: "Written.",
        parts: [{ kind: "self_marked", label: "b", prompt: "Explain.", answer: "MODEL-SOLUTION", steps: ["w"], decidingStep: "w" }],
      },
    });
    markServed(w.db, id, new Date());
    const path = `/courses/${w.courseId}/self-mark`;
    expect((await s.call("POST", path, { questionId: id, label: "b", right: true })).status).toBe(409);

    const committed = await s.call("POST", `/courses/${w.courseId}/commit`, { questionId: id, answers: [{ label: "b", text: "mine", selfMark: false }] });
    expect(committed.json).toMatchObject({ evidence: "miss", parts: [{ right: false, correctAnswer: "MODEL-SOLUTION", selfMarked: false }] });
    const one = await s.call("POST", path, { questionId: id, label: "b", right: true });
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({ questionId: id, evidence: "correct", parts: [{ right: true, selfMarked: true }] });
    const two = await s.call("POST", path, { questionId: id, label: "b", right: false });
    expect(two.text).toBe(one.text);
    const other = await s.call("POST", path, { questionId: id, label: "a", right: true });
    expect(other.status).toBe(409);
    expect(other.json).toEqual({ error: "not allowed" });
  });

  it("PUT spend-ceiling sets the monthly limit and returns it with the month's spend; anything else is 400", async () => {
    const w = await world();
    const s = setup(w);
    addSpend(w.db, { at: new Date(), courseId: null, step: "solve", tokensIn: 0, tokensOut: 0, dollars: 3.25 });
    const ok = await s.call("PUT", "/settings/spend-ceiling", { dollars: 35.5 });
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ ceiling: 35.5, spentThisMonth: 3.25 });
    expect((await s.call("GET", `/courses/${w.courseId}/map`)).json).toMatchObject({ ceiling: 35.5, spentThisMonth: 3.25 });
    for (const dollars of [1, 500, 19.99]) expect((await s.call("PUT", "/settings/spend-ceiling", { dollars })).json.ceiling).toBe(dollars);
    for (const body of [{}, { dollars: "20" }, { dollars: null }, { dollars: 0.99 }, { dollars: 0 }, { dollars: -3 }, { dollars: 500.01 }, { dollars: 10.123 }]) {
      const r = await s.call("PUT", "/settings/spend-ceiling", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.json.error).toContain("dollars");
    }
    expect(getSetting(w.db, "spend_ceiling", "20")).toBe("19.99");
    const plain = await s.app.request("/api/settings/spend-ceiling", { method: "PUT", body: JSON.stringify({ dollars: 30 }), headers: { "content-type": "text/plain" } });
    expect(plain.status).toBe(415);
  });

  it("over the ceiling, raising it through the API lets the next call prepare a question, with no restart", async () => {
    const dir = tmpDir();
    const image = join(dir, "fig.png");
    writeFileSync(image, await makePng(8, 8, [[1, 1, 4, 4]]));
    const w = await world(image);
    const drill = new FakeDrill();
    let sent = 0;
    // The real ask, with the model replaced by the fake drill's answers.
    const send: Send = async (body) => {
      sent++;
      const step = JSON.stringify(body.output_config.format.schema).includes("figure_conflict") ? "verify" : "generate";
      const content = body.messages[0]!.content.flatMap((c) => (c.type === "text" ? [{ type: "text" as const, text: String(c.text) }] : []));
      const reply = await drill.ask({ step, courseId: w.courseId, content, schema: {} });
      return { text: JSON.stringify(reply), stopReason: "end_turn", tokensIn: 0, tokensOut: 0 };
    };
    setSetting(w.db, "spend_ceiling", "1");
    const app = makeApp(w.db, makeAsk(w.db, send), { log: () => {} });
    const call = async (method: string, path: string, body: unknown = {}) => {
      const res = await app.request(`/api${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return (await res.json()) as { state?: string };
    };
    let r = await call("POST", `/courses/${w.courseId}/next`);
    for (let i = 0; i < 200 && r.state !== "over ceiling"; i++) {
      await new Promise((go) => setTimeout(go, 5));
      r = await call("POST", `/courses/${w.courseId}/next`);
    }
    expect(r).toEqual({ state: "over ceiling" });
    expect(sent).toBe(0);
    expect(await call("PUT", "/settings/spend-ceiling", { dollars: 25 })).toEqual({ ceiling: 25, spentThisMonth: 0 });
    r = await call("POST", `/courses/${w.courseId}/next`);
    expect(r.state).toBe("preparing");
    for (let i = 0; i < 200 && r.state !== "block"; i++) {
      await new Promise((go) => setTimeout(go, 5));
      r = await call("POST", `/courses/${w.courseId}/next`);
    }
    expect(r.state).toBe("block");
    expect(sent).toBeGreaterThanOrEqual(2);
  });

  it("a block with a formula part commits when the month's spend is between the ceiling less $1 and the ceiling", async () => {
    const w = await world();
    const judged: string[] = [];
    const send: Send = async (body) => {
      judged.push(body.output_config.effort);
      return { text: JSON.stringify({ equivalent: true, reason: "same" }), stopReason: "end_turn", tokensIn: 0, tokensOut: 0 };
    };
    addSpend(w.db, { at: new Date(), courseId: null, step: "generate", tokensIn: 0, tokensOut: 0, dollars: 19.5 });
    const app = makeApp(w.db, makeAsk(w.db, send), { log: () => {} });
    const id = addQuestion(w.db, {
      courseId: w.courseId, topicId: w.topicId, typeId: w.typeId, figureId: null, difficulty: "exam", secondsToProduce: 1, createdAt: new Date(),
      block: { setup: "Formula.", parts: [{ kind: "expression", label: "a", prompt: "Write it.", answer: "x^2", steps: ["s"], decidingStep: "s" }] },
    });
    markServed(w.db, id, new Date());
    const res = await app.request(`/api/courses/${w.courseId}/commit`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ questionId: id, answers: [{ label: "a", text: "x*x" }] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ questionId: id, evidence: "correct", parts: [{ label: "a", right: true }] });
    expect(judged).toEqual(["low"]);
  });

  it("report marks the block and returns ok", async () => {
    const w = await world();
    const s = setup(w);
    const shown = await block(s.call, w.courseId);
    const id = shown.json.block.questionId as number;
    const r = await s.call("POST", `/courses/${w.courseId}/report`, { questionId: id });
    expect(r.json).toEqual({ ok: true });
    expect(questionById(w.db, id)!.status).toBe("reported");
  });

  it("skip-topic returns a next result", async () => {
    const w = await world();
    const r = await setup(w).call("POST", `/courses/${w.courseId}/skip-topic`);
    expect(r.status).toBe(200);
    expect(["block", "preparing", "failed", "over ceiling"]).toContain((r.json as NextResult).state);
  });

  it("a failed result sends a fixed reason, and the detail stays out of the body", async () => {
    const w = await world();
    const fake = new FakeDrill();
    const s = setup(w, fake);
    fake.failGenerate = true;
    let r = await s.call("POST", `/courses/${w.courseId}/next`);
    for (let i = 0; i < 200 && r.json.state !== "failed"; i++) {
      await new Promise((go) => setTimeout(go, 5));
      r = await s.call("POST", `/courses/${w.courseId}/next`);
    }
    expect(r.json).toEqual({ state: "failed", reason: "The question could not be prepared." });
    const detail = [1, 2, 3].map((i) => `attempt ${i}: the reply was not in the expected form`).join("\n");
    expect(s.logs).toContain(`question could not be prepared: ${detail}`);
  });

  it("over ceiling during preparation is reported as such", async () => {
    const w = await world();
    const fake = new FakeDrill();
    // The fake refuses as the real ask would with this ceiling.
    setSetting(w.db, "spend_ceiling", "1");
    fake.overCeiling = true;
    const s = setup(w, fake);
    let r = await s.call("POST", `/courses/${w.courseId}/next`);
    for (let i = 0; i < 200 && r.json.state !== "over ceiling"; i++) {
      await new Promise((go) => setTimeout(go, 5));
      r = await s.call("POST", `/courses/${w.courseId}/next`);
    }
    expect(r.json).toEqual({ state: "over ceiling" });
  });

  it("bad bodies are 400 naming the field, without echoing values", async () => {
    const w = await world();
    const s = setup(w);
    const path = `/courses/${w.courseId}`;
    const cases: Array<[string, unknown, string]> = [
      [`${path}/commit`, { answers: [] }, "questionId"],
      [`${path}/commit`, { questionId: "7", answers: [] }, "questionId"],
      [`${path}/commit`, { questionId: 1.5, answers: [] }, "questionId"],
      [`${path}/commit`, { questionId: 1 }, "answers"],
      [`${path}/commit`, { questionId: 1, answers: "x" }, "answers"],
      [`${path}/commit`, { questionId: 1, answers: [{ choice: 1 }] }, "answers[0].label"],
      [`${path}/commit`, { questionId: 1, answers: [{ label: "a", choice: 1.5 }] }, "answers[0].choice"],
      [`${path}/commit`, { questionId: 1, answers: [{ label: "a", text: 4 }] }, "answers[0].text"],
      [`${path}/commit`, { questionId: 1, answers: [{ label: "a", selfMark: "yes" }] }, "answers[0].selfMark"],
      [`${path}/commit`, { questionId: 1, answers: [null] }, "answers[0]"],
      [`${path}/report`, {}, "questionId"],
      [`${path}/self-mark`, { label: "b", right: true }, "questionId"],
      [`${path}/self-mark`, { questionId: 1, right: true }, "label"],
      [`${path}/self-mark`, { questionId: 1, label: "b", right: "yes" }, "right"],
      ["/figures/1/excluded", { excluded: "no" }, "excluded"],
      [`${path}/skip`, {}, "questionId"],
      [`${path}/skip`, { questionId: "1" }, "questionId"],
      [`${path}/open`, {}, "questionId"],
      [`${path}/open`, { questionId: 2.5 }, "questionId"],
      [`${path}/request`, {}, "typeId"],
      [`${path}/request`, { typeId: "1" }, "typeId"],
      [`${path}/request`, { typeId: 9999 }, "typeId"],
      [`PUT ${path}/focus`, {}, "topicIds"],
      [`PUT ${path}/focus`, { topicIds: 3 }, "topicIds"],
      [`PUT ${path}/focus`, { topicIds: ["1"] }, "topicIds"],
      [`PUT ${path}/focus`, { topicIds: [1.5] }, "topicIds"],
      [`PUT ${path}/focus`, { topicIds: [9999] }, "topicIds"],
    ];
    for (const [where, body, field] of cases) {
      const [method, route] = where.startsWith("PUT ") ? ["PUT", where.slice(4)] : ["POST", where];
      const r = await s.call(method, route, body);
      expect(r.status, `${route} ${JSON.stringify(body)}`).toBe(400);
      expect(r.json.error).toContain(field);
    }
    const notJson = await s.app.request(`/api${path}/report`, { method: "POST", body: "{nope", headers: { "content-type": "application/json" } });
    expect(notJson.status).toBe(400);
  });

  it("an unknown course is 404 on every course route", async () => {
    const w = await world();
    const s = setup(w);
    for (const [method, path, body] of [
      ["GET", "/courses/999/map"], ["POST", "/courses/999/next"], ["POST", "/courses/999/skip-topic"],
      ["POST", "/courses/999/commit", { questionId: 1, answers: [] }], ["POST", "/courses/999/report", { questionId: 1 }],
      ["POST", "/courses/999/self-mark", { questionId: 1, label: "b", right: true }],
      ["GET", "/courses/999/figures"], ["GET", "/courses/abc/map"],
      ["GET", "/courses/999/questions"], ["POST", "/courses/999/skip", { questionId: 1 }], ["POST", "/courses/999/open", { questionId: 1 }],
      ["POST", "/courses/999/request", { typeId: 1 }], ["PUT", "/courses/999/focus", { topicIds: [] }],
    ] as Array<[string, string, unknown?]>) {
      const r = await s.call(method, path, body);
      expect(r.status, `${method} ${path}`).toBe(404);
    }
  });

  it("serves a figure image as png, and 404s an unknown figure or a missing file", async () => {
    const dir = tmpDir();
    const file = join(dir, "fig.png");
    const png = await makePng(8, 8, [[1, 1, 4, 4]]);
    writeFileSync(file, png);
    const w = await world(file);
    const s = setup(w, new FakeDrill(), { dataDir: dir });
    const ok = await s.app.request(`/api/figures/${w.figureId}/image`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await ok.arrayBuffer()).equals(png)).toBe(true);
    expect((await s.call("GET", "/figures/999/image")).status).toBe(404);
    const missing = await world(join(dir, "gone.png"));
    expect((await setup(missing).call("GET", `/figures/${missing.figureId}/image`)).status).toBe(404);
    const outside = tmpDir();
    const elsewhere = await world(file);
    expect((await setup(elsewhere, new FakeDrill(), { dataDir: outside }).call("GET", `/figures/${elsewhere.figureId}/image`)).status).toBe(404);
    const none = await world(null);
    expect((await setup(none).call("GET", `/figures/${none.figureId}/image`)).status).toBe(404);
  });

  it("lists figures for review and sets exclusion", async () => {
    const w = await world();
    const s = setup(w);
    const list = await s.call("GET", `/courses/${w.courseId}/figures`);
    expect(list.json).toEqual([{ id: w.figureId, paper: "p1", question: "1", verdict: "ok", excluded: false }]);
    expect((await s.call("POST", `/figures/${w.figureId}/excluded`, { excluded: true })).json).toEqual({ ok: true });
    expect((await s.call("GET", `/courses/${w.courseId}/figures`)).json[0].excluded).toBe(true);
    expect((await s.call("POST", "/figures/999/excluded", { excluded: true })).status).toBe(404);
  });

  it("an unexpected error is 500 with a fixed body and the detail only in the log", async () => {
    const w = await world();
    const s = setup(w);
    const session = vi.mocked(makeSession).mock.results.at(-1)!.value as ReturnType<typeof makeSession>;
    vi.spyOn(session, "next").mockImplementationOnce(() => {
      throw new Error("SECRET-DETAIL");
    });
    const r = await s.call("POST", `/courses/${w.courseId}/next`);
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ error: "something went wrong" });
    expect(r.text).not.toContain("SECRET");
    expect(s.logs.join("\n")).toContain("SECRET-DETAIL");
  });

  describe("cross-site protection", () => {
    it("refuses a non-JSON post, with no model request and no change", async () => {
      const w = await world();
      const s = setup(w);
      const before = w.db.prepare("SELECT COUNT(*) AS n FROM question").get();
      const sent: string[] = [];
      for (const [path, body, method] of [
        ["next", ""], ["commit", JSON.stringify({ questionId: 1, answers: [] })], ["report", "{}"], ["skip-topic", ""],
        ["skip", JSON.stringify({ questionId: 1 })], ["open", JSON.stringify({ questionId: 1 })], ["request", JSON.stringify({ typeId: w.typeId })],
        ["focus", JSON.stringify({ topicIds: [w.topicId] }), "PUT"],
      ] as Array<[string, string, string?]>) {
        for (const type of ["text/plain", undefined, "application/x-www-form-urlencoded"]) {
          const res = await s.app.request(`/api/courses/${w.courseId}/${path}`, {
            method: method ?? "POST", body, ...(type === undefined ? {} : { headers: { "content-type": type } }),
          });
          sent.push(`${res.status}`);
          expect(await res.json()).toEqual({ error: "content type must be application/json" });
        }
      }
      expect(new Set(sent)).toEqual(new Set(["415"]));
      expect(s.fake.asked).toBe(0);
      expect(w.db.prepare("SELECT COUNT(*) AS n FROM question").get()).toEqual(before);
      expect(focusOf(w.db, w.courseId)).toEqual([]);
    });

    it("accepts JSON with parameters", async () => {
      const w = await world();
      const s = setup(w);
      const res = await s.app.request(`/api/courses/${w.courseId}/report`, {
        method: "POST", body: JSON.stringify({ questionId: 1 }), headers: { "content-type": "application/json; charset=utf-8" },
      });
      expect(res.status).toBe(200);
    });

    it("refuses a foreign Host or Origin, on GET and POST, and the wrong port", async () => {
      const w = await world();
      const s = setup(w, new FakeDrill(), { port: 5175 });
      const ok = { host: "127.0.0.1:5175" };
      const json = { "content-type": "application/json" };
      const get = (headers: Record<string, string>) => s.app.request(`/api/courses`, { headers });
      const post = (headers: Record<string, string>, path = "next", method = "POST", body = "{}") =>
        s.app.request(`/api/courses/${w.courseId}/${path}`, { method, body, headers: { ...json, ...headers } });
      expect((await get(ok)).status).toBe(200);
      expect((await get({ host: "localhost:5175" })).status).toBe(200);
      expect((await post({ ...ok, origin: "http://localhost:5175" })).status).toBe(200);
      for (const bad of [
        { host: "evil.example:5175" }, { host: "127.0.0.1:9999" }, { host: "127.0.0.1" }, { host: "localhost.evil.example:5175" },
        { ...ok, origin: "http://evil.example" }, { ...ok, origin: "http://127.0.0.1:9999" }, { ...ok, origin: "null" },
        { ...ok, origin: "https://127.0.0.1:5175" },
      ]) {
        for (const r of [await get(bad), await post(bad)]) {
          expect(r.status, JSON.stringify(bad)).toBe(403);
          expect(await r.json()).toEqual({ error: "forbidden" });
        }
      }
      // The routes for choosing what to drill are behind the same guard.
      const chooser: Array<[string, string, string]> = [
        ["skip", "POST", JSON.stringify({ questionId: 1 })], ["open", "POST", JSON.stringify({ questionId: 1 })],
        ["request", "POST", JSON.stringify({ typeId: w.typeId })], ["focus", "PUT", JSON.stringify({ topicIds: [w.topicId] })],
      ];
      for (const [path, method, body] of chooser) {
        for (const bad of [{ ...ok, origin: "http://evil.example" }, { host: "evil.example:5175" }]) {
          const r = await post(bad, path, method, body);
          expect(r.status, `${path} ${JSON.stringify(bad)}`).toBe(403);
        }
      }
      expect((await s.app.request(`/api/courses/${w.courseId}/questions`, { headers: { ...ok, origin: "http://evil.example" } })).status).toBe(403);
      expect(focusOf(w.db, w.courseId)).toEqual([]);
      // Without a configured port any port is accepted on the local names, other names still are not.
      const open = setup(w);
      expect((await open.app.request("/api/courses", { headers: { host: "localhost:1234" } })).status).toBe(200);
      expect((await open.app.request("/api/courses", { headers: { host: "evil.example:1234" } })).status).toBe(403);
    });
  });

  it("an unknown api path is a json 404", async () => {
    const w = await world();
    const r = await setup(w).call("GET", "/nothing");
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ error: "not found" });
  });

  it("serves the built page: files, index fallback, and nothing outside the folder", async () => {
    const dir = tmpDir();
    const web = join(dir, "dist");
    mkdirSync(join(web, "assets"), { recursive: true });
    writeFileSync(join(web, "index.html"), "<p>home</p>");
    writeFileSync(join(web, "assets", "a.js"), "let a=1");
    writeFileSync(join(dir, "secret.txt"), "outside");
    const w = await world();
    const s = setup(w, new FakeDrill(), { webDir: web });
    const get = (path: string) => s.app.request(path);
    const home = await get("/");
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");
    expect(await home.text()).toBe("<p>home</p>");
    const js = await get("/assets/a.js");
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await js.text()).toBe("let a=1");
    expect(await (await get("/some/route")).text()).toBe("<p>home</p>");
    expect((await get("/assets/missing.js")).status).toBe(404);
    // The URL parser itself folds "/../" and "/%2e%2e/" away; that request lands on the index page, never outside the folder.
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt"]) expect(await (await get(path)).text()).not.toContain("outside");
    for (const path of [ "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt", "/%00"]) {
      const r = await get(path);
      expect(r.status, path).toBe(404);
      expect(await r.text()).not.toContain("outside");
    }
    const absent = setup(w, new FakeDrill(), { webDir: join(dir, "nope") });
    expect((await absent.app.request("/")).status).toBe(404);
  });
  describe("choosing what to drill", () => {
    /** A course with two topics, each with one type of one reference question; T2's reference has no figure. */
    async function twoTopics() {
      const w = await world();
      const paper = addPaper(w.db, { courseId: w.courseId, stem: "p2", kind: "blank", blankId: null, sha256: "bb", pdfPath: "p2.pdf" });
      replaceQuestions(w.db, paper.id, [{
        ref: "1", firstNumber: 1, setup: "Second reference.", figures: [],
        parts: [
          { label: "a", prompt: "Pick one.", kind: "choice" as const, choices: ["x", "y", "z"], points: 1, figures: [] },
          { label: "b", prompt: "Find it.", kind: "value" as const, choices: [], points: 1, figures: [] },
        ],
      }]);
      replaceMap(w.db, w.courseId, {
        topics: [
          { name: "T1", toolkit: [], usualMistakes: [], types: [{ name: "ty1", questionKeys: ["p1:1"] }] },
          { name: "T2", toolkit: [], usualMistakes: [], types: [{ name: "ty2", questionKeys: ["p2:1"] }, { name: "ty2 none", questionKeys: [] }] },
        ],
      }, { discardProgress: true });
      const map = mapOf(w.db, w.courseId);
      return { ...w, t1: map.topics[0]!.id, t2: map.topics[1]!.id, ty1: map.topics[0]!.types[0]!.id, ty2: map.topics[1]!.types[0]!.id, ty2none: map.topics[1]!.types[1]!.id };
    }

    /** Asserts nothing of any block's key is in a response body. */
    const keyless = (text: string) => {
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("A bowl closed by a flat disc.");
      for (const name of ["correct", "answer", "steps", "decidingStep", "mistakes", "tolerance", "correctChoice", "correctAnswer", "description", "result"]) {
        expect(text).not.toContain(`"${name}"`);
      }
    };

    it("skip moves on, puts the block back as skipped, and twice is 409", async () => {
      const w = await world();
      const s = setup(w);
      const shown = await block(s.call, w.courseId);
      const id = shown.json.block.questionId as number;
      const r = await s.call("POST", `/courses/${w.courseId}/skip`, { questionId: id });
      expect(r.status).toBe(200);
      expect(["block", "preparing"]).toContain(r.json.state);
      if (r.json.state === "block") expect(r.json.block.questionId).not.toBe(id);
      keyless(r.text);
      expect(questionById(w.db, id)).toMatchObject({ status: "ready" });
      expect(questionById(w.db, id)?.skippedAt).not.toBeNull();
      const again = await s.call("POST", `/courses/${w.courseId}/skip`, { questionId: id });
      expect(again.status).toBe(409);
      expect(again.json).toEqual({ error: "not current" });
    });

    it("PUT focus stores the topics and returns the map with them; an empty list clears it", async () => {
      const w = await twoTopics();
      const s = setup(w);
      const r = await s.call("PUT", `/courses/${w.courseId}/focus`, { topicIds: [w.t2] });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ focus: [w.t2], ceiling: 20 });
      expect(r.json.topics.map((t: { name: string }) => t.name)).toEqual(["T1", "T2"]);
      expect((await s.call("GET", `/courses/${w.courseId}/map`)).json.focus).toEqual([w.t2]);
      // A new server on the same database keeps it.
      expect((await setup(w).call("GET", `/courses/${w.courseId}/map`)).json.focus).toEqual([w.t2]);
      expect((await s.call("PUT", `/courses/${w.courseId}/focus`, { topicIds: [] })).json.focus).toEqual([]);
    });

    it("with a focus on a topic that cannot produce a question, next says so in words the page can show", async () => {
      const w = await twoTopics();
      const s = setup(w);
      w.db.prepare("UPDATE question_type SET excluded = 1 WHERE id = ?").run(w.ty2);
      await s.call("PUT", `/courses/${w.courseId}/focus`, { topicIds: [w.t2] });
      const r = await s.call("POST", `/courses/${w.courseId}/next`);
      expect(r.json).toEqual({ state: "failed", reason: "None of the topics you picked can produce a question right now." });
      expect(s.fake.asked).toBe(0);
    });

    it("open serves a ready block, returns a done one with its feedback, and 404s a reported or foreign one", async () => {
      const w = await world();
      const s = setup(w);
      const shown = await block(s.call, w.courseId);
      const first = shown.json.block.questionId as number;
      const add = (setup: string) => addQuestion(w.db, {
        courseId: w.courseId, topicId: w.topicId, typeId: w.typeId, figureId: null, difficulty: "exam", secondsToProduce: 1, createdAt: new Date(),
        block: { setup, parts: [{ kind: "choice", label: "a", prompt: "Pick.", choices: ["$1$", "$2$"], correct: 1, mistakes: ["SECRET-M", null], steps: ["SECRET-S"], decidingStep: "SECRET-D" }] },
      });
      const ready = add("Chosen.");
      const opened = await s.call("POST", `/courses/${w.courseId}/open`, { questionId: ready });
      expect(opened.status).toBe(200);
      expect(opened.json).toMatchObject({ state: "block", block: { questionId: ready, setup: "Chosen." } });
      keyless(opened.text);
      expect(questionById(w.db, first)?.status).toBe("ready");
      expect(questionById(w.db, ready)?.status).toBe("served");

      const value = (questionById(w.db, first)!.block.parts[1] as { answer: number }).answer;
      await s.call("POST", `/courses/${w.courseId}/open`, { questionId: first });
      const committed = await s.call("POST", `/courses/${w.courseId}/commit`, { questionId: first, answers: [{ label: "a", choice: 0 }, { label: "b", text: String(value) }] });
      const before = questionById(w.db, first);
      const done = await s.call("POST", `/courses/${w.courseId}/open`, { questionId: first });
      expect(done.status).toBe(200);
      expect(done.json).toEqual({ state: "done", block: expect.objectContaining({ questionId: first }), feedback: committed.json });
      expect(questionById(w.db, first)).toEqual(before);

      const reported = add("Reported.");
      markServed(w.db, reported, new Date());
      reportQuestion(w.db, reported);
      expect((await s.call("POST", `/courses/${w.courseId}/open`, { questionId: reported })).status).toBe(404);
      const other = createCourse(w.db, "other").id;
      expect((await s.call("POST", `/courses/${other}/open`, { questionId: ready })).status).toBe(404);
      expect((await s.call("POST", `/courses/${w.courseId}/open`, { questionId: 9999 })).status).toBe(404);
    });

    it("request prepares the asked type next, ignoring the focus, and its block comes first", async () => {
      const w = await twoTopics();
      const s = setup(w);
      await s.call("PUT", `/courses/${w.courseId}/focus`, { topicIds: [w.t1] });
      const r = await s.call("POST", `/courses/${w.courseId}/request`, { typeId: w.ty2 });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ state: "preparing", topic: "T2" });
      const shown = await block(s.call, w.courseId);
      expect(shown.json.block).toMatchObject({ topic: "T2", type: "ty2" });
      keyless(shown.text);
      expect((await s.call("POST", `/courses/${w.courseId}/request`, { typeId: w.ty2none })).status).toBe(400);
    });

    it("the list has every status with previews and nothing from any key, done questions included", async () => {
      const w = await twoTopics();
      const s = setup(w);
      const add = (setup: string, typeId = w.ty1, topicId = w.t1) => addQuestion(w.db, {
        courseId: w.courseId, topicId, typeId, figureId: null, difficulty: "exam", secondsToProduce: 1, createdAt: new Date(),
        block: { setup, parts: [{ kind: "choice", label: "a", prompt: "Pick.", choices: ["$1$", "$2$"], correct: 1, mistakes: ["SECRET-M", null], steps: ["SECRET-S"], decidingStep: "SECRET-D" }] },
      });
      const done = add("Done one.");
      markServed(w.db, done, new Date());
      commitQuestion(w.db, done, [{ label: "a", choice: 0 }], {
        questionId: done, evidence: "miss", level: { topic: "T1", before: 2, after: 2 },
        parts: [{ label: "a", right: false, reason: "r", yourAnswer: "$1$", correctAnswer: "SECRET-CORRECT", mistake: "SECRET-M", steps: ["SECRET-S"], decidingStep: "SECRET-D", correctChoice: 1, yourChoice: 0 }],
      }, new Date());
      const reported = add("Reported one.");
      markServed(w.db, reported, new Date());
      reportQuestion(w.db, reported);
      const current = add("Current one.");
      const skipped = add("Skipped one.");
      await s.call("POST", `/courses/${w.courseId}/open`, { questionId: skipped });
      await s.call("POST", `/courses/${w.courseId}/skip`, { questionId: skipped });
      await s.call("POST", `/courses/${w.courseId}/open`, { questionId: current });
      const fresh = add("New one.", w.ty2, w.t2);

      const r = await s.call("GET", `/courses/${w.courseId}/questions`);
      expect(r.status).toBe(200);
      keyless(r.text);
      expect(r.text).not.toContain("parts");
      const rows = new Map<number, { status: string; preview: string; evidence: string | null }>();
      for (const t of r.json.topics) for (const ty of t.types) for (const q of ty.questions) rows.set(q.questionId, q);
      expect(rows.get(done)).toMatchObject({ status: "done", preview: "Done one.", evidence: "miss" });
      expect(rows.get(reported)).toMatchObject({ status: "reported", preview: "Reported one.", evidence: null });
      expect(rows.get(fresh)).toMatchObject({ status: "new", preview: "New one." });
      expect(rows.get(skipped)).toMatchObject({ status: "skipped" });
      expect([...rows.values()].filter((q) => q.status === "current")).toHaveLength(1);
      const t2 = r.json.topics.find((t: { name: string }) => t.name === "T2");
      expect(t2.types.map((t: { name: string; canGenerate: boolean; why: string | null }) => [t.name, t.canGenerate, t.why]))
        .toEqual([["ty2", true, null], ["ty2 none", false, "no reference questions"]]);
      expect(r.json.preparing === null || typeof r.json.preparing.typeId === "number").toBe(true);
    });
  });

  describe("sets prepared ahead", () => {
    const status: SetStatus = { id: 1, stage: "writing", asked: 5, planned: 4, ready: 0, dropped: 0, startedAt: "2026-12-11T20:00:00.000Z", finishedAt: null };
    function fakeSets(result: StartResult) {
      const asked: Array<[number, number]> = [];
      let current: SetStatus | null = null;
      const sets: Sets = {
        fits: () => 7,
        status: () => current,
        tick: async () => {},
        start: async (courseId, count) => {
          asked.push([courseId, count]);
          if (!("error" in result)) current = result;
          return result;
        },
      };
      return { sets, asked };
    }

    it("GET gives the newest set with the limits; POST starts one and returns the same shape", async () => {
      const w = await world();
      const f = fakeSets(status);
      const s = setup(w, new FakeDrill(), { sets: f.sets });
      const before = await s.call("GET", `/courses/${w.courseId}/set`);
      expect(before.status).toBe(200);
      expect(before.json).toEqual({ set: null, max: 40, fits: 7, likelyEach: 0.06 });
      const made = await s.call("POST", `/courses/${w.courseId}/set`, { count: 5 });
      expect(made.status).toBe(200);
      expect(made.json).toEqual({ set: status, max: 40, fits: 7, likelyEach: 0.06 });
      expect(f.asked).toEqual([[w.courseId, 5]]);
      expect((await s.call("GET", `/courses/${w.courseId}/set`)).json.set).toEqual(status);
    });

    it("a count that is not a whole number from 1 to 40 is 400 and starts nothing", async () => {
      const w = await world();
      const f = fakeSets(status);
      const s = setup(w, new FakeDrill(), { sets: f.sets });
      for (const count of [0, 41, 2.5, "5", null, undefined]) {
        expect((await s.call("POST", `/courses/${w.courseId}/set`, { count })).status).toBe(400);
      }
      expect(f.asked).toEqual([]);
    });

    it("a refusal keeps its reason: 402 with what fits for the spend limit, 409 for the others", async () => {
      const w = await world();
      const over = await setup(w, new FakeDrill(), { sets: fakeSets({ error: "over ceiling", fits: 3 }).sets }).call("POST", `/courses/${w.courseId}/set`, { count: 9 });
      expect(over.status).toBe(402);
      expect(over.json).toEqual({ error: "over ceiling", set: null, max: 40, fits: 7, likelyEach: 0.06 });
      for (const error of ["already preparing", "nothing to prepare"] as const) {
        const r = await setup(w, new FakeDrill(), { sets: fakeSets({ error }).sets }).call("POST", `/courses/${w.courseId}/set`, { count: 9 });
        expect(r.status).toBe(409);
        expect(r.json.error).toBe(error);
      }
    });

    it("an unknown course, or a server started without sets, is 404", async () => {
      const w = await world();
      const withSets = setup(w, new FakeDrill(), { sets: fakeSets(status).sets });
      expect((await withSets.call("GET", "/courses/999/set")).status).toBe(404);
      expect((await withSets.call("POST", "/courses/999/set", { count: 3 })).status).toBe(404);
      const without = setup(w);
      expect((await without.call("GET", `/courses/${w.courseId}/set`)).status).toBe(404);
      expect((await without.call("POST", `/courses/${w.courseId}/set`, { count: 3 })).status).toBe(404);
    });
  });
});
