import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommitResult, CourseMap, Feedback, NextResult, QuestionList, SelfMarkResult } from "../src/api";
import { App } from "../src/App";
import type { LineDrafts } from "../src/Diagnosis";
import { Drill } from "../src/Drill";
import type { Entered } from "../src/Feedback";
import { Questions } from "../src/Questions";
import { block, course, fakeApi, feedback, map, mappedCourse, questionList, why, withWhy } from "./fixtures";

/* Replies about the topics that arrive in another order than they were asked for. */

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  history.replaceState(null, "", "#");
});

function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

/** The topics with `n` of 4 angles mastered in each. */
const counted = (n: number, over: Partial<CourseMap> = {}): CourseMap => ({
  ...map, topics: map.topics.map((t) => ({ ...t, mastery: { mastered: n, total: 4 } })), ...over,
});
const counts = () => [...document.querySelectorAll(".map td .angles")].map((el) => el.textContent);
const shows = (n: number) => expect(counts()).toEqual([1, 2, 3].map(() => `${n} of 4 angles mastered`));
const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: `Focus on ${name}` });
const live = () => document.querySelector("[aria-live]")!.textContent;
const NOT_SAVED = "The focus was not saved. Try again.";

/** The drill with every read of the topics answered by hand, in `reads` in the order they were asked for. */
async function drill() {
  const reads: Array<ReturnType<typeof later<CourseMap>>> = [];
  const api = fakeApi();
  api.map.mockImplementation(() => {
    const read = later<CourseMap>();
    reads.push(read);
    return read.promise;
  });
  const user = userEvent.setup();
  render(<Drill api={api} course={mappedCourse} />);
  await screen.findByText(/Compute the volume/);
  const commit = async () => {
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "in");
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await screen.findByRole("button", { name: "Next question" });
  };
  const answer = (i: number, m: CourseMap) => act(async () => reads[i]!.resolve(m));
  return { api, user, reads, commit, answer };
}

async function answerAll(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.click(screen.getByRole("button", { name: "Check answers" }));
}

/** The drill with its first question answered and marked. Every question of the page's own is confirmed. */
async function toMarking(api: ReturnType<typeof fakeApi>, kept: { drafts?: Map<number, Entered>; lines?: LineDrafts } = {}) {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const user = userEvent.setup();
  const { unmount } = render(<Drill api={api} course={mappedCourse} drafts={kept.drafts} lineDrafts={kept.lines} />);
  await screen.findByText(/Compute the volume/);
  await answerAll(user);
  await screen.findByRole("button", { name: "Next question" });
  return { user, unmount };
}
const onNext = () => waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));

describe("reads of the topics that arrive out of order", () => {
  it("one asked for before the check does not undo the counts read after it", async () => {
    const { reads, commit, answer } = await drill();
    await commit();
    expect(reads).toHaveLength(2);
    await answer(1, counted(2));
    shows(2);
    await answer(0, counted(1));
    shows(2);
  });

  it("in order, each is shown", async () => {
    const { commit, answer } = await drill();
    await commit();
    await answer(0, counted(1));
    shows(1);
    await answer(1, counted(2));
    shows(2);
  });

  it("when the newest fails, an older one that is still to come is shown", async () => {
    const { reads, commit, answer } = await drill();
    await commit();
    await act(async () => reads[1]!.reject(new Error("down")));
    await answer(0, counted(1));
    shows(1);
  });

  it("one asked for before the limit was raised does not put the old limit back", async () => {
    const { api, user, reads, answer } = await drill();
    api.chat.mockResolvedValueOnce({ state: "over ceiling" });
    await answer(0, counted(1));
    await user.type(screen.getByLabelText("Your message"), "What?{Enter}");
    // The read that the check asks for is held back until the limit has been raised.
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "in");
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await waitFor(() => expect(reads).toHaveLength(2));
    const limit = await screen.findByLabelText("Monthly limit ($)");
    await user.clear(limit);
    await user.type(limit, "30");
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    await screen.findByText("Spent $19.42 of $30.00 this month");
    await answer(1, counted(2));
    shows(2);
    expect(screen.getByText("Spent $19.42 of $30.00 this month")).toBeTruthy();
  });
});

