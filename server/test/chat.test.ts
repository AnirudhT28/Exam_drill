import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { addChatExchange, addQuestion, chatOf, commitQuestion, createCourse, markServed, replaceMap, mapOf, reportQuestion } from "../src/db/records.js";
import type { Block } from "../src/drill/block.js";
import {
  AFTER_COMMIT, BEFORE_COMMIT, CHAT_TURNS, chatReplyOf, chatRequestAfterCommit, chatRequestBeforeCommit, recentChatQuestions, turnsOf,
} from "../src/drill/chat.js";
import type { Feedback, StudentBlock } from "../src/drill/session.js";
import type { AskRequest } from "../src/llm/ask.js";
import type { ChatExchange } from "../src/types.js";

const textOf = (request: AskRequest) => request.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

/** What the student sees of a two-part block; the shown hint rungs are part of the page, and still stay out of the chat. */
const view: StudentBlock = {
  questionId: 3, topic: "Statics", type: "Beams", difficulty: "exam", figure: { id: 9 }, setup: "A beam of length $L = 5$ m rests on two supports.",
  parts: [
    { label: "a", kind: "choice", prompt: "Which support carries more?", choices: ["the left one", "the right one"], unit: "", hints: { shown: ["HINT-SHOWN-1"], left: 3 } },
    { label: "b", kind: "value", prompt: "Find the reaction at the left support.", choices: [], unit: "kN", hints: { shown: [], left: 4 } },
  ],
  retest: false, chat: [],
};

const stored: Block = {
  setup: view.setup,
  parts: [
    {
      label: "a", kind: "choice", prompt: "Which support carries more?", choices: ["the left one", "the right one"], correct: 1,
      mistakes: ["SECRET-MISTAKE", null], steps: ["SECRET-STEP-A"], decidingStep: "SECRET-DECIDING-A", hints: ["HINT-1", "HINT-2", "HINT-3", "HINT-4"],
    },
    { label: "b", kind: "value", prompt: "Find the reaction at the left support.", answer: 73.25, unit: "kN", tolerance: 0.02, steps: ["SECRET-STEP-B"], decidingStep: "SECRET-DECIDING-B" },
  ],
};

const feedback: Feedback = {
  questionId: 3, evidence: "miss", level: { topic: "Statics", before: 2, after: 2 },
  parts: [
    { label: "a", right: false, reason: "", yourAnswer: "the left one", correctAnswer: "the right one", mistake: "SECRET-MISTAKE", steps: ["SECRET-STEP-A"], decidingStep: "SECRET-DECIDING-A", correctChoice: 1, yourChoice: 0 },
    { label: "b", right: true, reason: "", yourAnswer: "STUDENT-TYPED-73", correctAnswer: "73.25 kN", mistake: null, steps: ["SECRET-STEP-B"], decidingStep: "SECRET-DECIDING-B", correctChoice: null, yourChoice: null },
  ],
};

const exchange = (n: number, beforeCommit = true): ChatExchange => ({ asked: `ASKED-${n}`, reply: `REPLIED-${n}`, at: "2026-12-12T09:00:00.000Z", beforeCommit });
const common = { figurePath: "/tmp/fig.png", toolkit: ["sum of moments is zero"], earlier: [] as ChatExchange[], message: "What does reaction mean?", courseId: 7 };

