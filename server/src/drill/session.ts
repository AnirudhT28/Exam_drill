import { existsSync } from "node:fs";
import type { Db } from "../db/open.js";
import {
  addChatExchange, addQuestion, angleKindOf, angleName, anglesOf, angleUses, blocksOfType, chatOf, claimDiagnoses, commitQuestion, committedQuestionsOfTopic, committedSince, currentQuestion, declineDiagnosis, diagnosesOf, dropRetest, dropRetestCausedBy, figureFile,
  figureUses, focusOf, lastTopics, levelsOf, mapOf, markFigureUsedUp, markRetest, markServed, partAngleDetails, partAnglesOf, partAnglesOfQuestion, pointRetest, questionById, questionCount, questionsOfCourse,
  queueRetest, readyQuestions, reportQuestion, retestsOf, setReason, setFocus as storeFocus, setLevel, setQuestionResult, settleDiagnoses, showNextHint, skipQuestion, typeForGeneration,
  usedUpFigures,
} from "../db/records.js";
import { hasRoomFor, OverCeiling, ReplyNotJson, StoppedEarly, type Ask } from "../llm/ask.js";
import type { Angle, Cause, Evidence, GenerationSource, Kind, QuestionRow, Retest, StoredFigure, StreakEntry } from "../types.js";
import { HELP_RUNG, type Block, type Difficulty, type Part } from "./block.js";
import { assumeRight, briefFor, materialsOf, pickNext, selectorInput, type Brief, type Materials, type Picked } from "./choose.js";
import { chatReplyOf, chatRequestAfterCommit, chatRequestBeforeCommit, recentChatQuestions, turnsOf, type ChatTurn } from "./chat.js";
import { diagnoseBlock, hasSignal, missedParts } from "./diagnose.js";
import { isMarked, isSelfMarked } from "./evidence.js";
import { sourceFor, targetsOf, type PartAngles, type Target } from "./figures.js";
import { summaryOf } from "./generate.js";
import { gradeBlock, NOT_GRADED, SELF_MARKED, type Answer } from "./grade.js";
import { applyEvidence, evidenceOf } from "./level.js";
import { produceBlock, type Attempt, type Outcome } from "./produce.js";
import { chooseAngle, chooseTopic, chooseType, difficultyFor } from "./schedule.js";
import { rankTargets, selectNext, type SelectorInput, type Target as Aim } from "./select.js";

/** The hint rungs of one part the student has been shown, in order, and how many more can be asked for (0 when the part has none). */
export type ShownHints = { shown: string[]; left: number };
/** What asking for a hint gives: every rung shown so far on the part, and whether another can be asked for. */
export type HintResult = ShownHints & { label: string; more: boolean };
/** The deepest hint rung (1 to 4) the student was shown on a block, and the first part it was shown on. */
export type HintUse = { rung: number; label: string };
/**
 * What the student sees of a block before committing it: nothing from its key. The figure is its id only: its description
 * can name what each panel shows, which may give the answer away. Of the hints, only the rungs already asked for.
 */
export type StudentBlock = {
  questionId: number; topic: string; type: string; difficulty: Difficulty; figure: { id: number } | null; setup: string;
  parts: Array<{ label: string; kind: Kind; prompt: string; choices: string[]; unit: string; hints: ShownHints }>;
  /** Whether the block is served as a retest: a new question of a type the student got something wrong on earlier. */
  retest: boolean;
  /**
   * In a course with an angle map only, where it takes the place of `retest`: whether the block follows up an earlier miss.
   * Which one, and what the block is for, would be a cue.
   */
  followUp?: boolean;
  /** The block's side chat so far, oldest first; empty on a block nothing was asked about. */
  chat: ChatTurn[];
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
  /** Whether this block put its question type on the retest queue. Absent from feedback stored before retests, and in a course with an angle map, which has no such queue. */
  retestQueued?: boolean;
  /** The deepest hint rung shown before the commit; rung 3 or 4 makes the block one answered with a hint. Absent when none was shown. */
  hint?: HintUse;
  /** True when the student asked the side chat before the commit, which makes the block one answered with a hint. Absent otherwise. */
  chat?: true;
  /** Why the missed parts were missed. Read fresh each time and never in the stored result; absent in a course with no angle map, and when there is nothing to ask. */
  diagnosis?: DiagnosisView;
  /** Why the student was given this block, in full. Added when the feedback is sent, never stored in it; absent when no reason is on record. */
  blockReason?: string;
};
/**
 * The missed parts of a committed block, each with what the student typed and what came of it; a right or ungraded part is not
 * here. `open`: nothing submitted yet, so the student can be asked. `pending`: the request is out. The other states are final:
 * `failed` and `declined` always have the cause `unknown`, and `done` may.
 */
export type DiagnosisView = {
  parts: Array<{
    label: string; state: "open" | "pending" | "done" | "failed" | "declined";
    /** Exactly as typed; null while `open`. */
    line: string | null;
    /** Null while `open` or `pending`. */
    cause: Cause | null; confident: boolean | null;
    /** The mistake in one sentence; null when the cause is unknown. */
    description: string | null;
    /** The missing earlier skill, when the cause is one on the map. */
    prerequisite: { angleId: number; name: string } | null;
  }>;
  /** Self-marked parts still to be marked. One marked wrong after the block's request has been made gets no request of its own. */
  unmarked: string[];
};
/** The reply to a chat message, and the block's whole chat with it. */
export type ChatResult = { reply: string; exchanges: ChatTurn[] };
/** Why a chat message got no reply. Nothing is stored for any of these. */
export type ChatRefused = { error: "not allowed" | "busy" | "over ceiling" | "bad reply" };
export type NextResult =
  | { state: "block"; block: StudentBlock }
  | { state: "preparing"; topic: string; sinceSeconds: number }
  | { state: "failed"; reason: string }
  | { state: "over ceiling" }
  /** With an angle map only. Every angle in the focus is mastered or answered well enough to be left until a later check, the first at `until` (ISO). */
  | { state: "waiting"; until: string }
  /** With an angle map only. Every angle in the focus is mastered. */
  | { state: "mastered" };
/**
 * What `next` would give now, for the progress view between questions. Of a question to come it says what the question itself
 * says before the commit and no more: its angle, what it is for and why are cues to it.
 */
export type Upcoming =
  | { state: "question"; followUp: boolean }
  /** A question of the type the student asked for. */
  | { state: "asked for" }
  /** The follow-up of a miss whose cause is still to be given or worked out. */
  | { state: "deciding" }
  | { state: "waiting"; until: string }
  | { state: "mastered" }
  | { state: "over ceiling" }
  /** Something is left to do, and no question can be written for it. */
  | { state: "unavailable" };
