import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import {
  addPaper, addQuestion, anglesOf, addSpend, commitQuestion, committedQuestionsOfTopic, currentQuestion, figuresForReview, lastTopics,
  figureUses, markFigureUsedUp, usedUpFigures, blocksOfType, levelsOf, markServed, focusOf, questionsOfCourse, setFocus, skipQuestion, questionById, questionCount, readyQuestions, reportQuestion, setFigureExcluded, setLevel,
  setQuestionResult, showNextHint, DrillProgressExists, courseByName, createCourse, getSetting, mapOf, markStep, pagesOf, papersOf,
  questionsOf, replaceMap, replaceQuestions, setPaperError, setPaperFacts, setPages, setPartAnswers,
  setSetting, spentThisMonth, stepDone, typeForGeneration, updateFigure,
} from "../src/db/records.js";
import type { ExtractedQuestion } from "../src/types.js";
import type { Block } from "../src/drill/block.js";
import { tmpDir } from "./fixtures.js";

function seed() {
  const db = openDb(":memory:");
  const course = createCourse(db, "c1");
  const paper = addPaper(db, { courseId: course.id, stem: "p1", kind: "blank", blankId: null, sha256: "aa", pdfPath: "p1.pdf" });
  return { db, course, paper };
}

const questions: ExtractedQuestion[] = [
  {
    ref: "1-2", firstNumber: 1, setup: "setup $x$",
    figures: [{ page: 1, box: [0.1, 0.2, 0.3, 0.4], source: "region", slots: ["a"] }],
    parts: [
      { label: "a", prompt: "p", kind: "choice", choices: ["x", "y"], points: 2, figures: [{ page: 2, box: [0, 0, 1, 1], source: "model", slots: [] }] },
      { label: "b", prompt: "q", kind: "value", choices: [], points: null, figures: [] },
    ],
  },
  { ref: "3", firstNumber: 3, setup: "", parts: [], figures: [] },
];

describe("openDb", () => {
  it("creates the folder and file, enables foreign keys, and reopens without reapplying the schema", () => {
    const path = join(tmpDir(), "a", "b", "x.db");
    const db = openDb(path);
    expect(existsSync(path)).toBe(true);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    setSetting(db, "k", "v");
    db.close();
    const again = openDb(path);
    expect(getSetting(again, "k", "z")).toBe("v");
    again.close();
  });
});

