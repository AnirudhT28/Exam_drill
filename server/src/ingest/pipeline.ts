import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { Db } from "../db/open.js";
import {
  addPaper, clearStep, clearSteps, courseByName, createCourse, lastSpendId, markStep, papersOf, questionsOf, replaceMap, DrillProgressExists, hasDrillProgress,
  replaceQuestions, setPages, setPaperError, setPaperFacts, setPartAnswers, spendSince, stepDone, updateFigure,
  type PaperRow,
} from "../db/records.js";
import { OverCeiling, StoppedEarly, type Ask } from "../llm/ask.js";
import { cropFigure, UnreadablePdf } from "../pdf/render.js";
import type { StoredFigure, StoredQuestion } from "../types.js";
import { CHECK_VERSION, checkFigure, figureContext } from "./check.js";
import { DESCRIBE_VERSION, describeFigure } from "./describe.js";
import { EXTRACT_VERSION, extractPaper } from "./extract.js";
import { buildMap } from "./map.js";
import { extractAnswers, PAIR_VERSION } from "./pair.js";
import { SOLVE_VERSION, solveQuestion } from "./solve.js";

export type IngestInput = { courseName: string; blanks: string[]; solutions: Array<{ blank: string; solution: string }>; dataDir: string };
/**
 * unsolved: choice parts of questions solved this run that still have no answer. unpaired: parts of a blank paper
 * paired this run that got no official answer. Both are 0 when that step did not run this run.
 */
export type PaperReport = {
  stem: string;
  questions: number;
  figures: number;
  dropped: number;
  unsolved: number;
  unpaired: number;
  error: string | null;
};
export type IngestReport = {
  courseId: number;
  papers: PaperReport[];
  figuresByVerdict: Record<string, number>;
  mapMoved: number;
  mapError: string | null;
  requests: number;
  dollars: number;
  seconds: number;
  stopped: "over ceiling" | null;
};

const PAPERS_AT_ONCE = 4;
const FIGURES_AT_ONCE = 6;

/** Thrown in place of a model request once the run is stopping. */
class Halted extends Error {}

/** A failure that fails one paper (an unreadable PDF, or a reply stopped early), labelled with the step it happened in. */
class PaperFailure extends Error {
  constructor(readonly step: string, cause: Error) {
    super(cause.message);
  }
}

/** Runs at most `n` tasks at once; a finished task hands its slot to the next one waiting. */
export function limiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (active < n) active++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

const failsPaper = (error: unknown) => error instanceof PaperFailure;
const stopsRun = (error: unknown) => error instanceof OverCeiling || error instanceof Halted;

/** Waits for every task, then throws the worst failure: an unexpected error, then a paper failure, then a stop. */
async function settleAll(tasks: Array<Promise<unknown>>): Promise<void> {
  const failures = (await Promise.allSettled(tasks)).flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
  const worst = failures.find((e) => !failsPaper(e) && !stopsRun(e)) ?? failures.find(failsPaper) ?? failures[0];
  if (failures.length > 0) throw worst;
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const stemOf = (path: string) => basename(path, extname(path));
const figuresIn = (q: StoredQuestion): StoredFigure[] => [...q.figures, ...q.parts.flatMap((p) => p.figures)];

class Run {
  stopped: "over ceiling" | null = null;
  fatal: { error: unknown } | null = null;
  readonly figureSlot = limiter(FIGURES_AT_ONCE);
  readonly ask: Ask;

  constructor(
    readonly db: Db,
    readonly courseId: number,
    readonly dir: string,
    ask: Ask,
    readonly log: (line: string) => void,
  ) {
    // Every request goes through here: once the run is stopping, no new request starts.
    this.ask = async (request) => {
      if (this.halting) throw new Halted("the run is stopping");
      try {
        return await ask(request);
      } catch (error) {
        if (error instanceof OverCeiling) this.stop(error);
        else if (!(error instanceof StoppedEarly)) this.fail(error);
        throw error;
      }
    };
  }

  get halting(): boolean {
    return this.stopped !== null || this.fatal !== null;
  }

  stop(error: OverCeiling): void {
    if (this.stopped === null) this.log(`stopping: ${error.message}`);
    this.stopped = "over ceiling";
  }

  fail(error: unknown): void {
    this.fatal ??= { error };
  }

  /** Runs `work`; an unexpected error halts the run at once, before the error reaches the paper. */
  async watch<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!stopsRun(error) && !failsPaper(error)) this.fail(error);
      throw error;
    }
  }

  /** Runs one step; an unreadable PDF or a reply stopped early becomes a paper failure labelled with the step. */
  step<T>(name: string, work: () => Promise<T>): Promise<T> {
    return this.watch(async () => {
      try {
        return await work();
      } catch (error) {
        if (error instanceof UnreadablePdf || error instanceof StoppedEarly) throw new PaperFailure(name, error);
        throw error;
      }
    });
  }

  done(scope: string, step: string, signature: string): boolean {
    return stepDone(this.db, this.courseId, scope, step, signature);
  }

  /** Runs `write` and records the step in one transaction, so a step is marked done only with its rows stored. */
  commit(scope: string, step: string, signature: string, write: () => void): void {
    this.db.transaction(() => {
      write();
      markStep(this.db, this.courseId, scope, step, signature);
    })();
  }
}

