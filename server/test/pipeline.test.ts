import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDb, type Db } from "../src/db/open.js";
import { addQuestion, mapOf, markStep, papersOf, questionsOf, setLevel, setSetting } from "../src/db/records.js";
import { exportSpikeShape } from "../src/ingest/export.js";
import { ingestCourse, type IngestInput } from "../src/ingest/pipeline.js";
import { makeAsk, StoppedEarly, type Ask, type Send, type SendBody, type Step } from "../src/llm/ask.js";
import { makePdf, tmpDir } from "./fixtures.js";

// One drawn rectangle (the figure) and a bar of "text" per page; each paper differs so its hash differs.
const PAGE_A = "0 0 0 RG 1 w 72 512 100 80 re S 0 g 72 480 60 12 re f";
const PAGE_B = "0 0 0 RG 1 w 300 300 100 80 re S 0 g 300 268 60 12 re f";

const EXTRACT = {
  facts: { format: "multiple choice", time_limit_minutes: 60, allowed_aids: "none" },
  questions: [
    {
      id: "1", first_number: 1, setup: "Setup one",
      figures: [{ page: 1, region_ids: [0], box: [0.1, 0.3, 0.35, 0.45], slots: [] }],
      parts: [{ label: "1", prompt: "Pick one", kind: "choice", choices: ["$1$", "$2$", "$3$"], points: 2, figures: [] }],
    },
    {
      id: "2", first_number: 2, setup: "",
      figures: [],
      parts: [{
        label: "2", prompt: "Give a value", kind: "value", choices: [], points: null,
        figures: [{ page: 1, region_ids: [], box: [0.5, 0.1, 0.9, 0.2], slots: [] }],
      }],
    },
  ],
};

const STEP_BY_FIELD: Record<string, Step> = { facts: "extract", verdict: "check", printed: "describe", topics: "map", parts: "solve", answers: "pair" };

function stepOf(body: SendBody): Step {
  const fields = Object.keys((body.output_config.format.schema as { properties: object }).properties);
  const step = fields.map((f) => STEP_BY_FIELD[f]).find((s) => s !== undefined);
  if (!step) throw new Error(`unknown schema ${fields.join(",")}`);
  return step;
}

const textOf = (body: SendBody) => body.messages[0]!.content.map((c) => (c.type === "text" ? String(c.text) : "")).join("\n");

function reply(step: Step, text: string): unknown {
  switch (step) {
    case "extract":
      return EXTRACT;
    case "check":
      return { verdict: "ok", edges: { top: "keep", bottom: "keep", left: "keep", right: "keep" }, reason: "whole" };
    case "describe":
      return { printed: ["$x$"], description: "A rectangle.", handwriting: false };
    case "map": {
      const keys = [...text.matchAll(/"key":"([^"]+)"/g)].map((m) => m[1]!);
      return { topics: [{ name: "Shapes", question_ids: keys, types: [{ name: "area", question_ids: keys }], toolkit: ["area"], usual_mistakes: [] }] };
    }
    case "solve":
      return { parts: [{ label: "1", choice: 2, mistakes: [{ choice: 1, mistake: "off by one" }] }] };
    case "pair":
      return { answers: [{ id: "1", label: "1", answer: "$2$", steps: ["count"], legible: true }] };
  }
}

type Model = { ask: Ask; asked: Step[]; mostAtOnce: Partial<Record<Step, number>> };