describe("records", () => {
  it("round-trips courses, settings and spend", () => {
    const { db, course } = seed();
    expect(courseByName(db, "c1")?.id).toBe(course.id);
    expect(courseByName(db, "nope")).toBeNull();
    expect(getSetting(db, "ceiling", "20")).toBe("20");
    setSetting(db, "ceiling", "30");
    setSetting(db, "ceiling", "25");
    expect(getSetting(db, "ceiling", "20")).toBe("25");
  });

  it("addPaper twice with one hash returns the same row", () => {
    const { db, course, paper } = seed();
    const again = addPaper(db, { courseId: course.id, stem: "other", kind: "blank", blankId: null, sha256: "aa", pdfPath: "o.pdf" });
    expect(again.id).toBe(paper.id);
    expect(papersOf(db, course.id)).toHaveLength(1);
    const sol = addPaper(db, { courseId: course.id, stem: "p1s", kind: "solution", blankId: paper.id, sha256: "bb", pdfPath: "s.pdf" });
    expect(papersOf(db, course.id).map((p) => p.id)).toEqual([paper.id, sol.id]);
    expect(sol.blankId).toBe(paper.id);
  });

  it("addPaper raises a constraint failure other than a repeated hash", () => {
    const { db, course } = seed();
    const bad = { courseId: course.id, stem: "x", kind: "neither" as "blank", blankId: null, sha256: "cc", pdfPath: "x.pdf" };
    expect(() => addPaper(db, bad)).toThrow(/CHECK constraint/);
    expect(papersOf(db, course.id)).toHaveLength(1);
  });

  it("round-trips paper error, facts and pages", () => {
    const { db, course, paper } = seed();
    setPaperError(db, paper.id, "boom");
    setPaperFacts(db, paper.id, { format: "f", timeLimitMinutes: 90, allowedAids: "none" });
    setPages(db, paper.id, [
      { number: 2, imagePath: "2.png", regions: [[0, 0, 1, 1]] },
      { number: 1, imagePath: "1.png", regions: [] },
    ]);
    let row = papersOf(db, course.id)[0]!;
    expect(row.error).toBe("boom");
    expect(row.facts).toEqual({ format: "f", timeLimitMinutes: 90, allowedAids: "none" });
    expect(row.pageCount).toBe(2);
    expect(pagesOf(db, paper.id)).toEqual([
      { number: 1, imagePath: "1.png", regions: [] },
      { number: 2, imagePath: "2.png", regions: [[0, 0, 1, 1]] },
    ]);
    setPaperError(db, paper.id, null);
    row = papersOf(db, course.id)[0]!;
    expect(row.error).toBeNull();
  });

  it("round-trips questions with parts and figures, and replaces rather than appends", () => {
    const { db, paper } = seed();
    replaceQuestions(db, paper.id, questions);
    replaceQuestions(db, paper.id, questions);
    const stored = questionsOf(db, paper.id);
    expect(stored).toHaveLength(2);
    expect((db.prepare("SELECT count(*) AS n FROM source_part").get() as { n: number }).n).toBe(2);
    expect((db.prepare("SELECT count(*) AS n FROM figure").get() as { n: number }).n).toBe(2);
    const q = stored[0]!;
    expect(q).toMatchObject({ paperId: paper.id, position: 0, ref: "1-2", firstNumber: 1, setup: "setup $x$", typeId: null });
    expect(q.figures).toHaveLength(1);
    expect(q.figures[0]).toMatchObject({ partId: null, page: 1, box: [0.1, 0.2, 0.3, 0.4], startBox: [0.1, 0.2, 0.3, 0.4], source: "region", slots: ["a"], verdict: null, marked: false, imagePath: null });
    expect(q.parts.map((p) => p.label)).toEqual(["a", "b"]);
    expect(q.parts[0]).toMatchObject({ kind: "choice", choices: ["x", "y"], points: 2, officialAnswer: null, mistakes: null, answerLegible: null });
    expect(q.parts[0]!.figures[0]).toMatchObject({ partId: q.parts[0]!.id, page: 2, source: "model" });
    expect(q.parts[1]!.points).toBeNull();
    expect(stored[1]!.parts).toEqual([]);
  });

  it("updates figures and part answers", () => {
    const { db, paper } = seed();
    replaceQuestions(db, paper.id, questions);
    const q = questionsOf(db, paper.id)[0]!;
    const fig = q.figures[0]!;
    updateFigure(db, fig.id, { box: [0, 0, 0.5, 0.5], verdict: "ok", reason: "r", imagePath: "f.png", printed: ["1", "2"], description: "d", marked: true });
    const after = questionsOf(db, paper.id)[0]!.figures[0]!;
    expect(after).toMatchObject({ box: [0, 0, 0.5, 0.5], startBox: [0.1, 0.2, 0.3, 0.4], verdict: "ok", reason: "r", imagePath: "f.png", printed: ["1", "2"], description: "d", marked: true });
    updateFigure(db, fig.id, { verdict: null });
    expect(questionsOf(db, paper.id)[0]!.figures[0]!.verdict).toBeNull();
    expect(questionsOf(db, paper.id)[0]!.figures[0]!.imagePath).toBe("f.png");
    updateFigure(db, fig.id, {});

    const part = q.parts[0]!;
    setPartAnswers(db, part.id, { officialAnswer: "A", officialSteps: ["s1"], answerLegible: false, unofficialAnswer: "B", mistakes: [{ choice: "x", mistake: "m" }] });
    expect(questionsOf(db, paper.id)[0]!.parts[0]).toMatchObject({ officialAnswer: "A", officialSteps: ["s1"], answerLegible: false, unofficialAnswer: "B", mistakes: [{ choice: "x", mistake: "m" }] });
    setPartAnswers(db, part.id, { answerLegible: true });
    expect(questionsOf(db, paper.id)[0]!.parts[0]).toMatchObject({ officialAnswer: "A", answerLegible: true });
  });

  it("replaceMap resolves keys, ignores unknown ones, and replaces on repeat", () => {
    const { db, course, paper } = seed();
    replaceQuestions(db, paper.id, questions);
    const map = {
      topics: [
        { name: "T", toolkit: ["k"], usualMistakes: ["m"], types: [{ name: "ty", questionKeys: ["p1:1-2", "p1:nope", "zz:3"] }] },
        { name: "U", toolkit: [], usualMistakes: [], types: [] },
      ],
    };
    replaceMap(db, course.id, map);
    replaceMap(db, course.id, map);
    const out = mapOf(db, course.id);
    expect(out.topics).toHaveLength(2);
    const t = out.topics[0]!;
    expect(t).toMatchObject({ name: "T", toolkit: ["k"], usualMistakes: ["m"] });
    expect(t.types).toEqual([{ id: expect.any(Number), name: "ty", excluded: false, questionKeys: ["p1:1-2"] }]);
    const stored = questionsOf(db, paper.id);
    expect(stored[0]!.typeId).toBe(t.types[0]!.id);
    expect(stored[1]!.typeId).toBeNull();
    expect(out.topics[1]!.types).toEqual([]);
  });

  it("replaceMap assigns a key only to the blank paper of that name, not its solution copy", () => {
    const { db, course, paper } = seed();
    const sol = addPaper(db, { courseId: course.id, stem: "p1", kind: "solution", blankId: paper.id, sha256: "bb", pdfPath: "s.pdf" });
    replaceQuestions(db, paper.id, questions);
    replaceQuestions(db, sol.id, questions);
    replaceMap(db, course.id, { topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "ty", questionKeys: ["p1:1-2"] }] }] });
    expect(questionsOf(db, paper.id)[0]!.typeId).not.toBeNull();
    expect(questionsOf(db, sol.id)[0]!.typeId).toBeNull();
    expect(mapOf(db, course.id).topics[0]!.types[0]!.questionKeys).toEqual(["p1:1-2"]);
  });

  it("deleting a course leaves every other table empty", () => {
    const { db, course, paper } = seed();
    const sol = addPaper(db, { courseId: course.id, stem: "s", kind: "solution", blankId: paper.id, sha256: "bb", pdfPath: "s.pdf" });
    replaceQuestions(db, paper.id, questions);
    replaceQuestions(db, sol.id, questions);
    setPages(db, paper.id, [{ number: 1, imagePath: "1.png", regions: [] }]);
    replaceMap(db, course.id, { topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "ty", questionKeys: ["p1:1-2"] }] }] });
    markStep(db, course.id, "all", "map", "sig");
    addSpend(db, { at: new Date("2027-01-02"), courseId: course.id, step: "map", tokensIn: 1, tokensOut: 1, dollars: 1 });
    db.prepare("DELETE FROM course WHERE id = ?").run(course.id);
    for (const t of ["paper", "page", "source_question", "source_part", "figure", "topic", "question_type", "angle", "spend", "step_done"]) {
      expect((db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n, t).toBe(0);
    }
  });

  it("stepDone matches only the same signature, and markStep overwrites", () => {
    const { db, course } = seed();
    expect(stepDone(db, course.id, "paper:1", "extract", "s1")).toBe(false);
    markStep(db, course.id, "paper:1", "extract", "s1");
    expect(stepDone(db, course.id, "paper:1", "extract", "s1")).toBe(true);
    expect(stepDone(db, course.id, "paper:1", "extract", "s2")).toBe(false);
    expect(stepDone(db, course.id, "paper:2", "extract", "s1")).toBe(false);
    markStep(db, course.id, "paper:1", "extract", "s2");
    expect(stepDone(db, course.id, "paper:1", "extract", "s1")).toBe(false);
    expect(stepDone(db, course.id, "paper:1", "extract", "s2")).toBe(true);
  });

  it("spentThisMonth sums only the month of `now`, in UTC", () => {
    const { db, course } = seed();
    const row = (at: string, dollars: number) => addSpend(db, { at: new Date(at), courseId: course.id, step: "s", tokensIn: 1, tokensOut: 1, dollars });
    row("2026-12-31", 5);
    row("2027-01-03", 1.5);
    row("2027-01-31T23:59:59Z", 2);
    row("2027-02-01T00:00:00Z", 9);
    expect(spentThisMonth(db, new Date("2027-01-15"))).toBeCloseTo(3.5);
    expect(spentThisMonth(db, new Date("2027-03-15"))).toBe(0);
  });
});

