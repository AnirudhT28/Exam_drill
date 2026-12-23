/** The shapes the drill API sends, as in server/src/drill/session.ts and server/src/http/app.ts. */

export type Kind = "choice" | "value" | "expression" | "self_marked";
export type Difficulty = "easy" | "exam" | "stretch";

/** `mapped`: whether the course has an angle map. */
export type Course = { id: number; name: string; topics: number; questions: number; mapped: boolean };
export type MapTopic = {
  topicId: number; name: string; share: number; level: number;
  /** How many of the topic's angles are mastered, of all it has. Absent in a course without an angle map. */
  mastery?: { mastered: number; total: number };
};
/** `focus` holds the topic ids the student chose to drill; empty means every topic. */
export type CourseMap = { topics: MapTopic[]; spentThisMonth: number; ceiling: number; focus: number[] };

/** The hint rungs of a part shown so far, in order, and how many more can be asked for (0 when the part has none). */
export type ShownHints = { shown: string[]; left: number };
export type StudentPart = { label: string; kind: Kind; prompt: string; choices: string[]; unit: string; hints: ShownHints };
/** One line of a question's side chat: the student's message or the reply to it, and whether it was sent before the answers were checked. */
export type ChatTurn = { role: "student" | "tutor"; text: string; beforeCommit: boolean };
export type StudentBlock = {
  questionId: number; topic: string; type: string; difficulty: Difficulty; figure: { id: number } | null; setup: string;
  parts: StudentPart[];
  /** Whether this is a retest: a new question of a type the student got something wrong on earlier. */
  retest: boolean;
  /**
   * Whether this follows up an earlier miss. Only in a course with an angle map, where `retest` is always false. Which miss,
   * and what the question is for, is not known here until the answers are checked.
   */
  followUp?: boolean;
  /** The question's side chat so far, oldest first. */
  chat: ChatTurn[];
};
export type FeedbackPart = {
  label: string; right: boolean; reason: string; yourAnswer: string; correctAnswer: string; mistake: string | null; steps: string[];
  decidingStep: string;
  /** Absent from feedback stored before the indexes were added. */
  correctChoice?: number | null; yourChoice?: number | null; selfMarked?: boolean;
};
export type Cause = "method" | "setup" | "slip" | "prerequisite" | "misread" | "unknown";
/**
 * Why one missed part was missed. `open`: nothing submitted yet. `pending`: the request is out. The rest are final; `failed`
 * and `declined` always have the cause `unknown`, and `done` may.
 */
export type DiagnosisPart = {
  label: string; state: "open" | "pending" | "done" | "failed" | "declined";
  /** What the student typed, exactly; null while `open`. */
  line: string | null;
  /** Null while `open` or `pending`. */
  cause: Cause | null; confident: boolean | null;
  /** The mistake in one sentence; null when the cause is unknown. */
  description: string | null;
  /** The missing earlier skill, when it is one on the map. */
  prerequisite: { angleId: number; name: string } | null;
};
/** The missed parts of a marked question, and the written parts the student has still to mark. */
export type Diagnosis = { parts: DiagnosisPart[]; unmarked: string[] };
export type Feedback = {
  questionId: number; evidence: "correct" | "miss" | "neutral"; parts: FeedbackPart[];
  level: { topic: string; before: number; after: number };
  /** Whether this question put its type on the retest queue. Absent from feedback stored before retests. */
  retestQueued?: boolean;
  /** The deepest hint rung shown before the answers were checked, and the part it was on. Absent when no hint was shown. */
  hint?: { rung: number; label: string };
  /** True when the student asked the side chat before the answers were checked, which counts as help. Absent otherwise. */
  chat?: true;
  /** Why the missed parts were missed. Absent in a course without an angle map, and when there is nothing to ask. */
  diagnosis?: Diagnosis;
  /** Why the student was given this question, in full. Absent in a course without an angle map, and when no reason is on record. */
  blockReason?: string;
};
export type NextResult =
  | { state: "block"; block: StudentBlock }
  | { state: "preparing"; topic: string; sinceSeconds: number }
  | { state: "failed"; reason: string }
  | { state: "over ceiling" }
  /** With an angle map only: nothing in the focus needs a question before `until` (ISO), when the first check is due. */
  | { state: "waiting"; until: string }
  /** With an angle map only: everything in the focus is mastered. */
  | { state: "mastered" };