/** Every question of the course, by topic (in exam-share order) and question type, for the student to choose from. */
export type QuestionList = {
  topics: Array<{
    topicId: number; name: string; level: number; share: number; focused: boolean;
    types: Array<{
      typeId: number; name: string; canGenerate: boolean;
      /** Whether a retest of the type is waiting: queued, the type not excluded, and its retest block not the one being answered. */
      retest: boolean;
      why: "excluded" | "no reference questions" | "no usable figure" | "every figure used" | "could not produce a question just now" | null;
      questions: Array<{
        questionId: number; status: "new" | "skipped" | "current" | "done" | "reported"; difficulty: Difficulty;
        /** The start of the setup, or of the first part's prompt when the setup is empty: text the student sees anyway. */
        preview: string; createdAt: string; committedAt: string | null; evidence: Evidence | null;
      }>;
    }>;
  }>;
  /** The production in progress, if any. */
  preparing: { typeId: number; topicId: number } | null;
};
/** A question opened by choice: one to answer, or a committed one with its stored feedback. */
export type Opened = { state: "block"; block: StudentBlock } | { state: "done"; block: StudentBlock; feedback: Feedback };
type NotCurrent = { error: "not current" };
type NotAllowed = { error: "not allowed" };
type NotFound = { error: "not found" };
type BadType = { error: "bad type" };
type BadLabel = { error: "bad label" };
export type Session = {
  /**
   * The block to show now, or why there is none. Never waits on a model request and never throws for a model failure.
   * `leaving` is the committed block whose feedback the student moves on from, given once and not on a load or a poll: when
   * the last block committed is that one and a wrong choice in it has a named mistake, its one request is made as by
   * `diagnose` with no line. Any other id is ignored.
   */
  next(courseId: number, leaving?: number): NextResult;
  commit(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | NotCurrent>;
  report(courseId: number, questionId: number): { ok: boolean };
  /**
   * The student's own mark for a self-marked part of a committed block, once per part: re-grades the block's evidence and
   * replays the topic's level. A repeated call returns the stored feedback unchanged.
   */
  selfMark(courseId: number, questionId: number, label: string, right: boolean): Feedback | NotAllowed;
  /**
   * Shows the next hint rung of one part of the block being answered and returns every rung shown so far on that part. A
   * part with no hints, or with all of them shown, gives what is shown and `more: false`. Makes no model request.
   */
  hint(courseId: number, questionId: number, label: string): HintResult | NotCurrent | BadLabel;
  /**
   * One message to the side chat about a block that is being answered or is committed; one at a time per block. Before the
   * commit the request holds only what the student sees, and the stored exchange counts as help at the commit.
   */
  chat(courseId: number, questionId: number, message: string): Promise<ChatResult | ChatRefused>;
  /**
   * Why the missed parts of a committed block were missed, from the lines the student typed (by part label, any may be left
   * out). The first call stores the lines of every missed part and makes the block's one request; a call while that is out
   * waits for it, and a later one returns what is stored. A part marked wrong since is added when it is named. Never fails
   * for a model failure: the cause is then `unknown`.
   */
  diagnose(courseId: number, questionId: number, lines: Map<string, string>): Promise<DiagnosisView | NotAllowed | BadLabel>;
  /** The student says the cause given for a part is wrong: it becomes `unknown`, for good. */
  declineDiagnosis(courseId: number, questionId: number, label: string): DiagnosisView | NotAllowed;
  /** After a failure: the next block is prepared on another topic. */
  skipTopic(courseId: number): void;
  /** Puts the served, uncommitted block back as skipped (no evidence, no cost) and returns what comes next. */
  skip(courseId: number, questionId: number): NextResult | NotCurrent;
  /** Stores the topics to drill (empty for all); the served block stays, and the next automatic choice uses the focus. */
  setFocus(courseId: number, topicIds: number[]): void;
  /**
   * A question chosen from the list: a ready one becomes the served one (the served one, if any, goes back as skipped); the
   * served one is returned as it is; a committed one is returned with its stored feedback and nothing changes.
   */
  open(courseId: number, questionId: number): Opened | NotFound | NotCurrent;
  /**
   * Asks for a new block of one question type: it is produced next, whatever the focus, and served ahead of other ready
   * blocks. A later ask replaces one that has not started.
   */
  request(courseId: number, typeId: number): NextResult | BadType;
  questions(courseId: number): QuestionList;
  /** What comes next, without serving, preparing or storing anything; null while a question is being answered and in a course with no angle map. */
  upcoming(courseId: number): Upcoming | null;
  /** Resolves when no production is running; for tests. */
  idle(): Promise<void>;
};

/** How many produced, unshown blocks the session keeps ready. */
export const BUFFER = 2;
const START_LEVEL = 2;
/** After this many angles in a row have given no block, the failure is reported before more is spent. */
const FAILED_IN_A_ROW = 3;
const ASKED_FOR = "You asked for a question of this type.";
const CHOSEN = "You chose this question from the list.";
/** How many other blocks are committed after a miss before its retest is due. */
export const RETEST_GAP = 2;
/** How long after a diagnosis request was made it can hold back the follow-up of its miss when nothing else can be given. */
export const DIAGNOSIS_HOLD_MS = 15_000;
const SOMETHING_WRONG = "something went wrong while preparing a question";
const NO_TOPIC = "no topic has a question type that a question can be prepared from";
const NOTHING_LEFT = "the question type asked for has nothing left to write a question from";
/** The one failure reason meant for the page as it is: the student's own focus leaves nothing to prepare. */
export const NO_FOCUSED_TOPIC = "None of the topics you picked can produce a question right now.";
const NOT_CURRENT: NotCurrent = { error: "not current" };
const NOT_ALLOWED: NotAllowed = { error: "not allowed" };
const NOT_FOUND: NotFound = { error: "not found" };
const BAD_TYPE: BadType = { error: "bad type" };
const BAD_LABEL: BadLabel = { error: "bad label" };
const PREVIEW = 140;
/** No preview is longer than this, whatever formula it starts with. */
const PREVIEW_MAX = 200;

/** One production's choices, all made when it starts. */
type Plan = {
  topicId: number; topicName: string; source: GenerationSource; figure: StoredFigure | null; difficulty: Difficulty;
  /** Every stored block of the type, shown or not, newest first: a new block must differ from the ones waiting too. */
  earlier: Block[];
  seed: number;
  /** The one angle the block is written for, fixed here: the block is stored on it even when the map is rebuilt meanwhile. */
  angle: Angle;
  /** Whether a stored question of the type was already written on the figure. */
  figureUsedBefore: boolean;
  /** What the student asked the side chat on recent blocks of the topic. */
  asked: string[];
  /** What the block is for, in a course with an angle map. */
  aim?: Aim & { brief: Brief };
};

/** A question type the student asked for. */
type Request = { typeId: number; topicId: number; topicName: string; since: Date };

/** What the session remembers of one course for this server run; everything else is in the database. */
type CourseState = {
  running: Promise<void> | null;
  preparing: { topic: string; topicId: number; typeId: number; since: Date; requested: boolean } | null;
  /** A request waiting for the running production to finish. */
  request: Request | null;
  /** Why the last requested production ended with no block, until `next` reports it. */
  requestFailure: string | null;
  /** The reasons the last production ended with no block, until `next` reports them. */
  failure: string | null;
  /** The topic of the last production that ended with no block, for `skipTopic`. */
  failedTopicId: number | null;
  overCeiling: boolean;
  /** Angles whose production ended with no block this run; not chosen again. A type has failed once each of its angles that could be written for has. */
  failedAngles: Set<number>;
  /** How many angles in a row have given no block since one did, or since that was reported. */
  failedInARow: number;
  /** A topic left out of the next choice only. */
  skip: number | null;
  /** Commits being graded, by question id, so a repeated commit waits for the first. */
  commits: Map<number, Promise<Feedback | NotCurrent>>;
  /** Questions with a chat message waiting for its reply. */
  chats: Set<number>;
  /** Diagnosis requests that are out, by question id, and when each was made. */
  diagnoses: Map<number, { run: Promise<void>; since: Date }>;
};

/** The course's angles and which of them each reference part is on, read together. */
type AngleMap = { angles: Angle[]; partAngles: PartAngles };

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

/** The first `count` hint rungs of the part and how many are left; nothing of the rungs not yet asked for. */
function shownHints(part: Part, count: number): ShownHints {
  const hints = part.hints ?? [];
  const shown = hints.slice(0, Math.max(0, count));
  return { shown, left: hints.length - shown.length };
}

function studentPart(part: Part, hintsShown: number): StudentBlock["parts"][number] {
  return {
    label: part.label, kind: part.kind, prompt: part.prompt,
    choices: part.kind === "choice" ? [...part.choices] : [],
    unit: part.kind === "value" ? part.unit : "",
    hints: shownHints(part, hintsShown),
  };
}

/** The deepest hint rung shown on the block and the first part it was shown on; null when no rung was shown. */
export function hintUse(block: Block, hintsShown: Record<string, number>): HintUse | null {
  let deepest: HintUse | null = null;
  for (const part of block.parts) {
    const rung = shownHints(part, hintsShown[part.label] ?? 0).shown.length;
    if (rung > (deepest?.rung ?? 0)) deepest = { rung, label: part.label };
  }
  return deepest;
}

/**
 * Whether a stored result says its block was answered with a hint: rung 3 or 4 was shown, or the side chat was asked before
 * the commit. False for results stored before hints. This is the one place that says what counts as help for a block; a part
 * is judged on its own in `evidence.ts`.
 */
export function withHint(result: unknown): boolean {
  const stored = result as { hint?: { rung?: unknown }; chat?: unknown } | null;
  const rung = stored?.hint?.rung;
  return stored?.chat === true || (typeof rung === "number" && rung >= HELP_RUNG);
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

/**
 * Whether a committed block puts its question type on the retest queue: any part marked wrong, or the block was answered
 * with a hint (`hint`: rung 3 or 4 was shown), even when every part is right. Not counted as wrong: a part that could not
 * be graded, and a self-marked part the student has not marked yet (their mark decides it, see `selfMark`).
 * This is the one place the rule lives.
 */
export function needsRetest(parts: Array<{ right: boolean; reason: string; selfMarked?: boolean }>, hint = false): boolean {
  return hint || parts.some((p) => !p.right && p.reason !== NOT_GRADED && p.selfMarked !== false);
}

const isEvidence = (v: unknown): v is Evidence => v === "correct" || v === "miss" || v === "neutral";

/**
 * The first PREVIEW characters of the setup, or of the first part's prompt when the setup is empty, with "…" when cut. A cut
 * that would land inside `$` maths is moved to before it, so the preview never holds half a formula. A formula at the very
 * start is kept whole when that stays within PREVIEW_MAX characters; otherwise the preview is only "…".
 */
export function previewOf(block: Block): string {
  const text = (block.setup.trim() === "" ? block.parts[0]?.prompt ?? "" : block.setup).replace(/\s+/g, " ").trim();
  if (text.length <= PREVIEW) return text;
  let cut = PREVIEW;
  // Where each maths span opens and closes, as MathText reads them: a backslash escapes the next character.
  for (let i = 0; i < text.length && i < PREVIEW; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text[i] !== "$") continue;
    const display = text[i + 1] === "$";
    let end = -1;
    for (let j = i + (display ? 2 : 1); j < text.length; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === "$" && (!display || text[j + 1] === "$")) {
        end = j + (display ? 2 : 1);
        break;
      }
    }
    if (end < 0) break;
    if (end > PREVIEW) {
      cut = i === 0 && end <= PREVIEW_MAX ? end : i;
      break;
    }
    i = end - 1;
  }
  return `${text.slice(0, cut).trimEnd()}…`;
}