describe("chat request before the commit", () => {
  it("is a small chat step: low effort, about 2000 tokens, the figure image first, a reply field", () => {
    const request = chatRequestBeforeCommit({ ...common, block: view });
    expect(request).toMatchObject({ step: "chat", courseId: 7, effort: "low", maxTokens: 2000 });
    expect(request.content).toHaveLength(2);
    expect(request.content[0]).toEqual({ type: "image", path: "/tmp/fig.png" });
    expect(request.schema).toMatchObject({ required: ["reply"] });
    expect(chatRequestBeforeCommit({ ...common, figurePath: null, block: view }).content).toHaveLength(1);
  });

  it("holds what the student sees: setup, prompts, choices, unit, toolkit, and the message", () => {
    const text = textOf(chatRequestBeforeCommit({ ...common, block: view }));
    expect(text).toContain(BEFORE_COMMIT);
    for (const piece of [
      "Statics", "Beams", "sum of moments is zero", view.setup, "Which support carries more?", "1. the left one", "2. the right one",
      "Find the reaction at the left support.", "kN", "What does reaction mean?",
    ]) expect(text).toContain(piece);
  });

  it("holds nothing of the key, and no hint rung even when one was shown", () => {
    const text = textOf(chatRequestBeforeCommit({ ...common, block: view }));
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("HINT-");
    expect(text).not.toContain("73.25");
    expect(text).not.toMatch(/correct choice|correct answer|model answer|worked steps|deciding step|mistake|tolerance/i);
  });

  it("the instructions forbid solving, ruling choices in or out, confirming an answer and a worked twin; and say what is allowed", () => {
    for (const piece of [
      "Do not solve any part, and do not carry out any step of its solution",
      "Do not say or suggest which choices are right or wrong, and do not narrow the choices down.",
      "Do not confirm or deny an answer or an intermediate result",
      "Do not work a near-identical example through to its answer",
      "explain what the wording or the notation of the question means",
      "define a term",
      "state a general rule or formula",
      "say what a symbol or label in the figure denotes",
      "say in one sentence that you can't do that before they check their answers, and offer what you can do instead",
    ]) expect(BEFORE_COMMIT).toContain(piece);
  });

  it("carries the last six turns of this block's chat, and only those sent before the commit", () => {
    expect(CHAT_TURNS).toBe(6);
    const text = textOf(chatRequestBeforeCommit({ ...common, block: view, earlier: [exchange(1), exchange(2), exchange(3), exchange(4)] }));
    expect(text).not.toContain("ASKED-1");
    expect(text).not.toContain("REPLIED-1");
    for (const n of [2, 3, 4]) {
      expect(text).toContain(`Student: ASKED-${n}`);
      expect(text).toContain(`You: REPLIED-${n}`);
    }
    expect(text.indexOf("ASKED-2")).toBeLessThan(text.indexOf("ASKED-4"));
    // A reply written with the key in hand never goes into a request without it.
    const mixed = textOf(chatRequestBeforeCommit({ ...common, block: view, earlier: [exchange(1), exchange(2, false)] }));
    expect(mixed).toContain("ASKED-1");
    expect(mixed).not.toContain("REPLIED-2");
  });
});

describe("chat request after the commit", () => {
  const request = () => chatRequestAfterCommit({ ...common, topic: "Statics", type: "Beams", block: stored, feedback, earlier: [exchange(1), exchange(2, false)] });

  it("holds the whole key: answers, the correct choice, steps, deciding steps and named mistakes", () => {
    const text = textOf(request());
    expect(text).toContain(AFTER_COMMIT);
    for (const piece of [
      "Correct choice: 2. the right one", "Choice 1 comes from this mistake: SECRET-MISTAKE", "SECRET-STEP-A", "SECRET-DECIDING-A",
      "Correct answer: 73.25 kN", "SECRET-STEP-B", "SECRET-DECIDING-B", "sum of moments is zero", view.setup,
    ]) expect(text).toContain(piece);
  });

  it("is told to keep to this question: no solving or checking of another question the student pastes in", () => {
    for (const piece of [
      "Discuss only this question and its marking.",
      "do not solve, check or give hints on any other question or exercise they paste or describe",
      "say in one sentence that this chat is about the question above",
    ]) expect(AFTER_COMMIT).toContain(piece);
  });

  it("holds the student's answers with their marking, the figure, and the earlier turns from before and after the commit", () => {
    const made = request();
    const text = textOf(made);
    expect(made).toMatchObject({ step: "chat", effort: "low", maxTokens: 2000 });
    expect(made.content[0]).toEqual({ type: "image", path: "/tmp/fig.png" });
    expect(text).toContain("The student answered: the left one\n  Marked: wrong");
    expect(text).toContain("The student answered: STUDENT-TYPED-73\n  Marked: right");
    for (const piece of ["ASKED-1", "REPLIED-1", "ASKED-2", "REPLIED-2", "What does reaction mean?"]) expect(text).toContain(piece);
  });
});

