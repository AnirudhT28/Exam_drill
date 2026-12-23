import { vi } from "vitest";
import type {
  Api, ChatResult, CommitResult, Course, CourseMap, Diagnosis, DiagnosisPart, DiagnosisResult, Feedback, HintResult, NextResult, OpenResult, Progress, QuestionList, SelfMarkResult, SetInfo, SkipResult, StartSetResult, StudentBlock,
} from "../src/api";
import scriptedProgress from "../../server/test/scriptedProgress.json";

export const course: Course = { id: 1, name: "Math 241", topics: 2, questions: 40, mapped: false };
export const mappedCourse: Course = { id: 2, name: "Larkmoor practical maths", topics: 3, questions: 9, mapped: true };

/**
 * What the server sends for the made-up fixture course after the ten blocks of `script` in server/test/progress.test.ts. That
 * file checks the route's answer against this same file, and its numbers against a direct count and by hand.
 */
export const progress = scriptedProgress as Progress;

export const map: CourseMap = {
  topics: [
    { topicId: 1, name: "Multiple integrals", share: 0.14, level: 2 },
    { topicId: 2, name: "Flux, Stokes and Divergence", share: 0.15, level: 2 },
    { topicId: 3, name: "Change of variables", share: 0.07, level: 1 },
  ],
  spentThisMonth: 19.42, ceiling: 20, focus: [],
};

export const block: StudentBlock = {
  questionId: 7, topic: "Flux, Stokes and Divergence", type: "Flux through a capped surface", difficulty: "exam", figure: null,
  setup: "Let $E$ be the solid bounded below by $z = x^2 + y^2$ and above by $z = 4$.",
  parts: [
    { label: "a", kind: "value", prompt: "Compute the volume of $E$.", choices: [], unit: "", hints: { shown: [], left: 0 } },
    { label: "b", kind: "choice", prompt: "The flux through the top disc is:", choices: ["$-12\\pi$", "$0$", "$12\\pi$", "$48\\pi$"], unit: "", hints: { shown: [], left: 0 } },
    { label: "c", kind: "expression", prompt: "Write an iterated integral for the volume.", choices: [], unit: "", hints: { shown: [], left: 0 } },
    { label: "d", kind: "self_marked", prompt: "Explain why the flux through $S$ is negative.", choices: [], unit: "", hints: { shown: [], left: 0 } },
  ],
  retest: false, chat: [],
};

/** The hints of the first two parts of `hintedBlock`, as the server holds them. */
export const rungs: Record<string, string[]> = {
  a: ["Look at the two surfaces.", "A volume by integration.", "Cylindrical coordinates: $dV = r\\,dz\\,dr\\,d\\theta$.", "Find where $z = r^2$ meets $z = 4$."],
  b: ["Look at the normal.", "A flux through a flat piece.", "The flux integral.", "Write the unit normal."],
};

/** The block with four hints to ask for on parts (a) and (b), and none on the others. */
export const hintedBlock: StudentBlock = {
  ...block, parts: block.parts.map((p) => (rungs[p.label] ? { ...p, hints: { shown: [], left: 4 } } : p)),
};

/** A fake `hint`: gives the rungs of a part one at a time, like the server. */
export function fakeHints() {
  const count: Record<string, number> = {};
  return vi.fn(async (_c: number, _q: number, label: string): Promise<HintResult> => {
    const all = rungs[label] ?? [];
    count[label] = Math.min(all.length, (count[label] ?? 0) + 1);
    return { state: "shown", label, shown: all.slice(0, count[label]), left: all.length - count[label] };
  });
}

const part = (over: Partial<Feedback["parts"][number]> & { label: string }): Feedback["parts"][number] => ({
  right: true, reason: "", yourAnswer: "", correctAnswer: "", mistake: null, steps: [], decidingStep: "", correctChoice: null, yourChoice: null, ...over,
});

export const feedback: Feedback = {
  questionId: 7, evidence: "neutral",
  parts: [
    part({ label: "a", yourAnswer: "8pi", correctAnswer: "25.1327", steps: ["Volume step."] }),
    part({
      label: "b", right: false, yourAnswer: "$0$", correctAnswer: "$12\\pi$", correctChoice: 2, yourChoice: 1, mistake: "taking the normal component to be zero on the disc",
      steps: ["On the disc the normal is $\\mathbf{k}$.", "So the flux is $3 \\cdot 4\\pi = 12\\pi$."],
    }),
    part({ label: "c", yourAnswer: "\\int_0^{2\\pi}\\int_0^2\\int_{r^2}^4 r\\,dz\\,dr\\,d\\theta", correctAnswer: "same" }),
    part({ label: "d", right: false, reason: "marked wrong by the student", yourAnswer: "The field points inward.", correctAnswer: "MODEL ANSWER: the normal points outward.", selfMarked: false }),
  ],
  level: { topic: "Flux, Stokes and Divergence", before: 2, after: 2 },
};

/** Why one missed part was missed; nothing submitted for it yet unless told otherwise. */
export const why = (label: string, over: Partial<DiagnosisPart> = {}): DiagnosisPart => ({
  label, state: "open", line: null, cause: null, confident: null, description: null, prerequisite: null, ...over,
});
/** The feedback of a course with an angle map. */
export const withWhy = (diagnosis: Diagnosis): Feedback => ({ ...feedback, diagnosis });

