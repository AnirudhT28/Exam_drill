import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { httpApi, type Course, type DiagnosisResult, type Feedback as FeedbackData, type NextResult, type SelfMarkResult } from "../src/api";
import { App } from "../src/App";
import type { LineDrafts } from "../src/Diagnosis";
import { Drill } from "../src/Drill";
import { Feedback } from "../src/Feedback";
import { block, course, fakeApi, feedback, mappedCourse, why, withWhy } from "./fixtures";

beforeEach(() => {
  location.hash = "";
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  location.hash = "";
});

type Fake = ReturnType<typeof fakeApi>;
type User = ReturnType<typeof userEvent.setup>;
const REASON = "This is your first question on this angle.";
const marked = (label: string) => (p: FeedbackData["parts"][number]) => (p.label === label ? { ...p, selfMarked: true } : p);
/** Part (b) is a wrong choice with a named mistake; part (d) is marked wrong by the student, and has none. */
const ready: FeedbackData = {
  ...withWhy({ parts: [why("b"), why("d")], unmarked: [] }), parts: feedback.parts.map(marked("d")), blockReason: REASON,
};
const slip = (label: string) => why(label, { state: "done", line: "", cause: "slip", confident: true, description: "dropped the sign" });
const diagnosed: DiagnosisResult = { state: "diagnosed", diagnosis: { parts: [slip("b"), slip("d")], unmarked: [] } };
const other: NextResult = { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } };
const preparing: NextResult = { state: "preparing", topic: "Change of variables", sinceSeconds: 3 };

function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

const nextButton = () => screen.getByRole("button", { name: "Next question" });
const lineOf = (label: string) => screen.getByRole<HTMLInputElement>("textbox", { name: `What did you do? (optional), part (${label})` });
const findOut = () => screen.getByRole("button", { name: "Find out why" });
const NOTE = "You left every line empty. Next question still works out why you missed part (b), from the mistake named for your answer. This may cost money.";
const note = () => screen.queryByText(/^You left every line empty/);
const live = () => document.querySelector("[aria-live]")!;

async function answer(user: User) {
  await user.type(await screen.findByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.type(screen.getByLabelText("Answer to (c)"), "x");
  await user.type(screen.getByLabelText("Answer to (d)"), "Inward.");
  await user.click(screen.getByRole("button", { name: "Check answers" }));
  await screen.findByRole("button", { name: "Next question" });
}

/** The drill at the feedback `data`, reached by answering. */
async function drill(data: FeedbackData = ready, results: NextResult[] = [{ state: "block", block }, other], on: Course = mappedCourse, lineDrafts?: LineDrafts) {
  const api: Fake = fakeApi(results);
  api.commit.mockResolvedValue({ state: "marked", feedback: data });
  const user = userEvent.setup();
  const { unmount } = render(<Drill api={api} course={on} lineDrafts={lineDrafts} />);
  await answer(user);
  return { api, user, unmount };
}
const answering = () => screen.findByRole("button", { name: "Check answers" });

describe("Next question after a miss with a named mistake", () => {
  it("says before the press what it will use, that the lines are empty and that it may cost money, and sends the question's id once", async () => {
    const { api, user } = await drill();
    expect(note()!.textContent).toBe(NOTE);
    expect(document.getElementById(nextButton().getAttribute("aria-describedby")!)).toBe(note());
    await user.click(nextButton());
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2, 7]]);
    expect(api.diagnose).not.toHaveBeenCalled();
  });

  it("the polls of the wait that follows are bare", async () => {
    const { api, user } = await drill(ready, [{ state: "block", block }, preparing, other]);
    await user.click(nextButton());
    await screen.findByText(/3 seconds so far/);
    await screen.findByRole("button", { name: "Check answers" }, { timeout: 2500 });
    expect(api.next.mock.calls).toEqual([[2], [2, 7], [2]]);
  });

  it("a second press while the first is unanswered asks nothing more", async () => {
    const { api, user } = await drill();
    const reply = later<NextResult>();
    api.next.mockReturnValueOnce(reply.promise);
    await user.dblClick(nextButton());
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2, 7]]);
    await act(async () => reply.resolve(other));
    await answering();
  });

  it("trying again after no answer is bare", async () => {
    const { api, user } = await drill();
    api.next.mockRejectedValueOnce(new TypeError("no network"));
    await user.click(nextButton());
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2, 7], [2]]);
  });

  it("the next question's own feedback sends its own id", async () => {
    const { api, user } = await drill();
    await user.click(nextButton());
    await answering();
    api.commit.mockResolvedValue({ state: "marked", feedback: { ...ready, questionId: 8 } });
    await answer(user);
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2, 7], [2, 8]]);
  });

  it("names every such part and no other", async () => {
    const parts = ready.parts.map((p) => (p.label === "c" ? { ...p, right: false, mistake: "left out the factor $r$" } : p));
    await drill({ ...ready, parts, diagnosis: { parts: [why("b"), why("c"), why("d")], unmarked: [] } });
    expect(note()!.textContent).toBe(NOTE.replace("part (b)", "parts (b) and (c)").replace("your answer", "your answers"));
  });
});