/** `choice` is the 0-based index in the order the choices were shown. */
export type Answer = { label: string; choice?: number; text?: string; selfMark?: boolean };

export type CommitResult =
  | { state: "marked"; feedback: Feedback }
  | { state: "over ceiling" }
  | { state: "not current" };

export type SelfMarkResult = { state: "marked"; feedback: Feedback } | { state: "not allowed" };

/** The diagnosis as it is now; or this question takes none. */
export type DiagnosisResult = { state: "diagnosed"; diagnosis: Diagnosis } | { state: "not allowed" };

export type SkipResult = NextResult | { state: "not current" };

/** One more hint rung of a part, with the ones before it; or the question is no longer the one being answered. */
export type HintResult = ({ state: "shown"; label: string } & ShownHints) | { state: "not current" };

/**
 * The side chat's reply with the question's whole chat; or why there is none: the month's spend limit is reached, the
 * question cannot be asked about just now (another message is on its way, or it is closed), or the reply was unusable.
 */
export type ChatResult =
  | { state: "replied"; reply: string; exchanges: ChatTurn[] }
  | { state: "over ceiling" }
  | { state: "not allowed" }
  | { state: "no reply" };

/** A question opened from the list: one to answer, a done one with its stored feedback, or why it could not be opened. */
export type OpenResult =
  | { state: "block"; block: StudentBlock }
  | { state: "done"; block: StudentBlock; feedback: Feedback }
  | { state: "not found" }
  | { state: "not current" };

export type Evidence = Feedback["evidence"];
export type QuestionStatus = "new" | "skipped" | "current" | "done" | "reported";
export type ListedQuestion = {
  questionId: number; status: QuestionStatus; difficulty: Difficulty; preview: string; createdAt: string; committedAt: string | null;
  evidence: Evidence | null;
};
export type ListedType = {
  typeId: number; name: string; canGenerate: boolean;
  /** Whether a retest of the type is waiting. */
  retest: boolean;
  why: "excluded" | "no reference questions" | "no usable figure" | "every figure used" | "could not produce a question just now" | null;
  questions: ListedQuestion[];
};
export type ListedTopic = { topicId: number; name: string; level: number; share: number; focused: boolean; types: ListedType[] };
export type QuestionList = { topics: ListedTopic[]; preparing: { typeId: number; topicId: number } | null };

/** A set of questions prepared ahead at half price. `planned` is how many it is writing; `dropped` did not pass. */
export type SetStatus = {
  id: number; stage: "writing" | "checking" | "done" | "stopped"; asked: number; planned: number; ready: number; dropped: number;
  startedAt: string; finishedAt: string | null;
};
/** The newest set, the most questions a set may hold, how many the spend limit leaves room for, and the likely dollars for each. */
export type SetInfo = { set: SetStatus | null; max: number; fits: number; likelyEach: number };
export type StartSetResult = { state: "started" | "already preparing" | "nothing to prepare" | "over ceiling"; info: SetInfo };

/** Where the student stands on one angle; in a course with no angle map, on one question type. */
export type ProgressAngle = {
  angleId: number; name: string; topicId: number; topic: string; typeId: number; type: string;
  /** Its question type's share of the exam; angles of one type have the same. */
  share: number;
  state: "unseen" | "learning" | "shaky" | "mastered";
  /** The parts answered on it that have a mark. */
  attempts: number;
  /**
   * How many different mistakes were made on it twice or more. Null is not 0: it is not told while a question is being answered,
   * nor, while `mistakesPartial`, on any angle with none to show.
   */
  recurring: number | null;
};
/** A mistake made twice or more. `angleId` is null when its angle is no longer one of the course's. */
export type ProgressMistake = { angleId: number | null; angle: string; cause: Cause; description: string; count: number };
/** What the drill would give now. Of a question it says only whether it is a follow-up: its angle, what it is for and why are cues to it. */
export type Upcoming =
  | { state: "question"; followUp: boolean }
  | { state: "asked for" }
  /** The follow-up of a miss whose cause is still to be given or worked out. */
  | { state: "deciding" }
  | { state: "waiting"; until: string }
  | { state: "mastered" }
  | { state: "over ceiling" }
  /** Something is left to do, and no question can be written for it. */
  | { state: "unavailable" };