describe("typeForGeneration", () => {
  const q = (ref: string, figures = 0): ExtractedQuestion => ({
    ref, firstNumber: Number(ref), setup: `setup ${ref}`,
    figures: Array.from({ length: figures }, (_, i) => ({ page: 1, box: [0, 0, 1, 1] as [number, number, number, number], source: "region" as const, slots: [`s${i}`] })),
    parts: [{ label: "a", prompt: "p", kind: ref === "2" ? "value" : "choice", choices: [], points: null, figures: [] }],
  });
  function typed(papers: Array<{ stem: string; questions: ExtractedQuestion[] }>) {
    const db = openDb(":memory:");
    const course = createCourse(db, "c1");
    const ids = papers.map((p, i) => {
      const paper = addPaper(db, { courseId: course.id, stem: p.stem, kind: "blank", blankId: null, sha256: `h${i}`, pdfPath: `${p.stem}.pdf` });
      replaceQuestions(db, paper.id, p.questions);
      return paper.id;
    });
    replaceMap(db, course.id, {
      topics: [{ name: "topic", toolkit: ["rule"], usualMistakes: ["slip"], types: [
        { name: "type", questionKeys: papers.flatMap((p) => p.questions.map((x) => `${p.stem}:${x.ref}`)) },
      ] }],
    });
    return { db, ids, typeId: mapOf(db, course.id).topics[0]!.types[0]!.id };
  }

  it("returns usable figures only and says whether the type needs one", () => {
    const { db, ids, typeId } = typed([{ stem: "fall2024", questions: [q("1", 3)] }]);
    const figs = questionsOf(db, ids[0]!)[0]!.figures;
    updateFigure(db, figs[0]!.id, { verdict: "ok", imagePath: "a.png" });
    updateFigure(db, figs[1]!.id, { verdict: "ok", imagePath: "b.png", marked: true });
    updateFigure(db, figs[2]!.id, { verdict: "not_a_figure", imagePath: "c.png" });
    const source = typeForGeneration(db, typeId)!;
    expect(source.figures.map((f) => f.imagePath)).toEqual(["a.png"]);
    expect(source.needsFigure).toBe(true);
    expect(source).toMatchObject({ typeId, typeName: "type", topicName: "topic", toolkit: ["rule"], usualMistakes: ["slip"] });
  });

  it("a figure with no image is not usable, and a type without figure rows needs none", () => {
    const withFig = typed([{ stem: "p", questions: [q("1", 1)] }]);
    updateFigure(withFig.db, questionsOf(withFig.db, withFig.ids[0]!)[0]!.figures[0]!.id, { verdict: "ok" });
    expect(typeForGeneration(withFig.db, withFig.typeId)).toMatchObject({ figures: [], needsFigure: true });
    const plain = typed([{ stem: "p", questions: [q("1")] }]);
    expect(typeForGeneration(plain.db, plain.typeId)).toMatchObject({ figures: [], needsFigure: false });
  });

  it("leaves out questions on excluded or failed papers, newest paper first, and lists the kinds", () => {
    const { db, ids, typeId } = typed([
      { stem: "fall2022", questions: [q("1")] },
      { stem: "fall2024", questions: [q("1"), q("2")] },
      { stem: "fall2023", questions: [q("1")] },
      { stem: "fall2025", questions: [q("1")] },
      { stem: "fall2026", questions: [q("1")] },
    ]);
    db.prepare("UPDATE paper SET excluded = 1 WHERE id = ?").run(ids[3]);
    setPaperError(db, ids[4]!, "broken");
    const source = typeForGeneration(db, typeId)!;
    expect(source.references.map((r) => [r.paperId, r.ref])).toEqual([[ids[1], "1"], [ids[1], "2"], [ids[2], "1"], [ids[0], "1"]]);
    expect([...source.kinds].sort()).toEqual(["choice", "value"]);
  });

  it("returns null for an unknown type", () => {
    expect(typeForGeneration(openDb(":memory:"), 99)).toBeNull();
  });
});

