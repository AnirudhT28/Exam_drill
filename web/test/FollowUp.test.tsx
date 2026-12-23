import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpApi, type NextResult, type StudentBlock } from "../src/api";
import { App } from "../src/App";
import { Drill } from "../src/Drill";
import { block, course, fakeApi, feedback, map } from "./fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  location.hash = "";
});

const REASON = 'You missed "Closing the surface" because of the method, so this only asks you to pick one. Last time: "used $\\pi r$ for the area".';
const UNTIL = "2026-12-25T15:10:00.000Z";
const waiting: NextResult = { state: "waiting", until: UNTIL };
const mastered: NextResult = { state: "mastered" };
const given = (over: Partial<StudentBlock> = {}): NextResult => ({ state: "block", block: { ...block, followUp: false, ...over } });
const other = given({ questionId: 8, topic: "Multiple integrals" });
const dueText = new Date(UNTIL).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

const heading = () => screen.getByRole("heading", { level: 1 });
const live = () => document.querySelector("[aria-live]")!;
const button = (name: string) => screen.getByRole("button", { name });
const paper = () => screen.getByRole("main").textContent!;
const focused = (ids: number[]) => ({ ...map, focus: ids });

function start(api: ReturnType<typeof fakeApi>) {
  const user = userEvent.setup();
  render(<Drill api={api} course={course} />);
  return user;
}

async function commit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.type(screen.getByLabelText("Answer to (c)"), "x");
  await user.type(screen.getByLabelText("Answer to (d)"), "Inward.");
  await user.click(button("Check answers"));
  await screen.findByRole("button", { name: "Next question" });
}

describe("the follow-up marker and the reason", () => {
  it("before the answers are checked, says only that the question is a follow-up, even if more were sent", async () => {
    const leaky = { ...block, followUp: true, blockReason: REASON, reason: REASON, purpose: "recognise" } as StudentBlock;
    start(fakeApi([{ state: "block", block: leaky }]));
    expect((await screen.findByText(/follow-up/i)).textContent).toBe("Follow-up question.");
    const page = document.body.textContent!;
    expect(page).not.toMatch(/missed|because|Closing the surface|recogni[sz]e|why this question|retest/i);
    expect(document.body.innerHTML).not.toContain("Closing the surface");
  });

  it("marks neither a question that is no follow-up nor one of a course without an angle map", async () => {
    const user = start(fakeApi([given(), { state: "block", block: { ...block, questionId: 8 } }]));
    await screen.findByText(/Compute the volume/);
    expect(screen.queryByText(/follow-up/i)).toBeNull();
    await commit(user);
    expect(screen.queryByText(/why this question/i)).toBeNull();
    await user.click(button("Next question"));
    await screen.findByRole("button", { name: "Check answers" });
    expect(screen.queryByText(/follow-up/i)).toBeNull();
  });

  it("after the answers are checked, gives the reason in full with its maths, and it goes with the next question", async () => {
    const api = fakeApi([given({ followUp: true }), other]);
    api.commit.mockResolvedValue({ state: "marked", feedback: { ...feedback, blockReason: REASON } });
    const user = start(api);
    await commit(user);
    const line = screen.getByText(/^Why this question:/);
    expect(line.textContent).toContain('You missed "Closing the surface" because of the method, so this only asks you to pick one.');
    expect(line.querySelector(".katex")).not.toBeNull();
    expect(screen.queryByText("A new question of this type will come back later.")).toBeNull();
    await user.click(button("Next question"));
    await screen.findByRole("button", { name: "Check answers" });
    expect(document.body.textContent).not.toMatch(/why this question|Closing the surface/i);
  });

  it("the reason is text, never HTML", async () => {
    const api = fakeApi([given()]);
    api.commit.mockResolvedValue({ state: "marked", feedback: { ...feedback, blockReason: "Typed <img src=x> before." } });
    await commit(start(api));
    expect(screen.getByText(/^Why this question:/).textContent).toBe("Why this question: Typed <img src=x> before.");
    expect(document.querySelector("img")).toBeNull();
  });

  it("a done question read back from the list gives its reason; one opened to answer gives only the marker", async () => {
    location.hash = "#questions";
    const api = fakeApi([given({ questionId: 9, followUp: true })]);
    api.open.mockResolvedValueOnce({ state: "done", block: { ...block, followUp: true }, feedback: { ...feedback, blockReason: REASON } });
    const user = userEvent.setup();
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /A done question about/ }));
    expect((await screen.findByText(/^Why this question:/)).textContent).toContain("Closing the surface");
    await user.click(screen.getAllByRole("button", { name: "Back to questions" })[0]!);
    api.open.mockResolvedValueOnce({ state: "block", block: { ...block, questionId: 9, followUp: true } });
    await user.click(await screen.findByRole("button", { name: /A new question on a volume/ }));
    expect(await screen.findByText("Follow-up question.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Closing the surface");
  });
});