/** Every status, in two topics (listed in exam-share order: Flux first), and a type that cannot generate. */
export const questionList: QuestionList = {
  topics: [
    {
      topicId: 2, name: "Flux, Stokes and Divergence", level: 2, share: 0.15, focused: false,
      types: [
        {
          typeId: 21, name: "Flux through a capped surface", canGenerate: true, why: null, retest: false,
          questions: [
            { questionId: 7, status: "current", difficulty: "exam", preview: "Let $E$ be the solid bounded below by $z = x^2 + y^2$ and above by $z = 4$.", createdAt: "2026-12-10T09:00:00.000Z", committedAt: null, evidence: null },
            { questionId: 6, status: "done", difficulty: "exam", preview: "A done question about $\\mathbf{F}$.", createdAt: "2026-12-09T09:00:00.000Z", committedAt: "2026-12-09T09:10:00.000Z", evidence: "miss" },
            { questionId: 5, status: "reported", difficulty: "easy", preview: "A reported question.", createdAt: "2026-12-08T09:00:00.000Z", committedAt: null, evidence: null },
          ],
        },
        { typeId: 22, name: "Stokes on a hemisphere", canGenerate: false, why: "no usable figure", retest: false, questions: [] },
      ],
    },
    {
      topicId: 1, name: "Multiple integrals", level: 2, share: 0.14, focused: false,
      types: [{
        typeId: 11, name: "Volume between surfaces", canGenerate: true, why: null, retest: false,
        questions: [
          { questionId: 9, status: "new", difficulty: "stretch", preview: "A new question on a volume.", createdAt: "2026-12-10T10:00:00.000Z", committedAt: null, evidence: null },
          { questionId: 8, status: "skipped", difficulty: "exam", preview: "A skipped question.", createdAt: "2026-12-10T08:00:00.000Z", committedAt: null, evidence: null },
        ],
      }],
    },
  ],
  preparing: null,
};

/** A fake API: every method is a mock; `next` answers from `results` in turn, repeating the last. */
export function fakeApi(results: NextResult[] = [{ state: "block", block }], over: Partial<Api> = {}) {
  let at = 0;
  const api = {
    courses: vi.fn(async () => [course]),
    map: vi.fn(async () => map),
    next: vi.fn(async (_c: number, _leaving?: number) => results[Math.min(at++, results.length - 1)]!),
    skipTopic: vi.fn(async (): Promise<NextResult> => ({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 })),
    commit: vi.fn(async (): Promise<CommitResult> => ({ state: "marked", feedback })),
    selfMark: vi.fn(async (): Promise<SelfMarkResult> => ({
      state: "marked",
      feedback: {
        ...feedback,
        parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, right: true, reason: "marked right by the student", selfMarked: true } : p)),
      },
    })),
    report: vi.fn(async () => ({ ok: true })),
    diagnose: vi.fn(async (_c: number, _q: number, _lines?: Record<string, string>): Promise<DiagnosisResult> => ({ state: "not allowed" })),
    declineDiagnosis: vi.fn(async (_c: number, _q: number, _label: string): Promise<DiagnosisResult> => ({ state: "not allowed" })),
    hint: fakeHints(),
    chat: vi.fn(async (_c: number, _q: number, message: string): Promise<ChatResult> => ({
      state: "replied", reply: "A flux is $\\iint \\mathbf{F}\\cdot\\mathbf{n}\\,dS$.",
      exchanges: [
        { role: "student", text: message, beforeCommit: true },
        { role: "tutor", text: "A flux is $\\iint \\mathbf{F}\\cdot\\mathbf{n}\\,dS$.", beforeCommit: true },
      ],
    })),
    skip: vi.fn(async (): Promise<SkipResult> => ({ state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } })),
    setFocus: vi.fn(async (_c: number, topicIds: number[]): Promise<CourseMap> => ({ ...map, focus: topicIds })),
    questions: vi.fn(async (): Promise<QuestionList> => questionList),
    open: vi.fn(async (): Promise<OpenResult> => ({ state: "block", block })),
    request: vi.fn(async (): Promise<NextResult> => ({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 })),
    progress: vi.fn(async (_c: number): Promise<Progress> => progress),
    set: vi.fn(async (): Promise<SetInfo> => ({ set: null, max: 40, fits: 40, likelyEach: 0.06 })),
    startSet: vi.fn(async (_c: number, count: number): Promise<StartSetResult> => ({
      state: "started",
      info: {
        set: { id: 1, stage: "writing", asked: count, planned: count, ready: 0, dropped: 0, startedAt: "2026-12-11T20:00:00.000Z", finishedAt: null },
        max: 40, fits: 40, likelyEach: 0.06,
      },
    })),
    figures: vi.fn(async () => []),
    setExcluded: vi.fn(async () => {}),
    setCeiling: vi.fn(async (dollars: number) => ({ ceiling: dollars, spentThisMonth: map.spentThisMonth })),
    figureUrl: (id: number) => `/api/figures/${id}/image`,
  } satisfies Api;
  // An override replaces a mock; the type keeps the mocks so tests can set their next results.
  return { ...api, ...over } as typeof api;
}