describe("migrations", () => {
  const schemaSql = readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8");

  it("migrates a stage 1a database in place, keeps its rows, and does nothing on reopening", () => {
    const path = join(tmpDir(), "old.db");
    const old = new Database(path);
    old.exec(schemaSql);
    old.prepare("INSERT INTO course (id, name, created_at) VALUES (1, 'c', 't')").run();
    old.exec(`INSERT INTO paper (id, course_id, stem, kind, sha256, pdf_path) VALUES (1, 1, 's', 'blank', 'h', 'p.pdf');
      INSERT INTO source_question (id, paper_id, position, ref, first_number, setup) VALUES (1, 1, 0, '1', 1, 'x');
      INSERT INTO figure (id, question_id, position, page, box_json, start_box_json, source, slots_json) VALUES (1, 1, 0, 1, '[0,0,1,1]', '[0,0,1,1]', 'region', '[]')`);
    expect(old.pragma("user_version", { simple: true })).toBe(0);
    old.close();

    const db = openDb(path);
    expect(db.pragma("user_version", { simple: true })).toBe(10);
    expect(courseByName(db, "c")?.id).toBe(1);
    expect(db.prepare("SELECT excluded FROM figure WHERE id = 1").get()).toEqual({ excluded: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 0 });
    db.close();

    const again = openDb(path);
    expect(again.pragma("user_version", { simple: true })).toBe(10);
    expect(courseByName(again, "c")?.id).toBe(1);
    again.close();
  });

  it("a migration that fails part way leaves the version and schema unchanged", () => {
    const dir = tmpDir();
    const migrations = join(dir, "migrations");
    mkdirSync(migrations);
    writeFileSync(join(migrations, "001-bad.sql"), "CREATE TABLE half_done (id INTEGER);\nALTER TABLE no_such_table ADD COLUMN x TEXT;");
    const path = join(dir, "bad.db");
    expect(() => openDb(path, migrations)).toThrow();
    const raw = new Database(path);
    expect(raw.pragma("user_version", { simple: true })).toBe(0);
    expect(raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'half_done'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'course'").get()).toEqual({ n: 1 });
    raw.close();
  });

  it("brings a fresh database to the current version", () => {
    const db = openDb(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(10);
    expect(db.prepare("SELECT count(*) AS n FROM topic_level").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM course_focus").get()).toEqual({ n: 0 });
  });

  it("migrates a version-1 database with drill progress: questions and levels are kept, none is skipped or requested", () => {
    const path = join(tmpDir(), "v1.db");
    const old = new Database(path);
    old.exec(schemaSql);
    old.exec(readFileSync(new URL("../src/db/migrations/001-drill.sql", import.meta.url), "utf8"));
    old.pragma("user_version = 1");
    old.exec(`INSERT INTO course (id, name, created_at) VALUES (1, 'c', 't');
      INSERT INTO topic (id, course_id, name, toolkit_json, usual_mistakes_json) VALUES (1, 1, 'T', '[]', '[]');
      INSERT INTO question_type (id, topic_id, name) VALUES (1, 1, 'ty');
      INSERT INTO question (id, course_id, topic_id, type_id, difficulty, block_json, status, created_at, served_at, seconds_to_produce)
        VALUES (1, 1, 1, 1, 'exam', '{"setup":"s","parts":[]}', 'served', 't1', 't2', 4), (2, 1, 1, 1, 'easy', '{"setup":"r","parts":[]}', 'ready', 't3', NULL, 5);
      INSERT INTO topic_level (course_id, topic_id, level, streak_json) VALUES (1, 1, 3, '[]')`);
    old.close();

    const db = openDb(path);
    expect(db.pragma("user_version", { simple: true })).toBe(10);
    expect(questionById(db, 1)).toMatchObject({ status: "served", servedAt: "t2", skippedAt: null, requested: false, hintsShown: {}, block: { setup: "s" } });
    expect(questionById(db, 2)).toMatchObject({ status: "ready", skippedAt: null, requested: false });
    expect(levelsOf(db, 1)[0]).toMatchObject({ level: 3 });
    expect(focusOf(db, 1)).toEqual([]);
    db.close();
  });
});

function seedDrill() {
  const db = openDb(":memory:");
  const course = createCourse(db, "c1");
  replaceMap(db, course.id, {
    topics: [
      { name: "T1", toolkit: ["k"], usualMistakes: ["m"], types: [{ name: "ty1", questionKeys: [] }] },
      { name: "T2", toolkit: [], usualMistakes: [], types: [{ name: "ty2", questionKeys: [] }] },
    ],
  });
  const map = mapOf(db, course.id);
  return { db, course, t1: map.topics[0]!.id, t2: map.topics[1]!.id, ty1: map.topics[0]!.types[0]!.id, ty2: map.topics[1]!.types[0]!.id };
}

const block = (setup: string): Block => ({
  setup, parts: [{ kind: "value", label: "a", prompt: "p", steps: ["s"], decidingStep: "s", answer: 1, unit: "", tolerance: 0.02 }],
});
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));

describe("generated questions", () => {
  function add(s: ReturnType<typeof seedDrill>, setup: string, n: number, topic = "t1" as "t1" | "t2") {
    return addQuestion(s.db, {
      courseId: s.course.id, topicId: s[topic], typeId: topic === "t1" ? s.ty1 : s.ty2, figureId: null,
      difficulty: "exam", block: block(setup), secondsToProduce: 3.5, createdAt: at(n),
    });
  }

  it("shows hint rungs one at a time on a served block only, up to the part's number, and keeps them through a skip", () => {
    const s = seedDrill();
    const id = add(s, "one", 1);
    expect(showNextHint(s.db, id, "a", 4)).toBeNull();
    markServed(s.db, id, at(2));
    expect([1, 2, 3, 4, 5, 6].map(() => showNextHint(s.db, id, "a", 4))).toEqual([1, 2, 3, 4, 4, 4]);
    expect(showNextHint(s.db, id, "b", 4)).toBe(1);
    expect(questionById(s.db, id)?.hintsShown).toEqual({ a: 4, b: 1 });
    skipQuestion(s.db, id, at(3));
    expect(showNextHint(s.db, id, "b", 4)).toBeNull();
    expect(questionById(s.db, id)?.hintsShown).toEqual({ a: 4, b: 1 });
    markServed(s.db, id, at(4));
    commitQuestion(s.db, id, [], {}, at(5));
    expect(showNextHint(s.db, id, "b", 4)).toBeNull();
    expect(showNextHint(s.db, 999, "a", 4)).toBeNull();
  });

  it("round-trips a question through its lifecycle", () => {
    const s = seedDrill();
    const id = add(s, "one", 1);
    expect(questionById(s.db, id)).toEqual({
      id, courseId: s.course.id, topicId: s.t1, typeId: s.ty1, angleId: anglesOf(s.db, s.course.id)[0]!.id, figureId: null, difficulty: "exam", block: block("one"),
      purpose: "first", reason: null, followUp: false, status: "ready", createdAt: at(1).toISOString(), servedAt: null, committedAt: null, skippedAt: null, requested: false, retest: false,
      hintsShown: {}, secondsToProduce: 3.5, answers: null, result: null,
    });
    expect(questionById(s.db, 999)).toBeNull();
    expect(currentQuestion(s.db, s.course.id)).toBeNull();
    expect(readyQuestions(s.db, s.course.id).map((q) => q.id)).toEqual([id]);

    markServed(s.db, id, at(5));
    expect(currentQuestion(s.db, s.course.id)).toMatchObject({ id, status: "served", servedAt: at(5).toISOString() });
    expect(readyQuestions(s.db, s.course.id)).toEqual([]);

    expect(commitQuestion(s.db, id, { a: 1 }, { correct: true }, at(9))).toBe(true);
    expect(questionById(s.db, id)).toMatchObject({ status: "committed", answers: { a: 1 }, result: { correct: true }, committedAt: at(9).toISOString() });
    expect(currentQuestion(s.db, s.course.id)).toBeNull();
    expect(committedQuestionsOfTopic(s.db, s.course.id, s.t1).map((q) => q.id)).toEqual([id]);

    setQuestionResult(s.db, id, { correct: false });
    expect(questionById(s.db, id)?.result).toEqual({ correct: false });
  });

  it("commitQuestion refuses a ready or already committed question and changes nothing", () => {
    const s = seedDrill();
    const id = add(s, "one", 1);
    expect(commitQuestion(s.db, id, { a: 2 }, { x: 1 }, at(2))).toBe(false);
    expect(questionById(s.db, id)).toMatchObject({ status: "ready", answers: null, result: null, committedAt: null });
    markServed(s.db, id, at(3));
    expect(commitQuestion(s.db, id, { a: 1 }, { x: 1 }, at(4))).toBe(true);
    expect(commitQuestion(s.db, id, { a: 9 }, { x: 9 }, at(5))).toBe(false);
    expect(questionById(s.db, id)).toMatchObject({ answers: { a: 1 }, result: { x: 1 }, committedAt: at(4).toISOString() });
    setQuestionResult(s.db, id, { x: 2 });
    const ready = add(s, "two", 2);
    setQuestionResult(s.db, ready, { x: 3 });
    expect(questionById(s.db, ready)?.result).toBeNull();
  });

  it("reports a question and keeps it out of commit and the topic's committed list", () => {
    const s = seedDrill();
    const id = add(s, "one", 1);
    markServed(s.db, id, at(2));
    reportQuestion(s.db, id);
    expect(questionById(s.db, id)?.status).toBe("reported");
    expect(commitQuestion(s.db, id, {}, {}, at(3))).toBe(false);
    expect(committedQuestionsOfTopic(s.db, s.course.id, s.t1)).toEqual([]);
  });

  it("currentQuestion returns the oldest of several served rows", () => {
    const s = seedDrill();
    const a = add(s, "a", 1);
    const b = add(s, "b", 2);
    markServed(s.db, b, at(3));
    markServed(s.db, a, at(4));
    expect(currentQuestion(s.db, s.course.id)?.id).toBe(a);
  });

  it("lastTopics gives topic ids of the latest blocks, newest first, of any status", () => {
    const s = seedDrill();
    add(s, "a", 1, "t1");
    add(s, "b", 2, "t2");
    add(s, "c", 3, "t2");
    expect(lastTopics(s.db, s.course.id, 2)).toEqual([s.t2, s.t2]);
    expect(lastTopics(s.db, s.course.id, 10)).toEqual([s.t2, s.t2, s.t1]);
    expect(lastTopics(s.db, 999, 3)).toEqual([]);
  });

  it("replaceMap refuses, changing nothing, while questions or levels exist, and replaces everything when told to discard", () => {
    const s = seedDrill();
    const newMap = { topics: [{ name: "N", toolkit: [], usualMistakes: [], types: [] }] };
    add(s, "a", 1);
    expect(() => replaceMap(s.db, s.course.id, newMap)).toThrow(DrillProgressExists);
    expect(() => replaceMap(s.db, s.course.id, newMap)).toThrow("this course has drill progress; building a new topic map would delete it");
    expect(mapOf(s.db, s.course.id).topics.map((t) => t.name)).toEqual(["T1", "T2"]);
    expect(s.db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 1 });

    replaceMap(s.db, s.course.id, newMap, { discardProgress: true });
    expect(mapOf(s.db, s.course.id).topics.map((t) => t.name)).toEqual(["N"]);
    expect(s.db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 0 });
  });

  it("replaceMap also refuses when only a level exists", () => {
    const s = seedDrill();
    setLevel(s.db, s.course.id, s.t1, 3, []);
    expect(() => replaceMap(s.db, s.course.id, { topics: [] })).toThrow(DrillProgressExists);
    replaceMap(s.db, s.course.id, { topics: [] }, { discardProgress: true });
    expect(s.db.prepare("SELECT count(*) AS n FROM topic_level").get()).toEqual({ n: 0 });
  });

  it("skipQuestion puts a served question back to ready with the time it was skipped, and refuses any other status", () => {
    const s = seedDrill();
    const id = add(s, "one", 1);
    expect(skipQuestion(s.db, id, at(2))).toBe(false);
    expect(questionById(s.db, id)).toMatchObject({ status: "ready", skippedAt: null });
    markServed(s.db, id, at(3));
    expect(skipQuestion(s.db, id, at(4))).toBe(true);
    expect(questionById(s.db, id)).toMatchObject({ status: "ready", skippedAt: at(4).toISOString(), servedAt: at(3).toISOString() });
    expect(skipQuestion(s.db, id, at(5))).toBe(false);
    // Still a ready question; the session decides what is served.
    expect(readyQuestions(s.db, s.course.id).map((q) => q.id)).toEqual([id]);
    markServed(s.db, id, at(6));
    expect(commitQuestion(s.db, id, [], {}, at(7))).toBe(true);
    expect(skipQuestion(s.db, id, at(8))).toBe(false);
    expect(questionById(s.db, id)?.status).toBe("committed");
  });

  it("addQuestion stores whether the block was asked for", () => {
    const s = seedDrill();
    const id = addQuestion(s.db, {
      courseId: s.course.id, topicId: s.t1, typeId: s.ty1, figureId: null, difficulty: "exam", block: block("asked"), secondsToProduce: 1,
      createdAt: at(1), requested: true,
    });
    expect(questionById(s.db, id)?.requested).toBe(true);
    expect(questionById(s.db, add(s, "plain", 2))?.requested).toBe(false);
  });

  it("questionsOfCourse lists every question of the course, of every status, newest first", () => {
    const s = seedDrill();
    const a = add(s, "a", 1);
    const b = add(s, "b", 2, "t2");
    const c = add(s, "c", 3);
    markServed(s.db, a, at(4));
    reportQuestion(s.db, a);
    markServed(s.db, b, at(5));
    expect(questionsOfCourse(s.db, s.course.id).map((q) => [q.id, q.status])).toEqual([[c, "ready"], [b, "served"], [a, "reported"]]);
    expect(questionsOfCourse(s.db, 999)).toEqual([]);
  });

  it("the focus is stored per course, replaced as a whole, and cleared by an empty list", () => {
    const s = seedDrill();
    const other = createCourse(s.db, "c2");
    expect(focusOf(s.db, s.course.id)).toEqual([]);
    setFocus(s.db, s.course.id, [s.t2, s.t1, s.t2]);
    expect(focusOf(s.db, s.course.id)).toEqual([s.t1, s.t2]);
    expect(focusOf(s.db, other.id)).toEqual([]);
    setFocus(s.db, s.course.id, [s.t2]);
    expect(focusOf(s.db, s.course.id)).toEqual([s.t2]);
    setFocus(s.db, s.course.id, []);
    expect(focusOf(s.db, s.course.id)).toEqual([]);
  });

  it("deleting the course removes its questions and levels", () => {
    const s = seedDrill();
    add(s, "a", 1);
    setLevel(s.db, s.course.id, s.t1, 3, []);
    s.db.prepare("DELETE FROM course WHERE id = ?").run(s.course.id);
    expect(s.db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 0 });
    expect(s.db.prepare("SELECT count(*) AS n FROM topic_level").get()).toEqual({ n: 0 });
  });
});

