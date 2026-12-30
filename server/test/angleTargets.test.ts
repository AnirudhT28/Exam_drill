import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addPaper, addQuestion, anglesOf, angleUses, createCourse, latestSet, mapOf, markFigureUsedUp, questionsOf, questionsOfCourse, readyQuestions, replaceMap,
  replaceQuestions, storeAngles, updateFigure,
} from "../src/db/records.js";
import type { Block } from "../src/drill/block.js";
import { makeSession, type NextResult, type Session } from "../src/drill/session.js";
import { makeSets, planSet } from "../src/drill/sets.js";
import type { Ask, AskRequest, BatchSend, Content } from "../src/llm/ask.js";
import type { ExtractedFigure } from "../src/types.js";
import { makePng, tmpDir } from "./fixtures.js";

/** A made-up reference question: `parts` gives each part's angle, with "+" when the part has a figure of its own. */
type Ref = { year: number; parts: string[]; figure?: boolean };
type World = Awaited<ReturnType<typeof world>>;

/** One topic with one question type whose references and angles are the ones given; every figure has a real image. */
async function world(refs: Ref[], mapped = true) {
  const db = openDb(":memory:");
  const dir = tmpDir();
  const courseId = createCourse(db, "c").id;
  const box: ExtractedFigure = { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] };
  const partIds: Array<{ partId: number; ref: string }> = [];
  const figures: Array<{ id: number; year: number; angle: string | null }> = [];
  for (const [i, r] of refs.entries()) {
    const paper = addPaper(db, { courseId, stem: `p${r.year}`, kind: "blank", blankId: null, sha256: `h${i}`, pdfPath: "p.pdf" });
    replaceQuestions(db, paper.id, [{
      ref: "1", firstNumber: 1, setup: `Reference of ${r.year}.`, figures: r.figure ? [box] : [],
      parts: r.parts.map((p, n) => ({ label: "abc"[n]!, prompt: `Find ${p.replace("+", "")} of ${r.year}.`, kind: "value" as const, choices: [], points: 1, figures: p.endsWith("+") ? [box] : [] })),
    }]);
    const [q] = questionsOf(db, paper.id);
    q!.parts.forEach((p, n) => partIds.push({ partId: p.id, ref: r.parts[n]!.replace("+", "") }));
    for (const f of [...q!.figures, ...q!.parts.flatMap((p) => p.figures)]) {
      const imagePath = join(dir, `f${f.id}.png`);
      writeFileSync(imagePath, await makePng(8, 8, [[1, 1, 4, 4]]));
      updateFigure(db, f.id, { verdict: "ok", imagePath, description: `Figure ${f.id}.` });
      figures.push({ id: f.id, year: r.year, angle: f.partId === null ? null : r.parts[q!.parts.findIndex((p) => p.id === f.partId)]!.replace("+", "") });
    }
  }
  replaceMap(db, courseId, { topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "ty", questionKeys: refs.map((r) => `p${r.year}:1`) }] }] });
  const topic = mapOf(db, courseId).topics[0]!;
  const typeId = topic.types[0]!.id;
  const names = [...new Set(partIds.map((p) => p.ref))].sort();
  if (mapped) storeAngles(db, courseId, [{ typeId, angles: names.map((name) => ({ ref: name, name, description: `Idea ${name}.`, mistakes: ["m"], requires: [] })), parts: partIds }]);
  const angle = (name: string) => anglesOf(db, courseId).find((a) => a.name === name)!.id;
  const nameOf = (id: number) => anglesOf(db, courseId).find((a) => a.id === id)!.name;
  const store = (name: string, figureId: number | null = null, n = 1) => {
    for (let i = 0; i < n; i++) addQuestion(db, { courseId, topicId: topic.id, typeId, angleId: angle(name), figureId, difficulty: "exam", block: old(i), secondsToProduce: 1, createdAt: new Date(0) });
    db.prepare("UPDATE question SET status = 'reported'").run(); // counted, and not served
  };
  return { db, courseId, topicId: topic.id, typeId, figures, angle, nameOf, store };
}