describe("a limit raised before the topics have arrived", () => {
  it("is not undone by the first read of them", async () => {
    const api = fakeApi([{ state: "over ceiling" }, { state: "block", block }]);
    const reads: Array<ReturnType<typeof later<CourseMap>>> = [];
    api.map.mockImplementation(() => {
      reads.push(later<CourseMap>());
      return reads[reads.length - 1]!.promise;
    });
    const user = userEvent.setup();
    render(<Drill api={api} course={mappedCourse} />);
    await user.type(await screen.findByLabelText("Monthly limit ($)"), "30");
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    await screen.findByText(/Compute the volume/);
    for (const read of reads) await act(async () => read.resolve(counted(1)));
    shows(1);
    expect(screen.getByText("Spent $19.42 of $30.00 this month")).toBeTruthy();
  });
});

describe("a change of focus and what arrives around it", () => {
  it("a read asked for before it neither unticks the topic while it is being saved nor after", async () => {
    const { api, user, reads, commit, answer } = await drill();
    await answer(0, counted(1));
    await commit();
    expect(reads).toHaveLength(2);
    const saved = later<CourseMap>();
    api.setFocus.mockReturnValueOnce(saved.promise);
    await user.click(box("Multiple integrals"));
    await answer(1, counted(2, { focus: [] }));
    expect(box("Multiple integrals").checked).toBe(true);
    shows(2);
    await act(async () => saved.resolve(counted(2, { focus: [1] })));
    expect(box("Multiple integrals").checked).toBe(true);
  });

  it("the reply to it does not undo counts read since, and a read from while it was being saved does not undo it", async () => {
    const { api, user, reads, commit, answer } = await drill();
    await answer(0, counted(1));
    const saved = later<CourseMap>();
    api.setFocus.mockReturnValueOnce(saved.promise);
    await user.click(box("Multiple integrals"));
    await commit();
    expect(reads).toHaveLength(2);
    await act(async () => saved.resolve(counted(1, { focus: [1] })));
    expect(box("Multiple integrals").checked).toBe(true);
    // Read by the server before it had stored the change.
    await answer(1, counted(2, { focus: [] }));
    shows(2);
    expect(box("Multiple integrals").checked).toBe(true);
  });

  it("the reply to it arriving after newer counts keeps those counts", async () => {
    const { api, user, commit, answer } = await drill();
    await answer(0, counted(1));
    const saved = later<CourseMap>();
    api.setFocus.mockReturnValueOnce(saved.promise);
    await user.click(box("Multiple integrals"));
    await commit();
    await answer(1, counted(2, { focus: [] }));
    await act(async () => saved.resolve(counted(1, { focus: [1] })));
    shows(2);
    expect(box("Multiple integrals").checked).toBe(true);
  });

  /** Two quick changes of the focus, each answered by hand. */
  async function twice() {
    const { api, user, answer } = await drill();
    await answer(0, counted(1));
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(box("Multiple integrals"));
    await user.click(box("Change of variables"));
    return { sent: () => api.setFocus.mock.calls.map(([, ids]) => ids), first, second };
  }

  it("the second of two is shown at once but sent only once the first is answered, so the server ends on it too, and it alone is said", async () => {
    const { sent, first, second } = await twice();
    expect(box("Change of variables").checked).toBe(true);
    expect(sent()).toEqual([[1]]);
    const before = live();
    await act(async () => first.resolve(counted(1, { focus: [1] })));
    expect(sent()).toEqual([[1], [1, 3]]);
    expect(box("Change of variables").checked).toBe(true);
    expect(live()).toBe(before);
    await act(async () => second.resolve(counted(1, { focus: [1, 3] })));
    expect(screen.getByText("Drilling 2 topics")).toBeTruthy();
    expect(live()).toBe("Drilling 2 topics.");
  });

  it("the second refused leaves the first, as the server has it", async () => {
    const { first, second } = await twice();
    await act(async () => first.resolve(counted(1, { focus: [1] })));
    await act(async () => second.reject(new Error("down")));
    expect(box("Multiple integrals").checked).toBe(true);
    expect(box("Change of variables").checked).toBe(false);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
  });

  it("the first refused still sends the second, and says nothing of the first", async () => {
    const { sent, first, second } = await twice();
    await act(async () => first.reject(new Error("down")));
    expect(sent()).toEqual([[1], [1, 3]]);
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(async () => second.resolve(counted(1, { focus: [1, 3] })));
    expect(screen.getByText("Drilling 2 topics")).toBeTruthy();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("one still on its way when the student goes to the questions is shown there once it is saved, and one made there waits for it", async () => {
    const api = fakeApi();
    const first = later<CourseMap>();
    api.setFocus.mockReturnValueOnce(first.promise);
    const user = userEvent.setup();
    render(<App api={api} />);
    await user.click(await screen.findByRole("checkbox", { name: "Focus on Multiple integrals" }));
    await user.click(screen.getByRole("link", { name: "Questions" }));
    await screen.findByRole("heading", { level: 1, name: "Questions" });
    await screen.findByText("Drilling all topics");
    const stored: QuestionList = { ...questionList, topics: questionList.topics.map((t) => ({ ...t, focused: t.topicId === 1 })) };
    api.questions.mockResolvedValue(stored);
    await act(async () => first.resolve({ ...map, focus: [1] }));
    await waitFor(() => expect(box("Multiple integrals").checked).toBe(true));
    const [second, third] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    await user.click(box("Flux, Stokes and Divergence"));
    // What the server has until the second is stored.
    api.map.mockResolvedValue({ ...map, focus: [1] });
    await user.click(screen.getByRole("link", { name: "Back to the drill" }));
    await user.click(await screen.findByRole("button", { name: "Clear" }));
    expect(api.setFocus.mock.calls.map(([, ids]) => ids)).toEqual([[1], [1, 2]]);
    await act(async () => second.resolve({ ...map, focus: [1, 2] }));
    expect(api.setFocus.mock.calls.map(([, ids]) => ids)).toEqual([[1], [1, 2], []]);
    await act(async () => third.resolve(map));
    expect(screen.getByText("Drilling all topics")).toBeTruthy();
  });

  it("Drill all topics stays, with the focus on it, while an older read comes and then the change is refused", async () => {
    const { api, user, reads, commit, answer } = await drill();
    await answer(0, counted(1, { focus: [1] }));
    await commit();
    api.next.mockResolvedValueOnce({ state: "waiting", until: "2026-12-25T10:00:00.000Z" });
    await user.click(screen.getByRole("button", { name: "Next question" }));
    const all = await screen.findByRole("button", { name: "Drill all topics" });
    const saved = later<CourseMap>();
    api.setFocus.mockReturnValueOnce(saved.promise);
    await user.click(all);
    expect(reads).toHaveLength(2);
    await answer(1, counted(2, { focus: [1] }));
    shows(2);
    expect(document.activeElement).toBe(all);
    expect(box("Multiple integrals").checked).toBe(true);
    await act(async () => saved.reject(new Error("down")));
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);
    expect(document.activeElement).toBe(all);
    expect(all.isConnected).toBe(true);
  });

  it("a read asked for once it is all saved is believed again", async () => {
    const { user, commit, answer } = await drill();
    await answer(0, counted(1));
    await user.click(box("Multiple integrals"));
    await commit();
    await answer(1, counted(2, { focus: [2] }));
    expect(box("Multiple integrals").checked).toBe(false);
    expect(box("Flux, Stokes and Divergence").checked).toBe(true);
  });
});

describe("the list of questions and its focus", () => {
  it("a list asked for before a change of focus does not undo it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const api = fakeApi();
    const preparing: QuestionList = { ...questionList, preparing: { typeId: 21, topicId: 2 } };
    const slow = later<QuestionList>();
    api.questions.mockResolvedValueOnce(preparing).mockReturnValueOnce(slow.promise);
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await act(async () => {});
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(api.questions).toHaveBeenCalledTimes(2);
    await act(async () => void fireEvent.click(box("Multiple integrals")));
    expect(box("Multiple integrals").checked).toBe(true);
    await act(async () => slow.resolve(preparing));
    expect(box("Multiple integrals").checked).toBe(true);
    // The wait for the question goes on.
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(api.questions).toHaveBeenCalledTimes(3);
  });

  it("two reads of the list answered in the wrong order leave the newest", async () => {
    const api = fakeApi();
    const [older, newer] = [later<QuestionList>(), later<QuestionList>()];
    api.questions.mockResolvedValueOnce(questionList).mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    api.open.mockResolvedValue({ state: "done", block, feedback });
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    for (let i = 0; i < 2; i++) {
      await user.click(await screen.findByRole("button", { name: /A done question about/ }));
      await user.click((await screen.findAllByRole("button", { name: "Back to questions" }))[0]!);
    }
    expect(api.questions).toHaveBeenCalledTimes(3);
    const level = (n: number): QuestionList => ({ ...questionList, topics: questionList.topics.map((t) => ({ ...t, level: n })) });
    await act(async () => newer.resolve(level(4)));
    expect(screen.getAllByText("Level 4 of 5")).toHaveLength(2);
    await act(async () => older.resolve(level(3)));
    expect(screen.getAllByText("Level 4 of 5")).toHaveLength(2);
  });

  it("of two quick changes of focus, the second waits for the first, and it alone is said", async () => {
    const api = fakeApi();
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox", { name: "Focus on Multiple integrals" }));
    await user.click(box("Flux, Stokes and Divergence"));
    expect(api.setFocus.mock.calls.map(([, ids]) => ids)).toEqual([[1]]);
    await act(async () => first.resolve({ ...map, focus: [1] }));
    expect(api.setFocus.mock.calls.map(([, ids]) => ids)).toEqual([[1], [1, 2]]);
    expect(live()).toBe("");
    expect(box("Flux, Stokes and Divergence").checked).toBe(true);
    await act(async () => second.resolve({ ...map, focus: [1, 2] }));
    expect(live()).toBe("Drilling 2 topics.");
  });

  it("the first of two refused says nothing, as the second is what the student wants", async () => {
    const api = fakeApi();
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("checkbox", { name: "Focus on Multiple integrals" }));
    await user.click(box("Flux, Stokes and Divergence"));
    await act(async () => first.reject(new Error("down")));
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(async () => second.reject(new Error("down")));
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(screen.getByText("Drilling all topics")).toBeTruthy();
  });
});

