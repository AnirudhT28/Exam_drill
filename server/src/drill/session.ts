import type { Db } from "../db/open.js";
import {
  addQuestion, commitQuestion, committedQuestionsOfTopic, currentQuestion, figureFile, lastFigureOfType, lastTopics, levelsOf, mapOf, markServed,
  questionById, questionCount, readyQuestions, reportQuestion, servedBlocksOfType, setLevel, setQuestionResult, typeForGeneration,
} from "../db/records.js";
import { hasRoomFor, OverCeiling, type Ask } from "../llm/ask.js";
import type { Evidence, GenerationSource, Kind, QuestionRow, StoredFigure, StreakEntry } from "../types.js";
import type { Block, Difficulty, Part } from "./block.js";
import { summaryOf } from "./generate.js";
import { gradeBlock, NOT_GRADED, SELF_MARKED, type Answer } from "./grade.js";
import { applyEvidence, evidenceOf } from "./level.js";
import { produceBlock, type Attempt, type Outcome } from "./produce.js";
import { chooseTopic, chooseType, difficultyFor } from "./schedule.js";

/**
 * What the student sees of a block before committing it: nothing from its key. The figure is its id only: its description
 * can name what each panel shows, which may give the answer away.
 */
export type StudentBlock = {
  questionId: number; topic: string; type: string; difficulty: Difficulty; figure: { id: number } | null; setup: string;
  parts: Array<{ label: string; kind: Kind; prompt: string; choices: string[]; unit: string }>;
};
export type Feedback = {
  questionId: number; evidence: Evidence;
  parts: Array<{
    label: string; right: boolean; reason: string; yourAnswer: string; correctAnswer: string; mistake: string | null; steps: string[]; decidingStep: string;
    /** On a choice part, the 0-based indexes of the correct choice and of the student's (null when none was made); null on other parts. */
    correctChoice: number | null; yourChoice: number | null;
    /** On a self-marked part only: whether the student has marked it after seeing the model answer (allowed once). */
    selfMarked?: boolean;
  }>;
  level: { topic: string; before: number; after: number };
};
export type NextResult =
  | { state: "block"; block: StudentBlock }
  | { state: "preparing"; topic: string; sinceSeconds: number }
  | { state: "failed"; reason: string }
  | { state: "over ceiling" };