const old = (n: number): Block => ({
  setup: `Earlier ${n}`, parts: [{ kind: "value", label: "a", prompt: "p", steps: ["s"], decidingStep: "s", answer: n, unit: "", tolerance: 0.02 }],
});
const textOf = (content: Content | Array<Record<string, unknown>>) => content.map((c) => ("text" in c ? String(c.text) : "")).join("\n");
const targetOf = (text: string) => /Idea (\w+)\./.exec(text)?.[1] ?? null;
const yearsIn = (text: string) => [...text.matchAll(/^Setup: Reference of (\d+)\./gm)].map((m) => Number(m[1]));

/** Writes a block with its own numbers for each request; the angles in `failing` get a reply that is not a block. */
function writer(failing: string[] = [], failWith: () => unknown = () => ({})) {
  const sent: Array<{ angle: string | null; text: string; figure: number | null }> = [];
  let n = 0;
  const reply = (text: string, content: Content | Array<Record<string, unknown>>): unknown => {
    if (!text.includes("Write one new exam question block")) {
      const c = Number(/Setup: Case (\d+)/.exec(text)![1]);
      return { parts: [{ label: "a", status: "answered", rule: "r", giveaway: false, own_answer: "", choice: null, choice_text: "", value: c * 7, answer_text: "" }], figure_conflict: "" };
    }
    const angle = targetOf(text);
    const image = content.some((c) => c.type === "image");
    sent.push({ angle, text, figure: image ? Number(/What the figure shows: Figure (\d+)/.exec(text)![1]) : null });
    if (angle !== null && failing.includes(angle)) return failWith();
    const c = ++n;
    const word = String.fromCharCode(97 + (c % 26)).repeat(9);
    return {
      setup: `Case ${c}: the ${word} device has length ${c * 113} m, ${word} mass ${c * 217} kg and ${word} height ${c * 331} m.`,
      parts: [{ label: "a", prompt: "Find the value.", kind: "value", choices: [], correct_choice: null, mistakes: [], unit: "m", tolerance: 0.02, answer_text: "", value: c * 7, steps: ["One step."], deciding_step: "One step.", hints: ["Look at it.", "A direct problem.", "Use the rule.", "Write the rule down."] }],
    };
  };
  const ask: Ask = async (r: AskRequest) => reply(textOf(r.content), r.content);
  const batches: Array<Array<{ key: string; reply: unknown }>> = [];
  const batch: BatchSend = {
    create: async (requests) => String(batches.push(requests.map((r) => ({ key: r.key, reply: reply(textOf(r.body.messages[0]!.content), r.body.messages[0]!.content) }))) - 1),
    ended: async () => true,
    results: async (id) => batches[Number(id)]!.map((r) => ({ key: r.key, reply: { text: JSON.stringify(r.reply), stopReason: "end_turn", tokensIn: 1, tokensOut: 1 } })),
  };
  return { ask, batch, sent };
}

async function settled(session: Session, courseId: number): Promise<NextResult> {
  let r = session.next(courseId);
  for (let i = 0; i < 20 && r.state === "preparing"; i++) {
    await session.idle();
    r = session.next(courseId);
  }
  await session.idle();
  return r;
}
const angleOf = (w: World, r: NextResult) => {
  if (r.state !== "block") throw new Error(JSON.stringify(r));
  return w.nameOf(questionsOfCourse(w.db, w.courseId).find((q) => q.id === r.block.questionId)!.angleId);
};