/** The real `makeAsk` (ceiling, spend rows) over a fake send that answers by step and records each step sent. */
function model(
  db: Db,
  over: {
    reply?: (step: Step, text: string) => unknown | undefined;
    dollars?: Partial<Record<Step, number>>;
    delayMs?: Partial<Record<Step, number>>;
    stopReason?: Partial<Record<Step, string>>;
  } = {},
): Model {
  const asked: Step[] = [];
  const inFlight: Partial<Record<Step, number>> = {};
  const mostAtOnce: Partial<Record<Step, number>> = {};
  const send: Send = async (body) => {
    const step = stepOf(body);
    asked.push(step);
    inFlight[step] = (inFlight[step] ?? 0) + 1;
    mostAtOnce[step] = Math.max(mostAtOnce[step] ?? 0, inFlight[step]!);
    try {
      const delay = over.delayMs?.[step];
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const text = textOf(body);
      const answer = over.reply?.(step, text) ?? reply(step, text);
      const dollars = over.dollars?.[step] ?? 0.004;
      return { text: JSON.stringify(answer), stopReason: over.stopReason?.[step] ?? "end_turn", tokensIn: Math.round(dollars / 4e-6), tokensOut: 0 };
    } finally {
      inFlight[step]! -= 1;
    }
  };
  return { ask: makeAsk(db, send), asked, mostAtOnce };
}

function setup() {
  const dir = tmpDir();
  const a = join(dir, "a.pdf");
  const b = join(dir, "b.pdf");
  writeFileSync(a, makePdf([PAGE_A]));
  writeFileSync(b, makePdf([PAGE_B]));
  const db = openDb(join(dir, "data", "test.sqlite"));
  const input: IngestInput = { courseName: "Course", blanks: [a, b], solutions: [], dataDir: join(dir, "data") };
  return { dir, a, b, db, input };
}

const TABLES = ["course", "paper", "page", "source_question", "source_part", "figure", "topic", "question_type", "step_done", "spend"];

function counts(db: Db, tables = TABLES): Record<string, number> {
  return Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n]));
}

const count = (asked: Step[], step: Step) => asked.filter((s) => s === step).length;

const tally = (asked: Step[]) => Object.fromEntries((["extract", "check", "describe", "solve", "pair", "map"] as Step[]).map((s) => [s, count(asked, s)]));

/** Make the stored extraction of `paper` look out of date, as a new EXTRACT_VERSION would. */
const makeExtractStale = (db: Db, courseId: number, paperId: number) => markStep(db, courseId, `paper:${paperId}`, "extract", "older");

const scopesDone = (db: Db) => (db.prepare("SELECT DISTINCT scope FROM step_done ORDER BY scope").all() as Array<{ scope: string }>).map((r) => r.scope);

