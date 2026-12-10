import { join } from "node:path";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import {
  addPaper, addSpend, courseByName, createCourse, getSetting, mapOf, markStep, pagesOf, papersOf,
  questionsOf, replaceMap, replaceQuestions, setPaperError, setPaperFacts, setPages, setPartAnswers,
  setSetting, spentThisMonth, stepDone, typeForGeneration, updateFigure,
} from "../src/db/records.js";
import type { ExtractedQuestion } from "../src/types.js";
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
    for (const t of ["paper", "page", "source_question", "source_part", "figure", "topic", "question_type", "spend", "step_done"]) {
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