describe("levels", () => {
  it("levelsOf gives every topic, level 2 by default, and setLevel round-trips and overwrites", () => {
    const s = seedDrill();
    expect(levelsOf(s.db, s.course.id)).toEqual([
      { topicId: s.t1, name: "T1", share: 0, level: 2, streak: [] },
      { topicId: s.t2, name: "T2", share: 0, level: 2, streak: [] },
    ]);
    const streak = [{ evidence: "correct" as const, typeId: s.ty1, difficulty: "exam" as const }];
    setLevel(s.db, s.course.id, s.t2, 4, streak);
    setLevel(s.db, s.course.id, s.t1, 0, []);
    setLevel(s.db, s.course.id, s.t2, 5, streak);
    const levels = levelsOf(s.db, s.course.id);
    expect(levels.map((l) => l.level)).toEqual([0, 5]);
    expect(levels[1]!.streak).toEqual(streak);
  });

  it("levelsOf carries the exam share from the paper-weighted counts", () => {
    const { db, course, paper } = seed();
    replaceQuestions(db, paper.id, [{ ref: "1", firstNumber: 1, setup: "", parts: [], figures: [] }]);
    replaceMap(db, course.id, {
      topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "ty", questionKeys: ["p1:1"] }] }, { name: "U", toolkit: [], usualMistakes: [], types: [] }],
    });
    expect(levelsOf(db, course.id).map((l) => [l.name, l.share])).toEqual([["T", 1], ["U", 0]]);
  });
});