type NotCurrent = { error: "not current" };
type NotAllowed = { error: "not allowed" };
export type Session = {
  /** The block to show now, or why there is none. Never waits on a model request and never throws for a model failure. */
  next(courseId: number): NextResult;
  commit(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | NotCurrent>;
  report(courseId: number, questionId: number): { ok: boolean };
  /**
   * The student's own mark for a self-marked part of a committed block, once per part: re-grades the block's evidence and
   * replays the topic's level. A repeated call returns the stored feedback unchanged.
   */
  selfMark(courseId: number, questionId: number, label: string, right: boolean): Feedback | NotAllowed;
  /** After a failure: the next block is prepared on another topic. */
  skipTopic(courseId: number): void;
  /** Resolves when no production is running; for tests. */
  idle(): Promise<void>;
};

/** How many produced, unshown blocks the session keeps ready. */
export const BUFFER = 2;
const START_LEVEL = 2;
const SOMETHING_WRONG = "something went wrong while preparing a question";
const NO_TOPIC = "no topic has a question type that a question can be prepared from";
const NOT_CURRENT: NotCurrent = { error: "not current" };
const NOT_ALLOWED: NotAllowed = { error: "not allowed" };

/** One production's choices, all made when it starts. */
type Plan = {
  topicId: number; topicName: string; source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty; earlier: Block[];
  seed: number;
};

/** What the session remembers of one course for this server run; everything else is in the database. */
type CourseState = {
  running: Promise<void> | null;
  preparing: { topic: string; since: Date } | null;
  /** The reasons the last production ended with no block, until `next` reports them. */
  failure: string | null;
  /** The topic of the last production that ended with no block, for `skipTopic`. */
  failedTopicId: number | null;
  overCeiling: boolean;
  /** Types whose production ended with no block this run; they are not chosen again. */
  failedTypes: Set<number>;
  /** A topic left out of the next choice only. */
  skip: number | null;
  /** Commits being graded, by question id, so a repeated commit waits for the first. */
  commits: Map<number, Promise<Feedback | NotCurrent>>;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.stack ?? error.message : String(error));

const OUTCOME_WORDS: Record<Exclude<Outcome, "disagreed">, string> = {
  served: "the question was accepted",
  unparsable: "the reply was not in the expected form",
  "failed checks": "the question failed a format check",
  repeat: "the question repeated an earlier one",
  "stopped early": "the reply was cut off before it finished",
};

/** "(a)", "(a) and (b)", "(a), (b) and (c)". */
function partList(labels: string[]): string {
  const shown = labels.map((l) => `(${l.replace(/^\((.*)\)$/, "$1")})`);
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/**
 * Why each attempt was discarded, one line per attempt, in category words only: nothing from the discarded block's key or the
 * verifier's reply, except the labels of the parts the checker disagreed on.
 */
function reasonsOf(attempts: Attempt[]): string {
  return attempts.map((a, i) => {
    let words: string;
    if (a.outcome === "disagreed") {
      const known = new Set(a.block?.parts.map((p) => p.label) ?? []);
      const labels = [...new Set(a.reasons.flatMap((r) => /^part (.+?): /.exec(r)?.[1] ?? []))].filter((l) => known.has(l));
      const part = labels.length === 0 ? "" : ` on part${labels.length === 1 ? "" : "s"} ${partList(labels)}`;
      words = `the checker disagreed with the answer${part}`;
    } else {
      words = OUTCOME_WORDS[a.outcome];
    }
    return `attempt ${i + 1}: ${words}`;
  }).join("\n");
}

const SIGNIFICANT = 6;

/** A value with at most 6 significant digits, as TeX "$a \times 10^{n}$" below 1e-4 or from 1e7 up, else a plain decimal; then the unit. */
export function valueText(value: number, unit: string): string {
  const rounded = Number(value.toPrecision(SIGNIFICANT));
  const size = Math.abs(rounded);
  let text: string;
  if (rounded !== 0 && (size < 1e-4 || size >= 1e7)) {
    const [mantissa, exponent] = rounded.toExponential().split("e") as [string, string];
    text = `$${mantissa} \\times 10^{${Number(exponent)}}$`;
  } else {
    text = String(rounded);
  }
  return unit.trim() === "" ? text : `${text} ${unit}`;
}

function studentPart(part: Part): StudentBlock["parts"][number] {
  return {
    label: part.label, kind: part.kind, prompt: part.prompt,
    choices: part.kind === "choice" ? [...part.choices] : [],
    unit: part.kind === "value" ? part.unit : "",
  };
}

function feedbackPart(part: Part, answer: Answer | undefined, graded: { right: boolean; reason: string }): Feedback["parts"][number] {
  const common = {
    label: part.label, right: graded.right, reason: graded.reason, steps: [...part.steps], decidingStep: part.decidingStep,
    correctChoice: null, yourChoice: null,
  };
  switch (part.kind) {
    case "choice": {
      const chosen = typeof answer?.choice === "number" ? answer.choice : -1;
      const valid = Number.isInteger(chosen) && chosen >= 0 && chosen < part.choices.length;
      return {
        ...common, yourAnswer: valid ? part.choices[chosen]! : "", correctAnswer: part.choices[part.correct] ?? "",
        correctChoice: part.correct, yourChoice: valid ? chosen : null,
        mistake: valid && chosen !== part.correct ? part.mistakes[chosen] ?? null : null,
      };
    }
    case "value":
      return { ...common, yourAnswer: answer?.text ?? "", correctAnswer: valueText(part.answer, part.unit), mistake: null };
    case "expression":
      return { ...common, yourAnswer: answer?.text ?? "", correctAnswer: part.answer, mistake: null };
    case "self_marked":
      return { ...common, yourAnswer: answer?.text ?? "", correctAnswer: part.answer, mistake: null, selfMarked: false };
  }
}

const isEvidence = (v: unknown): v is Evidence => v === "correct" || v === "miss" || v === "neutral";

/** Whether a question can be generated for the type: it has references, and a usable figure when its references have figures. */
const canGenerate = (source: GenerationSource | null): source is GenerationSource =>
  source !== null && source.references.length > 0 && (!source.needsFigure || source.figures.length > 0);

export function makeSession(db: Db, ask: Ask, now: () => Date = () => new Date(), log: (line: string) => void = () => {}): Session {
  const courses = new Map<number, CourseState>();

  const stateOf = (courseId: number): CourseState => {
    let c = courses.get(courseId);
    if (!c) {
      c = {
        running: null, preparing: null, failure: null, failedTopicId: null, overCeiling: false, failedTypes: new Set(), skip: null,
        commits: new Map(),
      };
      courses.set(courseId, c);
    }
    return c;
  };

  const namesOf = (courseId: number) => {
    const names = new Map<number, { topic: string; type: string }>();
    for (const topic of mapOf(db, courseId).topics) for (const type of topic.types) names.set(type.id, { topic: topic.name, type: type.name });
    return names;
  };

  /**
   * Whether the topic has exactly one question type that is not excluded and can be generated; then two correct blocks of
   * that one type are enough to go up. Read from the database, not from this run's failed types, so every replay agrees.
   */
  function singleType(courseId: number, topicId: number): { singleType: boolean } {
    const topic = mapOf(db, courseId).topics.find((t) => t.id === topicId);
    const usable = topic?.types.filter((t) => !t.excluded && canGenerate(typeForGeneration(db, t.id))) ?? [];
    return { singleType: usable.length === 1 };
  }

  function studentBlock(row: QuestionRow): StudentBlock {
    const name = namesOf(row.courseId).get(row.typeId);
    return {
      questionId: row.id, topic: name?.topic ?? "", type: name?.type ?? "", difficulty: row.difficulty,
      figure: row.figureId === null ? null : { id: row.figureId }, setup: row.block.setup, parts: row.block.parts.map(studentPart),
    };
  }

  /** Chooses the topic, type, figure and difficulty of the next block, or null when no topic is usable. */
  function plan(courseId: number, c: CourseState): Plan | null {
    const usableTypes = new Map<number, GenerationSource[]>();
    const topicNames = new Map<number, string>();
    for (const topic of mapOf(db, courseId).topics) {
      topicNames.set(topic.id, topic.name);
      const sources = topic.types
        .filter((t) => !t.excluded && !c.failedTypes.has(t.id))
        .map((t) => typeForGeneration(db, t.id))
        .filter(canGenerate);
      usableTypes.set(topic.id, sources);
    }
    const levels = levelsOf(db, courseId);
    const topics = (left: Array<number | null>) => levels.map((l) => ({
      topicId: l.topicId, share: l.share, level: l.level, usable: (usableTypes.get(l.topicId)?.length ?? 0) > 0 && !left.includes(l.topicId),
    }));
    const last = lastTopics(db, courseId, 1)[0] ?? null;
    const answering = currentQuestion(db, courseId)?.topicId ?? null;
    // Neither the newest block's topic nor the one being answered, so no prepared block depends on the answer in progress;
    // failing that, not the newest block's topic; failing that, any usable topic.
    const pick = (skip: number | null) => chooseTopic(topics([skip, last, answering]), null) ?? chooseTopic(topics([skip]), last);
    const topicId = pick(c.skip) ?? pick(null);
    c.skip = null;
    if (topicId === null) return null;

    const candidates = usableTypes.get(topicId)!.map((source) => ({ source, earlier: servedBlocksOfType(db, courseId, source.typeId) }));
    const typeId = chooseType(candidates.map((t) => ({ typeId: t.source.typeId, references: t.source.references.length, servedCount: t.earlier.length })));
    const { source, earlier } = candidates.find((t) => t.source.typeId === typeId)!;

    let figure: StoredFigure | null = null;
    if (source.figures.length > 0) {
      const lastUsed = lastFigureOfType(db, courseId, typeId);
      const at = source.figures.findIndex((f) => f.id === lastUsed);
      figure = source.figures[(at + 1) % source.figures.length]!;
    }
    const level = levels.find((l) => l.topicId === topicId)?.level ?? START_LEVEL;
    return {
      topicId, topicName: topicNames.get(topicId) ?? "", source, figure, difficulty: difficultyFor(level), earlier,
      seed: questionCount(db, courseId) + typeId,
    };
  }

  /** Starts one production unless one is running. A block it produces is stored as ready, and the buffer keeps filling. */
  function start(courseId: number): void {
    const c = stateOf(courseId);
    if (c.running) return;
    c.failure = null;
    let chosen: Plan | null;
    try {
      chosen = plan(courseId, c);
    } catch (error) {
      log(`preparing a question failed: ${messageOf(error)}`);
      c.failure = SOMETHING_WRONG;
      return;
    }
    if (chosen === null) {
      c.failure = NO_TOPIC;
      return;
    }
    const p = chosen;
    c.preparing = { topic: p.topicName, since: now() };

    const run = async (): Promise<void> => {
      let stored = false;
      try {
        const produced = await produceBlock({
          db, source: p.source, figure: p.figure, difficulty: p.difficulty, avoid: p.earlier.map(summaryOf).reverse(), earlier: p.earlier,
          seed: p.seed, courseId, ask,
        });
        c.overCeiling = false;
        if (produced.served) {
          addQuestion(db, {
            courseId, topicId: p.topicId, typeId: p.source.typeId, figureId: produced.figureId, difficulty: p.difficulty, block: produced.served,
            secondsToProduce: produced.attempts.reduce((sum, a) => sum + a.seconds, 0), createdAt: now(),
          });
          c.failedTopicId = null;
          stored = true;
        } else {
          c.failedTypes.add(p.source.typeId);
          c.failure = reasonsOf(produced.attempts);
          c.failedTopicId = p.topicId;
        }
      } catch (error) {
        if (error instanceof OverCeiling) {
          c.overCeiling = true;
        } else {
          log(`preparing a question failed: ${messageOf(error)}`);
          c.overCeiling = false;
          c.failedTypes.add(p.source.typeId);
          c.failure = SOMETHING_WRONG;
          c.failedTopicId = p.topicId;
        }
      }
      c.running = null;
      c.preparing = null;
      if (stored) fill(courseId);
    };
    c.running = run().catch((error: unknown) => {
      c.running = null;
      c.preparing = null;
      log(`preparing a question failed: ${messageOf(error)}`);
    });
  }

  /**
   * Whether the spend ceiling still leaves no room for a new question. Checked afresh on every call, so the state clears as
   * soon as the ceiling is raised or a new month starts.
   */
  function stillOver(c: CourseState): boolean {
    if (!c.overCeiling) return false;
    try {
      if (hasRoomFor(db, "generate", now())) c.overCeiling = false;
    } catch (error) {
      log(`checking the spend ceiling failed: ${messageOf(error)}`);
    }
    return c.overCeiling;
  }

  /** Starts a production when fewer than BUFFER blocks are ready and the ceiling leaves room. */
  function fill(courseId: number): void {
    const c = stateOf(courseId);
    if (c.running || stillOver(c)) return;
    if (readyQuestions(db, courseId).length < BUFFER) start(courseId);
  }

  /** The oldest ready block that can still be shown. A ready block whose figure has since been excluded is never shown: it is marked reported. */
  function firstShowable(courseId: number): QuestionRow | null {
    for (const row of readyQuestions(db, courseId)) {
      if (row.figureId !== null && figureFile(db, row.figureId)?.excluded) {
        reportQuestion(db, row.id);
        continue;
      }
      return row;
    }
    return null;
  }

  function takeFailure(c: CourseState): NextResult {
    const reason = c.failure ?? SOMETHING_WRONG;
    c.failure = null;
    return { state: "failed", reason };
  }

  function next(courseId: number): NextResult {
    const c = stateOf(courseId);
    const current = currentQuestion(db, courseId);
    if (current) {
      // A failure stays to be reported; production starts again on the next commit.
      if (c.failure === null) fill(courseId);
      return { state: "block", block: studentBlock(current) };
    }
    const ready = firstShowable(courseId);
    if (ready) {
      markServed(db, ready.id, now());
      fill(courseId);
      return { state: "block", block: studentBlock({ ...ready, status: "served" }) };
    }
    if (!c.running) {
      if (c.failure !== null) return takeFailure(c);
      if (stillOver(c)) return { state: "over ceiling" };
      start(courseId);
      if (!c.running) return takeFailure(c);
    }
    const preparing = c.preparing!;
    return { state: "preparing", topic: preparing.topic, sinceSeconds: Math.max(0, Math.floor((now().getTime() - preparing.since.getTime()) / 1000)) };
  }

  async function grade(courseId: number, question: QuestionRow, answers: Answer[]): Promise<Feedback | NotCurrent> {
    const graded = await gradeBlock({ block: question.block, answers, courseId, ask });
    const result = db.transaction((): Feedback | NotCurrent => {
      // Read again: the question may have been committed or reported while it was being graded.
      const fresh = questionById(db, question.id);
      if (fresh?.status === "committed") return fresh.result as Feedback;
      if (fresh?.status !== "served") return NOT_CURRENT;
      const topic = levelsOf(db, courseId).find((l) => l.topicId === question.topicId);
      const before = topic?.level ?? START_LEVEL;
      const moved = applyEvidence(
        { level: before, streak: topic?.streak ?? [] },
        { evidence: graded.evidence, typeId: question.typeId, difficulty: question.difficulty },
        singleType(courseId, question.topicId),
      );
      const feedback: Feedback = {
        questionId: question.id, evidence: graded.evidence,
        parts: question.block.parts.map((part, i) => feedbackPart(part, answers.find((a) => a.label === part.label), graded.parts[i]!)),
        level: { topic: topic?.name ?? "", before, after: moved.level },
      };
      commitQuestion(db, question.id, answers, feedback, now());
      setLevel(db, courseId, question.topicId, moved.level, moved.streak);
      return feedback;
    })();
    if (!("error" in result)) fill(courseId);
    return result;
  }

  async function commit(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | NotCurrent> {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId) return NOT_CURRENT;
    const pending = c.commits.get(questionId);
    if (pending) return pending;
    if (question.status === "committed") return question.result as Feedback;
    if (question.status !== "served") return NOT_CURRENT;
    const grading = grade(courseId, question, answers);
    c.commits.set(questionId, grading);
    try {
      return await grading;
    } finally {
      c.commits.delete(questionId);
    }
  }

  /**
   * The topic's level and streak replayed from level 2 over its committed blocks, oldest first, and stored. Returns the
   * levels just before and just after block `around`, or the final level twice when it is not given or not found.
   */
  function recomputeLevel(courseId: number, topicId: number, around?: number): { before: number; after: number } {
    const topic = singleType(courseId, topicId);
    let state: { level: number; streak: StreakEntry[] } = { level: START_LEVEL, streak: [] };
    let found: { before: number; after: number } | null = null;
    for (const row of committedQuestionsOfTopic(db, courseId, topicId)) {
      const evidence = (row.result as { evidence?: unknown } | null)?.evidence;
      if (!isEvidence(evidence)) continue;
      const before = state.level;
      state = applyEvidence(state, { evidence, typeId: row.typeId, difficulty: row.difficulty }, topic);
      if (row.id === around) found = { before, after: state.level };
    }
    setLevel(db, courseId, topicId, state.level, state.streak);
    return found ?? { before: state.level, after: state.level };
  }

  function report(courseId: number, questionId: number): { ok: boolean } {
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId) return { ok: false };
    if (question.status === "served") {
      reportQuestion(db, questionId);
      return { ok: true };
    }
    if (question.status === "committed") {
      db.transaction(() => {
        reportQuestion(db, questionId);
        recomputeLevel(courseId, question.topicId);
      })();
      return { ok: true };
    }
    return { ok: false };
  }

  function selfMark(courseId: number, questionId: number, label: string, right: boolean): Feedback | NotAllowed {
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || question.status !== "committed") return NOT_ALLOWED;
    if (!question.block.parts.some((p) => p.label === label && p.kind === "self_marked")) return NOT_ALLOWED;
    const stored = question.result as Feedback;
    const part = stored.parts.find((p) => p.label === label);
    if (!part) return NOT_ALLOWED;
    if (part.selfMarked) return stored;
    return db.transaction((): Feedback => {
      const parts = stored.parts.map((p) => (p.label === label
        ? { ...p, right, reason: right ? SELF_MARKED.right : SELF_MARKED.wrong, selfMarked: true }
        : p));
      const evidence = parts.some((p) => p.reason === NOT_GRADED) ? "neutral" : evidenceOf(parts.map((p) => p.right));
      // Stored before the replay, which reads each block's evidence from its stored result.
      setQuestionResult(db, questionId, { ...stored, evidence, parts });
      const { before, after } = recomputeLevel(courseId, question.topicId, questionId);
      const feedback: Feedback = { ...stored, evidence, parts, level: { ...stored.level, before, after } };
      setQuestionResult(db, questionId, feedback);
      return feedback;
    })();
  }

  function skipTopic(courseId: number): void {
    const c = stateOf(courseId);
    if (c.running) return;
    c.skip = c.failedTopicId;
    c.failure = null;
    fill(courseId);
  }

  async function idle(): Promise<void> {
    for (;;) {
      const running = [...courses.values()].flatMap((c) => (c.running ? [c.running] : []));
      if (running.length === 0) return;
      await Promise.all(running);
    }
  }

  return { next, commit, report, selfMark, skipTopic, idle };
}