/** The whole course's standing; only `next` keeps to the `focus`. `next`, `lastReason` and `mistakes` are null while a question is being answered. */
export type Progress = {
  mapped: boolean; answering: boolean; focus: number[]; mastered: number; total: number;
  /** Null in a course with no angle map too. */
  next: Upcoming | null;
  /**
   * Why the last checked question was given; it says nothing of the next one. Null too when there is none on record, and when it
   * could be a cue to a question put aside.
   */
  lastReason: string | null;
  /** In the order to show them. */
  angles: ProgressAngle[];
  mistakes: ProgressMistake[] | null;
  /** A question put aside can still be answered, so any mistake that could be a cue to it is left out. It is not told whether one is. */
  mistakesPartial: boolean;
  /** The fewest questions that could master every angle, and how many angles need two, one and none. */
  lowerBound: { blocks: number; needTwo: number; needOne: number; needNone: number };
};

export type Spend = { ceiling: number; spentThisMonth: number };

export type FigureEntry = { id: number; paper: string; question: string; verdict: string | null; excluded: boolean };

export interface Api {
  courses(): Promise<Course[]>;
  map(courseId: number): Promise<CourseMap>;
  /**
   * The question to show now. `leaving` is for the Next button of a question's feedback alone, never a load, a poll or a retry:
   * the server may then work out why that question was missed from the mistake named for a wrong choice, with no line typed.
   */
  next(courseId: number, leaving?: number): Promise<NextResult>;
  skipTopic(courseId: number): Promise<NextResult>;
  /** Puts the question being answered aside; it stays under Questions. */
  skip(courseId: number, questionId: number): Promise<SkipResult>;
  /** Shows the next hint of one part of the question being answered. The third and fourth count as help. */
  hint(courseId: number, questionId: number, label: string): Promise<HintResult>;
  /** Asks the side chat about a question. Before its answers are checked this counts as help, and the chat gives no answer. */
  chat(courseId: number, questionId: number, message: string): Promise<ChatResult>;
  /** The topics to drill; an empty list means every topic. Returns the map with the stored focus. */
  setFocus(courseId: number, topicIds: number[]): Promise<CourseMap>;
  questions(courseId: number): Promise<QuestionList>;
  open(courseId: number, questionId: number): Promise<OpenResult>;
  /** Asks for a new question of one type; it is prepared next and comes after the one being answered. */
  request(courseId: number, typeId: number): Promise<NextResult>;
  /** Where the student stands on every angle, the mistakes that come back, and what is next. */
  progress(courseId: number): Promise<Progress>;
  /** The set of questions being prepared ahead, or the last one. */
  set(courseId: number): Promise<SetInfo>;
  /** Sends `count` questions to be prepared ahead at half price. */
  startSet(courseId: number, count: number): Promise<StartSetResult>;
  commit(courseId: number, questionId: number, answers: Answer[]): Promise<CommitResult>;
  selfMark(courseId: number, questionId: number, label: string, right: boolean): Promise<SelfMarkResult>;
  /**
   * Asks once why the missed parts of a marked question were missed, with what the student typed for each, by label. Answers
   * when the reply is in. Without `lines` it waits for the request that is already out.
   */
  diagnose(courseId: number, questionId: number, lines?: Record<string, string>): Promise<DiagnosisResult>;
  /** "That's not it": the cause of one part is taken back and stays unknown. */
  declineDiagnosis(courseId: number, questionId: number, label: string): Promise<DiagnosisResult>;
  report(courseId: number, questionId: number): Promise<{ ok: boolean }>;
  figures(courseId: number): Promise<FigureEntry[]>;
  setExcluded(figureId: number, excluded: boolean): Promise<void>;
  /** Sets the monthly spend limit, in dollars from 1 to 500; a refused amount is an ApiError with status 400. */
  setCeiling(dollars: number): Promise<Spend>;
  figureUrl(figureId: number): string;
}

