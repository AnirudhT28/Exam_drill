import type { Block, Difficulty } from "./drill/block.js";
/** [x0, y0, x1, y1] in fractions of the page, origin top left. */
export type Box = [number, number, number, number];

export type Kind = "choice" | "value" | "expression" | "self_marked";

export type Effort = "low" | "medium";

export type ExtractedFigure = { page: number; box: Box; source: "region" | "model"; slots: string[] };
export type ExtractedPart = { label: string; prompt: string; kind: Kind; choices: string[]; points: number | null; figures: ExtractedFigure[] };
export type ExtractedQuestion = { ref: string; firstNumber: number; setup: string; parts: ExtractedPart[]; figures: ExtractedFigure[] };
export type PaperFacts = { format: string; timeLimitMinutes: number | null; allowedAids: string };
export type ExamMap = { topics: Array<{ name: string; toolkit: string[]; usualMistakes: string[]; types: Array<{ name: string; questionKeys: string[] }> }> };

export type Verdict = "ok" | "two_figures" | "unsettled" | "not_a_figure";
export type StoredFigure = { id: number; questionId: number; partId: number | null; position: number; page: number; box: Box; startBox: Box; source: "region" | "model"; slots: string[]; verdict: Verdict | null; reason: string | null; imagePath: string | null; printed: string[] | null; description: string | null; marked: boolean; excluded: boolean };
export type StoredPart = { id: number; questionId: number; position: number; label: string; prompt: string; kind: Kind; choices: string[]; points: number | null; officialAnswer: string | null; officialSteps: string[] | null; answerLegible: boolean | null; unofficialAnswer: string | null; mistakes: Array<{ choice: string; mistake: string }> | null; figures: StoredFigure[] };
export type StoredQuestion = { id: number; paperId: number; position: number; ref: string; firstNumber: number; setup: string; typeId: number | null; parts: StoredPart[]; figures: StoredFigure[] };

/** What generating a question block needs to know about one question type. */
export type GenerationSource = {
  typeId: number; typeName: string; topicName: string; toolkit: string[]; usualMistakes: string[];
  /** Every part kind seen in the type's source questions. */
  kinds: Kind[];
  /** Source questions on papers that are not excluded and have no error, most recent paper first. */
  references: StoredQuestion[];
  /** Usable figures of those questions: image present, not marked, verdict not "not_a_figure". */
  figures: StoredFigure[];
  /** True when any reference has a figure row, usable or not. */
  needsFigure: boolean;
  /** The references that have no figure row at all; a question written from these alone needs no figure. */
  plain: StoredQuestion[];
};

/**
 * One distinct idea inside a question type. `mapped` is false for the angle that stands for a whole type with no angle map.
 * `requires` is the ids of the angles a student needs first.
 */
export type Angle = { id: number; typeId: number; name: string; description: string; mistakes: string[]; mapped: boolean; requires: number[] };

export type Evidence = "correct" | "miss" | "neutral";
/** One block in a topic's recent evidence. `hint` is true when it was answered after hint rung 3 or 4; absent means no hint. */
export type StreakEntry = { evidence: Evidence; typeId: number; difficulty: Difficulty; hint?: boolean };
/**
 * What a block is for: `first` is a plain question on its angle, `recheck` looks again at one that was right earlier, and the
 * rest answer a miss.
 */
export type Purpose = "first" | "recognise" | "setup" | "check" | "stepback" | "variation" | "recheck";
export type QuestionStatus = "ready" | "served" | "committed" | "reported";
export type QuestionRow = {
  id: number; courseId: number; topicId: number; typeId: number; figureId: number | null; difficulty: Difficulty;
  /** The angle it was written for. Not for the page: before the commit it would be a cue. */
  angleId: number;
  /** Not for the page before the commit either. */
  purpose: Purpose;
  /** Why it was chosen, for the student. Not for the page before the commit; null when the older rules gave it. */
  reason: string | null;
  /** Whether it follows up a miss: all of these the page may be told before the commit. */
  followUp: boolean;
  block: Block; status: QuestionStatus; createdAt: string; servedAt: string | null; committedAt: string | null;
  /** When the student last skipped it; a skipped ready question is only opened by choice. */
  skippedAt: string | null;
  /** Produced because the student asked for its question type. */
  requested: boolean;
  /** Served as a retest of a question type the student got something wrong on. */
  retest: boolean;
  /** How many hint rungs have been shown on each part, by part label; a part not named has had none. */
  hintsShown: Record<string, number>;
  secondsToProduce: number; answers: unknown | null; result: unknown | null;
};

/** One exchange of the side chat on a question: what the student typed, the reply, when, and whether it was sent before the commit. */
export type ChatExchange = { asked: string; reply: string; at: string; beforeCommit: boolean };

/** A question type waiting on the retest queue, with its topic and the block that put it there. */
export type Retest = { typeId: number; topicId: number; questionId: number };

/** One planned question of a prepared set. `plain` means it is written without a figure from the type's figure-less references. */
export type SetItem = {
  key: string; topicId: number; typeId: number; figureId: number | null; plain: boolean; difficulty: Difficulty; seed: number;
  /** The angle it is written for; absent in sets stored before angles, whose questions go on the whole-type angle. */
  angleId?: number;
  /** What it is for, and why it was planned; absent in a course with no angle map. */
  purpose?: Purpose; reason?: string;
  /** Which of the type's references lead the request, so questions of one type in a set start from different ones. */
  turn: number;
  state: "writing" | "checking" | "ready" | "dropped";
  why: string | null; block: Block | null; order: number[][] | null; questionId: number | null;
  /** While checking: whether the checker agreed with the key, once that is decided; kept so a retry does not ask the judge again. */
  agreed?: boolean;
};
export type SetStage = "writing" | "checking" | "done" | "stopped";
export type SetRow = {
  id: number; courseId: number; stage: SetStage; remoteId: string | null; items: SetItem[]; asked: number; ready: number; reserve: number;
  createdAt: string; finishedAt: string | null; note: string | null;
};

/** Why a part was missed; `unknown` is an ordinary result. */
export type Cause = "method" | "setup" | "slip" | "prerequisite" | "misread" | "unknown";
/** `description` names the mistake and is null when the cause is `unknown`; `prerequisiteAngleId` is only ever set for `prerequisite`. */
export type Diagnosis = { cause: Cause; description: string | null; confident: boolean; prerequisiteAngleId: number | null };
/** See the `diagnosis` table. */
export type DiagnosisState = "waiting" | "done" | "failed" | "declined";
/** The stored diagnosis of one missed part, with the student's line exactly as typed. */
export type DiagnosisRow = Diagnosis & { line: string; state: DiagnosisState; asked: boolean };
/** What an angle is, for a request about it, with the angles needed first. */
export type PartAngle = { name: string; description: string; mistakes: string[]; requires: Array<{ id: number; name: string; description: string }> };
