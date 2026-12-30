import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Course, Diagnosis, DiagnosisResult, Feedback, NextResult, StudentBlock } from "../src/api";
import { App } from "../src/App";
import { block, course, fakeApi, feedback, hintedBlock, mappedCourse, rungs, why, withWhy } from "./fixtures";

/* The screens of a course with an angle map, joined up: the drill, the marking, the questions, the set and the mistakes. */

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, "", "#");
});

type Fake = ReturnType<typeof fakeApi>;
const other: Course = { ...mappedCourse, id: 3, name: "Another course" };
const nextBlock: NextResult = { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } };
const bothOpen: Diagnosis = { parts: [why("b"), why("d")], unmarked: [] };
const slip = (label: string, line = "", description = "dropped the sign of the normal") =>
  why(label, { state: "done", line, cause: "slip", confident: true, description });
const declined = (label: string, line = "") => why(label, { state: "declined", line, cause: "unknown", confident: false });
const marked = (diagnosis: Diagnosis, questionId = 7): Feedback => ({
  ...withWhy(diagnosis), questionId, parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, selfMarked: true } : p)),
});
const diagnosed = (...parts: Diagnosis["parts"]): DiagnosisResult => ({ state: "diagnosed", diagnosis: { parts, unmarked: [] } });

function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

const live = () => document.querySelector("[aria-live]")!.textContent!;
const lineOf = (label: string) => screen.getByRole<HTMLInputElement>("textbox", { name: `What did you do? (optional), part (${label})` });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const link = (name: string) => screen.getByRole("link", { name });

