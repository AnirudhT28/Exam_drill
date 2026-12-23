import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, httpApi, type Course, type Progress, type ProgressAngle, type Upcoming } from "../src/api";
import { App } from "../src/App";
import { course, fakeApi, mappedCourse, progress } from "./fixtures";

beforeEach(() => {
  location.hash = "#set";
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  location.hash = "";
});

/** The same history while a question is being answered, as the server sends it. */
const answering: Progress = { ...progress, answering: true, next: null, mistakes: null, angles: progress.angles.map((a) => ({ ...a, recurring: null })) };
const empty: Progress = {
  mapped: true, answering: false, focus: [], mastered: 0, total: 0, next: { state: "unavailable" }, angles: [], mistakes: [],
  lowerBound: { blocks: 0, needTwo: 0, needOne: 0, needNone: 0 },
};
const REASON = /not clear which method to use/;
const MISTAKE = /Drops the sign|Puts the item back/;

function apiOf(p: Progress | Promise<Progress> = progress, courses: Course[] = [mappedCourse]) {
  const api = fakeApi();
  api.courses.mockResolvedValue(courses);
  api.progress.mockImplementation(async () => p);
  return api;
}
function start(api: ReturnType<typeof fakeApi>) {
  render(<App api={api} />);
  return userEvent.setup();
}
/** A promise settled by the test. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const main = () => screen.getByRole("main");
const words = () => main().textContent!.replaceAll(" ", " ");
const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });
const views = () => within(screen.getByRole("navigation", { name: "Views" })).getAllByRole("link").map((a) => a.textContent);
const rowOf = (name: string) => screen.getByRole("rowheader", { name: new RegExp(`^${name}`) }).closest("tr")!;
const cells = (name: string) => within(rowOf(name)).getAllByRole("cell").map((c) => c.textContent);

describe("the set, after the scripted history", () => {
  it("the header has the counts, what is next, why, and the lower bound labelled as one", async () => {
    const api = apiOf();
    start(api);
    await screen.findByRole("table");
    expect(api.progress).toHaveBeenCalledWith(mappedCourse.id);
    expect(words()).toContain("Mastered 1 of 12 angles in the whole course.");
    expect(words()).toContain("Next: Chances that change between draws, a follow-up.");
    expect(words()).toMatch(/Why: You missed "Chances that change between draws" because it was not clear which method to use/);
    expect(words()).toContain("At least 21 more questions to master the whole course.");
    expect(words()).toContain("This is an optimistic lower bound: it assumes every answer from now on is right and without help.");
    expect(words()).toContain("10 angles need at least 2 more, 1 angle needs at least 1 more and 1 needs none.");
  });

  it("has one row per angle in the server's order, with its state in words, attempts and recurring mistakes", async () => {
    start(apiOf());
    await screen.findByRole("table");
    const names = screen.getAllByRole("rowheader").map((r) => within(r).getByText((_, el) => el?.className === "anglename").textContent);
    expect(names).toEqual(progress.angles.map((a) => a.name));
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Angle", "State", "Attempts", "Recurring mistakes"]);
    expect(cells("Combining successive changes")).toEqual(["Mastered", "3", "0"]);
    expect(cells("Matching rate and periods")).toEqual(["Shaky", "4", "0"]);
    expect(cells("Rate from two readings")).toEqual(["Learning", "4", "1, see the mistakes"]);
    expect(cells("Solving for the time")).toEqual(["Not seen", "0", "0"]);
    expect(rowOf("Rate from two readings").textContent).toContain("Linear and quadratic models, Straight-line rule from a situation");
  });

  it("what is next links to its row, which takes focus and is marked", async () => {
    const user = start(apiOf());
    await user.click(await screen.findByRole("link", { name: "Chances that change between draws" }));
    const head = within(rowOf("Chances that change between draws")).getByRole("rowheader");
    await waitFor(() => expect(document.activeElement).toBe(head));
    expect(rowOf("Chances that change between draws").getAttribute("aria-current")).toBe("true");
    expect(document.querySelectorAll("[aria-current]")).toHaveLength(1);
  });

  it("a reason, a name and a mistake are text: maths is set, and markup is not", async () => {
    const name = "Sign of $x^2$ <img src=x>";
    start(apiOf({
      ...progress, next: { state: "angle", angleId: 7, name, followUp: false, reason: "<img src=y> $y$" },
      angles: [{ ...progress.angles[0]!, name }],
    }));
    await screen.findByRole("table");
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelectorAll("main .katex").length).toBe(3);
  });

  it("before any commit gives what is next and no reason", async () => {
    start(apiOf({ ...progress, next: { state: "angle", angleId: 7, name: "Combining successive changes", followUp: false, reason: null } }));
    await screen.findByRole("table");
    expect(words()).toContain("Next: Combining successive changes.");
    expect(words()).not.toContain("Why:");
  });
});

describe("what is next, in every state", () => {
  const until = "2026-12-13T10:10:00.000Z";
  it.each<[Upcoming, RegExp]>([
    [{ state: "asked for" }, /Next: a question of the type you asked for\./],
    [{ state: "deciding" }, /Next: a follow-up to a part you missed\. What it is about waits on why you missed it\./],
    [{ state: "waiting", until }, /Next: nothing in this course is due before .*13/],
    [{ state: "mastered" }, /Next: nothing\. You have mastered everything in this course\./],
    [{ state: "over ceiling" }, /Next: no new question, because this month’s spending limit is reached\./],
    [{ state: "unavailable" }, /Next: something is left to master in this course, but no question can be prepared for it\./],
  ])("%o", async (next, said) => {
    start(apiOf({ ...progress, next }));
    await screen.findByRole("table");
    expect(words()).toMatch(said);
  });

  it("with a focus, says it keeps to those topics while the counts are of the whole course", async () => {
    start(apiOf({ ...progress, focus: [3] }));
    await screen.findByRole("table");
    expect(words()).toContain("Next in the topic you are drilling: Chances that change between draws");
    expect(words()).toContain("Mastered 1 of 12 angles in the whole course.");
    expect(words()).toContain("At least 21 more questions to master the whole course.");
  });

  it("with a focus and nothing due, names the topics once", async () => {
    start(apiOf({ ...progress, focus: [1, 3], next: { state: "mastered" } }));
    await screen.findByRole("table");
    expect(words()).toContain("Next: nothing. You have mastered everything in the 2 topics you are drilling.");
  });
});

describe("the lower bound", () => {
  it("nothing left", async () => {
    start(apiOf({ ...progress, mastered: 12, next: { state: "mastered" }, lowerBound: { blocks: 0, needTwo: 0, needOne: 0, needNone: 12 } }));
    await screen.findByRole("table");
    expect(words()).toContain("No more questions are needed: the whole course is mastered.");
    expect(words()).not.toMatch(/At least \d|lower bound/);
  });

  it("one question", async () => {
    start(apiOf({ ...progress, mastered: 11, lowerBound: { blocks: 1, needTwo: 0, needOne: 1, needNone: 11 } }));
    await screen.findByRole("table");
    expect(words()).toContain("At least 1 more question to master the whole course.");
    expect(words()).toContain("1 angle needs at least 1 more and 11 need none.");
  });
});

describe("the mistakes", () => {
  beforeEach(() => {
    location.hash = "#mistakes";
  });

  it("lists them in the server's order with the count and the cause in words, each linked to its angle's row", async () => {
    const api = apiOf();
    const user = start(api);
    await h1("Mistakes");
    const items = within(await screen.findByRole("list", { name: "Recurring mistakes" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Drops the sign.3 times. A slip in the working. Angle: Rate from two readings",
      "Puts the item back.2 times. Choosing the method. Angle: Chances that change between draws",
    ]);
    await user.click(within(items[0]!).getByRole("link", { name: "Rate from two readings" }));
    await h1("Set");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("rowheader", { name: /^Rate from two readings/ })));
    expect(api.progress).toHaveBeenCalledTimes(2);
  });

  it("one whose angle is no longer in the set has its name and no link", async () => {
    start(apiOf({ ...progress, mistakes: [{ ...progress.mistakes![0]!, angleId: null }] }));
    const list = await screen.findByRole("list", { name: "Recurring mistakes" });
    expect(list.textContent).toContain("Rate from two readings");
    expect(within(list).queryByRole("link")).toBeNull();
  });

  it("none yet", async () => {
    start(apiOf({ ...progress, mistakes: [] }));
    expect(await screen.findByText("No mistake has come back yet. One is listed here once you have made it twice.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Recurring mistakes" })).toBeNull();
  });

  it("a count in the set leads here", async () => {
    location.hash = "#set";
    const user = start(apiOf());
    await user.click(within(await screen.findByRole("table").then(() => rowOf("Rate from two readings"))).getByRole("link", { name: /^1/ }));
    await h1("Mistakes");
    expect(await screen.findByText("Drops the sign.")).toBeTruthy();
  });
});

describe("while a question is being answered", () => {
  it("the set keeps its counts and says that what is next and the mistakes are hidden", async () => {
    start(apiOf(answering));
    await screen.findByRole("table");
    expect(words()).toContain("Mastered 1 of 12 angles in the whole course.");
    expect(words()).toContain("At least 21 more questions");
    expect(words()).toContain("What is next and your recurring mistakes are hidden until you have checked or put aside the question you are answering.");
    expect(words()).not.toMatch(/Next|Why:/);
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Angle", "State", "Attempts"]);
    expect(cells("Rate from two readings")).toEqual(["Learning", "4"]);
  });

  it("the mistakes view says they are hidden, not that there are none", async () => {
    location.hash = "#mistakes";
    start(apiOf(answering));
    expect(await screen.findByText(/^Your recurring mistakes are hidden until/)).toBeTruthy();
    expect(words()).not.toMatch(/No mistake|sign|item back/);
  });
});

describe("nothing of an earlier read stays on the page", () => {
  it("on coming back to the view, before the new read is in, if it fails, and once it is in", async () => {
    const api = apiOf();
    const user = start(api);
    await screen.findByText(REASON);
    await user.click(screen.getByRole("link", { name: "Back to the drill" }));
    await screen.findByRole("button", { name: "Check answers" });
    expect(document.body.textContent).not.toMatch(REASON);
    const read = later<Progress>();
    api.progress.mockImplementationOnce(() => read.promise);
    await user.click(screen.getByRole("link", { name: "Set" }));
    expect(await screen.findByText("Loading the set…")).toBeTruthy();
    expect(words()).not.toMatch(/Mastered|Next|Why:|not clear/);
    await act(async () => read.resolve(answering));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(REASON);
    api.progress.mockRejectedValueOnce(new TypeError("no answer"));
    await user.click(screen.getByRole("link", { name: "Mistakes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The drill server did not answer.");
    expect(document.body.textContent).not.toMatch(MISTAKE);
  });

  it("from the set to the mistakes and back, each reads again and shows nothing meanwhile", async () => {
    const api = apiOf();
    const user = start(api);
    await screen.findByRole("table");
    const read = later<Progress>();
    api.progress.mockImplementationOnce(() => read.promise);
    await user.click(screen.getByRole("link", { name: "Mistakes" }));
    expect(await screen.findByText("Loading the mistakes…")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(MISTAKE);
    expect(document.body.textContent).not.toMatch(REASON);
    await act(async () => read.resolve(progress));
    expect(await screen.findByText("Drops the sign.")).toBeTruthy();
  });

  it("on a change of course, and a late answer for the course before is not shown", async () => {
    const other: Course = { ...mappedCourse, id: 3, name: "Other" };
    const api = apiOf(progress, [mappedCourse, other]);
    const slow = later<Progress>();
    const second = later<Progress>();
    api.progress.mockImplementation((id) => (id === other.id ? second.promise : slow.promise));
    const user = start(api);
    await user.click(await screen.findByRole("button", { name: /^Larkmoor/ }));
    await screen.findByText("Loading the set…");
    await user.click(screen.getByRole("button", { name: "Change course" }));
    await user.click(await screen.findByRole("button", { name: /^Other/ }));
    await screen.findByText("Loading the set…");
    await act(async () => slow.resolve(progress));
    expect(screen.getByText("Loading the set…")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(REASON);
    await act(async () => second.resolve({ ...empty, total: 1, angles: [{ ...progress.angles[0]!, name: "Of the other course" }] }));
    expect(screen.getAllByRole("rowheader")).toHaveLength(1);
  });

  it("when the tab is left the cues go, and on return it reads again without moving focus", async () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const turn = (to: boolean) => act(async () => {
      hidden = to;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    location.hash = "#set-angle-11";
    const api = apiOf();
    start(api);
    await screen.findByText(REASON);
    act(() => screen.getByRole("link", { name: "Back to the drill" }).focus());
    await turn(true);
    expect(document.body.textContent).not.toMatch(REASON);
    expect(screen.getByRole("table")).toBeTruthy();
    const read = later<Progress>();
    api.progress.mockImplementationOnce(() => read.promise);
    await turn(false);
    expect(document.body.textContent).not.toMatch(REASON);
    await act(async () => read.resolve(answering));
    expect(words()).toMatch(/hidden until/);
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Back to the drill" }));
    await turn(true);
    await turn(false);
    expect(await screen.findByText(REASON)).toBeTruthy();
  });

  it("an answer that arrives after the tab was left is not shown", async () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const read = later<Progress>();
    start(apiOf(read.promise));
    await screen.findByText("Loading the set…");
    await act(async () => {
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => read.resolve(progress));
    expect(document.body.textContent).not.toMatch(REASON);
  });
});

describe("loading and failing", () => {
  it.each([["#set", "Set"], ["#mistakes", "Mistakes"]])("%s: a failed read says so, and trying again works from the keyboard", async (hash, title) => {
    location.hash = hash;
    const api = apiOf();
    api.progress.mockRejectedValueOnce(new ApiError(500));
    const user = start(api);
    expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong on the server.");
    expect(screen.queryByText(/^Loading/)).toBeNull();
    screen.getByRole("button", { name: "Try again" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.body.textContent).toMatch(/Rate from two readings/));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(await h1(title));
    expect(document.title).toBe(`${title}: exam drill`);
  });
});

describe("courses of every kind", () => {
  it("no angle map: each question type is a row, with no recommendation or mistakes, and the drill is a link away", async () => {
    const angles = progress.angles.slice(0, 2).map((a): ProgressAngle => ({ ...a, name: a.type, recurring: 0 }));
    const user = start(apiOf({ ...progress, mapped: false, next: null, mistakes: [], mastered: 1, total: 2, angles, lowerBound: { blocks: 2, needTwo: 1, needOne: 0, needNone: 1 } }, [course]));
    await screen.findByRole("table");
    expect(words()).toContain("This course has no angle map, so each question type counts as one angle. Nothing is recommended and no mistakes are recorded.");
    expect(words()).toContain("Mastered 1 of 2 question types in the whole course.");
    expect(words()).toContain("1 question type needs at least 2 more and 1 needs none.");
    expect(words()).not.toMatch(/Next|hidden/);
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Question type", "State", "Attempts"]);
    expect(screen.getAllByRole("row")[1]!.textContent).toBe("Price after percentage changesPercentages and growthMastered3");
    expect(views()).toEqual(["Back to the drill", "Questions", "Figures"]);
    await user.click(screen.getByRole("link", { name: "Back to the drill" }));
    expect(await screen.findByRole("button", { name: "Check answers" })).toBeTruthy();
  });

  it("no angle map, while answering: says nothing of anything hidden", async () => {
    start(apiOf({ ...answering, mapped: false }, [course]));
    await screen.findByRole("table");
    expect(words()).not.toMatch(/Next|hidden/);
  });

  it.each([true, false])("no angle map, the mistakes opened directly (answering: %s)", async (busy) => {
    location.hash = "#mistakes";
    start(apiOf({ ...empty, mapped: false, answering: busy, next: null, mistakes: busy ? null : [] }, [course]));
    expect(await screen.findByText("This course has no angle map, so no mistakes are recorded.")).toBeTruthy();
    expect(words()).not.toMatch(/hidden|come back/);
  });

  it("zero angles, with a map and without one", async () => {
    start(apiOf(empty));
    expect(await screen.findByText("There is no angle to practise: every question type of this course is excluded.")).toBeTruthy();
    expect(words()).not.toMatch(/Mastered|Next|At least|No more questions/);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("zero question types and no map", async () => {
    start(apiOf({ ...empty, mapped: false, next: null }, [course]));
    expect(await screen.findByText("There is no question type to practise in this course.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("200 angles: a row each, and a link to the last one finds it", async () => {
    location.hash = "#set-angle-200";
    const angles = Array.from({ length: 200 }, (_, i): ProgressAngle => ({ ...progress.angles[5]!, angleId: i + 1, name: `A${i + 1}` }));
    start(apiOf({ ...progress, mastered: 0, total: 200, angles, mistakes: [], lowerBound: { blocks: 400, needTwo: 200, needOne: 0, needNone: 0 } }));
    await screen.findByRole("table");
    expect(screen.getAllByRole("row")).toHaveLength(201);
    expect(words()).toContain("Mastered 0 of 200 angles in the whole course.");
    expect(words()).toContain("At least 400 more questions");
    expect(words()).toContain("200 angles need at least 2 more.");
    expect(document.activeElement).toBe(document.getElementById("set-angle-200"));
  });

  it("a link to an angle that is not in the set leaves focus on the heading", async () => {
    location.hash = "#set-angle-999";
    start(apiOf());
    await screen.findByRole("table");
    expect(document.activeElement).toBe(await h1("Set"));
    expect(document.querySelector("[aria-current]")).toBeNull();
  });
});

describe("the way there", () => {
  it("a mapped course links to both from the drill, and each view to the other", async () => {
    location.hash = "#drill";
    const user = start(apiOf());
    await screen.findByRole("button", { name: "Check answers" });
    expect(views()).toEqual(["Set", "Mistakes", "Questions", "Figures"]);
    screen.getByRole("link", { name: "Set" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(async () => expect(document.activeElement).toBe(await h1("Set")));
    expect(views()).toEqual(["Back to the drill", "Mistakes", "Questions", "Figures"]);
    expect(screen.getByRole("link", { name: "Skip to the set" }).getAttribute("href")).toBe("#set-list");
    await user.click(screen.getByRole("link", { name: "Mistakes" }));
    await waitFor(async () => expect(document.activeElement).toBe(await h1("Mistakes")));
    expect(views()).toEqual(["Back to the drill", "Set", "Questions", "Figures"]);
  });

  it("a course with no angle map has neither link and asks for no progress", async () => {
    location.hash = "#drill";
    const api = apiOf(progress, [course]);
    start(api);
    await screen.findByRole("button", { name: "Check answers" });
    expect(views()).toEqual(["Questions", "Figures"]);
    expect(api.progress).not.toHaveBeenCalled();
  });

  it("the page's own API reads the course's progress", async () => {
    const fetched = vi.fn(async (_path: string, _init?: RequestInit) => new Response(JSON.stringify(progress), { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    expect(await httpApi.progress(2)).toEqual(progress);
    expect(fetched).toHaveBeenCalledWith("/api/courses/2/progress", { method: "GET" });
  });
});