describe("an angle whose questions cannot be produced", () => {
  const two: Ref[] = [{ year: 2020, parts: ["A", "B"] }];

  it("gives way to the other angles of its type, in every fresh session", async () => {
    const w = await world(two);
    for (let i = 0; i < 3; i++) {
      const fake = writer(["A"]);
      const session = makeSession(w.db, fake.ask);
      expect(angleOf(w, await settled(session, w.courseId))).toBe("B");
      // Its one production is not repeated in this session.
      expect(fake.sent.filter((s) => s.angle === "A").length).toBeLessThanOrEqual(3);
      const current = session.next(w.courseId);
      if (current.state === "block") await session.commit(w.courseId, current.block.questionId, []);
      await session.idle();
      for (const q of readyQuestions(w.db, w.courseId)) w.db.prepare("DELETE FROM question WHERE id = ?").run(q.id);
    }
    expect(angleUses(w.db, w.courseId).get(w.angle("A"))).toBeUndefined();
  });

  it("gives way when a request ends in an error too", async () => {
    const w = await world(two);
    const fake = writer(["A"], () => {
      throw new Error("broken");
    });
    expect(angleOf(w, await settled(makeSession(w.db, fake.ask), w.courseId))).toBe("B");
    expect(fake.sent.filter((s) => s.angle === "A")).toHaveLength(1);
  });

  it("does not end a question the student asked for by type", async () => {
    const w = await world(two);
    const session = makeSession(w.db, writer(["A"]).ask);
    session.request(w.courseId, w.typeId);
    const r = await settled(session, w.courseId);
    expect(angleOf(w, r)).toBe("B");
    expect(questionsOfCourse(w.db, w.courseId).some((q) => q.requested)).toBe(true);
  });

  it("the type fails only when none of its angles is left", async () => {
    const w = await world(two);
    const fake = writer(["A", "B"]);
    const session = makeSession(w.db, fake.ask);
    expect(await settled(session, w.courseId)).toMatchObject({ state: "failed" });
    expect(new Set(fake.sent.map((s) => s.angle))).toEqual(new Set(["A", "B"]));
    expect(fake.sent).toHaveLength(6);
    expect(session.questions(w.courseId).topics[0]!.types[0]).toMatchObject({ canGenerate: false, why: "could not produce a question just now" });
  });
});