describe("Next question goes on alone", () => {
  const cases: [string, FeedbackData][] = [
    ["no reason is stored for the question", { ...ready, blockReason: undefined }],
    ["there is no diagnosis", { ...ready, diagnosis: undefined }],
    ["no missed part has a named mistake", { ...ready, parts: ready.parts.map((p) => ({ ...p, mistake: null })) }],
    ["the named mistake is blank", { ...ready, parts: ready.parts.map((p) => ({ ...p, mistake: p.mistake && " " })) }],
    ["the named mistake is on a part that is not open", { ...ready, diagnosis: { parts: [why("d")], unmarked: [] } }],
    ["a part is still to be marked", { ...ready, parts: feedback.parts, diagnosis: { parts: [why("b")], unmarked: ["d"] } }],
    ["another part was submitted already", { ...ready, diagnosis: { parts: [why("b"), slip("d")], unmarked: [] } }],
    ["the cause is known", { ...ready, diagnosis: { parts: [slip("b"), slip("d")], unmarked: [] } }],
    ["the cause was declined", { ...ready, diagnosis: { parts: [why("b", { state: "declined", line: "", cause: "unknown" }), slip("d")], unmarked: [] } }],
  ];
  it.each(cases)("when %s", async (_name, data) => {
    const { api, user } = await drill(data);
    expect(note()).toBeNull();
    expect(nextButton().getAttribute("aria-describedby")).toBeNull();
    await user.click(nextButton());
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2]]);
  });

  it("when a request for the block is out already, sent from another view", async () => {
    const api = fakeApi([{ state: "block", block }, other]);
    api.commit.mockResolvedValue({ state: "marked", feedback: { ...ready, diagnosis: { parts: [why("b", { state: "pending", line: "" }), why("d", { state: "pending", line: "" })], unmarked: [] } } });
    api.diagnose.mockReturnValue(later<DiagnosisResult>().promise);
    const user = userEvent.setup();
    render(<Drill api={api} course={mappedCourse} />);
    await answer(user);
    expect(note()).toBeNull();
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2]]);
  });

  it.each([["b", "guessed"], ["b", "   "], ["d", "no idea"]])("when an unsent line is typed for part (%s): %j; it is kept and not sent", async (label, typed) => {
    const drafts: LineDrafts = new Map();
    const { api, user } = await drill(ready, undefined, mappedCourse, drafts);
    await user.type(lineOf(label), typed);
    expect(note()).toBeNull();
    await user.click(nextButton());
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2]]);
    expect(api.diagnose).not.toHaveBeenCalled();
    expect([...drafts.values()]).toEqual([typed]);
  });

  it("when an unsent line was kept from an earlier visit; clearing it brings the named mistake back", async () => {
    const { api, user } = await drill(ready, undefined, mappedCourse, new Map([["2:7:d", "guessed"]]));
    expect(lineOf("d").value).toBe("guessed");
    expect(note()).toBeNull();
    await user.clear(lineOf("d"));
    expect(note()!.textContent).toBe(NOTE);
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2, 7]]);
  });

  it("while the lines are being looked at, and after a late reply; with empty lines, a failed look-up leaves it to Next", async () => {
    const { api, user } = await drill();
    const [first, second] = [later<DiagnosisResult>(), later<DiagnosisResult>()];
    api.diagnose.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(findOut());
    expect(note()).toBeNull();
    await act(async () => first.reject(new TypeError("no network")));
    expect(note()!.textContent).toBe(NOTE);
    await user.click(findOut());
    expect(note()).toBeNull();
    const reply = later<NextResult>();
    api.next.mockReturnValueOnce(reply.promise);
    await user.click(nextButton());
    await act(async () => second.resolve(diagnosed));
    expect(note()).toBeNull();
    await act(async () => reply.resolve(other));
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2]]);
    expect(live().textContent).toContain("New question: Multiple integrals.");
  });

  it("until the student's own mark is stored, and then not alone", async () => {
    const { api, user } = await drill({ ...ready, parts: feedback.parts, diagnosis: { parts: [why("b")], unmarked: ["d"] } });
    const reply = later<SelfMarkResult>();
    api.selfMark.mockReturnValueOnce(reply.promise);
    await user.click(screen.getByRole("button", { name: "I had this wrong" }));
    expect(note()).toBeNull();
    await act(async () => reply.resolve({ state: "marked", feedback: ready }));
    expect(note()!.textContent).toBe(NOTE);
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2, 7]]);
  });

  it("after a report, and while one is out; a refused one brings the named mistake back", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { api, user } = await drill();
    const reply = later<{ ok: boolean }>();
    api.report.mockReturnValueOnce(reply.promise);
    const report = () => user.click(screen.getByRole("button", { name: "This question is wrong" }));
    await report();
    expect(note()).toBeNull();
    await act(async () => reply.resolve({ ok: false }));
    expect(note()!.textContent).toBe(NOTE);
    await report();
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2]]);
  });

  it("once the report is stored, however long the next question takes", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { api, user } = await drill();
    api.next.mockReturnValue(later<NextResult>().promise);
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    await waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
    expect(note()).toBeNull();
    await user.click(nextButton());
    expect(api.next.mock.calls).toEqual([[2], [2], [2]]);
  });

  it("pressed while a report is out", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { api, user } = await drill();
    api.report.mockReturnValueOnce(later<{ ok: boolean }>().promise);
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    await user.click(nextButton());
    await answering();
    expect(api.next.mock.calls).toEqual([[2], [2]]);
  });

  it("in a course without an angle map, where every press asks as before", async () => {
    const { api, user } = await drill(feedback, undefined, course);
    expect(note()).toBeNull();
    api.next.mockReturnValue(later<NextResult>().promise);
    await user.dblClick(nextButton());
    expect(api.next.mock.calls).toEqual([[1], [1], [1]]);
  });

  it("and a marking read back from the list, which has no Next question, does not speak of one", () => {
    render(<Feedback block={block} feedback={ready} onSelfMark={async () => {}} actions={<a href="#questions">Back</a>} why={{ api: fakeApi(), courseId: 2, say: vi.fn() }} />);
    expect(findOut()).toBeTruthy();
    expect(note()).toBeNull();
  });
});