export function makeSession(db: Db, ask: Ask, now: () => Date = () => new Date(), log: (line: string) => void = () => {}): Session {
  const courses = new Map<number, CourseState>();

  const angleMapOf = (courseId: number): AngleMap => ({ angles: anglesOf(db, courseId), partAngles: new Map(partAnglesOf(db, courseId).map((p) => [p.partId, p.angleId])) });

  /** The angles the next block of the type could be written for, each with its figure: see `targetsOf`. Those that failed this run are among them. */
  const targetsFor = (courseId: number, source: GenerationSource, map: AngleMap): Target[] =>
    targetsOf(source, map.angles, map.partAngles, figureUses(db, courseId, source.typeId), usedUpFigures(db, source.typeId));
  /** The ones that have not failed this run. */
  const openTargets = (courseId: number, c: CourseState, source: GenerationSource, map: AngleMap): Target[] =>
    targetsFor(courseId, source, map).filter((t) => !c.failedAngles.has(t.angle.id));

  /** Whether the course has an angle map: what is served and written is then chosen by `select.ts`, and the retest queue is not used. */
  const isMapped = (courseId: number): boolean => anglesOf(db, courseId).some((a) => a.mapped);

  const stateOf = (courseId: number): CourseState => {
    let c = courses.get(courseId);
    if (!c) {
      c = {
        running: null, preparing: null, request: null, requestFailure: null, failure: null, failedTopicId: null, overCeiling: false,
        failedAngles: new Set(), failedInARow: 0, skip: null, commits: new Map(), chats: new Set(), diagnoses: new Map(),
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
   * that one type are enough to go up. Read from the database, not from this run's failed angles, so every replay agrees.
   */
  function singleType(courseId: number, topicId: number): { singleType: boolean } {
    const topic = mapOf(db, courseId).topics.find((t) => t.id === topicId);
    const map = angleMapOf(courseId);
    const usable = topic?.types.filter((t) => {
      const source = t.excluded ? null : typeForGeneration(db, t.id);
      return source !== null && targetsFor(courseId, source, map).length > 0;
    }) ?? [];
    return { singleType: usable.length === 1 };
  }

  function studentBlock(row: QuestionRow): StudentBlock {
    const name = namesOf(row.courseId).get(row.typeId);
    const mapped = isMapped(row.courseId);
    return {
      questionId: row.id, topic: name?.topic ?? "", type: name?.type ?? "", difficulty: row.difficulty,
      figure: row.figureId === null ? null : { id: row.figureId }, setup: row.block.setup,
      parts: row.block.parts.map((part) => studentPart(part, row.hintsShown[part.label] ?? 0)),
      retest: row.retest && !mapped, ...(mapped ? { followUp: row.followUp } : {}), chat: turnsOf(chatOf(db, row.id)),
    };
  }

  /**
   * The angle, figure, difficulty and earlier blocks for a block of `source` on the topic; null when the type has nothing left
   * to write on. The angle is the aim's when there is one; otherwise one that has not failed this run, unless all of them have.
   */
  function planOf(courseId: number, c: CourseState, topicId: number, topicName: string, source: GenerationSource, earlier: Block[], level: number, aim?: Aim): Plan | null {
    const map = angleMapOf(courseId);
    const open = openTargets(courseId, c, source, map);
    const targets = (open.length > 0 ? open : targetsFor(courseId, source, map)).filter((t) => aim === undefined || t.angle.id === aim.angleId);
    if (targets.length === 0) return null;
    const uses = angleUses(db, courseId);
    const angleId = chooseAngle(targets.map((t) => ({ angleId: t.angle.id, uses: uses.get(t.angle.id) ?? 0 })));
    const { angle, figure } = targets.find((t) => t.angle.id === angleId)!;
    return {
      angle, topicId, topicName, source: sourceFor(source, angle, map.partAngles, figure), figure, difficulty: difficultyFor(level, aim?.purpose), earlier,
      seed: questionCount(db, courseId) + source.typeId,
      figureUsedBefore: figure !== null && (figureUses(db, courseId, source.typeId).get(figure.id) ?? 0) > 0,
      asked: recentChatQuestions(db, courseId, topicId),
      ...(aim ? { aim: { ...aim, brief: briefFor(db, courseId, aim) } } : {}),
    };
  }

  /** The topic's level, 2 when never set. */
  const levelOf = (courseId: number, topicId: number) => levelsOf(db, courseId).find((l) => l.topicId === topicId)?.level ?? START_LEVEL;

  /** The plan for a requested type, or null when it can no longer be generated. */
  function planRequest(courseId: number, c: CourseState, r: Request): Plan | null {
    const source = typeForGeneration(db, r.typeId);
    if (source === null) return null;
    return planOf(courseId, c, r.topicId, r.topicName, source, blocksOfType(db, courseId, r.typeId), levelOf(courseId, r.topicId));
  }

  // ---- the choice in a course with an angle map ----
  //
  // Nothing of it is kept in the session: what is owed, due or waiting is worked out from the database each time, so a restart,
  // a report, a skip or a late diagnosis needs nothing undone. Only a failure to produce lasts as long as this run.

  type Choosing = { input: SelectorInput; materials: Materials; ready: QuestionRow[]; writable: Set<number> };

  /**
   * The history as it is, the ready blocks that may be served by themselves, and the angles a block can be written for now.
   * `gone` says which blocks have lost their figure, and `over` whether the spend ceiling leaves only ready blocks.
   */
  function choosing(courseId: number, c: CourseState, gone = figureGone, over = stillOver(c)): Choosing {
    const materials = materialsOf(db, courseId);
    const input = selectorInput(db, courseId, now(), materials);
    // Asked-for blocks are served ahead of the choice, not by it. One on an angle that has left the map fits no target.
    const ready = readyQuestions(db, courseId).filter((q) => q.skippedAt === null && !q.requested && !gone(q));
    return { input, materials, ready, writable: new Set(input.angles.filter((a) => a.available && !over && !c.failedAngles.has(a.id)).map((a) => a.id)) };
  }

  /** The asked-for block to serve now: one still on the map. */
  function askedFor(courseId: number, gone = figureGone): QuestionRow | null {
    const mapped = isMapped(courseId);
    const here = new Set(anglesOf(db, courseId).map((a) => a.id));
    return servable(courseId).find((q) => q.requested && (!mapped || here.has(q.angleId)) && !gone(q)) ?? null;
  }

  /**
   * The missed blocks whose follow-up must wait, as why they were missed is about to be known: those with a request out for a
   * part not declined, and, until the student moves on from its feedback, the block just committed with a part not yet
   * explained. `overdue` are those held only by a request made DIAGNOSIS_HOLD_MS ago or more.
   */
  function undecided(courseId: number, c: CourseState, input: SelectorInput, movedOn: boolean): { held: Set<number>; overdue: Set<number> } {
    const out = [...c.diagnoses].filter(([id]) => [...diagnosesOf(db, id).values()].some((d) => d.state === "waiting"));
    const held = new Set(out.map(([id]) => id));
    const overdue = new Set(out.filter(([, { since }]) => now().getTime() - since.getTime() >= DIAGNOSIS_HOLD_MS).map(([id]) => id));
    const last = input.blocks.reduce<SelectorInput["blocks"][number] | null>((a, b) =>
      (a === null || b.at > a.at || (b.at.getTime() === a.at.getTime() && b.questionId > a.questionId) ? b : a), null);
    if (movedOn || last === null || currentQuestion(db, courseId)) return { held, overdue };
    const stored = diagnosesOf(db, last.questionId);
    if (missedParts(questionById(db, last.questionId)!).some((p) => !stored.has(p.label))) {
      held.add(last.questionId);
      overdue.delete(last.questionId);
    }
    return { held, overdue };
  }

  const answered = (input: SelectorInput, row: QuestionRow): SelectorInput =>
    assumeRight(input, { questionId: row.id, angleIds: Object.values(partAnglesOfQuestion(db, row.id)), purpose: row.purpose });

  const planAim = (courseId: number, c: CourseState, { input, materials }: Choosing, aim: Aim): Plan | null => {
    const material = materials.get(input.angles.find((a) => a.id === aim.angleId)!.typeId)!;
    const { topicId, topicName, source } = material;
    return planOf(courseId, c, topicId, topicName, source, blocksOfType(db, courseId, source.typeId), levelOf(courseId, topicId), aim);
  };

  /**
   * The plan for the first of the next BUFFER blocks that is not ready, or null when all of them are, or nothing is to be
   * given. The block being answered, and each block before the one planned, is taken to be answered right: a miss changes
   * what comes next on its own angle, and that is written once it is known.
   */
  function planAhead(courseId: number, c: CourseState, movedOn: boolean): Plan | null {
    const ch = choosing(courseId, c);
    const waiting = undecided(courseId, c, ch.input, movedOn);
    let { input, ready } = ch;
    const current = currentQuestion(db, courseId);
    if (current) input = answered(input, current);
    const asked = askedFor(courseId);
    if (asked) input = answered(input, asked);
    for (let ahead = asked ? 1 : 0; ahead < BUFFER; ahead++) {
      const picked = pickNext(input, { ready, writable: ch.writable, ...waiting, passOver: c.skip });
      if (picked.kind === "write") return planAim(courseId, c, ch, picked.target);
      if (picked.kind !== "serve") return null;
      const { row } = picked;
      ready = ready.filter((q) => q.id !== row.id);
      input = answered(input, row);
    }
    return null;
  }

  /** The plan for a type the student asked for, on the angle and for the purpose that fit best within it, whatever the focus; null when nothing is left to write on. */
  function planAsked(courseId: number, c: CourseState, r: Request): Plan | null {
    const ch = choosing(courseId, c);
    const current = currentQuestion(db, courseId);
    const input = { ...(current ? answered(ch.input, current) : ch.input), request: r.typeId };
    const open = ch.input.angles.filter((a) => a.typeId === r.typeId && a.available);
    const left = open.filter((a) => !c.failedAngles.has(a.id));
    const writable = new Set((left.length > 0 ? left : open).map((a) => a.id));
    const picked = pickNext(input, { ready: [], writable, held: new Set(), passOver: null });
    return picked.kind === "write" ? planAim(courseId, c, ch, picked.target) : null;
  }

  /**
   * Works out afresh why the student is given a block that the choice did not bring: the selector's reason when it would give
   * this angle for this purpose now, whatever comes before it; else `otherwise`. Stores it and returns the block with it.
   */
  function withReason(row: QuestionRow, otherwise: string): QuestionRow {
    if (!isMapped(row.courseId)) return row;
    const input = selectorInput(db, row.courseId, now());
    const all = { ...input, focus: [], angles: input.angles.map((a) => ({ ...a, available: true })) };
    const aim = [all, { ...all, request: row.typeId }].flatMap(rankTargets).find((t) => t.angleId === row.angleId && t.purpose === row.purpose);
    return explained(row, aim ?? { reason: otherwise, followUp: false });
  }

  function explained(row: QuestionRow, { reason, followUp }: Pick<Aim, "reason" | "followUp">): QuestionRow {
    setReason(db, row.id, { reason, followUp });
    return { ...row, reason, followUp };
  }

  /** What comes next in a course with an angle map, once no block is being answered and none asked for is to come. */
  function nextOnMap(courseId: number, c: CourseState): NextResult {
    const ch = choosing(courseId, c);
    const picked: Picked = pickNext(ch.input, { ready: ch.ready, writable: ch.writable, ...undecided(courseId, c, ch.input, true), passOver: c.skip });
    if (picked.kind === "serve") {
      c.skip = null;
      return serve(courseId, explained(picked.row, picked.target));
    }
    if (!c.running && c.failure !== null) return takeFailure(c);
    if (picked.kind === "idle") {
      if (stillOver(c) && selectNext(ch.input).kind === "target") return { state: "over ceiling" };
      if (picked.why === "waiting") return { state: "waiting", until: picked.until!.toISOString() };
      if (picked.why === "mastered") return { state: "mastered" };
      return { state: "failed", reason: ch.input.focus.length > 0 ? NO_FOCUSED_TOPIC : NO_TOPIC };
    }
    if (picked.kind === "write" && !c.running) {
      start(courseId, true);
      if (!c.running) return takeFailure(c);
    }
    if (c.preparing) return { state: "preparing", topic: c.preparing.topic, sinceSeconds: secondsSince(c.preparing.since) };
    // Waiting for the reply about a miss, with nothing else to give, for DIAGNOSIS_HOLD_MS at most.
    const since = c.diagnoses.get(picked.target.owed!.questionId)!.since;
    const topicId = ch.input.angles.find((a) => a.id === picked.target.angleId)!.topicId;
    return { state: "preparing", topic: [...ch.materials.values()].find((m) => m.topicId === topicId)!.topicName, sinceSeconds: secondsSince(since) };
  }

  function upcoming(courseId: number): Upcoming | null {
    const c = stateOf(courseId);
    if (!isMapped(courseId) || currentQuestion(db, courseId)) return null;
    if (askedFor(courseId, figureExcluded)) return { state: "asked for" };
    // Read afresh, as this run may not have been refused a request yet. A question still to be written is then not promised, even
    // one whose first request is out, as its check is another.
    const over = noRoom(c);
    if (c.request || c.preparing?.requested) return { state: over ? "over ceiling" : "asked for" };
    const ch = choosing(courseId, c, figureExcluded, over);
    // The same choice as in `nextOnMap`.
    const picked = pickNext(ch.input, { ready: ch.ready, writable: ch.writable, ...undecided(courseId, c, ch.input, true), passOver: c.skip });
    if (picked.kind === "idle") {
      if (over && selectNext(ch.input).kind === "target") return { state: "over ceiling" };
      return picked.why === "waiting" ? { state: "waiting", until: picked.until!.toISOString() } : { state: picked.why };
    }
    const { followUp, owed } = picked.target;
    // The student may still say why the last block was missed, which would change what this one is for.
    const { held, overdue } = undecided(courseId, c, ch.input, false);
    if (picked.kind === "held" || (owed && held.has(owed.questionId) && !overdue.has(owed.questionId))) return { state: "deciding" };
    return { state: "question", followUp };
  }

  /** For every topic of the course, its name and the types a question can be produced for now: not excluded, and with an angle that has material left and has not failed this run. */
  function usableSources(courseId: number, c: CourseState): Map<number, { name: string; sources: GenerationSource[] }> {
    const usable = new Map<number, { name: string; sources: GenerationSource[] }>();
    const map = angleMapOf(courseId);
    for (const topic of mapOf(db, courseId).topics) {
      const sources = topic.types
        .filter((t) => !t.excluded)
        .flatMap((t) => typeForGeneration(db, t.id) ?? [])
        .filter((source) => openTargets(courseId, c, source, map).length > 0);
      usable.set(topic.id, { name: topic.name, sources });
    }
    return usable;
  }

  // ---- retests ----
  //
  // The queue is in the database (`retest`), one row per question type, pointing at the missed block. Nothing about it is
  // kept in the session, so there is no "session end" to handle: a retest is due once RETEST_GAP blocks have been committed
  // since its miss, whenever those commits happen. One that was past its gap when the student stopped is served first next
  // time; one that was not becomes due by the same rule.
  //
  // A type stays on the queue until a block served as its retest is committed. Serving the retest block only marks the
  // block; a retest block that is skipped, swapped out by `open` or reported is no retest any more (see `skipQuestion`), the
  // type is still owed one, and it is given another block.

  /** Whether the focus lets blocks of the topic be served on their own. */
  const inFocus = (focus: Set<number>, topicId: number) => focus.size === 0 || focus.has(topicId);

  /**
   * The ready block that would be served as the retest: of its type, never skipped, still showable, and not the block the
   * retest is for. It may have been made before the miss: it is a different question all the same.
   */
  function retestBlock(courseId: number, retest: Retest): QuestionRow | null {
    return firstShowable(readyQuestions(db, courseId).filter((q) => q.typeId === retest.typeId && q.skippedAt === null && q.id !== retest.questionId));
  }

  /**
   * Whether the retest's gap has passed: RETEST_GAP blocks on other topics committed since the miss, or RETEST_GAP blocks of
   * any kind when no other topic the focus allows can produce a question.
   */
  function retestDue(courseId: number, c: CourseState, focus: Set<number>, retest: Retest): boolean {
    const others = [...usableSources(courseId, c)].some(([topicId, t]) => topicId !== retest.topicId && inFocus(focus, topicId) && t.sources.length > 0);
    return committedSince(db, courseId, retest.questionId, others ? retest.topicId : null) >= RETEST_GAP;
  }

  /**
   * The waiting retests that may be served or prepared now, the earliest miss first. A retest on a topic outside the focus,
   * or of a type that has since been excluded, waits.
   */
  function allowedRetests(courseId: number): Retest[] {
    const waiting = retestsOf(db, courseId);
    if (waiting.length === 0) return waiting;
    const focus = new Set(focusOf(db, courseId));
    const excluded = new Set(mapOf(db, courseId).topics.flatMap((t) => t.types.filter((ty) => ty.excluded).map((ty) => ty.id)));
    return waiting.filter((r) => inFocus(focus, r.topicId) && !excluded.has(r.typeId));
  }

  /** The ready block to serve now as a retest, with its queue entry: the first due retest that has one. */
  function dueRetest(courseId: number, c: CourseState): { retest: Retest; row: QuestionRow } | null {
    const focus = new Set(focusOf(db, courseId));
    for (const retest of allowedRetests(courseId)) {
      const row = retestBlock(courseId, retest);
      if (row && retestDue(courseId, c, focus, retest)) return { retest, row };
    }
    return null;
  }

  /**
   * The plan for the first waiting retest that has no ready block yet, so the block is there when the retest falls due. A
   * type that is excluded, failed this run or has nothing left to write on is passed over: its retest waits and costs
   * nothing. So is a type whose retest block is the one being answered: it needs another only if that one is put back.
   */
  function planRetest(courseId: number, c: CourseState): Plan | null {
    const waiting = allowedRetests(courseId);
    if (waiting.length === 0) return null;
    const usable = usableSources(courseId, c);
    const answering = currentQuestion(db, courseId);
    for (const retest of waiting) {
      const topic = usable.get(retest.topicId);
      const source = topic?.sources.find((s) => s.typeId === retest.typeId);
      if (!topic || !source || (answering?.retest && answering.typeId === retest.typeId) || retestBlock(courseId, retest)) continue;
      const planned = planOf(courseId, c, retest.topicId, topic.name, source, blocksOfType(db, courseId, retest.typeId), levelOf(courseId, retest.topicId));
      if (planned) return planned;
    }
    return null;
  }

  /**
   * Takes off the queue the retest that block `question` caused, because the block was reported or turned out right. The
   * queue holds one block per type, the first to call for the retest, so a later miss of the type left no trace on it. If
   * such a block exists the type stays queued and the retest is now for it: a committed block of the type (reported ones
   * are not committed) that needs a retest by `needsRetest`, with its stored hint and chat, and was committed after the
   * type's last committed retest block. Blocks before that one were answered for by it.
   */
  function dropRetestOf(question: QuestionRow): void {
    if (!retestsOf(db, question.courseId).some((r) => r.questionId === question.id)) return;
    const ofType = committedQuestionsOfTopic(db, question.courseId, question.topicId).filter((q) => q.typeId === question.typeId);
    const sinceRetest = ofType.slice(ofType.findLastIndex((q) => q.retest) + 1);
    const other = sinceRetest.find((q) => q.id !== question.id && needsRetest((q.result as Feedback | null)?.parts ?? [], withHint(q.result)));
    if (other) pointRetest(db, question.courseId, question.typeId, other.id);
    else dropRetestCausedBy(db, question.id);
  }

  /** Puts the block's type on the queue or takes off the retest the block caused, by `needsRetest`; returns which, for the feedback. Nothing in a course with an angle map. */
  function applyRetestRule(question: QuestionRow, parts: Feedback["parts"], hint: boolean): Pick<Feedback, "retestQueued"> {
    if (isMapped(question.courseId)) return {};
    const queued = needsRetest(parts, hint);
    if (queued) queueRetest(db, question.courseId, question.typeId, question.id);
    else dropRetestOf(question);
    return { retestQueued: queued };
  }

  /**
   * Puts a served block back as skipped. Help taken on it is not free: when hint rung 3 or 4 was shown on it or the side
   * chat was asked about it, its type goes on the retest queue (once, like any type), counted from the skip. The block
   * itself stays an ordinary skipped one. False, and no change, when the block is not being answered.
   */
  function putBack(question: QuestionRow): boolean {
    return db.transaction(() => {
      if (!skipQuestion(db, question.id, now())) return false;
      const helped = withHint({ hint: hintUse(question.block, question.hintsShown), chat: chatOf(db, question.id).some((e) => e.beforeCommit) });
      if (helped && !isMapped(question.courseId)) queueRetest(db, question.courseId, question.typeId, question.id);
      return true;
    })();
  }

  /**
   * Chooses the topic, type, figure and difficulty of the next block, among the focused topics when a focus is set; or why
   * no topic is usable.
   */
  function plan(courseId: number, c: CourseState): Plan | { none: string } {
    const focus = new Set(focusOf(db, courseId));
    const usable = usableSources(courseId, c);
    const usableTypes = new Map([...usable].map(([topicId, t]) => [topicId, t.sources]));
    const topicNames = new Map([...usable].map(([topicId, t]) => [topicId, t.name]));
    const levels = levelsOf(db, courseId);
    const topics = (left: Array<number | null>) => levels.map((l) => ({
      topicId: l.topicId, share: l.share, level: l.level,
      usable: (usableTypes.get(l.topicId)?.length ?? 0) > 0 && !left.includes(l.topicId) && (focus.size === 0 || focus.has(l.topicId)),
    }));
    const last = lastTopics(db, courseId, 1)[0] ?? null;
    const answering = currentQuestion(db, courseId)?.topicId ?? null;
    // Neither the newest block's topic nor the one being answered, so no prepared block depends on the answer in progress;
    // failing that, not the newest block's topic; failing that, any usable topic.
    const pick = (skip: number | null) => chooseTopic(topics([skip, last, answering]), null) ?? chooseTopic(topics([skip]), last);
    const topicId = pick(c.skip) ?? pick(null);
    c.skip = null;
    if (topicId === null) return { none: focus.size > 0 ? NO_FOCUSED_TOPIC : NO_TOPIC };

    const candidates = usableTypes.get(topicId)!.map((source) => ({ source, earlier: blocksOfType(db, courseId, source.typeId) }));
    const typeId = chooseType(candidates.map((t) => ({ typeId: t.source.typeId, references: t.source.references.length, servedCount: t.earlier.length })));
    const { source, earlier } = candidates.find((t) => t.source.typeId === typeId)!;
    return planOf(courseId, c, topicId, topicNames.get(topicId) ?? "", source, earlier, levels.find((l) => l.topicId === topicId)?.level ?? START_LEVEL)
      ?? { none: NO_TOPIC };
  }

  /**
   * Starts one production unless one is running: the requested type when one is waiting, else a waiting retest that has no
   * block yet, else by the focus and the topic rule. A block it produces is stored as ready, and the buffer keeps filling.
   * With an angle map it is the requested type, else what `planAhead` finds missing, which may be nothing; `movedOn` is
   * whether the student has asked for the next block.
   */
  function start(courseId: number, movedOn = false): void {
    const c = stateOf(courseId);
    if (c.running) return;
    const mapped = isMapped(courseId);
    const asked = c.request;
    c.request = null;
    let chosen: Plan | { none: string } | null;
    // Whether the block is for a waiting retest: nobody is waiting on it, so its failure is logged and not reported.
    let forRetest = false;
    const skipped = c.skip;
    try {
      if (mapped) {
        chosen = asked ? planAsked(courseId, c, asked) : planAhead(courseId, c, movedOn);
        if (chosen === null && !asked) return;
      } else {
        const retest = asked ? null : planRetest(courseId, c);
        forRetest = retest !== null;
        chosen = asked ? planRequest(courseId, c, asked) : retest ?? plan(courseId, c);
      }
      c.failure = null;
    } catch (error) {
      log(`preparing a question failed: ${messageOf(error)}`);
      if (asked) c.requestFailure = SOMETHING_WRONG;
      else c.failure = SOMETHING_WRONG;
      return;
    }
    if (chosen === null || "none" in chosen) {
      if (asked) c.requestFailure = NOTHING_LEFT;
      else c.failure = chosen?.none ?? NO_TOPIC;
      return;
    }
    const p = chosen;
    c.preparing = { topic: p.topicName, topicId: p.topicId, typeId: p.source.typeId, since: asked?.since ?? now(), requested: asked !== null };

    const run = async (): Promise<void> => {
      let stored = false;
      let again = false;
      // Whether the topic map was replaced while the block was being written. Its ids then say nothing about the new map.
      const mapGone = () => angleKindOf(db, p.angle.id, p.source.typeId) === null;
      /** Whether the angle left the map meanwhile: a block for it is kept, and is not served by itself. */
      const offMap = () => isMapped(courseId) && !anglesOf(db, courseId).some((a) => a.id === p.angle.id);
      /** The production gave no block: another angle of the type is tried if one is left, and only then has the type failed. */
      const noBlock = (reason: string): void => {
        if (mapGone()) {
          log(`the topic map was replaced while a question was being prepared for question type ${p.source.typeId}`);
          if (asked) c.requestFailure = SOMETHING_WRONG;
          else again = true;
          return;
        }
        c.failedAngles.add(p.angle.id);
        if (mapped && !asked) {
          c.failedInARow++;
          if (c.failedInARow < FAILED_IN_A_ROW && planAhead(courseId, c, movedOn) !== null) {
            log(`no block for angle ${p.angle.id}; the next choice goes on:\n${reason}`);
            again = true;
          } else {
            c.failedInARow = 0;
            c.failure = reason;
            c.failedTopicId = p.topicId;
          }
          return;
        }
        const source = typeForGeneration(db, p.source.typeId);
        if (source !== null && openTargets(courseId, c, source, angleMapOf(courseId)).length > 0) {
          log(`no block for angle ${p.angle.id} of question type ${p.source.typeId}; its other angles go on:\n${reason}`);
          if (asked) c.request ??= asked;
          again = true;
        } else if (asked) {
          c.requestFailure = reason;
        } else if (forRetest) {
          // The type has now failed, so its retest waits and is not tried again this run.
          log(`no retest block for question type ${p.source.typeId}:\n${reason}`);
          again = true;
        } else {
          c.failure = reason;
          c.failedTopicId = p.topicId;
        }
      };
      try {
        const produced = await produceBlock({
          db, source: p.source, figure: p.figure, difficulty: p.difficulty, avoid: p.earlier.map(summaryOf).reverse(), earlier: p.earlier,
          seed: p.seed, courseId, ask, angle: p.angle, figureUsedBefore: p.figureUsedBefore, ...(p.asked.length > 0 ? { asked: p.asked } : {}),
          ...(p.aim ? { brief: p.aim.brief } : {}),
        });
        c.overCeiling = false;
        if (produced.served) {
          addQuestion(db, {
            courseId, topicId: p.topicId, typeId: p.source.typeId, angleId: p.angle.id, figureId: produced.figureId, difficulty: p.difficulty, block: produced.served,
            secondsToProduce: produced.attempts.reduce((sum, a) => sum + a.seconds, 0), createdAt: now(), requested: asked !== null,
            ...(p.aim ? { purpose: p.aim.purpose, reason: p.aim.reason, followUp: p.aim.followUp } : {}),
          });
          c.failedTopicId = null;
          c.failedInARow = 0;
          if (asked && offMap()) c.request ??= asked;
          stored = true;
        } else if (produced.figureUsedUp && produced.figureId !== null && !mapGone()) {
          // Nothing new came out of this figure. It is not chosen again, and the type goes on with another figure, with
          // no figure, or not at all; nothing is reported, because nothing is wrong.
          markFigureUsedUp(db, p.source.typeId, produced.figureId);
          log(`figure ${produced.figureId} gave a repeat for question type ${p.source.typeId}; it is not used for that type again`);
          if (asked) c.request ??= asked;
          again = true;
        } else {
          noBlock(reasonsOf(produced.attempts));
        }
      } catch (error) {
        if (error instanceof OverCeiling) {
          c.overCeiling = true;
          // Asked for, so it waits for the ceiling rather than being dropped; a later ask still replaces it.
          if (asked) c.request ??= asked;
        } else {
          log(`preparing a question failed: ${messageOf(error)}`);
          c.overCeiling = false;
          noBlock(SOMETHING_WRONG);
        }
      }
      c.running = null;
      c.preparing = null;
      // The topic the student passed over stays passed over until a block comes of it.
      if (again) c.skip ??= skipped;
      if (stored || again || c.request) fill(courseId);
    };
    c.running = run().catch((error: unknown) => {
      c.running = null;
      c.preparing = null;
      log(`preparing a question failed: ${messageOf(error)}`);
    });
  }

  /** Whether the spend ceiling leaves no room for a new question now; as last known when it cannot be checked. */
  function noRoom(c: CourseState): boolean {
    try {
      return !hasRoomFor(db, "generate", now());
    } catch (error) {
      log(`checking the spend ceiling failed: ${messageOf(error)}`);
      return c.overCeiling;
    }
  }

  /**
   * Whether the spend ceiling, once it has refused a request, still leaves no room for a new question. Checked afresh on every
   * call, so the state clears as soon as the ceiling is raised or a new month starts.
   */
  function stillOver(c: CourseState): boolean {
    if (c.overCeiling) c.overCeiling = noRoom(c);
    return c.overCeiling;
  }

  /**
   * Ready blocks that may be served on their own, oldest first: not skipped, and asked for or on a focused topic (any topic
   * when no focus is set).
   */
  function servable(courseId: number): QuestionRow[] {
    const focus = new Set(focusOf(db, courseId));
    return readyQuestions(db, courseId).filter((q) => q.skippedAt === null && (q.requested || focus.size === 0 || focus.has(q.topicId)));
  }

  /**
   * Starts a production when a request waits, a waiting retest has no block yet, or fewer than BUFFER blocks are servable;
   * and the ceiling leaves room.
   */
  function fill(courseId: number): void {
    const c = stateOf(courseId);
    if (c.running || stillOver(c)) return;
    if (isMapped(courseId)) return start(courseId);
    if (c.request || servable(courseId).length < BUFFER || planRetest(courseId, c) !== null) start(courseId);
  }

  const figureExcluded = (row: QuestionRow): boolean => row.figureId !== null && figureFile(db, row.figureId)?.excluded === true;

  /** Whether the block's figure has since been excluded; such a block is never shown, and is marked reported. */
  function figureGone(row: QuestionRow): boolean {
    if (!figureExcluded(row)) return false;
    reportQuestion(db, row.id);
    return true;
  }

  /** The first of `rows` that can still be shown. */
  function firstShowable(rows: QuestionRow[]): QuestionRow | null {
    return rows.find((row) => !figureGone(row)) ?? null;
  }

  function serve(courseId: number, row: QuestionRow): NextResult {
    markServed(db, row.id, now());
    fill(courseId);
    return { state: "block", block: studentBlock({ ...row, status: "served" }) };
  }

  /** Serves the block as the retest of its type. The type stays on the queue until the block is committed: see `grade`. */
  function serveRetest(courseId: number, row: QuestionRow): NextResult {
    markRetest(db, row.id);
    return serve(courseId, { ...row, retest: true });
  }

  const secondsSince = (since: Date) => Math.max(0, Math.floor((now().getTime() - since.getTime()) / 1000));

  function takeFailure(c: CourseState): NextResult {
    const reason = c.failure ?? SOMETHING_WRONG;
    c.failure = null;
    return { state: "failed", reason };
  }

  function next(courseId: number, leaving?: number): NextResult {
    const c = stateOf(courseId);
    // Before the choice, so that the follow-up waits for the cause. The answer does not wait for the request.
    if (leaving !== undefined) diagnoseOnLeaving(courseId, leaving);
    const current = currentQuestion(db, courseId);
    if (current) {
      // A failure stays to be reported; production starts again on the next commit.
      if (c.failure === null) fill(courseId);
      return { state: "block", block: studentBlock(current) };
    }
    const asked = askedFor(courseId);
    if (asked) return serve(courseId, withReason(asked, ASKED_FOR));
    if (c.requestFailure !== null) {
      const reason = c.requestFailure;
      c.requestFailure = null;
      return { state: "failed", reason };
    }
    // A block was asked for and is still to come: the wait is for it, not for whatever else is ready.
    if (c.request || c.preparing?.requested) {
      if (!c.running) {
        if (stillOver(c)) return { state: "over ceiling" };
        start(courseId);
        if (!c.running) return next(courseId);
      }
      const r = c.preparing?.requested ? c.preparing : c.request!;
      return { state: "preparing", topic: "topic" in r ? r.topic : r.topicName, sinceSeconds: secondsSince(r.since) };
    }
    if (isMapped(courseId)) return nextOnMap(courseId, c);
    const due = dueRetest(courseId, c);
    if (due) return serveRetest(courseId, due.row);
    // Ready blocks are not held back for a retest that is not due yet: one of its type may be served before then as an
    // ordinary block, and the retest takes a later one.
    const ready = firstShowable(servable(courseId));
    if (ready) return serve(courseId, ready);
    if (!c.running) {
      if (c.failure !== null) return takeFailure(c);
      if (stillOver(c)) return { state: "over ceiling" };
      start(courseId);
      if (!c.running) return takeFailure(c);
    }
    const preparing = c.preparing!;
    return { state: "preparing", topic: preparing.topic, sinceSeconds: secondsSince(preparing.since) };
  }

  /**
   * `askedChat` is whether a chat exchange sent before the commit was stored when the commit arrived. It is read then, not
   * after grading: a reply that lands while the answers are being graded came too late to help with them.
   */
  async function grade(courseId: number, question: QuestionRow, answers: Answer[], askedChat: boolean): Promise<Feedback | NotCurrent> {
    const graded = await gradeBlock({ block: question.block, answers, courseId, ask });
    const result = db.transaction((): Feedback | NotCurrent => {
      // Read again: the question may have been committed or reported while it was being graded.
      const fresh = questionById(db, question.id);
      if (fresh?.status === "committed") return fresh.result as Feedback;
      if (fresh?.status !== "served") return NOT_CURRENT;
      const topic = levelsOf(db, courseId).find((l) => l.topicId === question.topicId);
      const before = topic?.level ?? START_LEVEL;
      // No rung is shown while a commit is being graded (see `hint`), so the fresh row has every rung the student saw.
      const used = hintUse(fresh.block, fresh.hintsShown);
      const helped = withHint({ hint: used, chat: askedChat });
      const moved = applyEvidence(
        { level: before, streak: topic?.streak ?? [] },
        { evidence: graded.evidence, typeId: question.typeId, difficulty: question.difficulty, ...(helped ? { hint: true } : {}) },
        singleType(courseId, question.topicId),
      );
      const parts = question.block.parts.map((part, i) => feedbackPart(part, answers.find((a) => a.label === part.label), graded.parts[i]!));
      // A committed retest block is what takes its type off the queue. The usual rule then runs on the block itself, so a
      // retest that is missed again leaves the type queued once, now for this block.
      if (fresh.retest) dropRetest(db, courseId, question.typeId);
      const feedback: Feedback = {
        questionId: question.id, evidence: graded.evidence, parts, level: { topic: topic?.name ?? "", before, after: moved.level },
        ...applyRetestRule(question, parts, helped), ...(used ? { hint: used } : {}), ...(askedChat ? { chat: true as const } : {}),
      };
      commitQuestion(db, question.id, answers, feedback, now());
      setLevel(db, courseId, question.topicId, moved.level, moved.streak);
      return feedback;
    })();
    if (!("error" in result)) fill(courseId);
    return result;
  }

  // ---- why parts were missed ----

  /** The view of a committed block's diagnosis, or null in a course with no angle map and when no part was missed or is still to be marked. */
  function diagnosisView(question: QuestionRow): DiagnosisView | null {
    if (question.status !== "committed" || !anglesOf(db, question.courseId).some((a) => a.mapped)) return null;
    const stored = diagnosesOf(db, question.id);
    const parts = missedParts(question).map(({ label }): DiagnosisView["parts"][number] => {
      const d = stored.get(label);
      const nothing = { cause: null, confident: null, description: null, prerequisite: null };
      if (!d) return { label, state: "open", line: null, ...nothing };
      // One that waits for a request this run did not make was cut off by a restart.
      if (d.state === "waiting" && stateOf(question.courseId).diagnoses.has(question.id)) return { label, state: "pending", line: d.line, ...nothing };
      const name = d.prerequisiteAngleId === null ? null : angleName(db, d.prerequisiteAngleId);
      return {
        label, state: d.state === "waiting" ? "failed" : d.state, line: d.line, cause: d.cause, confident: d.confident, description: d.description,
        prerequisite: name === null ? null : { angleId: d.prerequisiteAngleId!, name },
      };
    });
    const unmarked = (question.result as Feedback).parts?.filter((p) => isSelfMarked(question, p.label) && !isMarked(question, p)).map((p) => p.label) ?? [];
    return parts.length + unmarked.length === 0 ? null : { parts, unmarked };
  }

  /**
   * Stored feedback as the page gets it: with the block's diagnosis as it is now, and why the block was given. A retest queued
   * before the course had an angle map is not spoken of, as the queue is not used any more.
   */
  function forStudent(stored: Feedback): Feedback {
    const question = questionById(db, stored.questionId);
    if (question?.status !== "committed") return stored;
    const { retestQueued: _, ...rest } = stored;
    const feedback: Feedback = isMapped(question.courseId) ? rest : stored;
    const diagnosis = diagnosisView(question);
    return { ...feedback, ...(diagnosis ? { diagnosis } : {}), ...(question.reason === null ? {} : { blockReason: question.reason }) };
  }

  async function diagnose(courseId: number, questionId: number, lines: Map<string, string>): Promise<DiagnosisView | NotAllowed | BadLabel> {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || diagnosisView(question) === null) return NOT_ALLOWED;
    const missed = missedParts(question);
    if ([...lines.keys()].some((label) => !missed.some((p) => p.label === label))) return BAD_LABEL;
    if (missed.length === 0) return NOT_ALLOWED;

    const stored = diagnosesOf(db, questionId);
    const fresh = missed.filter((p) => !stored.has(p.label) && (stored.size === 0 || lines.has(p.label)));
    if (fresh.length > 0) {
      const mayAsk = ![...stored.values()].some((d) => d.asked);
      const claims = fresh.map((p) => ({ label: p.label, line: lines.get(p.label) ?? "", asked: mayAsk && hasSignal(p, lines.get(p.label)) }));
      // The lines are stored before the request goes out, so whatever becomes of it they are kept and it is not made again.
      if (claimDiagnoses(db, questionId, claims, now()) && claims.some((l) => l.asked)) {
        const names = namesOf(courseId).get(question.typeId);
        const typed = new Map([...[...stored].map(([label, d]): [string, string] => [label, d.line]), ...claims.map((l): [string, string] => [l.label, l.line])]);
        const input = {
          question, topic: names?.topic ?? "", type: names?.type ?? "", lines: typed, angles: partAngleDetails(db, courseId, questionId),
          figurePath: figurePathOf(question),
        };
        const since = now();
        const run = diagnoseBlock(input, ask, log).then((found) => settleDiagnoses(db, questionId, found)).finally(() => c.diagnoses.delete(questionId));
        c.diagnoses.set(questionId, { run, since });
      }
    }
    await c.diagnoses.get(questionId)?.run;
    // What follows the miss can be written now.
    if (fresh.length > 0 && isMapped(courseId) && c.failure === null) fill(courseId);
    const after = questionById(db, questionId);
    return (after && diagnosisView(after)) ?? NOT_ALLOWED;
  }

  /**
   * Whether moving on from the block's feedback may have its misses explained from the choices made: it is the last block
   * committed, given with the map (a block from before it has no reason stored), none is being answered, nothing has been
   * submitted for it, no part is still to be marked, and a wrong choice on an angle now on the map has a named mistake.
   */
  function explainsItself(courseId: number, questionId: number): boolean {
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || question.reason === null || currentQuestion(db, courseId)) return false;
    const view = diagnosisView(question);
    if (view === null || view.unmarked.length > 0 || diagnosesOf(db, questionId).size > 0) return false;
    // A reported block still shows that the student has gone past this one.
    const at = (q: QuestionRow) => new Date(q.committedAt!).getTime();
    if (questionsOfCourse(db, courseId).some((q) => q.committedAt !== null && (at(q) > at(question) || (at(q) === at(question) && q.id > questionId)))) return false;
    const angles = partAnglesOfQuestion(db, questionId);
    const here = new Set(anglesOf(db, courseId).map((a) => a.id));
    return missedParts(question).some((p) => hasSignal(p, undefined) && here.has(angles[p.label]!));
  }

  function diagnoseOnLeaving(courseId: number, questionId: number): void {
    if (!explainsItself(courseId, questionId)) return;
    // The lines are stored and the request is out by the time this returns; see `diagnose`.
    diagnose(courseId, questionId, new Map()).catch((error: unknown) => log(`a diagnosis failed: ${messageOf(error)}`));
  }

  function decline(courseId: number, questionId: number, label: string): DiagnosisView | NotAllowed {
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || diagnosisView(question) === null || !declineDiagnosis(db, questionId, label)) return NOT_ALLOWED;
    if (stateOf(courseId).failure === null) fill(courseId);
    return diagnosisView(question)!;
  }

  async function commit(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | NotCurrent> {
    const result = await commitOnce(courseId, questionId, answers);
    return "error" in result ? result : forStudent(result);
  }

  async function commitOnce(courseId: number, questionId: number, answers: Answer[]): Promise<Feedback | NotCurrent> {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId) return NOT_CURRENT;
    const pending = c.commits.get(questionId);
    if (pending) return pending;
    if (question.status === "committed") return question.result as Feedback;
    if (question.status !== "served") return NOT_CURRENT;
    const grading = grade(courseId, question, answers, chatOf(db, questionId).some((e) => e.beforeCommit));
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
      state = applyEvidence(state, { evidence, typeId: row.typeId, difficulty: row.difficulty, ...(withHint(row.result) ? { hint: true } : {}) }, topic);
      if (row.id === around) found = { before, after: state.level };
    }
    setLevel(db, courseId, topicId, state.level, state.streak);
    return found ?? { before: state.level, after: state.level };
  }

  function report(courseId: number, questionId: number): { ok: boolean } {
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId) return { ok: false };
    if (question.status === "served") {
      // A retest block that is reported leaves its type on the queue. The block may itself be what a retest is for: one
      // skipped after help and opened again.
      db.transaction(() => {
        reportQuestion(db, questionId);
        dropRetestOf(question);
      })();
      return { ok: true };
    }
    if (question.status === "committed") {
      db.transaction(() => {
        reportQuestion(db, questionId);
        dropRetestOf(question);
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
    if (part.selfMarked) return forStudent(stored);
    const c = stateOf(courseId);
    const result = db.transaction((): Feedback => {
      const parts = stored.parts.map((p) => (p.label === label
        ? { ...p, right, reason: right ? SELF_MARKED.right : SELF_MARKED.wrong, selfMarked: true }
        : p));
      const evidence = parts.some((p) => p.reason === NOT_GRADED) ? "neutral" : evidenceOf(parts.map((p) => p.right));
      // Stored before the replay, which reads each block's evidence from its stored result.
      setQuestionResult(db, questionId, { ...stored, evidence, parts });
      const { before, after } = recomputeLevel(courseId, question.topicId, questionId);
      const feedback: Feedback = { ...stored, evidence, parts, level: { ...stored.level, before, after }, ...applyRetestRule(question, parts, withHint(stored)) };
      setQuestionResult(db, questionId, feedback);
      return feedback;
    })();
    // A retest that has just been queued gets its block prepared.
    if (c.failure === null) fill(courseId);
    return forStudent(result);
  }

  function hint(courseId: number, questionId: number, label: string): HintResult | NotCurrent | BadLabel {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    // Not while its answers are being graded: the commit stores the rungs shown, and none may be added behind it.
    if (!question || question.courseId !== courseId || question.status !== "served" || c.commits.has(questionId)) return NOT_CURRENT;
    const part = question.block.parts.find((p) => p.label === label);
    if (!part) return BAD_LABEL;
    const rungs = part.hints?.length ?? 0;
    const count = rungs === 0 ? 0 : showNextHint(db, questionId, label, rungs);
    if (count === null) return NOT_CURRENT;
    const shown = shownHints(part, count);
    return { label, ...shown, more: shown.left > 0 };
  }

  /** The figure's image file when the block has a figure and the file is there. */
  function figurePathOf(row: QuestionRow): string | null {
    const path = row.figureId === null ? null : figureFile(db, row.figureId)?.imagePath ?? null;
    return path !== null && existsSync(path) ? path : null;
  }

  async function chat(courseId: number, questionId: number, message: string): Promise<ChatResult | ChatRefused> {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || (question.status !== "served" && question.status !== "committed")) return { error: "not allowed" };
    // One message at a time, and none while the block's answers are being graded: the block is between the two states.
    if (c.chats.has(questionId) || c.commits.has(questionId)) return { error: "busy" };
    const beforeCommit = question.status === "served";
    const common = {
      figurePath: figurePathOf(question), toolkit: typeForGeneration(db, question.typeId)?.toolkit ?? [], earlier: chatOf(db, questionId), message, courseId,
    };
    const view = studentBlock(question);
    // Two builders, chosen by the stored status alone. The one for a block not yet committed is given the student's view
    // and never the stored block.
    const request = beforeCommit
      ? chatRequestBeforeCommit({ ...common, block: view })
      : chatRequestAfterCommit({ ...common, topic: view.topic, type: view.type, block: question.block, feedback: question.result as Feedback });
    c.chats.add(questionId);
    try {
      let reply: string | null;
      try {
        reply = chatReplyOf(await ask(request));
      } catch (error) {
        if (error instanceof OverCeiling) return { error: "over ceiling" };
        if (error instanceof StoppedEarly || error instanceof ReplyNotJson) return { error: "bad reply" };
        throw error;
      }
      if (reply === null) return { error: "bad reply" };
      if (questionById(db, questionId) === null) return { error: "not allowed" };
      // The student may have committed while the reply was on its way. The reply was built without the key, so it is safe
      // to show. It is stored as sent before the commit, because it was; but the block is already graded, and its evidence,
      // level and retest stay as they were: `commit` counts only the exchanges stored when it arrived.
      addChatExchange(db, { questionId, asked: message, reply, at: now(), beforeCommit });
      return { reply, exchanges: turnsOf(chatOf(db, questionId)) };
    } finally {
      c.chats.delete(questionId);
    }
  }

  function skipTopic(courseId: number): void {
    const c = stateOf(courseId);
    if (c.running) return;
    c.skip = c.failedTopicId;
    c.failure = null;
    fill(courseId);
  }

  function skip(courseId: number, questionId: number): NextResult | NotCurrent {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || c.commits.has(questionId)) return NOT_CURRENT;
    if (!putBack(question)) return NOT_CURRENT;
    return next(courseId);
  }

  function setFocus(courseId: number, topicIds: number[]): void {
    const c = stateOf(courseId);
    storeFocus(db, courseId, topicIds);
    // The old focus's failure says nothing about the new one.
    if (c.failure === NO_FOCUSED_TOPIC) c.failure = null;
    if (c.failure === null) fill(courseId);
  }

  function open(courseId: number, questionId: number): Opened | NotFound | NotCurrent {
    const c = stateOf(courseId);
    const question = questionById(db, questionId);
    if (!question || question.courseId !== courseId || question.status === "reported") return NOT_FOUND;
    if (question.status === "committed") return { state: "done", block: studentBlock(question), feedback: forStudent(question.result as Feedback) };
    if (question.status === "served") return { state: "block", block: studentBlock(question) };
    if (figureGone(question)) return NOT_FOUND;
    const current = currentQuestion(db, courseId);
    // Answers being graded are not thrown away by a swap.
    if (current && c.commits.has(current.id)) return NOT_CURRENT;
    db.transaction(() => {
      for (let served = currentQuestion(db, courseId); served; served = currentQuestion(db, courseId)) putBack(served);
      markServed(db, questionId, now());
    })();
    const given = withReason(question, CHOSEN);
    fill(courseId);
    return { state: "block", block: studentBlock({ ...given, status: "served" }) };
  }

  function request(courseId: number, typeId: number): NextResult | BadType {
    const c = stateOf(courseId);
    const topic = mapOf(db, courseId).topics.find((t) => t.types.some((ty) => ty.id === typeId));
    const type = topic?.types.find((ty) => ty.id === typeId);
    if (!topic || !type || whyNot(courseId, c, type) !== null) return BAD_TYPE;
    c.request = { typeId, topicId: topic.id, topicName: topic.name, since: now() };
    c.requestFailure = null;
    fill(courseId);
    return next(courseId);
  }

  /**
   * Why no question of the type can be asked for, or null. A type whose production ended with no block in this server run
   * is not offered again until a restart, so the student is not invited to pay for more attempts that will likely fail.
   */
  function whyNot(courseId: number, c: CourseState, type: { id: number; excluded: boolean }, map: AngleMap = angleMapOf(courseId)): QuestionList["topics"][number]["types"][number]["why"] {
    if (type.excluded) return "excluded";
    const source = typeForGeneration(db, type.id);
    if (source === null || source.references.length === 0) return "no reference questions";
    if (targetsFor(courseId, source, map).length === 0) {
      const ofType = map.angles.filter((a) => a.typeId === type.id);
      if (!ofType.some((a) => !a.mapped || source.references.some((q) => q.parts.some((p) => map.partAngles.get(p.id) === a.id)))) return "no reference questions";
      return targetsOf(source, ofType, map.partAngles, new Map(), new Set()).length === 0 ? "no usable figure" : "every figure used";
    }
    if (openTargets(courseId, c, source, map).length === 0) return "could not produce a question just now";
    return null;
  }

  function questions(courseId: number): QuestionList {
    const c = stateOf(courseId);
    const focus = new Set(focusOf(db, courseId));
    const levels = new Map(levelsOf(db, courseId).map((l) => [l.topicId, l]));
    const rows = questionsOfCourse(db, courseId);
    const statusOf = (q: QuestionRow) => (q.status === "ready" ? (q.skippedAt === null ? "new" : "skipped")
      : q.status === "served" ? "current" : q.status === "committed" ? "done" : "reported") as QuestionList["topics"][number]["types"][number]["questions"][number]["status"];
    const waiting = new Set(isMapped(courseId) ? [] : retestsOf(db, courseId).map((r) => r.typeId));
    // The retest being answered is not waiting.
    const answering = currentQuestion(db, courseId);
    if (answering?.retest) waiting.delete(answering.typeId);
    const angleMap = angleMapOf(courseId);
    const topics = mapOf(db, courseId).topics.map((topic) => ({
      topicId: topic.id, name: topic.name, level: levels.get(topic.id)?.level ?? START_LEVEL, share: levels.get(topic.id)?.share ?? 0,
      focused: focus.has(topic.id),
      types: topic.types.map((type) => {
        const why = whyNot(courseId, c, type, angleMap);
        return {
          typeId: type.id, name: type.name, canGenerate: why === null, why, retest: waiting.has(type.id) && !type.excluded,
          questions: rows.filter((q) => q.typeId === type.id).map((q) => {
            const evidence = q.status === "committed" ? (q.result as { evidence?: unknown } | null)?.evidence : null;
            return {
              questionId: q.id, status: statusOf(q), difficulty: q.difficulty, preview: previewOf(q.block), createdAt: q.createdAt,
              committedAt: q.status === "committed" ? q.committedAt : null, evidence: isEvidence(evidence) ? evidence : null,
            };
          }),
        };
      }),
    }));
    topics.sort((a, b) => b.share - a.share || a.topicId - b.topicId);
    return { topics, preparing: c.preparing ? { typeId: c.preparing.typeId, topicId: c.preparing.topicId } : null };
  }

  async function idle(): Promise<void> {
    for (;;) {
      const running = [...courses.values()].flatMap((c) => (c.running ? [c.running] : []));
      if (running.length === 0) return;
      await Promise.all(running);
    }
  }

  return { next, commit, report, selfMark, hint, chat, diagnose, declineDiagnosis: decline, skipTopic, skip, setFocus, open, request, questions, upcoming, idle };
}