describe("a late reply to the student's own mark", () => {
  it("leaves the next question alone", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    await screen.findByText(/Compute the volume/);
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    const mark = later<{ state: "not allowed" }>();
    api.selfMark.mockReturnValueOnce(mark.promise);
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    await act(async () => mark.resolve({ state: "not allowed" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(live()).toBe("New question: Multiple integrals.");
  });

  it("nor does the marking read again after a refused mark, when that comes late", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    const { user } = await toMarking(api);
    const again = later<CommitResult>();
    api.selfMark.mockResolvedValueOnce({ state: "not allowed" });
    api.commit.mockReturnValueOnce(again.promise);
    await user.click(screen.getByRole("button", { name: "I had this right" }));
    expect(api.commit).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await onNext();
    await act(async () => again.resolve({ state: "not current" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.next).toHaveBeenCalledTimes(2);
    expect(live()).toBe("New question: Multiple integrals.");
  });

  it("a refused mark while the next question is on its way asks for nothing more", async () => {
    const api = fakeApi();
    const { user } = await toMarking(api);
    const [mark, next] = [later<SelfMarkResult>(), later<NextResult>()];
    api.selfMark.mockReturnValueOnce(mark.promise);
    api.next.mockReturnValueOnce(next.promise);
    await user.click(screen.getByRole("button", { name: "I had this right" }));
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await act(async () => mark.resolve({ state: "not allowed" }));
    expect(api.commit).toHaveBeenCalledTimes(1);
    await act(async () => next.resolve({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not open a question read back again once the student is back at the list, which is read again", async () => {
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block, feedback });
    const mark = later<SelfMarkResult>();
    api.selfMark.mockReturnValueOnce(mark.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /A done question about/ }));
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    await user.click(screen.getAllByRole("button", { name: "Back to questions" })[0]!);
    expect(api.questions).toHaveBeenCalledTimes(2);
    const right: QuestionList = {
      ...questionList, topics: questionList.topics.map((t) => ({
        ...t, types: t.types.map((ty) => ({ ...ty, questions: ty.questions.map((q) => (q.questionId === 6 ? { ...q, evidence: "correct" as const } : q)) })),
      })),
    };
    api.questions.mockResolvedValueOnce(right);
    expect(screen.getByText("Done: missed")).toBeTruthy();
    await act(async () => mark.resolve({ state: "marked", feedback }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Questions");
    expect(screen.getByText("Done: right")).toBeTruthy();
    expect(api.questions).toHaveBeenCalledTimes(3);
  });

  const written = block.parts.map((p) => (p.label === "c" ? { ...p, kind: "self_marked" as const } : p));
  /** The marking with parts (c) and (d) the student's to mark, the ones in `labels` marked right. */
  const own = (...labels: string[]): Feedback => ({
    ...feedback, parts: feedback.parts.map((p) => (p.label === "c" || p.label === "d" ? { ...p, right: labels.includes(p.label), selfMarked: labels.includes(p.label) } : p)),
  });

  it("in the drill, two marks answered in the wrong order both stay, and the tally said is the one on the page", async () => {
    const api = fakeApi([{ state: "block", block: { ...block, parts: written } }]);
    api.commit.mockResolvedValueOnce({ state: "marked", feedback: own() });
    const { user } = await toMarking(api);
    const [first, second] = [later<SelfMarkResult>(), later<SelfMarkResult>()];
    api.selfMark.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const right = screen.getAllByRole("button", { name: "I had this right" });
    await user.click(right[0]!);
    await user.click(right[1]!);
    await act(async () => second.resolve({ state: "marked", feedback: own("c", "d") }));
    expect(live()).toBe("Part (d) marked right. 1 part to revisit: (b).");
    await act(async () => first.resolve({ state: "marked", feedback: own("c") }));
    expect(screen.queryByRole("button", { name: /I had this/ })).toBeNull();
    expect(live()).toBe("Part (c) marked right. 1 part to revisit: (b).");
  });

  it("in the drill, a stored marking read again does not undo a mark saved while it was on its way", async () => {
    const api = fakeApi([{ state: "block", block: { ...block, parts: written } }]);
    api.commit.mockResolvedValueOnce({ state: "marked", feedback: own() });
    const { user } = await toMarking(api);
    const again = later<CommitResult>();
    api.commit.mockReturnValueOnce(again.promise);
    api.selfMark.mockResolvedValueOnce({ state: "not allowed" }).mockResolvedValueOnce({ state: "marked", feedback: own("c", "d") });
    const right = screen.getAllByRole("button", { name: "I had this right" });
    await user.click(right[0]!);
    await user.click(right[1]!);
    await act(async () => again.resolve({ state: "marked", feedback: own("c") }));
    expect(screen.queryByRole("button", { name: /I had this/ })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Part (c) was already marked.");
  });

  it("in a question read back, two marks answered in the wrong order both stay, and the tally said is the one on the page", async () => {
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block: { ...block, parts: written }, feedback: own() });
    const [first, second] = [later<SelfMarkResult>(), later<SelfMarkResult>()];
    api.selfMark.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /A done question about/ }));
    const right = await screen.findAllByRole("button", { name: "I had this right" });
    await user.click(right[0]!);
    await user.click(right[1]!);
    await act(async () => second.resolve({ state: "marked", feedback: own("c", "d") }));
    await act(async () => first.resolve({ state: "marked", feedback: own("c") }));
    expect(screen.queryByRole("button", { name: /I had this/ })).toBeNull();
    expect(live()).toBe("Part (c) marked right. 1 part to revisit: (b).");
  });
});