type Stored = { paper: PaperRow } | { error: string };

/** Copy the file into the course and add its paper row; the same file again returns the row already there. */
function storePaper(run: Run, file: string, hash: string, kind: "blank" | "solution", blankId: number | null): Stored {
  const existing = papersOf(run.db, run.courseId).find((p) => p.sha256 === hash);
  if (existing && (existing.kind !== kind || existing.blankId !== blankId)) {
    return { error: `${basename(file)} is already stored in this course as another paper (${existing.stem})` };
  }
  if (existing && run.done(`paper:${existing.id}`, "store", hash) && existsSync(existing.pdfPath)) return { paper: existing };
  const pdfPath = existing?.pdfPath ?? join(run.dir, "papers", hash, basename(file));
  mkdirSync(dirname(pdfPath), { recursive: true });
  copyFileSync(file, pdfPath);
  const paper = addPaper(run.db, { courseId: run.courseId, stem: stemOf(file), kind, blankId, sha256: hash, pdfPath });
  markStep(run.db, run.courseId, `paper:${paper.id}`, "store", hash);
  run.log(`[${paper.stem}] stored`);
  return { paper };
}

async function extractStep(run: Run, paper: PaperRow): Promise<number> {
  const scope = `paper:${paper.id}`;
  const signature = JSON.stringify([paper.sha256, EXTRACT_VERSION]);
  if (run.done(scope, "extract", signature)) {
    run.log(`[${paper.stem}] extract: already done`);
    return 0;
  }
  run.log(`[${paper.stem}] extract`);
  const result = await run.step("extract", () =>
    extractPaper({ pdfPath: paper.pdfPath, workDir: join(run.dir, "pages", String(paper.id)), courseId: run.courseId, ask: run.ask }));
  if (result.ignoredRegions > 0) {
    run.log(`[${paper.stem}] extract: ${result.ignoredRegions} unknown region id${result.ignoredRegions === 1 ? "" : "s"} ignored`);
  }
  const old = questionsOf(run.db, paper.id);
  const oldFigures = old.flatMap(figuresIn);
  run.commit(scope, "extract", signature, () => {
    setPages(run.db, paper.id, result.pages);
    replaceQuestions(run.db, paper.id, result.questions);
    setPaperFacts(run.db, paper.id, result.facts);
    // The old questions, parts and figures are gone, and with them their place in the map and their official
    // answers. New rows may reuse the old ids, so these steps must run again even when their signatures match.
    clearSteps(run.db, run.courseId, [
      ...old.map((q) => `question:${q.id}`),
      ...oldFigures.map((f) => `figure:${f.id}`),
      "course",
    ]);
    clearStep(run.db, run.courseId, scope, "pair");
  });
  for (const f of oldFigures) rmSync(cropPathOf(run, f.id), { force: true });
  return result.dropped;
}

const cropPathOf = (run: Run, figureId: number) => join(run.dir, "figures", `${figureId}.png`);