function open(api: Fake, courses: Course[] = [mappedCourse]) {
  api.courses.mockResolvedValue(courses);
  render(<App api={api} />);
  return userEvent.setup();
}
type User = ReturnType<typeof userEvent.setup>;
async function commit(user: User) {
  await user.type(await screen.findByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.type(screen.getByLabelText("Answer to (c)"), "x");
  await user.type(screen.getByLabelText("Answer to (d)"), "inward");
  await user.click(button("Check answers"));
  await screen.findByRole("button", { name: "Next question" });
}
/** Reads a done question back from the list; `questionId` is the one the server gives. */
async function reopen(api: Fake, user: User, diagnosis: Diagnosis, questionId = 7) {
  api.open.mockResolvedValueOnce({ state: "done", block: { ...block, questionId }, feedback: marked(diagnosis, questionId) });
  await user.click(await screen.findByRole("button", { name: /A done question about/ }));
  await screen.findByText(/Read back only/, { selector: ".reviewline span" });
}
const backToList = (user: User) => user.click(screen.getAllByRole("button", { name: "Back to questions" })[0]!);

describe("an explanation typed and not sent", () => {
  it("is there when the question is read back after the student moved on, each line in its own part", async () => {
    const api = fakeApi([{ state: "block", block }, nextBlock]);
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    const user = open(api);
    await commit(user);
    await user.type(lineOf("b"), " took  k = 0 ");
    await user.type(lineOf("d"), "guessed");
    await user.click(button("Next question"));
    await user.click(link("Questions"));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe(" took  k = 0 ");
    expect(lineOf("d").value).toBe("guessed");
    await user.click(link("Set"));
    await screen.findByRole("heading", { level: 1, name: "Set" });
    await user.click(link("Questions"));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe(" took  k = 0 ");
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b"), slip("d")));
    await user.click(button("Find out why"));
    expect(api.diagnose).toHaveBeenCalledWith(2, 7, { b: " took  k = 0 ", d: "guessed" });
  });

  it("is not in another question, nor in a question of another course", async () => {
    history.replaceState(null, "", "#questions");
    const api = fakeApi();
    const user = open(api, [mappedCourse, other]);
    await user.click(await screen.findByRole("button", { name: /Larkmoor/ }));
    await reopen(api, user, bothOpen);
    await user.type(lineOf("b"), "about question seven");
    await backToList(user);
    await reopen(api, user, bothOpen, 6);
    expect(lineOf("b").value).toBe("");
    await user.click(button("Change course"));
    await user.click(await screen.findByRole("button", { name: /Another course/ }));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("");
    await user.click(button("Change course"));
    await user.click(await screen.findByRole("button", { name: /Larkmoor/ }));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("about question seven");
  });

  it("is gone once it is stored, even when the reply comes after the student has left", async () => {
    history.replaceState(null, "", "#questions");
    const api = fakeApi();
    const user = open(api);
    await reopen(api, user, bothOpen);
    await user.type(lineOf("b"), "sent");
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.click(button("Find out why"));
    await backToList(user);
    await act(async () => reply.resolve(diagnosed(slip("b", "sent"), slip("d"))));
    // Not what the server would send: it shows that nothing is kept.
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("");
  });

  it("is kept when the request fails after the student has left", async () => {
    history.replaceState(null, "", "#questions");
    const api = fakeApi();
    const user = open(api);
    await reopen(api, user, bothOpen);
    await user.type(lineOf("b"), "not sent");
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.click(button("Find out why"));
    await backToList(user);
    await act(async () => reply.reject(new TypeError("no network")));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("not sent");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes for a part that was answered in another window, and stays for one that was not", async () => {
    history.replaceState(null, "", "#questions");
    const api = fakeApi();
    const user = open(api);
    await reopen(api, user, bothOpen);
    await user.type(lineOf("b"), "one");
    await user.type(lineOf("d"), "two");
    await backToList(user);
    await reopen(api, user, { parts: [slip("b", "from elsewhere"), why("d")], unmarked: [] });
    expect(screen.getByText("from elsewhere")).toBeTruthy();
    expect(lineOf("d").value).toBe("two");
    await backToList(user);
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("");
    expect(lineOf("d").value).toBe("two");
  });

  it("goes with a question reported as wrong", async () => {
    const api = fakeApi([{ state: "block", block }, nextBlock]);
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = open(api);
    await commit(user);
    await user.type(lineOf("b"), "gone");
    await user.click(button("This question is wrong"));
    await screen.findByRole("button", { name: "Check answers" });
    await user.click(link("Questions"));
    await reopen(api, user, bothOpen);
    expect(lineOf("b").value).toBe("");
  });
});

describe("going on without waiting for the cause", () => {
  it("a late reply changes nothing on the next question, says nothing there, and gives no cue", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals", followUp: true } }]);
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    const user = open(api);
    await commit(user);
    await user.click(button("Find out why"));
    await user.click(button("Next question"));
    const field = await screen.findByLabelText("Answer to (a)");
    await user.type(field, "1");
    await act(async () => reply.resolve(diagnosed(slip("b"), slip("d"))));
    expect(document.activeElement).toBe(field);
    expect(live()).toBe("New question: Multiple integrals.");
    expect(document.body.textContent).not.toMatch(/went wrong|sign of the normal|Your method was right/);
    expect(screen.getByText("Follow-up question.")).toBeTruthy();
  });

  it("nor does one that comes after a change of course", async () => {
    const api = fakeApi();
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    const user = open(api, [mappedCourse, other]);
    await user.click(await screen.findByRole("button", { name: /Larkmoor/ }));
    await commit(user);
    await user.click(button("Find out why"));
    await user.click(button("Change course"));
    await user.click(await screen.findByRole("button", { name: /Another course/ }));
    await screen.findByRole("button", { name: "Check answers" });
    await act(async () => reply.resolve(diagnosed(slip("b"), slip("d"))));
    expect(document.body.textContent).not.toMatch(/went wrong|sign of the normal/);
    expect(live()).not.toMatch(/Part \(b\)/);
  });
});