describe("a late reply to a report", () => {
  /** A question marked and then reported, with the reply still to come. */
  async function reported() {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    const both = withWhy({ parts: [why("b"), why("d")], unmarked: [] });
    api.commit.mockImplementation(async () => ({ state: "marked", feedback: { ...both, questionId: api.commit.mock.calls.length === 1 ? 7 : 8 } }));
    const drafts = new Map<number, Entered>();
    const lines: LineDrafts = new Map([["2:9:b", "another question"], ["3:7:b", "another course"]]);
    const { user, unmount } = await toMarking(api, { drafts, lines });
    await user.type(screen.getByRole("textbox", { name: "What did you do? (optional), part (b)" }), "mine");
    expect(lines.get("2:7:b")).toBe("mine");
    const reply = later<{ ok: boolean }>();
    api.report.mockReturnValueOnce(reply.promise);
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    return { api, user, unmount, drafts, lines, reply };
  }
  const others = [["2:9:b", "another question"], ["3:7:b", "another course"]];

  it("saved: the marking of the next question stays, only the reported one's lines go, and the topics are read again", async () => {
    const { api, user, lines, reply } = await reported();
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await onNext();
    await answerAll(user);
    await user.type(await screen.findByRole("textbox", { name: "What did you do? (optional), part (b)" }), "of the next");
    const [nexts, maps] = [api.next.mock.calls.length, api.map.mock.calls.length];
    await act(async () => reply.resolve({ ok: true }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/);
    expect(screen.getByRole("button", { name: "Next question" })).toBeTruthy();
    expect(api.next).toHaveBeenCalledTimes(nexts);
    expect(api.map).toHaveBeenCalledTimes(maps + 1);
    expect([...lines]).toEqual([...others, ["2:8:b", "of the next"]]);
  });

  it("saved: answers being typed to the next question stay", async () => {
    const { user, drafts, reply } = await reported();
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await onNext();
    await user.type(screen.getByLabelText("Answer to (a)"), "42");
    await act(async () => reply.resolve({ ok: true }));
    expect(screen.getByLabelText<HTMLInputElement>("Answer to (a)").value).toBe("42");
    expect([...drafts.keys()]).toEqual([8]);
  });

  it.each([
    ["refused", (r: ReturnType<typeof later<{ ok: boolean }>>) => r.resolve({ ok: false })],
    ["lost", (r: ReturnType<typeof later<{ ok: boolean }>>) => r.reject(new Error("down"))],
  ])("%s: says nothing on the next question, and the lines are kept", async (_name, end) => {
    const { api, user, lines, reply } = await reported();
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await onNext();
    await act(async () => end(reply));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(live()).toBe("New question: Multiple integrals.");
    expect(api.next).toHaveBeenCalledTimes(2);
    expect(lines.get("2:7:b")).toBe("mine");
  });

  it("saved after the student left the drill: the lines go and nothing is asked of the server", async () => {
    const { api, unmount, lines, reply } = await reported();
    unmount();
    const maps = api.map.mock.calls.length;
    await act(async () => reply.resolve({ ok: true }));
    expect(api.next).toHaveBeenCalledTimes(1);
    expect(api.map).toHaveBeenCalledTimes(maps);
    expect([...lines]).toEqual(others);
  });

  it.each([true, false])("while the next question is on its way (saved: %s), asks for no second one and leaves no note on the wait", async (ok) => {
    const { api, user, reply } = await reported();
    const next = later<NextResult>();
    api.next.mockReturnValueOnce(next.promise);
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await act(async () => reply.resolve({ ok }));
    expect(api.next).toHaveBeenCalledTimes(2);
    await act(async () => next.resolve({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