async function figureSteps(run: Run, paper: PaperRow, question: StoredQuestion, figure: StoredFigure): Promise<void> {
  const scope = `figure:${figure.id}`;
  const context = figureContext(question);
  let { box, imagePath } = figure;

  const checkSignature = JSON.stringify([figure.startBox, CHECK_VERSION]);
  if (!run.done(scope, "check", checkSignature)) {
    run.log(`[${paper.stem}] figure ${figure.id} check`);
    const cropPath = cropPathOf(run, figure.id);
    const result = await run.step("check", async () => {
      const checked = await checkFigure({
        pdfPath: paper.pdfPath, page: figure.page, box: figure.startBox, slots: figure.slots, context,
        workDir: join(run.dir, "work", String(paper.id)), key: `figure-${figure.id}`, courseId: run.courseId, ask: run.ask,
      });
      if (checked.verdict !== "not_a_figure" && checked.box !== null) {
        mkdirSync(dirname(cropPath), { recursive: true });
        await cropFigure(paper.pdfPath, figure.page, checked.box, cropPath);
      }
      return checked;
    });
    if (result.verdict === "not_a_figure" || result.box === null) {
      rmSync(cropPath, { force: true });
      imagePath = null;
    } else {
      box = result.box;
      imagePath = cropPath;
    }
    const cleared = imagePath === null ? { printed: null, description: null, marked: false } : {};
    run.commit(scope, "check", checkSignature, () =>
      updateFigure(run.db, figure.id, { box, verdict: result.verdict, reason: result.reason, imagePath, ...cleared }));
  }

  if (imagePath === null) return;
  const describeSignature = JSON.stringify([box, DESCRIBE_VERSION]);
  if (run.done(scope, "describe", describeSignature)) return;
  run.log(`[${paper.stem}] figure ${figure.id} describe`);
  const path = imagePath;
  const described = await run.step("describe", () => describeFigure({ imagePath: path, context, courseId: run.courseId, ask: run.ask }));
  run.commit(scope, "describe", describeSignature, () =>
    updateFigure(run.db, figure.id, { printed: described.printed, description: described.description, marked: described.handwriting }));
}

/**
 * Solve one question, asking once more when the reply leaves a part without a usable answer. Returns how many parts
 * still have none; the step is marked done either way.
 */
async function solveStep(run: Run, paper: PaperRow, question: StoredQuestion): Promise<number> {
  const scope = `question:${question.id}`;
  const signature = JSON.stringify([question.parts.map((p) => [p.label, p.choices]), SOLVE_VERSION]);
  if (run.done(scope, "solve", signature)) return 0;
  run.log(`[${paper.stem}] question ${question.ref} solve`);
  const figurePaths = figuresIn(question).flatMap((f) => (f.imagePath === null ? [] : [f.imagePath]));
  const solve = () => run.step("solve", () => solveQuestion({ question, figurePaths, courseId: run.courseId, ask: run.ask }));
  const first = await solve();
  const parts = new Map(first.parts.map((p) => [p.label, p]));
  let { missing } = first;
  const unmatched = new Set(first.unmatched);
  if (missing.length > 0) {
    // Keep every answer the first reply gave; take from the second only what the first lacked.
    const second = await solve();
    for (const p of second.parts) {
      if (missing.includes(p.label) && (p.answer !== null || !parts.has(p.label))) parts.set(p.label, p);
    }
    missing = missing.filter((label) => second.missing.includes(label));
    for (const label of second.unmatched) unmatched.add(label);
  }
  run.commit(scope, "solve", signature, () => {
    for (const s of parts.values()) {
      const part = question.parts.find((p) => p.label === s.label);
      if (part) setPartAnswers(run.db, part.id, { unofficialAnswer: s.answer, mistakes: s.mistakes });
    }
  });
  const problems = [
    ...(missing.length > 0 ? [`missing ${missing.join(", ")}`] : []),
    ...(unmatched.size > 0 ? [`unmatched ${[...unmatched].join(", ")}`] : []),
  ];
  if (problems.length > 0) run.log(`[${paper.stem}] question ${question.ref} solve: ${problems.join("; ")}`);
  return missing.length;
}

const allChoice = (q: StoredQuestion) => q.parts.length > 0 && q.parts.every((p) => p.kind === "choice");

/**
 * Extract, check and describe figures, and solve. Returns the figures dropped by this run's extraction and the
 * parts this run's solving left without an answer.
 */
async function processBlank(run: Run, paper: PaperRow): Promise<{ dropped: number; unsolved: number }> {
  let dropped = 0;
  let unsolved = 0;
  try {
    dropped = await extractStep(run, paper);
    const questions = questionsOf(run.db, paper.id);
    await settleAll(questions.flatMap((q) => figuresIn(q).map((f) => run.figureSlot(() => run.watch(() => figureSteps(run, paper, q, f))))));
    const checked = questionsOf(run.db, paper.id).filter(allChoice);
    await settleAll(checked.map((q) => run.figureSlot(() => run.watch(async () => {
      const left = await solveStep(run, paper, q);
      unsolved += left;
    }))));
    setPaperError(run.db, paper.id, null);
  } catch (error) {
    settle(run, paper, error);
  }
  return { dropped, unsolved };
}

/**
 * Read the solution copy's answers onto the blank paper's parts; a failure is recorded on the solution paper.
 * Returns how many parts this run's pairing left without an official answer.
 */