describe("ingestCourse", () => {
  it("two papers end as questions, checked figures, crops on disk and a map", async () => {
    const { db, input } = setup();
    const { ask, asked } = model(db);
    const lines: string[] = [];
    const report = await ingestCourse(db, input, ask, (line) => lines.push(line));

    expect(report.stopped).toBeNull();
    expect(report.papers).toEqual([
      { stem: "a", questions: 2, figures: 2, dropped: 0, unsolved: 0, unpaired: 0, error: null },
      { stem: "b", questions: 2, figures: 2, dropped: 0, unsolved: 0, unpaired: 0, error: null },
    ]);
    expect(report.figuresByVerdict).toEqual({ ok: 4 });
    expect(report.mapMoved).toBe(0);
    expect(count(asked, "extract")).toBe(2);
    expect(count(asked, "check")).toBe(4);
    expect(count(asked, "describe")).toBe(4);
    expect(count(asked, "map")).toBe(1);
    expect(count(asked, "solve")).toBe(2); // only question 1 of each paper is all choice
    expect(report.requests).toBe(asked.length);
    expect(report.dollars).toBeCloseTo(asked.length * 0.004);
    expect(lines.length).toBeGreaterThan(0);

    const papers = papersOf(db, report.courseId);
    expect(papers.map((p) => [p.stem, p.kind, p.pageCount, p.error])).toEqual([["a", "blank", 1, null], ["b", "blank", 1, null]]);
    for (const p of papers) {
      expect(existsSync(p.pdfPath)).toBe(true);
      expect(p.pdfPath.startsWith(join(input.dataDir, "courses", String(report.courseId), "papers"))).toBe(true);
      expect(p.facts).toEqual({ format: "multiple choice", timeLimitMinutes: 60, allowedAids: "none" });
      const qs = questionsOf(db, p.id);
      const figures = [...qs[0]!.figures, ...qs[1]!.parts[0]!.figures];
      for (const f of figures) {
        expect(f).toMatchObject({ verdict: "ok", reason: "whole", printed: ["$x$"], description: "A rectangle.", marked: false });
        expect(f.imagePath).toBe(join(input.dataDir, "courses", String(report.courseId), "figures", `${f.id}.png`));
        expect(existsSync(f.imagePath!)).toBe(true);
      }
      expect(qs[0]!.parts[0]).toMatchObject({ unofficialAnswer: "$2$", mistakes: [{ choice: "$1$", mistake: "off by one" }] });
      expect(qs[1]!.parts[0]!.unofficialAnswer).toBeNull();
      expect(qs.every((q) => q.typeId !== null)).toBe(true);
    }
    expect(mapOf(db, report.courseId).topics.map((t) => t.types[0]!.questionKeys)).toEqual([["a:1", "a:2", "b:1", "b:2"]]);
  });

  it("running again makes no model request and changes no row counts", async () => {
    const { db, input } = setup();
    const { ask, asked } = model(db);
    const first = await ingestCourse(db, input, ask);
    const calls = asked.length;
    const before = counts(db);
    const second = await ingestCourse(db, input, ask);
    expect(asked.length).toBe(calls);
    expect(counts(db)).toEqual(before);
    expect(first.dollars).toBeGreaterThan(0);
    expect(second.dollars).toBe(0);
    expect(second.requests).toBe(0);
    expect(second.papers).toEqual(first.papers);
    expect(second.stopped).toBeNull();
  });

  it("the same PDF listed twice is stored once", async () => {
    const { db, a, input } = setup();
    const { ask, asked } = model(db);
    const report = await ingestCourse(db, { ...input, blanks: [a, a] }, ask);
    expect(report.papers.map((p) => p.stem)).toEqual(["a"]);
    expect(papersOf(db, report.courseId)).toHaveLength(1);
    expect(count(asked, "extract")).toBe(1);
  });

  it("a file that is not a PDF fails alone and names itself", async () => {
    const { db, a, dir, input } = setup();
    const notPdf = join(dir, "notes.pdf");
    writeFileSync(notPdf, "these are my notes, not a PDF");
    const { ask } = model(db);
    const report = await ingestCourse(db, { ...input, blanks: [a, notPdf] }, ask);
    expect(report.papers.map((p) => p.error === null)).toEqual([true, false]);
    expect(report.papers[1]!.error).toMatch(/notes\.pdf/);
    expect(papersOf(db, report.courseId)[1]!.error).toMatch(/notes\.pdf/);
    expect(report.stopped).toBeNull();
    expect(mapOf(db, report.courseId).topics.length).toBeGreaterThan(0);
    expect(mapOf(db, report.courseId).topics[0]!.types[0]!.questionKeys).toEqual(["a:1", "a:2"]);
  });

  it("a run stopped at the ceiling continues after the ceiling is raised", async () => {
    const { db, input } = setup();
    // A $1.61 ceiling leaves $0.61 to spend: one extract ($0.60 set aside, $0.60 spent), and after it not even a describe.
    setSetting(db, "spend_ceiling", "1.61");
    const m = model(db, { dollars: { extract: 0.6 } });
    const first = await ingestCourse(db, input, m.ask);
    expect(first.stopped).toBe("over ceiling");
    expect(count(m.asked, "extract")).toBe(1);
    expect(m.asked).toEqual(["extract"]);
    expect(first.papers.filter((p) => p.questions === 2)).toHaveLength(1);
    expect(first.papers.every((p) => p.error === null)).toBe(true);
    expect(mapOf(db, first.courseId).topics).toEqual([]);

    setSetting(db, "spend_ceiling", "20");
    const second = await ingestCourse(db, input, m.ask);
    expect(second.stopped).toBeNull();
    expect(count(m.asked, "extract")).toBe(2);
    expect(second.papers.map((p) => p.questions)).toEqual([2, 2]);
    expect(second.figuresByVerdict).toEqual({ ok: 4 });
    expect(mapOf(db, second.courseId).topics[0]!.types[0]!.questionKeys).toHaveLength(4);
  });

  it("once over the ceiling no new request starts, even one that would fit, and the request in flight is stored", async () => {
    const { db, input } = setup();
    // $0.65 to spend: one extract can be set aside ($0.60) but not two. The first costs only $0.01, so a check would fit after it.
    setSetting(db, "spend_ceiling", "1.65");
    const m = model(db, { dollars: { extract: 0.01 }, delayMs: { extract: 300 } });
    const report = await ingestCourse(db, input, m.ask);
    expect(report.stopped).toBe("over ceiling");
    expect(m.asked).toEqual(["extract"]);
    expect(report.papers.map((p) => p.questions).sort()).toEqual([0, 2]);
    expect(report.requests).toBe(1);
  });

  it("an interrupted run leaves no half-written paper", async () => {
    const clean = setup();
    await ingestCourse(clean.db, clean.input, model(clean.db).ask);
    const expected = counts(clean.db, TABLES.filter((t) => t !== "spend"));

    const { db, input } = setup();
    const m = model(db);
    const failing: Ask = async (request) => {
      const paperB = request.content.some((c) => c.type === "image" && c.path.endsWith("b-01-boxes.png"));
      if (request.step === "extract" && paperB) throw new Error("connection reset");
      return m.ask(request);
    };
    await expect(ingestCourse(db, input, failing)).rejects.toThrow("connection reset");
    const [pa, pb] = papersOf(db, 1);
    expect(questionsOf(db, pb!.id)).toEqual([]);
    expect([0, 2]).toContain(questionsOf(db, pa!.id).length);

    const report = await ingestCourse(db, input, m.ask);
    expect(report.papers.every((p) => p.error === null)).toBe(true);
    expect(counts(db, TABLES.filter((t) => t !== "spend"))).toEqual(expected);
    expect(count(m.asked, "extract")).toBe(2);
  });

  it("a solve reply that leaves out a part is asked once more, and the second answer is stored", async () => {
    const { db, a, input } = setup();
    let solves = 0;
    const m = model(db, { reply: (step) => (step === "solve" && ++solves === 1 ? { parts: [] } : undefined) });
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    expect(count(m.asked, "solve")).toBe(2);
    expect(report.papers[0]!.unsolved).toBe(0);
    const [paper] = papersOf(db, report.courseId);
    expect(questionsOf(db, paper!.id)[0]!.parts[0]).toMatchObject({ unofficialAnswer: "$2$", mistakes: [{ choice: "$1$", mistake: "off by one" }] });
  });

  it("a part still unanswered after the second ask is counted and logged, and the step is done", async () => {
    const { db, a, input } = setup();
    const m = model(db, { reply: (step) => (step === "solve" ? { parts: [] } : undefined) });
    const lines: string[] = [];
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask, (l) => lines.push(l));
    expect(count(m.asked, "solve")).toBe(2);
    expect(report.papers[0]!.unsolved).toBe(1);
    expect(report.papers[0]!.error).toBeNull();
    const logged = lines.filter((l) => l.includes("missing"));
    expect(logged).toEqual(["[a] question 1 solve: missing 1"]);
    const [paper] = papersOf(db, report.courseId);
    expect(questionsOf(db, paper!.id)[0]!.parts[0]!.unofficialAnswer).toBeNull();

    const calls = m.asked.length;
    const again = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    expect(m.asked.length).toBe(calls);
    expect(again.papers[0]!.unsolved).toBe(0);
  });

  it("parts left unanswered in questions solved at the same time are all counted", async () => {
    const { db, a, input } = setup();
    const twoChoice = { ...EXTRACT, questions: [EXTRACT.questions[0]!, { ...EXTRACT.questions[0]!, id: "2", figures: [] }] };
    const m = model(db, { reply: (step) => (step === "extract" ? twoChoice : step === "solve" ? { parts: [] } : undefined), delayMs: { solve: 50 } });
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    expect(m.mostAtOnce.solve).toBe(2);
    expect(report.papers[0]!.unsolved).toBe(2);
  });

  it("a solve reply label that matches no part is logged with the paper and question", async () => {
    const { db, a, input } = setup();
    const solved = { parts: [{ label: "1", choice: 2, mistakes: [] }, { label: "7", choice: 1, mistakes: [] }] };
    const m = model(db, { reply: (step) => (step === "solve" ? solved : undefined) });
    const lines: string[] = [];
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask, (l) => lines.push(l));
    expect(count(m.asked, "solve")).toBe(1);
    expect(report.papers[0]!.unsolved).toBe(0);
    expect(lines.filter((l) => l.includes("unmatched"))).toEqual(["[a] question 1 solve: unmatched 7"]);
  });

  it("logs region ids the extraction ignored on kept figures", async () => {
    const { db, a, input } = setup();
    const extract = { ...EXTRACT, questions: [{ ...EXTRACT.questions[0]!, figures: [{ ...EXTRACT.questions[0]!.figures[0]!, region_ids: [0, 6] }] }] };
    const m = model(db, { reply: (step) => (step === "extract" ? extract : undefined) });
    const lines: string[] = [];
    await ingestCourse(db, { ...input, blanks: [a] }, m.ask, (l) => lines.push(l));
    expect(lines.filter((l) => l.includes("region"))).toEqual(["[a] extract: 1 unknown region id ignored"]);
  });

  it("a figure judged not a figure has a row and no image, and is left out of the export", async () => {
    const { db, a, input } = setup();
    const notFigure = { verdict: "not_a_figure", edges: { top: "keep", bottom: "keep", left: "keep", right: "keep" }, reason: "a table" };
    const { ask, asked } = model(db, { reply: (step, text) => (step === "check" && text.includes("Give a value") ? notFigure : undefined) });
    const report = await ingestCourse(db, { ...input, blanks: [a] }, ask);
    expect(report.figuresByVerdict).toEqual({ ok: 1, not_a_figure: 1 });
    expect(report.papers[0]!.figures).toBe(1);
    expect(count(asked, "describe")).toBe(1);

    const figure = questionsOf(db, papersOf(db, report.courseId)[0]!.id)[1]!.parts[0]!.figures[0]!;
    expect(figure).toMatchObject({ verdict: "not_a_figure", reason: "a table", imagePath: null, description: null });
    expect(existsSync(join(input.dataDir, "courses", String(report.courseId), "figures", `${figure.id}.png`))).toBe(false);

    const [paper] = exportSpikeShape(db, report.courseId);
    const q2 = paper!.questions[1] as { parts: Array<{ figures: unknown[] }> };
    expect(q2.parts[0]!.figures).toEqual([]);
    expect((paper!.questions[0] as { figures: unknown[] }).figures).toHaveLength(1);
  });

  it("a paired solution gives official answers and is never extracted", async () => {
    const { db, a, dir, input } = setup();
    const solution = join(dir, "a-solved.pdf");
    writeFileSync(solution, makePdf([`${PAGE_A} 72 300 60 12 re f`]));
    const { ask, asked } = model(db);
    const report = await ingestCourse(db, { ...input, solutions: [{ blank: a, solution }] }, ask);
    expect(count(asked, "extract")).toBe(2);
    expect(count(asked, "pair")).toBe(1);
    expect(report.papers.map((p) => [p.stem, p.error, p.unpaired])).toEqual([["a", null, 1], ["b", null, 0], ["a-solved", null, 0]]);

    const papers = papersOf(db, report.courseId);
    const sol = papers.find((p) => p.kind === "solution")!;
    expect(sol.blankId).toBe(papers.find((p) => p.stem === "a")!.id);
    expect(questionsOf(db, sol.id)).toEqual([]);
    const [q1, q2] = questionsOf(db, sol.blankId!);
    expect(q1!.parts[0]).toMatchObject({ officialAnswer: "$2$", officialSteps: ["count"], answerLegible: true });
    expect(q2!.parts[0]!.officialAnswer).toBeNull();
    expect(questionsOf(db, papers.find((p) => p.stem === "b")!.id)[0]!.parts[0]!.officialAnswer).toBeNull();

    const again = await ingestCourse(db, { ...input, solutions: [{ blank: a, solution }] }, ask);
    expect(again.requests).toBe(0);
    // No pairing ran this time, so nothing is counted as unpaired.
    expect(again.papers).toEqual(report.papers.map((p) => ({ ...p, unpaired: 0 })));
  });

  it("pairing matches loosely written ids and labels, and logs the entries that match no part", async () => {
    const { db, a, dir, input } = setup();
    const solution = join(dir, "a-solved.pdf");
    writeFileSync(solution, makePdf([`${PAGE_A} 72 300 60 12 re f`]));
    const answers = { answers: [
      { id: "Q1", label: "Part 1.", answer: "$2$", steps: [], legible: true },
      { id: "9", label: "z", answer: "$5$", steps: [], legible: true },
    ] };
    const { ask } = model(db, { reply: (step) => (step === "pair" ? answers : undefined) });
    const lines: string[] = [];
    const report = await ingestCourse(db, { ...input, blanks: [a], solutions: [{ blank: a, solution }] }, ask, (l) => lines.push(l));
    expect(report.papers.map((p) => [p.stem, p.unpaired])).toEqual([["a", 1], ["a-solved", 0]]);
    const [paper] = papersOf(db, report.courseId);
    expect(questionsOf(db, paper!.id)[0]!.parts[0]!.officialAnswer).toBe("$2$");
    const logged = lines.filter((l) => l.includes("no part"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("[a]");
    expect(logged[0]).toContain("9/z");
  });

  it("the solution of a blank paper that failed says it was not paired", async () => {
    const { db, a, dir, input } = setup();
    const solution = join(dir, "a-solved.pdf");
    writeFileSync(solution, makePdf([`${PAGE_A} 72 300 60 12 re f`]));
    const m = model(db, { stopReason: { extract: "max_tokens" } });
    const report = await ingestCourse(db, { ...input, blanks: [a], solutions: [{ blank: a, solution }] }, m.ask);
    expect(report.papers.map((p) => [p.stem, p.error])).toEqual([
      ["a", "extract: stopped with max_tokens"],
      ["a-solved", "not paired: the blank paper failed"],
    ]);
    expect(count(m.asked, "pair")).toBe(0);
  });

  it("a pair whose blank is not listed is reported and the run continues", async () => {
    const { db, a, b, dir, input } = setup();
    const solution = join(dir, "b-solved.pdf");
    writeFileSync(solution, makePdf([`${PAGE_B} 72 300 60 12 re f`]));
    const { ask, asked } = model(db);
    const report = await ingestCourse(db, { ...input, blanks: [a], solutions: [{ blank: b, solution }] }, ask);
    expect(report.papers.map((p) => p.stem)).toEqual(["a", "b-solved"]);
    expect(report.papers[0]!.error).toBeNull();
    expect(report.papers[1]!.error).toMatch(/b\.pdf/);
    expect(count(asked, "pair")).toBe(0);
    expect(count(asked, "map")).toBe(1);
  });

  it("a second blank paper with the same name gets an error and is not extracted", async () => {
    const { db, a, dir, input } = setup();
    const other = join(dir, "other");
    const sameName = join(other, "a.pdf");
    mkdirSync(other);
    writeFileSync(sameName, makePdf([PAGE_B]));
    const { ask, asked } = model(db);
    const report = await ingestCourse(db, { ...input, blanks: [a, sameName] }, ask);
    expect(report.papers.map((p) => p.stem)).toEqual(["a", "a"]);
    expect(report.papers[0]!.error).toBeNull();
    expect(report.papers[1]!.error).toMatch(/already exists/);
    expect(papersOf(db, report.courseId)[1]!.error).toMatch(/already exists/);
    expect(count(asked, "extract")).toBe(1);
  });

  it("re-extracting a paper redoes its pairing, and the official answers are there afterwards", async () => {
    const { db, a, dir, input } = setup();
    const solution = join(dir, "a-solved.pdf");
    writeFileSync(solution, makePdf([`${PAGE_A} 72 300 60 12 re f`]));
    const run = { ...input, solutions: [{ blank: a, solution }] };
    const m = model(db);
    const first = await ingestCourse(db, run, m.ask);
    const before = tally(m.asked);
    const paperA = papersOf(db, first.courseId).find((p) => p.stem === "a")!;

    makeExtractStale(db, first.courseId, paperA.id);
    const second = await ingestCourse(db, run, m.ask);
    const after = tally(m.asked);
    // Paper a only: new rows reuse the old ids, so every step of its questions and figures runs again.
    expect(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - before[k]!]))).toEqual({
      extract: 1, check: 2, describe: 2, solve: 1, pair: 1, map: 1,
    });
    expect(second.papers.every((p) => p.error === null)).toBe(true);
    expect(questionsOf(db, paperA.id)[0]!.parts[0]).toMatchObject({ officialAnswer: "$2$", officialSteps: ["count"], answerLegible: true });
    expect(questionsOf(db, paperA.id).every((q) => q.typeId !== null)).toBe(true);
  });

  it("re-extracting a paper removes the steps and crops of its old questions and figures", async () => {
    const { db, a, input } = setup();
    let second = false;
    const fewer = { ...EXTRACT, questions: [{ ...EXTRACT.questions[1]!, parts: [{ ...EXTRACT.questions[1]!.parts[0]!, figures: [] }] }] };
    const m = model(db, { reply: (step) => (step === "extract" && second ? fewer : undefined) });
    const first = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    const figuresDir = join(input.dataDir, "courses", String(first.courseId), "figures");
    expect(readdirSync(figuresDir)).toHaveLength(2);
    expect(scopesDone(db).filter((s) => s.startsWith("figure:"))).toHaveLength(2);
    expect(scopesDone(db).filter((s) => s.startsWith("question:"))).toHaveLength(1);

    second = true;
    makeExtractStale(db, first.courseId, papersOf(db, first.courseId)[0]!.id);
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    expect(report.papers[0]).toMatchObject({ questions: 1, figures: 0, error: null });
    expect(scopesDone(db).filter((s) => s.startsWith("figure:") || s.startsWith("question:"))).toEqual([]);
    expect(readdirSync(figuresDir)).toEqual([]);
  });

  it("a reply stopped early on one paper's extract fails that paper alone", async () => {
    const { db, input } = setup();
    const m = model(db);
    const ask: Ask = async (request) => {
      const paperB = request.content.some((c) => c.type === "image" && c.path.endsWith("b-01-boxes.png"));
      if (request.step === "extract" && paperB) throw new StoppedEarly("max_tokens");
      return m.ask(request);
    };
    const report = await ingestCourse(db, input, ask);
    expect(report.stopped).toBeNull();
    expect(report.papers.map((p) => [p.stem, p.questions, p.error])).toEqual([
      ["a", 2, null],
      ["b", 0, "extract: stopped with max_tokens"],
    ]);
    expect(count(m.asked, "check")).toBe(2);
    expect(mapOf(db, report.courseId).topics[0]!.types[0]!.questionKeys).toEqual(["a:1", "a:2"]);
  });

  it("a figure description stopped early fails the paper, labelled describe", async () => {
    const { db, a, input } = setup();
    const m = model(db, { stopReason: { describe: "max_tokens" } });
    const report = await ingestCourse(db, { ...input, blanks: [a] }, m.ask);
    expect(report.papers[0]!.error).toBe("describe: stopped with max_tokens");
    expect(report.figuresByVerdict).toEqual({ ok: 2 });
  });

  it("a map reply stopped early is reported, keeps the stored map, and the map is retried next run", async () => {
    const { db, a, input } = setup();
    await ingestCourse(db, { ...input, blanks: [a] }, model(db).ask);
    const stopping = model(db, { stopReason: { map: "max_tokens" } });
    const report = await ingestCourse(db, input, stopping.ask);
    expect(report.mapError).toBe("map: stopped with max_tokens");
    expect(report.stopped).toBeNull();
    expect(report.papers.map((p) => [p.questions, p.error])).toEqual([[2, null], [2, null]]);
    expect(mapOf(db, report.courseId).topics[0]!.types[0]!.questionKeys).toEqual(["a:1", "a:2"]);

    const working = model(db);
    const again = await ingestCourse(db, input, working.ask);
    expect(again.mapError).toBeNull();
    expect(working.asked).toEqual(["map"]);
    expect(mapOf(db, again.courseId).topics[0]!.types[0]!.questionKeys).toEqual(["a:1", "a:2", "b:1", "b:2"]);
  });

  it("a course with drill progress keeps its map, questions and levels when papers change, and says so", async () => {
    const { db, a, input } = setup();
    const first = await ingestCourse(db, { ...input, blanks: [a] }, model(db).ask);
    const topic = mapOf(db, first.courseId).topics[0]!;
    addQuestion(db, {
      courseId: first.courseId, topicId: topic.id, typeId: topic.types[0]!.id, figureId: null, difficulty: "exam",
      block: { setup: "s", parts: [] }, secondsToProduce: 1, createdAt: new Date(),
    });
    setLevel(db, first.courseId, topic.id, 3, []);
    const later = model(db);
    const report = await ingestCourse(db, input, later.ask);
    expect(later.asked).not.toContain("map");
    expect(report.mapError).toBe("map: this course has drill progress; building a new topic map would delete it");
    expect(report.stopped).toBeNull();
    expect(mapOf(db, first.courseId).topics[0]!.types[0]!.questionKeys).toEqual(["a:1", "a:2"]);
    expect(db.prepare("SELECT count(*) AS n FROM question").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT count(*) AS n FROM topic_level").get()).toEqual({ n: 1 });
  });

  it("at most 4 papers and 6 figures are worked on at once", async () => {
    const dir = tmpDir();
    const blanks = [0, 1, 2, 3, 4, 5].map((i) => {
      const file = join(dir, `p${i}.pdf`);
      writeFileSync(file, makePdf([`0 0 0 RG 1 w ${72 + 20 * i} 512 100 80 re S 0 g 72 480 60 12 re f`]));
      return file;
    });
    const db = openDb(join(dir, "data", "test.sqlite"));
    const m = model(db, { delayMs: { extract: 150, check: 60 } });
    const report = await ingestCourse(db, { courseName: "C", blanks, solutions: [], dataDir: join(dir, "data") }, m.ask);
    expect(report.papers.every((p) => p.error === null)).toBe(true);
    expect(count(m.asked, "extract")).toBe(6);
    expect(count(m.asked, "check")).toBe(12);
    expect(m.mostAtOnce.extract).toBeLessThanOrEqual(4);
    expect(m.mostAtOnce.check).toBeLessThanOrEqual(6);
    expect(m.mostAtOnce.extract).toBeGreaterThan(1);
    expect(m.mostAtOnce.check).toBeGreaterThan(1);
  }, 30_000);
});