describe("nothing due yet", () => {
  it("says so and when the first check is due, takes focus, is read out, and never asks the server again by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const api = fakeApi([waiting]);
      render(<Drill api={api} course={course} />);
      await act(async () => {});
      expect(heading().textContent).toBe("No question is due yet.");
      expect(paper()).toContain(`Nothing in this course needs another question before ${dueText}`);
      expect(document.activeElement).toBe(heading());
      expect(live().textContent).toBe("No question is due yet.");
      expect(document.title).toBe("Exam drill");
      await act(async () => void (await vi.advanceTimersByTimeAsync(3 * 24 * 3600 * 1000)));
      expect(api.next).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the time shown is never before the check is due", async () => {
    start(fakeApi([{ state: "waiting", until: "2026-12-25T15:09:00.001Z" }]));
    await screen.findByText(new RegExp(dueText));
  });

  it("Check again asks once, keeps the focus on the button while nothing is due, and shows a question when there is one", async () => {
    const api = fakeApi([waiting, waiting, other]);
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: "Check again" }));
    await waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
    expect(document.activeElement).toBe(button("Check again"));
    await user.click(button("Check again"));
    await waitFor(() => expect(heading().textContent).toMatch(/^Multiple integrals/));
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("always links to the questions, and offers all topics only when some were picked", async () => {
    start(fakeApi([waiting]));
    expect((await screen.findByRole("link", { name: "Choose a question" })).getAttribute("href")).toBe("#questions");
    await screen.findByText("Drilling all topics");
    expect(screen.queryByRole("button", { name: "Drill all topics" })).toBeNull();
  });

  it("with picked topics, speaks of those; Drill all topics clears them and shows what is next", async () => {
    const api = fakeApi([waiting, other]);
    api.map.mockResolvedValue(focused([1, 3]));
    const user = start(api);
    await screen.findByText(/Nothing in the 2 topics you are drilling needs another question/);
    await user.click(button("Drill all topics"));
    expect(api.setFocus).toHaveBeenCalledWith(1, []);
    await waitFor(() => expect(heading().textContent).toMatch(/^Multiple integrals/));
    expect(api.setFocus.mock.invocationCallOrder[0]!).toBeLessThan(api.next.mock.invocationCallOrder[1]!);
  });

  it("Drill all topics with still nothing due leaves the focus on the heading, as its button is gone", async () => {
    const api = fakeApi([waiting]);
    api.map.mockResolvedValue(focused([1]));
    const user = start(api);
    await screen.findByText(/Nothing in the topic you are drilling needs/);
    await user.click(button("Drill all topics"));
    await screen.findByText(/Nothing in this course needs/);
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(api.next).toHaveBeenCalledTimes(2);
  });

  it("a focus that could not be cleared says so and stays", async () => {
    const api = fakeApi([waiting]);
    api.map.mockResolvedValue(focused([1]));
    api.setFocus.mockRejectedValueOnce(new Error("down"));
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: "Drill all topics" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The focus was not saved. Try again.");
    expect(button("Drill all topics")).toBe(document.activeElement);
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it("picking topics beside it does not move the focus; the page says the old answer is out of date and offers the next question", async () => {
    const api = fakeApi([waiting, other]);
    api.map.mockResolvedValue(focused([2]));
    const user = start(api);
    await screen.findByText(/Nothing in the topic you are drilling needs/);
    const box = screen.getByRole("checkbox", { name: "Focus on Multiple integrals" });
    await user.click(box);
    await waitFor(() => expect(heading().textContent).toBe("You changed the topics to drill."));
    expect(paper()).not.toContain(dueText);
    expect(document.activeElement).toBe(box);
    expect(api.next).toHaveBeenCalledTimes(1);
    await user.click(button("Next question"));
    await waitFor(() => expect(heading().textContent).toMatch(/^Multiple integrals/));
  });

  it("a focus change the server refused leaves the answer as it was", async () => {
    const api = fakeApi([waiting]);
    api.setFocus.mockRejectedValueOnce(new Error("down"));
    const user = start(api);
    await user.click(await screen.findByRole("checkbox", { name: "Focus on Multiple integrals" }));
    await screen.findByText("The focus was not saved. Try again.");
    expect(heading().textContent).toBe("No question is due yet.");
  });

  it("without the topic list, still says what is so and links to the questions", async () => {
    const api = fakeApi([waiting]);
    api.map.mockRejectedValue(new Error("down"));
    start(api);
    expect(await screen.findByText(/Nothing in the topics you are drilling needs/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose a question" })).toBeTruthy();
  });
});

describe("everything mastered", () => {
  it("says so for the course, with a way on, and asks nothing by itself", async () => {
    const api = fakeApi([mastered]);
    start(api);
    await waitFor(() => expect(heading().textContent).toBe("Nothing is left to master here."));
    await screen.findByText(/You have mastered everything in this course\./);
    expect(document.activeElement).toBe(heading());
    expect(live().textContent).toBe("Nothing is left to master here.");
    expect(screen.getByRole("link", { name: "Choose a question" }).getAttribute("href")).toBe("#questions");
    await new Promise((go) => setTimeout(go, 1300));
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it("with picked topics, claims only those and offers the rest", async () => {
    const api = fakeApi([mastered, other]);
    api.map.mockResolvedValue(focused([2]));
    const user = start(api);
    await screen.findByText(/You have mastered everything in the topic you are drilling\./);
    expect(paper()).not.toContain("this course");
    await user.click(button("Drill all topics"));
    await waitFor(() => expect(heading().textContent).toMatch(/^Multiple integrals/));
  });
});

describe.each([["waiting", waiting, "No question is due yet."], ["mastered", mastered, "Nothing is left to master here."]])("every way into %s", (_name, result, title) => {
  const there = () => waitFor(() => expect(heading().textContent).toBe(title));

  it("Next question after the feedback, which leaves no question behind", async () => {
    const user = start(fakeApi([given(), result]));
    await commit(user);
    await user.click(button("Next question"));
    await there();
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(paper()).not.toMatch(/Compute the volume|revisit/);
    expect(screen.getByText(/The chat is about one question/)).toBeTruthy();
  });

  it("a skip", async () => {
    const api = fakeApi([given()]);
    api.skip.mockResolvedValueOnce(result);
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: "Skip this question" }));
    await there();
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it("another topic after a failure", async () => {
    const api = fakeApi([{ state: "failed", reason: "The question could not be prepared." }]);
    api.skipTopic.mockResolvedValueOnce(result);
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: "Another topic" }));
    await there();
  });

  it("the end of a wait, which stops the asking", async () => {
    const api = fakeApi([{ state: "preparing", topic: "Change of variables", sinceSeconds: 1 }, result]);
    start(api);
    await waitFor(() => expect(heading().textContent).toBe(title), { timeout: 2500 });
    await new Promise((go) => setTimeout(go, 1300));
    expect(api.next).toHaveBeenCalledTimes(2);
  });

  it("a question closed elsewhere, without promising a next one", async () => {
    const api = fakeApi([given(), result]);
    api.skip.mockResolvedValueOnce({ state: "not current" });
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: "Skip this question" }));
    await there();
    expect((await screen.findByRole("alert")).textContent).toBe("This question is no longer open, so it was not skipped.");
  });

  it("a type asked for from the list: stays there and says so, since the drill would only show nothing due again", async () => {
    location.hash = "#questions";
    const api = fakeApi([result]);
    api.request.mockResolvedValueOnce(result);
    const user = userEvent.setup();
    render(<App api={api} />);
    const ask = (await screen.findAllByRole("button", { name: /^New question/ }))[2]!;
    await user.click(ask);
    expect((await screen.findByRole("alert")).textContent).toBe("No new question on Volume between surfaces could be prepared just now. Open one from the list, or ask for another type.");
    expect(location.hash).toBe("#questions");
    expect(api.next).not.toHaveBeenCalled();
    await waitFor(() => expect(api.questions).toHaveBeenCalledTimes(2));
    expect(ask.getAttribute("aria-disabled")).toBeNull();
  });

  it("and out again: choose a question, open one, and answer it", async () => {
    location.hash = "#drill";
    const api = fakeApi([result, given({ questionId: 9, topic: "Multiple integrals" })]);
    const user = userEvent.setup();
    render(<App api={api} />);
    await user.click(await screen.findByRole("link", { name: "Choose a question" }));
    const row = (await screen.findByText("A new question on a volume.")).closest("li")!;
    await user.click(within(row).getByRole("button"));
    await screen.findByRole("button", { name: "Check answers" });
    expect(heading().textContent).toMatch(/^Multiple integrals/);
  });
});

describe("the page's own API", () => {
  it.each([waiting, mastered])("passes $state through from next, skip, skip-topic and request", async (result) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(result), { status: 200 })));
    expect(await httpApi.next(1)).toEqual(result);
    expect(await httpApi.skip(1, 7)).toEqual(result);
    expect(await httpApi.skipTopic(1)).toEqual(result);
    expect(await httpApi.request(1, 11)).toEqual(result);
  });
});