describe("what a question on an angle is written from", () => {
  const figuresOf = (w: World, angle: string) => w.figures.filter((f) => f.angle === angle).map((f) => f.id);
  /** Runs `n` blocks through the drill and returns what each writing request was given. */
  async function drill(w: World, n: number) {
    const fake = writer();
    const session = makeSession(w.db, fake.ask);
    for (let i = 0; i < n; i++) {
      const r = await settled(session, w.courseId);
      if (r.state !== "block") break;
      await session.commit(w.courseId, r.block.questionId, []);
    }
    await session.idle();
    return fake.sent;
  }

  it("live: the figure is one of the angle's own, or one its whole question shares", async () => {
    const w = await world([{ year: 2020, parts: ["A+", "B+"] }, { year: 2021, parts: ["A+", "B+"] }]);
    const sent = await drill(w, 6);
    expect(new Set(sent.map((s) => s.angle))).toEqual(new Set(["A", "B"]));
    for (const s of sent) expect(figuresOf(w, s.angle!)).toContain(s.figure);

    const shared = await world([{ year: 2020, parts: ["A", "B"], figure: true }]);
    for (const s of await drill(shared, 3)) expect(s.figure).toBe(shared.figures[0]!.id);
  });

  it("live: an angle that needs a figure is passed over once its figures are used up, and one that needs none goes on without", async () => {
    const w = await world([{ year: 2020, parts: ["A+"] }, { year: 2021, parts: ["B"] }]);
    markFigureUsedUp(w.db, w.typeId, figuresOf(w, "A")[0]!);
    const sent = await drill(w, 4);
    expect(sent.length).toBeGreaterThan(3);
    for (const s of sent) expect([s.angle, s.figure, yearsIn(s.text)]).toEqual(["B", null, [2021]]);
  });

  it("live: a part with no figure is written without one, though another part of its question has one", async () => {
    const w = await world([{ year: 2020, parts: ["A+", "B"] }]);
    const first = (await drill(w, 2)).find((s) => s.angle === "B");
    expect(first).toMatchObject({ angle: "B", figure: null });
    expect(first!.text).toContain("Find B of 2020.");
    expect(first!.text).not.toContain("Find A of 2020.");
  });

  const five: Ref[] = [
    { year: 2020, parts: ["A"] }, { year: 2021, parts: ["B"] }, { year: 2022, parts: ["B"] }, { year: 2023, parts: ["B"] }, { year: 2024, parts: ["B"] },
  ];
  it("live: the references that test the angle lead, however old they are", async () => {
    const sent = await drill(await world(five), 4);
    for (const s of sent) expect(yearsIn(s.text)).toEqual(s.angle === "A" ? [2020, 2024, 2023] : [2024, 2023, 2022]);
    expect(sent.some((s) => s.angle === "A")).toBe(true);
  });

  it("live: the question a figure belongs to leads the references", async () => {
    const w = await world([2020, 2021, 2022, 2023].map((year) => ({ year, parts: ["A+"] })));
    for (const s of await drill(w, 4)) expect(yearsIn(s.text)[0]).toBe(w.figures.find((f) => f.id === s.figure)!.year);
  });

  it("live: the type says why when no angle has a figure left", async () => {
    const w = await world([{ year: 2020, parts: ["A+", "B+"] }]);
    for (const f of w.figures) markFigureUsedUp(w.db, w.typeId, f.id);
    const type = makeSession(w.db, writer().ask).questions(w.courseId).topics[0]!.types[0]!;
    expect(type).toMatchObject({ canGenerate: false, why: "every figure used" });
    w.db.prepare("UPDATE figure SET excluded = 1").run();
    expect(makeSession(w.db, writer().ask).questions(w.courseId).topics[0]!.types[0]).toMatchObject({ canGenerate: false, why: "no usable figure" });
  });

  it("prepared: each question is planned, written and stored on an angle and a figure that go together", async () => {
    const w = await world([{ year: 2020, parts: ["A+", "B+"] }, { year: 2021, parts: ["A+", "B+"] }, { year: 2022, parts: ["C"] }]);
    const fake = writer();
    const sets = makeSets(w.db, fake.ask, fake.batch);
    expect(await sets.start(w.courseId, 40)).toMatchObject({ planned: 6 });
    const items = latestSet(w.db, w.courseId)!.items;
    expect(items.map((i) => w.nameOf(i.angleId!)).sort()).toEqual(["A", "A", "B", "B", "C", "C"]);
    items.forEach((item, i) => {
      const angle = w.nameOf(item.angleId!);
      if (angle === "C") expect(item).toMatchObject({ figureId: null, plain: true });
      else expect(figuresOf(w, angle)).toContain(item.figureId);
      expect(fake.sent[i]).toMatchObject({ angle, figure: item.figureId });
      if (angle === "C") expect(yearsIn(fake.sent[i]!.text)).toEqual([2022]);
    });
    await sets.tick();
    await sets.tick();
    const ready = readyQuestions(w.db, w.courseId);
    expect(ready.map((q) => [q.angleId, q.figureId])).toEqual(items.map((i) => [i.angleId, i.figureId]));
  });

  it("prepared: an angle with no figure left, or none whose image is there, is not planned", async () => {
    const w = await world([{ year: 2020, parts: ["A+"] }, { year: 2021, parts: ["B"] }]);
    updateFigure(w.db, figuresOf(w, "A")[0]!, { imagePath: "/nowhere.png" });
    expect(planSet(w.db, w.courseId, 1).map((i) => w.nameOf(i.angleId!))).toEqual(["B"]);
    markFigureUsedUp(w.db, w.typeId, figuresOf(w, "A")[0]!);
    expect(planSet(w.db, w.courseId, 5).map((i) => [w.nameOf(i.angleId!), i.figureId])).toEqual([["B", null], ["B", null]]);
  });

  it("prepared: the references that test the angle lead, and its second question starts from another of them", async () => {
    const w = await world(five);
    const fake = writer();
    await makeSets(w.db, fake.ask, fake.batch).start(w.courseId, 2);
    expect(fake.sent.map((s) => [s.angle, yearsIn(s.text)])).toEqual([["A", [2020, 2024, 2023]], ["B", [2024, 2023, 2022]]]);

    const only = await world(five.slice(1));
    const again = writer();
    await makeSets(only.db, again.ask, again.batch).start(only.courseId, 2);
    expect(again.sent.map((s) => yearsIn(s.text)[0])).toEqual([2024, 2023]);
  });

  it("a type with no angle map is written from the references as they are", async () => {
    const w = await world([{ year: 2020, parts: ["A+", "B"] }, { year: 2021, parts: ["B"] }], false);
    const sent = await drill(w, 3);
    expect(sent.map((s) => [s.figure, yearsIn(s.text)]).slice(0, 2)).toEqual([[w.figures[0]!.id, [2021, 2020]], [null, [2021]]]);
  });
});