describe("that's not it", () => {
  it("is stored: the question read back later says so, with no cause to take back and nothing sent", async () => {
    const stored = new Map([["b", slip("b")], ["d", slip("d")]]);
    const now = (): Diagnosis => ({ parts: [...stored.values()], unmarked: [] });
    const api = fakeApi([{ state: "block", block }, nextBlock]);
    api.commit.mockImplementation(async () => ({ state: "marked", feedback: marked(now()) }));
    api.declineDiagnosis.mockImplementation(async (_c, _q, label) => {
      stored.set(label, declined(label));
      return { state: "diagnosed", diagnosis: now() };
    });
    const user = open(api);
    await commit(user);
    await user.click(button("That’s not it, for part (b)"));
    await screen.findByText(/You said that was not it/, { selector: ".why p" });
    expect(live()).toBe("Part (b): You said that was not it, so the cause is left as unknown.");
    await user.click(button("Next question"));
    await user.click(link("Questions"));
    await reopen(api, user, now());
    const b = within(screen.getByRole("listitem", { name: "Part (b)" }));
    expect(b.getByText(/You said that was not it/)).toBeTruthy();
    expect(b.queryByRole("button", { name: /not it/ })).toBeNull();
    expect(button("That’s not it, for part (d)")).toBeTruthy();
    expect(api.declineDiagnosis.mock.calls).toEqual([[2, 7, "b"]]);
    expect(api.diagnose).not.toHaveBeenCalled();
  });
});

describe("what is read out", () => {
  const TEX = "took $\\mathbf{n}$ as $-\\mathbf{k}$";

  it("the cause in words, never the TeX of the mistake, which is set in the group that takes focus", async () => {
    const api = fakeApi();
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    api.diagnose.mockResolvedValueOnce(diagnosed(
      slip("b", "", TEX), why("d", { state: "done", line: "", cause: "prerequisite", confident: true, description: "x", prerequisite: { angleId: 4, name: "Normals to $z = f(x, y)$" } }),
    ));
    const user = open(api);
    await commit(user);
    await user.click(button("Find out why"));
    const group = await screen.findByRole("group", { name: "Why part (b) was missed" });
    expect(live()).toBe("Part (b): Your method was right, with a slip in the arithmetic, algebra, a sign or copying. Part (d): An earlier skill is missing.");
    expect(document.activeElement).toBe(group);
    expect(group.querySelectorAll(".katex")).toHaveLength(2);
    // A skill's name has its maths set too.
    const d = screen.getByRole("group", { name: "Why part (d) was missed" });
    expect(within(d).getByText(/An earlier skill is missing:/).closest("p")!.querySelector(".katex")).not.toBeNull();
  });

  it("a hint or a chat reply with a formula is announced without its TeX; one in words is read out", async () => {
    const api = fakeApi([{ state: "block", block: hintedBlock }]);
    const user = open(api);
    await user.click(await screen.findByRole("button", { name: /hint for \(a\)/i }));
    expect(live()).toBe(`Hint 1 for part (a): ${rungs.a![0]}`);
    await user.click(button(/hint for \(a\)/i));
    await user.click(button(/hint for \(a\)/i));
    expect(live()).toBe("Hint 3 for part (a) has a formula. It is under the part’s answer.");
    await user.type(screen.getByLabelText("Your message"), "What?{Enter}");
    await waitFor(() => expect(live()).toBe("The chat replied. The reply has a formula and is in the chat."));
  });
});

describe("what is read out in a course without an angle map", () => {
  it("a hint or a chat reply with a formula is read out whole, as before", async () => {
    const api = fakeApi([{ state: "block", block: hintedBlock }]);
    const user = open(api, [course]);
    await user.click(await screen.findByRole("button", { name: /hint for \(a\)/i }));
    await user.click(button(/hint for \(a\)/i));
    await user.click(button(/hint for \(a\)/i));
    expect(live()).toBe(`Hint 3 for part (a): ${rungs.a![2]}`);
    await user.type(screen.getByLabelText("Your message"), "What?{Enter}");
    await waitFor(() => expect(live()).toBe("The chat replied: A flux is $\\iint \\mathbf{F}\\cdot\\mathbf{n}\\,dS$."));
  });
});

