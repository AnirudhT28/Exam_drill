import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { addPaper, createCourse, questionsOf, replaceQuestions, setPaperError, updateFigure } from "../src/db/records.js";
import { exportSpikeShape } from "../src/ingest/export.js";
import type { ExtractedQuestion } from "../src/types.js";

const QUESTIONS: ExtractedQuestion[] = [
  {
    ref: "1-2", firstNumber: 1, setup: "setup $x$",
    figures: [
      { page: 1, box: [0.1, 0.2, 0.3, 0.4], source: "region", slots: [] },
      { page: 2, box: [0.5, 0.5, 0.6, 0.6], source: "model", slots: [] },
    ],
    parts: [
      { label: "1", prompt: "p", kind: "choice", choices: ["x", "y"], points: 2, figures: [{ page: 1, box: [0, 0, 1, 1], source: "model", slots: ["A", "B"] }] },
      { label: "2", prompt: "q", kind: "value", choices: [], points: null, figures: [] },
    ],
  },
];

describe("exportSpikeShape", () => {
  it("the export has the spike's field names", () => {
    const db = openDb(":memory:");
    const course = createCourse(db, "c");
    const blank = addPaper(db, { courseId: course.id, stem: "p1", kind: "blank", blankId: null, sha256: "aa", pdfPath: "p1.pdf" });
    const failed = addPaper(db, { courseId: course.id, stem: "p2", kind: "blank", blankId: null, sha256: "bb", pdfPath: "p2.pdf" });
    const solution = addPaper(db, { courseId: course.id, stem: "p1s", kind: "solution", blankId: blank.id, sha256: "cc", pdfPath: "s.pdf" });
    setPaperError(db, failed.id, "extract: p2.pdf cannot be read as a PDF");
    replaceQuestions(db, blank.id, QUESTIONS);
    replaceQuestions(db, solution.id, QUESTIONS);
    const [q] = questionsOf(db, blank.id);
    updateFigure(db, q!.figures[0]!.id, { box: [0.1, 0.2, 0.35, 0.45], verdict: "ok" });
    updateFigure(db, q!.figures[1]!.id, { verdict: "not_a_figure" });

    expect(exportSpikeShape(db, course.id)).toEqual([
      {
        paper: "p1",
        questions: [{
          id: "1-2", first_number: 1, setup: "setup $x$",
          parts: [
            { label: "1", prompt: "p", kind: "choice", choices: ["x", "y"], points: 2, figures: [{ page: 1, box: [0, 0, 1, 1], region_id: null }] },
            { label: "2", prompt: "q", kind: "value", choices: [], points: null, figures: [] },
          ],
          figures: [{ page: 1, box: [0.1, 0.2, 0.35, 0.45], region_id: null }],
        }],
        error: null,
      },
      { paper: "p2", questions: [], error: "extract: p2.pdf cannot be read as a PDF" },
    ]);
    const [first] = exportSpikeShape(db, course.id);
    expect(Object.keys(first!)).toEqual(["paper", "questions", "error"]);
  });
});