describe("the request itself", () => {
  it("carries the id in the address only when given one", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(preparing), { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    expect(await httpApi.next(3)).toEqual(preparing);
    expect(await httpApi.next(3, 7)).toEqual(preparing);
    expect(fetched.mock.calls.map(([url, init]) => [init.method, url, init.body])).toEqual([
      ["POST", "/api/courses/3/next", "{}"],
      ["POST", "/api/courses/3/next?diagnose=7", "{}"],
    ]);
  });

  it("goes from the button through the whole page to the server", async () => {
    location.hash = "#drill";
    const fake = fakeApi([{ state: "block", block }, preparing, other]);
    const replies: [RegExp, () => Promise<unknown>][] = [
      [/^\/api\/courses$/, async () => [mappedCourse]],
      [/\/map$/, fake.map],
      [/\/next(\?|$)/, () => fake.next(2)],
      [/\/commit$/, async () => ready],
    ];
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(await replies.find(([path]) => path.test(url))![1]()), { status: 200 });
    }));
    const user = userEvent.setup();
    render(<App api={httpApi} />);
    await answer(user);
    await user.click(nextButton());
    await screen.findByRole("button", { name: "Check answers" }, { timeout: 2500 });
    expect(urls.filter((u) => /next|diagnose/.test(u))).toEqual([
      "/api/courses/2/next", "/api/courses/2/next?diagnose=7", "/api/courses/2/next",
    ]);
  });
});

describe("the wait in a course with an angle map", () => {
  const show = (on: Course) => render(<Drill api={fakeApi([preparing])} course={on} />);
  const paper = () => screen.getByRole("main").textContent!.replaceAll("\u00a0", " ");

  it("covers choosing as well as writing, and claims neither the topic nor a question being written", async () => {
    show(mappedCourse);
    expect((await screen.findByRole("heading", { level: 1, name: "Preparing your next question" }))).toBeTruthy();
    expect(paper()).toContain("It is likely to be on Change of variables.");
    expect(paper()).toContain("Choosing it can take up to 15 seconds.");
    expect(paper()).toContain("3 seconds so far on this step.");
    expect(paper()).not.toMatch(/Writing a question|Next:/);
    expect(live().textContent).toBe("Preparing your next question, likely on Change of variables…");
    expect(await screen.findByText(/\(may be next\)/)).toBeTruthy();
    expect(screen.queryByText(/\(being prepared\)/)).toBeNull();
  });

  it("gives no cue: nothing of a miss, a cause or a follow-up, on the page or read out", async () => {
    const { api, user } = await drill(ready, [{ state: "block", block }, preparing]);
    await user.click(nextButton());
    await waitFor(() => expect(paper()).toContain("Preparing your next question"));
    expect(document.body.textContent).not.toMatch(/miss|mistake|cause|why|follow-up|went wrong|diagnos/i);
    expect(api.next.mock.calls[1]).toEqual([2, 7]);
  });

  it("is as it was without a map", async () => {
    show(course);
    expect(await screen.findByRole("heading", { level: 1, name: "Next: Change of variables" })).toBeTruthy();
    expect(paper()).toContain("Writing a question on Change of variables, then solving it a second time to check the answer.");
    expect(paper()).toContain("A question is shown only when both solutions agree. If they do not, it is thrown away.");
    expect(paper()).toContain("3 seconds so far. This usually takes about 30.");
    expect(live().textContent).toBe("Writing a question on Change of variables…");
    expect(await screen.findByText(/\(being prepared\)/)).toBeTruthy();
  });
});