describe("chat replies and stored exchanges", () => {
  it("a reply is its text, trimmed; anything else is no reply", () => {
    expect(chatReplyOf({ reply: "  The rule. " })).toBe("The rule.");
    for (const bad of [{ reply: " " }, { reply: 3 }, {}, null, "text"]) expect(chatReplyOf(bad)).toBeNull();
  });

  it("an exchange is shown as the student's line and the reply to it", () => {
    expect(turnsOf([exchange(1), exchange(2, false)])).toEqual([
      { role: "student", text: "ASKED-1", beforeCommit: true }, { role: "tutor", text: "REPLIED-1", beforeCommit: true },
      { role: "student", text: "ASKED-2", beforeCommit: false }, { role: "tutor", text: "REPLIED-2", beforeCommit: false },
    ]);
  });

  function world() {
    const db = openDb(":memory:");
    const courseId = createCourse(db, "c").id;
    replaceMap(db, courseId, { topics: ["T1", "T2"].map((name) => ({ name, toolkit: [], usualMistakes: [], types: [{ name: `${name}-type`, questionKeys: [] }] })) });
    const topics = mapOf(db, courseId).topics;
    let minute = 0;
    /** A block of topic `t` with the given chat messages, committed unless `status` says otherwise. */
    const add = (t: number, asked: string[], status: "committed" | "served" | "reported" = "committed") => {
      const at = new Date(Date.UTC(2026, 11, 12, 9, minute++));
      const id = addQuestion(db, {
        courseId, topicId: topics[t]!.id, typeId: topics[t]!.types[0]!.id, figureId: null, difficulty: "exam", block: stored, secondsToProduce: 1, createdAt: at,
      });
      markServed(db, id, at);
      if (status !== "served") commitQuestion(db, id, [], {}, at);
      if (status === "reported") reportQuestion(db, id);
      asked.forEach((text, i) => addChatExchange(db, { questionId: id, asked: text, reply: `REPLY to ${text}`, at, beforeCommit: i === 0 }));
      return id;
    };
    return { db, courseId, topics, add };
  }

  it("exchanges are stored with their question, in order, and go when it is deleted", () => {
    const w = world();
    const id = w.add(0, ["one", "two"]);
    expect(chatOf(w.db, id)).toEqual([
      { asked: "one", reply: "REPLY to one", at: "2026-12-12T09:00:00.000Z", beforeCommit: true },
      { asked: "two", reply: "REPLY to two", at: "2026-12-12T09:00:00.000Z", beforeCommit: false },
    ]);
    w.db.prepare("DELETE FROM question WHERE id = ?").run(id);
    expect(w.db.prepare("SELECT count(*) AS n FROM chat_exchange").get()).toEqual({ n: 0 });
  });

  it("the writer gets the student's messages only, newest first, from the last three committed blocks of the topic that have any", () => {
    const w = world();
    w.add(0, ["oldest"]);
    w.add(0, ["second a", "second b"]);
    w.add(0, []);
    w.add(1, ["other topic"]);
    w.add(0, ["third"]);
    w.add(0, ["reported"], "reported");
    w.add(0, ["fourth"]);
    w.add(0, ["still answering"], "served");
    expect(recentChatQuestions(w.db, w.courseId, w.topics[0]!.id)).toEqual(["fourth", "third", "second b", "second a"]);
    expect(recentChatQuestions(w.db, w.courseId, w.topics[1]!.id)).toEqual(["other topic"]);
    expect(recentChatQuestions(w.db, w.courseId + 1, w.topics[0]!.id)).toEqual([]);
  });

  it("what the writer gets is cut to about 6,000 characters, keeping the newest", () => {
    const w = world();
    w.add(0, Array.from({ length: 8 }, (_, i) => `${i}`.repeat(1000)));
    const kept = recentChatQuestions(w.db, w.courseId, w.topics[0]!.id);
    expect(kept).toHaveLength(6);
    expect(kept[0]).toBe("7".repeat(1000));
  });
});