async function pairStep(run: Run, blank: PaperRow, solution: PaperRow): Promise<number> {
  const questions = questionsOf(run.db, blank.id);
  const signature = JSON.stringify([questions.flatMap((q) => q.parts.map((p) => p.id)), solution.sha256, PAIR_VERSION]);
  let unpaired = 0;
  try {
    if (questions.length > 0 && !run.done(`paper:${blank.id}`, "pair", signature)) {
      run.log(`[${blank.stem}] pair with ${solution.stem}`);
      const { answers, unmatched, unknown } = await run.step("pair", () => extractAnswers({
        solutionPdf: solution.pdfPath, questions, workDir: join(run.dir, "work", String(solution.id)), courseId: run.courseId, ask: run.ask,
      }));
      run.commit(`paper:${blank.id}`, "pair", signature, () => {
        for (const a of answers) setPartAnswers(run.db, a.partId, { officialAnswer: a.answer, officialSteps: a.steps, answerLegible: a.legible });
        for (const id of unmatched) setPartAnswers(run.db, id, { officialAnswer: null, officialSteps: null, answerLegible: null });
      });
      unpaired = unmatched.length;
      if (unknown.length > 0) {
        run.log(`[${blank.stem}] pair with ${solution.stem}: answers for no part: ${unknown.map((u) => `${u.id}/${u.label}`).join(", ")}`);
      }
    }
    setPaperError(run.db, solution.id, null);
  } catch (error) {
    settle(run, solution, error);
  }
  return unpaired;
}

/** A paper failure goes on the paper; a stop leaves it as it is; anything else fails the run. */
function settle(run: Run, paper: PaperRow, error: unknown): void {
  if (error instanceof PaperFailure) {
    setPaperError(run.db, paper.id, `${error.step}: ${error.message}`);
    run.log(`[${paper.stem}] error at ${error.step}: ${error.message}`);
  } else if (!stopsRun(error)) {
    run.fail(error);
  }
}

/**
 * Group every question of the course's blank papers without an error. Returns how many keys the repair moved, or
 * the error when the reply stopped early; the stored map is then left as it was and the step stays undone.
 */
async function mapStep(run: Run): Promise<{ moved: number; error: string | null }> {
  const papers = papersOf(run.db, run.courseId).filter((p) => p.kind === "blank" && p.error === null && !p.excluded);
  const questions = papers.flatMap((p) => questionsOf(run.db, p.id).map((question) => ({ key: `${p.stem}:${question.ref}`, question })));
  const signature = JSON.stringify(questions.map((q) => q.key).sort());
  if (run.done("course", "map", signature)) {
    run.log("map: already done");
    return { moved: 0, error: null };
  }
  run.log(`map: ${questions.length} questions`);
  try {
    if (questions.length === 0) {
      run.commit("course", "map", signature, () => replaceMap(run.db, run.courseId, { topics: [] }));
      return { moved: 0, error: null };
    }
    // The write below would refuse, so do not pay for a map that would be thrown away.
    if (hasDrillProgress(run.db, run.courseId)) throw new DrillProgressExists();
    const { map, moved } = await buildMap({ questions, courseId: run.courseId, ask: run.ask });
    run.commit("course", "map", signature, () => replaceMap(run.db, run.courseId, map));
    return { moved: moved.length, error: null };
  } catch (error) {
    if (stopsRun(error)) return { moved: 0, error: null };
    if (error instanceof StoppedEarly || error instanceof DrillProgressExists) {
      run.log(`map: error: ${error.message}`);
      return { moved: 0, error: `map: ${error.message}` };
    }
    throw error;
  }
}

type BlankEntry = {
  stem: string;
  paper: PaperRow | null;
  error: string | null;
  dropped: number;
  unsolved: number;
  unpaired: number;
  solution?: PaperRow;
};

const NOT_PAIRED = "not paired: the blank paper failed";