describe("figure exclusion", () => {
  function figureSeed() {
    const { db, course, paper } = seed();
    replaceQuestions(db, paper.id, [{
      ref: "1", firstNumber: 1, setup: "",
      figures: [
        { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] },
        { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] },
        { page: 1, box: [0, 0, 1, 1], source: "region", slots: [] },
      ],
      parts: [],
    }]);
    replaceMap(db, course.id, { topics: [{ name: "T", toolkit: [], usualMistakes: [], types: [{ name: "ty", questionKeys: ["p1:1"] }] }] });
    const ids = questionsOf(db, paper.id)[0]!.figures.map((f) => f.id) as [number, number, number];
    ids.forEach((id) => updateFigure(db, id, { verdict: "ok", imagePath: `/f${id}.png` }));
    return { db, course, ids, typeId: mapOf(db, course.id).topics[0]!.types[0]!.id };
  }

  it("an excluded figure is not offered for generation, and can be restored", () => {
    const { db, ids, typeId } = figureSeed();
    expect(typeForGeneration(db, typeId)?.figures.map((f) => f.id)).toEqual(ids);
    setFigureExcluded(db, ids[0], true);
    const source = typeForGeneration(db, typeId);
    expect(source?.figures.map((f) => f.id)).toEqual([ids[1], ids[2]]);
    expect(source?.needsFigure).toBe(true);
    setFigureExcluded(db, ids[0], false);
    expect(typeForGeneration(db, typeId)?.figures.map((f) => f.id)).toEqual(ids);
  });

  it("re-extracting a paper keeps exclusions by place and drops those whose place is gone", () => {
    const { db, paper } = seed();
    const fig = (page: number) => ({ page, box: [0, 0, 1, 1] as [number, number, number, number], source: "region" as const, slots: [] });
    const build = (parts: ExtractedQuestion["parts"]): ExtractedQuestion[] => [{
      ref: "1", firstNumber: 1, setup: "", figures: [fig(1), fig(1)], parts,
    }];
    const part = (label: string, figures = [fig(2)]) => ({ label, prompt: "p", kind: "value" as const, choices: [], points: null, figures });
    replaceQuestions(db, paper.id, build([part("a"), part("b")]));
    const before = questionsOf(db, paper.id)[0]!;
    setFigureExcluded(db, before.figures[1]!.id, true);
    setFigureExcluded(db, before.parts[1]!.figures[0]!.id, true);

    replaceQuestions(db, paper.id, build([part("a"), part("b")]));
    const same = questionsOf(db, paper.id)[0]!;
    expect(same.figures.map((f) => f.excluded)).toEqual([false, true]);
    expect(same.parts.map((p) => p.figures[0]!.excluded)).toEqual([false, true]);

    replaceQuestions(db, paper.id, build([part("a")]));
    const dropped = questionsOf(db, paper.id)[0]!;
    expect(dropped.figures.map((f) => f.excluded)).toEqual([false, true]);
    expect(dropped.parts.map((p) => p.figures[0]!.excluded)).toEqual([false]);
    expect(db.prepare("SELECT count(*) AS n FROM figure WHERE excluded = 1").get()).toEqual({ n: 1 });
  });

  it("questionCount counts every status; figureUses counts a type's questions per figure; a used-up figure is remembered", () => {
    const { db, course, ids, typeId } = figureSeed();
    const topicId = mapOf(db, course.id).topics[0]!.id;
    const q = (figureId: number | null, n: number) => addQuestion(db, {
      courseId: course.id, topicId, typeId, figureId, difficulty: "exam", block: block(`b${n}`), secondsToProduce: 1, createdAt: at(n),
    });
    expect(questionCount(db, course.id)).toBe(0);
    expect(figureUses(db, course.id, typeId).size).toBe(0);
    const first = q(ids[1], 1);
    q(ids[0], 2);
    q(null, 3);
    markServed(db, first, at(4));
    reportQuestion(db, first);
    expect(questionCount(db, course.id)).toBe(3);
    expect(questionCount(db, 999)).toBe(0);
    q(ids[0], 5);
    expect([...figureUses(db, course.id, typeId)].sort()).toEqual([[ids[0], 2], [ids[1], 1]].sort());
    expect(figureUses(db, course.id, typeId + 1).size).toBe(0);
    expect(blocksOfType(db, course.id, typeId).map((b) => b.setup)).toEqual(["b5", "b3", "b2", "b1"]);
    expect(usedUpFigures(db, typeId).size).toBe(0);
    markFigureUsedUp(db, typeId, ids[0]!);
    markFigureUsedUp(db, typeId, ids[0]!);
    expect([...usedUpFigures(db, typeId)]).toEqual([ids[0]]);
  });

  it("figuresForReview lists flagged verdicts first, then by id, with paper, question and exclusion", () => {
    const { db, course, ids } = figureSeed();
    updateFigure(db, ids[2], { verdict: "two_figures" });
    setFigureExcluded(db, ids[1], true);
    const list = figuresForReview(db, course.id);
    expect(list.map((f) => f.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(list[0]).toMatchObject({ paper: "p1", question: "1", excluded: false, verdict: "two_figures" });
    expect(list[2]!.excluded).toBe(true);
    expect(figuresForReview(db, 999)).toEqual([]);
  });
});