describe("what counts as help in a course with an angle map", () => {
  const HELP = "Hints 3 and 4 count as help: a right answer to this part will not count toward mastery.";

  it("the hints and the chat say so and promise no other question", async () => {
    const api = fakeApi([{ state: "block", block: hintedBlock }]);
    const user = open(api);
    await user.click(await screen.findByRole("button", { name: /hint for \(a\)/i }));
    expect(screen.queryByText(HELP)).toBeNull();
    await user.click(button(/hint for \(a\)/i));
    expect(button(/hint for \(a\)/i).getAttribute("aria-describedby")).toBe(screen.getByText(HELP).id);
    expect(screen.getByText(/^Asking before you answer counts as help: right answers to this question will not count toward mastery\. The chat explains wording and rules/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/come back later/);
  });
});

describe("from the keyboard alone", () => {
  /** Tabs on until `there` holds; fails when it is never reached. */
  async function tabTo(user: User, there: () => Element) {
    for (let i = 0; i < 60; i++) {
      if (document.activeElement === there()) return;
      await user.tab();
    }
    throw new Error("not reached by Tab");
  }

  it("the lines, the cause, that's not it and the next question are reached in page order", async () => {
    const api = fakeApi([{ state: "block", block }, nextBlock]);
    api.commit.mockResolvedValue({ state: "marked", feedback: marked(bothOpen) });
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b", "k"), slip("d")));
    api.declineDiagnosis.mockResolvedValueOnce(diagnosed(declined("b", "k"), slip("d")));
    const user = open(api);
    await commit(user);
    await tabTo(user, () => lineOf("b"));
    await user.keyboard("k");
    await tabTo(user, () => lineOf("d"));
    await tabTo(user, () => button("Find out why"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("group", { name: "Why part (b) was missed" })));
    await user.tab();
    expect(document.activeElement).toBe(button("That’s not it, for part (b)"));
    await user.keyboard(" ");
    await screen.findByText(/You said that was not it/, { selector: ".why p" });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Why part (b) was missed" }));
    await tabTo(user, () => button("That’s not it, for part (d)"));
    await tabTo(user, () => button("Next question"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("the set, a mistake, its row and the drill again, with focus on each as it appears", async () => {
    const api = fakeApi();
    const user = open(api);
    await screen.findByRole("button", { name: "Check answers" });
    await tabTo(user, () => link("Set"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Set" })));
    await screen.findByRole("table");
    await tabTo(user, () => link("Mistakes"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Mistakes" })));
    const angle = await screen.findByRole("link", { name: "Rate from two readings" });
    await tabTo(user, () => angle);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement!.textContent).toMatch(/^Rate from two readings/));
    expect(document.activeElement!.tagName).toBe("TH");
    await tabTo(user, () => link("Back to the drill"));
    await user.keyboard("{Enter}");
    await screen.findByRole("button", { name: "Check answers" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  });
});

describe("before the answers are checked", () => {
  const PRIVATE = "SECRET-CAUSE";
  it("nothing private reaches the page, its title, its labels or what is read out, even if more were sent", async () => {
    const leaky = {
      ...hintedBlock, followUp: true, reason: PRIVATE, blockReason: PRIVATE, purpose: PRIVATE, angle: PRIVATE, diagnosis: { parts: [slip("b", PRIVATE, PRIVATE)], unmarked: [] },
    } as StudentBlock;
    const user = open(fakeApi([{ state: "block", block: leaky }]));
    await user.click(await screen.findByRole("button", { name: /hint for \(a\)/i }));
    expect(document.documentElement.outerHTML).not.toContain(PRIVATE);
    expect(document.title).not.toContain(PRIVATE);
    expect(screen.queryByText(/What did you do|Why this question|went wrong/)).toBeNull();
  });
});
