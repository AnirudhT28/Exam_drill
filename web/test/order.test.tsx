import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CourseMap, Feedback, QuestionList, SelfMarkResult } from "../src/api";
import { Drill } from "../src/Drill";
import { Questions } from "../src/Questions";
import { block, course, fakeApi, feedback, map, mappedCourse, questionList } from "./fixtures";

/* Replies about the topics that arrive in another order than they were asked for. */

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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

  it("two changes answered in the wrong order end on the second, which alone is said", async () => {
    const { api, user, answer } = await drill();
    await answer(0, counted(1));
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(box("Multiple integrals"));
    await user.click(box("Change of variables"));
    expect(api.setFocus.mock.calls.map(([, ids]) => ids)).toEqual([[1], [1, 3]]);
    await act(async () => second.resolve(counted(1, { focus: [1, 3] })));
    expect(live()).toBe("Drilling 2 topics.");
    await act(async () => first.resolve(counted(1, { focus: [1] })));
    expect(box("Change of variables").checked).toBe(true);
    expect(screen.getByText("Drilling 2 topics")).toBeTruthy();
    expect(live()).toBe("Drilling 2 topics.");
  });

  it("the first of two answered first does not undo the second while that is being saved", async () => {
    const { api, user, answer } = await drill();
    await answer(0, counted(1));
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(box("Multiple integrals"));
    await user.click(box("Change of variables"));
    await act(async () => first.resolve(counted(1, { focus: [1] })));
    expect(box("Change of variables").checked).toBe(true);
    // The second is refused: what stands is the first, as the server has it.
    await act(async () => second.reject(new Error("down")));
    expect(box("Multiple integrals").checked).toBe(true);
    expect(box("Change of variables").checked).toBe(false);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
  });

  it("a first change refused after the second was saved changes nothing and says nothing", async () => {
    const { api, user, answer } = await drill();
    await answer(0, counted(1));
    const [first, second] = [later<CourseMap>(), later<CourseMap>()];
    api.setFocus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(box("Multiple integrals"));
    await user.click(box("Change of variables"));
    await act(async () => second.resolve(counted(1, { focus: [1, 3] })));
    await act(async () => first.reject(new Error("down")));
    expect(screen.getByText("Drilling 2 topics")).toBeTruthy();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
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

  it("does not open a question read back again once the student is back at the list", async () => {
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block, feedback });
    const mark = later<SelfMarkResult>();
    api.selfMark.mockReturnValueOnce(mark.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /A done question about/ }));
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    await user.click(screen.getAllByRole("button", { name: "Back to questions" })[0]!);
    await act(async () => mark.resolve({ state: "marked", feedback }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Questions");
  });

  it("two marks answered in the wrong order both stay", async () => {
    const written = block.parts.map((p) => (p.label === "c" ? { ...p, kind: "self_marked" as const } : p));
    const own = (...labels: string[]): Feedback => ({
      ...feedback, parts: feedback.parts.map((p) => (p.label === "c" || p.label === "d" ? { ...p, right: false, selfMarked: labels.includes(p.label) } : p)),
    });
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block: { ...block, parts: written }, feedback: own() });
    const [first, second] = [later<SelfMarkResult>(), later<SelfMarkResult>()];
    api.selfMark.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /A done question about/ }));
    const wrong = await screen.findAllByRole("button", { name: "I had this wrong" });
    await user.click(wrong[0]!);
    await user.click(wrong[1]!);
    await act(async () => second.resolve({ state: "marked", feedback: own("c", "d") }));
    await act(async () => first.resolve({ state: "marked", feedback: own("c") }));
    expect(screen.queryByRole("button", { name: /I had this/ })).toBeNull();
  });
});
