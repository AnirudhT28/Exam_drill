/** The shapes the drill API sends, as in server/src/drill/session.ts and server/src/http/app.ts. */

export type Kind = "choice" | "value" | "expression" | "self_marked";
export type Difficulty = "easy" | "exam" | "stretch";

export type Course = { id: number; name: string; topics: number; questions: number };
export type MapTopic = { topicId: number; name: string; share: number; level: number };
export type CourseMap = { topics: MapTopic[]; spentThisMonth: number; ceiling: number };

export type StudentPart = { label: string; kind: Kind; prompt: string; choices: string[]; unit: string };
export type StudentBlock = {
  questionId: number; topic: string; type: string; difficulty: Difficulty; figure: { id: number } | null; setup: string;
  parts: StudentPart[];
};
export type FeedbackPart = {
  label: string; right: boolean; reason: string; yourAnswer: string; correctAnswer: string; mistake: string | null; steps: string[];
  decidingStep: string;
  /** Absent from feedback stored before the indexes were added. */
  correctChoice?: number | null; yourChoice?: number | null; selfMarked?: boolean;
};
export type Feedback = {
  questionId: number; evidence: "correct" | "miss" | "neutral"; parts: FeedbackPart[];
  level: { topic: string; before: number; after: number };
};
export type NextResult =
  | { state: "block"; block: StudentBlock }
  | { state: "preparing"; topic: string; sinceSeconds: number }
  | { state: "failed"; reason: string }
  | { state: "over ceiling" };

/** `choice` is the 0-based index in the order the choices were shown. */
export type Answer = { label: string; choice?: number; text?: string; selfMark?: boolean };

export type CommitResult =
  | { state: "marked"; feedback: Feedback }
  | { state: "over ceiling" }
  | { state: "not current" };

export type SelfMarkResult = { state: "marked"; feedback: Feedback } | { state: "not allowed" };

export type Spend = { ceiling: number; spentThisMonth: number };

export type FigureEntry = { id: number; paper: string; question: string; verdict: string | null; excluded: boolean };

export interface Api {
  courses(): Promise<Course[]>;
  map(courseId: number): Promise<CourseMap>;
  next(courseId: number): Promise<NextResult>;
  skipTopic(courseId: number): Promise<NextResult>;
  commit(courseId: number, questionId: number, answers: Answer[]): Promise<CommitResult>;
  selfMark(courseId: number, questionId: number, label: string, right: boolean): Promise<SelfMarkResult>;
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

/** The API on this page's own origin. */
export const httpApi: Api = {
  courses: async () => (await call<Course[]>("GET", "/courses")).json,
  map: async (id) => (await call<CourseMap>("GET", `/courses/${id}/map`)).json,
  next: async (id) => (await call<NextResult>("POST", `/courses/${id}/next`)).json,
  skipTopic: async (id) => (await call<NextResult>("POST", `/courses/${id}/skip-topic`)).json,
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
  report: async (id, questionId) => (await call<{ ok: boolean }>("POST", `/courses/${id}/report`, { questionId })).json,
  figures: async (id) => (await call<FigureEntry[]>("GET", `/courses/${id}/figures`)).json,
  async setExcluded(figureId, excluded) {
    await call("POST", `/figures/${figureId}/excluded`, { excluded });
  },
  setCeiling: async (dollars) => (await call<Spend>("PUT", "/settings/spend-ceiling", { dollars })).json,
  figureUrl: (figureId) => `/api/figures/${figureId}/image`,
};