/** A request the server answered with an unexpected status. Any other failure (a TypeError from fetch) means it did not answer. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`the server answered ${status}`);
  }
}

async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, accept: number[] = []): Promise<{ status: number; json: T }> {
  const res = await fetch(`/api${path}`, method === "GET"
    ? { method }
    : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  if (!res.ok && !accept.includes(res.status)) throw new ApiError(res.status);
  return { status: res.status, json: (await res.json()) as T };
}

async function diagnosis(path: string, body: unknown): Promise<DiagnosisResult> {
  const r = await call<Diagnosis>("POST", path, body, [409]);
  return r.status === 409 ? { state: "not allowed" } : { state: "diagnosed", diagnosis: r.json };
}

/** The API on this page's own origin. */
export const httpApi: Api = {
  courses: async () => (await call<Course[]>("GET", "/courses")).json,
  map: async (id) => (await call<CourseMap>("GET", `/courses/${id}/map`)).json,
  next: async (id, leaving) => (await call<NextResult>("POST", `/courses/${id}/next${leaving === undefined ? "" : `?diagnose=${leaving}`}`)).json,
  skipTopic: async (id) => (await call<NextResult>("POST", `/courses/${id}/skip-topic`)).json,
  async skip(id, questionId) {
    const r = await call<NextResult>("POST", `/courses/${id}/skip`, { questionId }, [409]);
    return r.status === 409 ? { state: "not current" } : r.json;
  },
  async hint(id, questionId, label) {
    const r = await call<{ label: string } & ShownHints>("POST", `/courses/${id}/hint`, { questionId, label }, [409]);
    return r.status === 409 ? { state: "not current" } : { state: "shown", label: r.json.label, shown: r.json.shown, left: r.json.left };
  },
  async chat(id, questionId, message) {
    const r = await call<{ reply: string; exchanges: ChatTurn[] }>("POST", `/courses/${id}/chat`, { questionId, message }, [402, 409, 502]);
    if (r.status === 402) return { state: "over ceiling" };
    if (r.status === 409) return { state: "not allowed" };
    if (r.status === 502) return { state: "no reply" };
    return { state: "replied", reply: r.json.reply, exchanges: r.json.exchanges };
  },
  setFocus: async (id, topicIds) => (await call<CourseMap>("PUT", `/courses/${id}/focus`, { topicIds })).json,
  questions: async (id) => (await call<QuestionList>("GET", `/courses/${id}/questions`)).json,
  async open(id, questionId) {
    const r = await call<OpenResult>("POST", `/courses/${id}/open`, { questionId }, [404, 409]);
    if (r.status === 404) return { state: "not found" };
    if (r.status === 409) return { state: "not current" };
    return r.json;
  },
  request: async (id, typeId) => (await call<NextResult>("POST", `/courses/${id}/request`, { typeId })).json,
  progress: async (id) => (await call<Progress>("GET", `/courses/${id}/progress`)).json,
  set: async (id) => (await call<SetInfo>("GET", `/courses/${id}/set`)).json,
  async startSet(id, count) {
    const r = await call<SetInfo & { error?: StartSetResult["state"] }>("POST", `/courses/${id}/set`, { count }, [402, 409]);
    const { error, ...info } = r.json;
    return { state: error ?? "started", info };
  },
  async commit(id, questionId, answers) {
    const r = await call<Feedback>("POST", `/courses/${id}/commit`, { questionId, answers }, [402, 409]);
    if (r.status === 402) return { state: "over ceiling" };
    if (r.status === 409) return { state: "not current" };
    return { state: "marked", feedback: r.json };
  },
  async selfMark(id, questionId, label, right) {
    const r = await call<Feedback>("POST", `/courses/${id}/self-mark`, { questionId, label, right }, [409]);
    return r.status === 409 ? { state: "not allowed" } : { state: "marked", feedback: r.json };
  },
  diagnose: (id, questionId, lines) => diagnosis(`/courses/${id}/diagnose`, { questionId, lines }),
  declineDiagnosis: (id, questionId, label) => diagnosis(`/courses/${id}/diagnose/decline`, { questionId, label }),
  report: async (id, questionId) => (await call<{ ok: boolean }>("POST", `/courses/${id}/report`, { questionId })).json,
  figures: async (id) => (await call<FigureEntry[]>("GET", `/courses/${id}/figures`)).json,
  async setExcluded(figureId, excluded) {
    await call("POST", `/figures/${figureId}/excluded`, { excluded });
  },
  setCeiling: async (dollars) => (await call<Spend>("PUT", "/settings/spend-ceiling", { dollars })).json,
  figureUrl: (figureId) => `/api/figures/${figureId}/image`,
};