export async function ingestCourse(db: Db, input: IngestInput, ask: Ask, log: (line: string) => void = () => {}): Promise<IngestReport> {
  const started = Date.now();
  const course = courseByName(db, input.courseName) ?? createCourse(db, input.courseName);
  const spendBefore = lastSpendId(db);
  const run = new Run(db, course.id, join(input.dataDir, "courses", String(course.id)), ask, log);

  // Store every blank paper; the same file twice is one paper, and a second paper with a name already used is not processed.
  const blanks: BlankEntry[] = [];
  const byPath = new Map<string, BlankEntry>();
  const byHash = new Map<string, BlankEntry>();
  for (const file of input.blanks) {
    const hash = sha256(file);
    const seen = byHash.get(hash);
    if (seen) {
      byPath.set(resolve(file), seen);
      continue;
    }
    const stored = storePaper(run, file, hash, "blank", null);
    const entry: BlankEntry = "paper" in stored
      ? { stem: stored.paper.stem, paper: stored.paper, error: null, dropped: 0, unsolved: 0, unpaired: 0 }
      : { stem: stemOf(file), paper: null, error: stored.error, dropped: 0, unsolved: 0, unpaired: 0 };
    const paper = entry.paper;
    if (paper && papersOf(db, course.id).some((p) => p.kind === "blank" && p.stem === paper.stem && p.id < paper.id)) {
      entry.error = `a paper named "${paper.stem}" already exists in this course`;
      entry.paper = null;
      setPaperError(db, paper.id, entry.error);
      log(`[${paper.stem}] error: ${entry.error}`);
    }
    blanks.push(entry);
    byHash.set(hash, entry);
    byPath.set(resolve(file), entry);
  }

  // Store each solution copy against its blank; a pair that cannot be made is reported on its own.
  const solutions: Array<{ stem: string; paper: PaperRow | null; error: string | null }> = [];
  for (const pair of input.solutions) {
    const blank = byPath.get(resolve(pair.blank));
    let error: string | null = null;
    if (!blank) error = `${basename(pair.blank)} is not among the blank papers`;
    else if (!blank.paper) error = `${basename(pair.blank)} was not stored: ${blank.error}`;
    else if (blank.solution) error = `${basename(pair.blank)} is already paired with ${blank.solution.stem}`;
    const stored = error === null ? storePaper(run, pair.solution, sha256(pair.solution), "solution", blank!.paper!.id) : { error };
    if ("paper" in stored) {
      blank!.solution = stored.paper;
      solutions.push({ stem: stored.paper.stem, paper: stored.paper, error: null });
    } else {
      log(`[${stemOf(pair.solution)}] error: ${stored.error}`);
      solutions.push({ stem: stemOf(pair.solution), paper: null, error: stored.error });
    }
  }

  const paperSlot = limiter(PAPERS_AT_ONCE);
  await settleAll(blanks.map((entry) => paperSlot(async () => {
    const { paper } = entry;
    if (!paper || run.halting) return;
    ({ dropped: entry.dropped, unsolved: entry.unsolved } = await processBlank(run, paper));
    const after = papersOf(db, course.id).find((p) => p.id === paper.id)!;
    if (!entry.solution) return;
    if (after.error !== null) {
      setPaperError(db, entry.solution.id, NOT_PAIRED);
      log(`[${entry.solution.stem}] error: ${NOT_PAIRED}`);
    } else if (!run.halting) {
      entry.unpaired = await pairStep(run, paper, entry.solution);
    }
  })));

  const map = run.halting ? { moved: 0, error: null } : await mapStep(run);
  if (run.fatal) throw run.fatal.error;

  const rows = new Map(papersOf(db, course.id).map((p) => [p.id, p]));
  const figuresByVerdict: Record<string, number> = {};
  const papers: PaperReport[] = blanks.map((entry) => {
    if (!entry.paper) return { stem: entry.stem, questions: 0, figures: 0, dropped: 0, unsolved: 0, unpaired: 0, error: entry.error };
    const questions = questionsOf(db, entry.paper.id);
    const figures = questions.flatMap(figuresIn);
    for (const f of figures) figuresByVerdict[f.verdict ?? "unchecked"] = (figuresByVerdict[f.verdict ?? "unchecked"] ?? 0) + 1;
    return {
      stem: entry.stem,
      questions: questions.length,
      figures: figures.filter((f) => f.verdict !== "not_a_figure").length,
      dropped: entry.dropped,
      unsolved: entry.unsolved,
      unpaired: entry.unpaired,
      error: rows.get(entry.paper.id)!.error,
    };
  });
  for (const s of solutions) {
    papers.push({
      stem: s.stem, questions: 0, figures: 0, dropped: 0, unsolved: 0, unpaired: 0, error: s.paper ? rows.get(s.paper.id)!.error : s.error,
    });
  }

  const spend = spendSince(db, course.id, spendBefore);
  return {
    courseId: course.id,
    papers,
    figuresByVerdict,
    mapMoved: map.moved,
    mapError: map.error,
    requests: spend.requests,
    dollars: spend.dollars,
    seconds: (Date.now() - started) / 1000,
    stopped: run.stopped,
  };
}
