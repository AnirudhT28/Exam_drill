import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ChatResult, type ChatTurn, type NextResult } from "../src/api";
import { CHAT_NOTE, CHAT_OPEN_NOTE } from "../src/Chat";
import { Drill } from "../src/Drill";
import type { Entered } from "../src/Feedback";
import { block, course, fakeApi, feedback, hintedBlock, rungs } from "./fixtures";

afterEach(() => vi.restoreAllMocks());

async function shown(api: ReturnType<typeof fakeApi> = fakeApi()) {
  const user = userEvent.setup();
  render(<Drill api={api} course={course} />);
  await screen.findByText(/Compute the volume/);
  return { api, user };
}

const check = () => screen.getByRole("button", { name: "Check answers" });
const live = () => document.querySelector("[aria-live]")!;

/** Answers every part, so Check answers commits without a confirm. */
async function answerAll(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.type(screen.getByLabelText("Answer to (c)"), "x");
  await user.type(screen.getByLabelText("Answer to (d)"), "The field points inward.");
}

describe("drill view", () => {
  it("shows the quiet line as the view's heading, the parts and their controls", async () => {
    await shown();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Flux, Stokes and Divergence, Flux through a capped surface, exam level");
    expect(screen.getByRole("radiogroup").querySelectorAll("input[type=radio]")).toHaveLength(4);
    expect(screen.getAllByText("Write π as pi. Fractions are fine.")).toHaveLength(1);
    expect(screen.getByLabelText("Answer to (c)").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Answer to (d)").tagName).toBe("TEXTAREA");
    expect(document.querySelector("[placeholder]")).toBeNull();
    for (const field of screen.getByRole("main").querySelectorAll("input[type=text], textarea")) {
      expect(field.getAttribute("autocapitalize")).toBe("none");
      expect(field.getAttribute("autocorrect")).toBe("off");
      expect(field.getAttribute("spellcheck")).toBe("false");
      expect(field.getAttribute("name")).toMatch(/^answer-/);
    }
    // The question comes before the skill map in the page.
    const main = screen.getByRole("main");
    const map = screen.getByRole("complementary", { name: "Skill map" });
    expect(main.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: "Skip to the question" }).getAttribute("href")).toBe("#question");
  });

  it("says nothing about a retest on an ordinary question", async () => {
    await shown();
    expect(screen.queryByText(/^Retest:/)).toBeNull();
  });

  it("says above the question that it is a retest", async () => {
    await shown(fakeApi([{ state: "block", block: { ...block, retest: true } }]));
    const line = screen.getByText("Retest: you missed a question of this type earlier, or needed a hint on it.");
    expect(line.compareDocumentPosition(screen.getByRole("heading", { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("before commit, a figure's alt text is a plain one: nothing is known of what it shows", async () => {
    await shown(fakeApi([{ state: "block", block: { ...block, figure: { id: 3 } } }]));
    expect(screen.getByRole("img").getAttribute("alt")).toBe("Figure for this question");
  });

  it("under a number field, says how the typed text is read, or that it cannot be read", async () => {
    const { user } = await shown();
    const field = screen.getByLabelText("Answer to (a)");
    expect(screen.queryByText(/^Read as/)).toBeNull();
    await user.type(field, "128pi/3");
    const reading = screen.getByText(/^Read as/);
    expect(reading.textContent).toBe("Read as 134.041");
    expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(reading.id);
    await user.clear(field);
    await user.type(field, "sqrt(2)/2");
    expect(screen.queryByText(/^Read as/)).toBeNull();
    const unread = screen.getByText(/as a number/);
    expect(unread.textContent).toBe("Can’t read this as a number. Use a decimal, a fraction like 3/4, or pi (128pi/3).");
    expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(unread.id);
    await user.clear(field);
    await user.type(field, "1,5");
    expect(screen.getByText(/^Read as/).textContent).toBe("Read as 1.5");
  });

  it("Check answers treats an unreadable number like a missing answer: it names the part, focuses it, and does not commit", async () => {
    const { api, user } = await shown();
    await answerAll(user);
    await user.clear(screen.getByLabelText("Answer to (a)"));
    await user.type(screen.getByLabelText("Answer to (a)"), "1,000");
    screen.getAllByRole("radio")[0]!.focus();
    await user.click(check());
    expect(api.commit).not.toHaveBeenCalled();
    const note = document.getElementById(check().getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("Part (a) can’t be read as a number.");
    expect(document.activeElement).toBe(screen.getByLabelText("Answer to (a)"));
    await user.clear(screen.getByLabelText("Answer to (a)"));
    await user.type(screen.getByLabelText("Answer to (a)"), "1000");
    expect(check().getAttribute("aria-describedby")).toBeNull();
    await user.click(check());
    await waitFor(() => expect(api.commit).toHaveBeenCalledTimes(1));
  });

  it("Check answers stays enabled; pressed early, it names the missing parts and focuses the first", async () => {
    const { api, user } = await shown();
    expect(check().hasAttribute("disabled")).toBe(false);
    await user.click(check());
    expect(api.commit).not.toHaveBeenCalled();
    const note = document.getElementById(check().getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("Answer parts (a) and (b) before checking.");
    expect(document.activeElement).toBe(screen.getByLabelText("Answer to (a)"));

    await user.type(screen.getByLabelText("Answer to (a)"), "128pi/3");
    expect(note.textContent).toBe("Answer part (b) before checking.");
    await user.click(check());
    expect(document.activeElement).toBe(screen.getAllByRole("radio")[0]);
    await user.click(screen.getAllByRole("radio")[1]!);
    expect(check().getAttribute("aria-describedby")).toBeNull();
  });

  it("asks before committing with an empty formula or written part, and commits on yes", async () => {
    const { api, user } = await shown();
    await user.type(screen.getByLabelText("Answer to (a)"), "128pi/3");
    await user.click(screen.getAllByRole("radio")[1]!);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.click(check());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]![0]).toContain("(c) and (d)");
    expect(api.commit).not.toHaveBeenCalled();
    await user.click(check());
    await screen.findByText(/This answer can come from:/);
    expect(api.commit).toHaveBeenCalledWith(1, 7, [
      { label: "a", text: "128pi/3" }, { label: "b", choice: 1 }, { label: "c", text: "" }, { label: "d", text: "", selfMark: false },
    ]);
  });

  it("while sending, Check answers keeps focus and ignores more presses", async () => {
    let finish: () => void = () => {};
    const api = fakeApi();
    api.commit.mockImplementationOnce(() => new Promise((go) => (finish = () => go({ state: "over ceiling" }))));
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    expect(check().getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(check());
    await user.click(check());
    expect(api.commit).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("committing shows the feedback with the named mistake, announces it, and moves focus to the heading", async () => {
    const { api, user } = await shown();
    await answerAll(user);
    await user.click(check());
    const cause = await screen.findByText(/This answer can come from:/);
    expect(cause.closest("p")?.textContent).toContain("taking the normal component to be zero on the disc");
    expect(screen.getByRole("button", { name: "Next question" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check answers" })).toBeNull();
    expect(api.map).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    expect(live().textContent).toBe("Marked. 2 parts to revisit: (b) and (d).");
  });

  it("keeps the typed answers when the spend ceiling stops the commit, and the limit can be raised there", async () => {
    const api = fakeApi();
    api.commit.mockResolvedValueOnce({ state: "over ceiling" });
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    const problem = await screen.findByText(/spending limit is reached/);
    expect(problem.textContent).toContain("$19.42 spent of your $20.00 monthly limit");
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
    const limit = screen.getByLabelText("Monthly limit ($)");
    await user.clear(limit);
    await user.type(limit, "25");
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() => expect(api.setCeiling).toHaveBeenCalledWith(25));
    expect(await screen.findByText("The monthly limit is now $25.00. Check your answers again.")).toBeTruthy();
    expect(screen.queryByLabelText("Monthly limit ($)")).toBeNull();
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
    await waitFor(() => expect(document.activeElement).toBe(check()));
    await user.click(check());
    await screen.findByText(/This answer can come from:/);
  });

  it("a commit the server never answered keeps the typed answers and says so", async () => {
    const api = fakeApi();
    api.commit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    expect((await screen.findByRole("alert")).textContent).toBe("Your answers could not be sent. They are kept here; check them again in a moment.");
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
    expect(screen.getByLabelText("Answer to (d)")).toHaveProperty("value", "The field points inward.");
  });

  it("a server error on commit is told apart from no answer", async () => {
    const api = fakeApi();
    api.commit.mockRejectedValueOnce(new ApiError(500));
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Something went wrong on the server\./);
  });

  it("a commit that finds the question closed elsewhere says so and shows the next one", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    api.commit.mockResolvedValueOnce({ state: "not current" });
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    expect((await screen.findByRole("alert")).textContent).toBe("This question was closed in another tab. Here is the next one.");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/);
  });

  it("a commit that finds the question closed elsewhere keeps its note while the next one is prepared", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }]);
    api.commit.mockResolvedValueOnce({ state: "not current" });
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    expect((await screen.findByRole("alert")).textContent).toBe("This question was closed in another tab. The next one is being prepared.");
    await screen.findByText(/Writing a question on Multiple integrals, then/);
    // The note stays through the polls.
    await waitFor(() => expect(api.next.mock.calls.length).toBeGreaterThanOrEqual(3), { timeout: 2500 });
    expect(screen.getByRole("alert").textContent).toBe("This question was closed in another tab. The next one is being prepared.");
  });

  it("a self-mark refused for a question closed elsewhere says so and moves on", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    api.selfMark.mockResolvedValueOnce({ state: "not allowed" });
    api.commit.mockResolvedValueOnce({ state: "not current" });
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This question was closed in another tab. Here is the next one.");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/);
  });

  it("a self-marked part offers I had this right after commit, and calls the route once", async () => {
    const { api, user } = await shown();
    await answerAll(user);
    await user.click(check());
    const right = await screen.findByRole("button", { name: "I had this right" });
    expect(screen.getByText(/MODEL ANSWER/)).toBeTruthy();
    await user.click(right);
    await waitFor(() => expect(screen.queryByRole("button", { name: "I had this right" })).toBeNull());
    expect(screen.queryByRole("button", { name: "I had this wrong" })).toBeNull();
    expect(api.selfMark).toHaveBeenCalledTimes(1);
    expect(api.selfMark).toHaveBeenCalledWith(1, 7, "d", true);
    expect(live().textContent).toBe("Part (d) marked right. 1 part to revisit: (b).");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Right. (your own mark)"));
  });

  it("a part already marked elsewhere shows the stored feedback and a note, with no retry", async () => {
    const api = fakeApi();
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    api.selfMark.mockResolvedValueOnce({ state: "not allowed" });
    api.commit.mockResolvedValueOnce({
      state: "marked", feedback: { ...feedback, parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, selfMarked: true } : p)) },
    });
    await user.click(await screen.findByRole("button", { name: "I had this right" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Part (d) was already marked.");
    expect(api.commit).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /I had this/ })).toBeNull();
    expect(screen.queryByText(/not saved/)).toBeNull();
  });

  it("This question is wrong reports the block after a confirm and moves on", async () => {
    const api = fakeApi();
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    const report = await screen.findByRole("button", { name: "This question is wrong" });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.click(report);
    expect(api.report).not.toHaveBeenCalled();
    await user.click(report);
    await waitFor(() => expect(api.report).toHaveBeenCalledWith(1, 7));
    await waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
  });

  it("a report the server refuses leaves a short note", async () => {
    const api = fakeApi();
    api.report.mockResolvedValueOnce({ ok: false });
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    await user.click(await screen.findByRole("button", { name: "This question is wrong" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This question could not be reported. It may have been reported already.");
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it("the waiting view shows the topic being prepared, then offers both buttons on failed", async () => {
    const api = fakeApi([
      { state: "preparing", topic: "Change of variables", sinceSeconds: 14 },
      { state: "failed", reason: "The question could not be prepared." },
    ]);
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    expect(await screen.findByText(/Writing a question on Change of variables, then/)).toBeTruthy();
    expect(live().textContent).toBe("Writing a question on Change of variables…");
    expect(screen.getByText(/14 seconds so far/)).toBeTruthy();
    // The seconds counter is outside the live region, so it is not read out every second.
    expect(live().textContent).not.toMatch(/seconds/);
    expect(screen.getByText("Change of variables: level 1 of 5")).toBeTruthy();

    const another = await screen.findByRole("button", { name: "Another topic" }, { timeout: 2500 });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText("The question could not be prepared.")).toBeTruthy();
    expect(screen.queryByText(/seconds so far/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    await user.click(another);
    expect(api.skipTopic).toHaveBeenCalledWith(1);
    expect(await screen.findByText(/Writing a question on Multiple integrals, then/)).toBeTruthy();
  });

  it("polling stops while the tab is hidden and starts again when it is shown", async () => {
    const preparing: NextResult = { state: "preparing", topic: "Change of variables", sinceSeconds: 1 };
    const api = fakeApi([preparing]);
    let hidden = true;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    render(<Drill api={api} course={course} />);
    await screen.findByText(/Writing a question on Change of variables, then/);
    await new Promise((go) => setTimeout(go, 1300));
    expect(api.next).toHaveBeenCalledTimes(1);
    hidden = false;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
  });

  it("an HTTP error while loading is told apart from a server that did not answer", async () => {
    render(<Drill api={fakeApi(undefined, { next: vi.fn(async () => Promise.reject(new ApiError(500))) })} course={course} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Something went wrong on the server." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("over the ceiling shows the spend and the limit, explains the dollar kept back, and saving a new limit tries again", async () => {
    const api = fakeApi([{ state: "over ceiling" }, { state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }]);
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    const explain = await screen.findByText(/spent of your/);
    expect(explain.textContent).toContain("$19.42 spent of your $20.00 monthly limit.");
    expect(explain.textContent).toContain("$1 of it is kept back for checking answers");
    const limit = screen.getByLabelText("Monthly limit ($)");
    expect(limit).toHaveProperty("value", "20");
    await user.clear(limit);
    await user.type(limit, "30");
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() => expect(api.setCeiling).toHaveBeenCalledWith(30));
    expect(await screen.findByText(/Writing a question on Multiple integrals, then/)).toBeTruthy();
    expect(api.next).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Spent $19.42 of $30.00 this month")).toBeTruthy();
  });

  it("a limit the server refuses says what it takes, and does not try again", async () => {
    const api = fakeApi([{ state: "over ceiling" }]);
    api.setCeiling.mockRejectedValueOnce(new ApiError(400));
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    const limit = await screen.findByLabelText("Monthly limit ($)");
    await user.clear(limit);
    await user.type(limit, "900");
    await user.click(screen.getByRole("button", { name: "Save limit" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Enter an amount from $1 to $500, to the cent.");
    expect(document.activeElement).toBe(limit);
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it("the skill map lists every topic with its level and share", async () => {
    await shown();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/^Multiple integrals.*2.*14%$/);
    expect(rows[1]!.textContent).toMatch(/^Flux, Stokes and Divergence.*2.*15%$/);
    expect(within(rows[0]!).getByRole("checkbox", { name: "Focus on Multiple integrals" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Show all/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Flux, Stokes and Divergence: level 2 of 5")).toBeTruthy();
    expect(screen.getByText("Spent $19.42 of $20.00 this month")).toBeTruthy();
  });
  it("Skip this question asks nothing, calls skip, shows the next question and says where the skipped one is", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const { api, user } = await shown();
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(api.skip).toHaveBeenCalledWith(1, 7);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    expect(live().textContent).toBe("Skipped. It is saved under Questions.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    expect(api.commit).not.toHaveBeenCalled();
  });

  it("a skip refused because the question is no longer open says so, without blaming another tab, and shows the next one", async () => {
    const api = fakeApi([{ state: "block", block }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    api.skip.mockResolvedValueOnce({ state: "not current" });
    const { user } = await shown(api);
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This question is no longer open, so it was not skipped. Here is the next one.");
  });

  it("the skill map's checkboxes set the focus, the line above counts it, and Clear empties it; the question stays", async () => {
    const { api, user } = await shown();
    expect(screen.getByText("Drilling all topics")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    const integrals = screen.getByRole("checkbox", { name: "Focus on Multiple integrals" });
    expect(integrals).toHaveProperty("checked", false);
    await user.click(integrals);
    expect(api.setFocus).toHaveBeenLastCalledWith(1, [1]);
    await user.click(screen.getByRole("checkbox", { name: "Focus on Change of variables" }));
    expect(api.setFocus).toHaveBeenLastCalledWith(1, [1, 3]);
    await waitFor(() => expect(screen.getByText("Drilling 2 topics")).toBeTruthy());
    expect(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" })).toHaveProperty("checked", true);
    expect(live().textContent).toBe("Drilling 2 topics.");
    // The one-line summary for a phone shows the count too.
    expect(document.querySelector(".mapline")!.textContent).toContain("Drilling 2 topics");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(api.setFocus).toHaveBeenLastCalledWith(1, []);
    await waitFor(() => expect(screen.getByText("Drilling all topics")).toBeTruthy());
    expect(api.next).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Flux, Stokes and Divergence/);
  });

  it("the skill map shows the stored focus", async () => {
    const api = fakeApi();
    api.map.mockResolvedValue({ ...(await api.map()), focus: [2] });
    await shown(api);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Focus on Flux, Stokes and Divergence" })).toHaveProperty("checked", true));
    expect(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" })).toHaveProperty("checked", false);
    expect(screen.getByText("Drilling 1 topic")).toBeTruthy();
  });

  it("a focus the server did not save is put back, with a note", async () => {
    const api = fakeApi();
    api.setFocus.mockRejectedValueOnce(new ApiError(500));
    const { user } = await shown(api);
    await user.click(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" }));
    expect((await screen.findByText("The focus was not saved. Try again."))).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" })).toHaveProperty("checked", false);
  });
  it("a double click on Skip sends one skip and shows no alert; Check answers waits for the skip too", async () => {
    let finish: () => void = () => {};
    const api = fakeApi();
    api.skip.mockImplementationOnce(() => new Promise((go) => (finish = () => go({ state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }))));
    const { user } = await shown(api);
    await answerAll(user);
    const skip = screen.getByRole("button", { name: "Skip this question" });
    await user.dblClick(skip);
    expect(skip.getAttribute("aria-disabled")).toBe("true");
    expect(check().getAttribute("aria-disabled")).toBe("true");
    await user.click(check());
    expect(api.commit).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    expect(api.skip).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("while answers are being checked, Skip does nothing", async () => {
    let finish: () => void = () => {};
    const api = fakeApi();
    api.commit.mockImplementationOnce(() => new Promise((go) => (finish = () => go({ state: "marked", feedback }))));
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    const skip = screen.getByRole("button", { name: "Skip this question" });
    expect(skip.getAttribute("aria-disabled")).toBe("true");
    await user.click(skip);
    expect(api.skip).not.toHaveBeenCalled();
    await act(async () => finish());
    await screen.findByText(/This answer can come from:/);
  });

  it("typed answers are kept by question for the caller, and dropped once the question is skipped", async () => {
    const drafts = new Map<number, Entered>();
    const api = fakeApi();
    const user = userEvent.setup();
    const { unmount } = render(<Drill api={api} course={course} drafts={drafts} />);
    await screen.findByText(/Compute the volume/);
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[2]!);
    expect(drafts.get(7)).toEqual({ a: { text: "8pi" }, b: { choice: 2 } });
    unmount();
    // Back on the same question: the answers are there.
    render(<Drill api={api} course={course} drafts={drafts} />);
    await screen.findByText(/Compute the volume/);
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
    expect(screen.getAllByRole("radio")[2]).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    expect(drafts.has(7)).toBe(false);
  });

  it("typed answers are dropped once the question is committed", async () => {
    const drafts = new Map<number, Entered>();
    const user = userEvent.setup();
    render(<Drill api={fakeApi()} course={course} drafts={drafts} />);
    await screen.findByText(/Compute the volume/);
    await answerAll(user);
    expect(drafts.has(7)).toBe(true);
    await user.click(check());
    await screen.findByText(/This answer can come from:/);
    expect(drafts.has(7)).toBe(false);
  });
});

describe("hints", () => {
  const hinted = () => fakeApi([{ state: "block", block: hintedBlock }]);
  const hintButton = (label: string) => screen.queryByRole("button", { name: new RegExp(`hint for \\(${label}\\)`, "i") });
  const hintsOf = (label: string) => within(screen.getByRole("list", { name: `Hints for (${label})` })).getAllByRole("listitem").map((li) => li.textContent);

  it("a part with hints has a Hint button that says how many are left; a part without has none", async () => {
    await shown(hinted());
    expect(hintButton("a")!.textContent).toBe("Hint (4 left)");
    expect(hintButton("a")!.className).toContain("secondary");
    expect(hintButton("b")).not.toBeNull();
    expect(hintButton("c")).toBeNull();
    expect(hintButton("d")).toBeNull();
    expect(screen.queryByRole("list", { name: /^Hints for/ })).toBeNull();
    expect(screen.queryByText(/count as help/)).toBeNull();
  });

  it("a new question whose hints are all shown already does not pull the focus to them", async () => {
    const api = hinted();
    const allShown = { ...hintedBlock, questionId: 8, topic: "Multiple integrals", parts: hintedBlock.parts.map((p) => (p.label === "a" ? { ...p, hints: { shown: rungs.a!, left: 0 } } : p)) };
    api.skip.mockResolvedValueOnce({ state: "block", block: allShown });
    const { user } = await shown(api);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    expect(hintsOf("a")).toHaveLength(4);
    // Not even for a moment: the list was never given the focus on the way to the heading.
    expect(focus.mock.contexts.filter((el) => el instanceof HTMLOListElement)).toEqual([]);
  });

  it("a question with no hints at all shows no hint button", async () => {
    await shown();
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
  });

  it("each press shows the next hint under the part, numbered and read out, and the button goes after the fourth", async () => {
    const { api, user } = await shown(hinted());
    const field = screen.getByLabelText("Answer to (a)");
    await user.click(hintButton("a")!);
    expect(api.hint).toHaveBeenCalledWith(course.id, hintedBlock.questionId, "a");
    expect(hintsOf("a")).toEqual([`Hint 1${rungs.a![0]}`]);
    expect(live().textContent).toBe(`Hint 1 for part (a): ${rungs.a![0]}`);
    expect(hintButton("a")!.textContent).toBe("Next hint (3 left)");
    // The hints come after the answer field, so the field does not move.
    const list = screen.getByRole("list", { name: "Hints for (a)" });
    expect(field.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText("Answer to (a)")).toBe(field);

    await user.click(hintButton("a")!);
    expect(hintsOf("a")).toHaveLength(2);
    await user.click(hintButton("a")!);
    expect(hintButton("a")!.textContent).toBe("Next hint (1 left)");
    await user.click(hintButton("a")!);
    expect(hintsOf("a")).toHaveLength(4);
    expect(hintsOf("a")[3]).toContain("Hint 4");
    expect(hintButton("a")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("list", { name: "Hints for (a)" }));
    expect(api.hint).toHaveBeenCalledTimes(4);
    // The other part's hints are untouched.
    expect(hintButton("b")!.textContent).toBe("Hint (4 left)");
    expect(screen.queryByRole("list", { name: "Hints for (b)" })).toBeNull();
  });

  it("before the third hint it says that hints 3 and 4 count as help", async () => {
    const { user } = await shown(hinted());
    const note = "Hints 3 and 4 count as help: the question will come back later.";
    await user.click(hintButton("a")!);
    expect(screen.queryByText(note)).toBeNull();
    await user.click(hintButton("a")!);
    const said = screen.getByText(note);
    expect(hintButton("a")!.getAttribute("aria-describedby")).toBe(said.id);
    await user.click(hintButton("a")!);
    expect(screen.getByText(note)).toBeTruthy();
    await user.click(hintButton("a")!);
    expect(screen.queryByText(note)).toBeNull();
  });

  it("hints already shown come with the question, as after a reload", async () => {
    const parts = hintedBlock.parts.map((p) => (p.label === "b" ? { ...p, hints: { shown: rungs.b!.slice(0, 2), left: 2 } } : p));
    await shown(fakeApi([{ state: "block", block: { ...hintedBlock, parts } }]));
    expect(hintsOf("b")).toEqual([`Hint 1${rungs.b![0]}`, `Hint 2${rungs.b![1]}`]);
    expect(hintButton("b")!.textContent).toBe("Next hint (2 left)");
    expect(screen.getByText(/count as help/)).toBeTruthy();
  });

  it("typed answers stay when a hint is shown", async () => {
    const { user } = await shown(hinted());
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(hintButton("a")!);
    expect((screen.getByLabelText("Answer to (a)") as HTMLInputElement).value).toBe("8pi");
  });

  it("a second press while a hint is on its way asks only once", async () => {
    const api = hinted();
    let answer: (r: Awaited<ReturnType<typeof api.hint>>) => void = () => {};
    api.hint.mockImplementationOnce(() => new Promise((go) => (answer = go)));
    const { user } = await shown(api);
    await user.click(hintButton("a")!);
    expect(hintButton("a")!.getAttribute("aria-disabled")).toBe("true");
    await user.click(hintButton("a")!);
    await user.click(hintButton("b")!);
    expect(api.hint).toHaveBeenCalledTimes(1);
    await act(async () => answer({ state: "shown", label: "a", shown: rungs.a!.slice(0, 1), left: 3 }));
    expect(hintsOf("a")).toHaveLength(1);
    expect(hintButton("a")!.getAttribute("aria-disabled")).toBe("false");
  });

  it("a hint that cannot be fetched says so by the part, and the next press tries again", async () => {
    const api = hinted();
    api.hint.mockRejectedValueOnce(new ApiError(500));
    const { user } = await shown(api);
    await user.click(hintButton("a")!);
    expect(screen.getByRole("alert").textContent).toBe("The hint could not be loaded. Try again.");
    await user.click(hintButton("a")!);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(hintsOf("a")).toHaveLength(1);
  });

  it("a hint for a question closed elsewhere moves on to the next one", async () => {
    const next: NextResult = { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } };
    const api = fakeApi([{ state: "block", block: hintedBlock }, next]);
    api.hint.mockResolvedValueOnce({ state: "not current" });
    const { user } = await shown(api);
    await user.click(hintButton("a")!);
    expect(await screen.findByText(/This question is no longer open\./)).toBeTruthy();
    expect(hintButton("a")).toBeNull();
  });

  it("after the answers are checked, the hints are not shown: only the feedback line", async () => {
    const api = hinted();
    api.commit.mockResolvedValueOnce({ state: "marked", feedback: { ...feedback, hint: { rung: 1, label: "a" } } });
    const { user } = await shown(api);
    await user.click(hintButton("a")!);
    await answerAll(user);
    await user.click(check());
    expect(await screen.findByText("You used the first hint on part (a).")).toBeTruthy();
    expect(screen.queryByRole("list", { name: /^Hints for/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /hint for/i })).toBeNull();
  });
});

describe("side chat", () => {
  const chat = () => screen.getByRole("region", { name: "Chat about this question" });
  const box = () => within(chat()).getByLabelText("Your message") as HTMLTextAreaElement;
  const turnsOf = () => within(within(chat()).getByRole("list", { name: "Messages so far" })).getAllByRole("listitem").map((li) => [li.className, li.textContent]);
  const stored: ChatTurn[] = [
    { role: "student", text: "What is $E$?", beforeCommit: true },
    { role: "tutor", text: "The solid between the two surfaces, $z = x^2 + y^2$ and $z = 4$.", beforeCommit: true },
  ];

  it("sits beside the question after it in the page, with buttons to show the topics or the chat, and says that asking counts as help", async () => {
    localStorage.removeItem("drill-side");
    const { user } = await shown();
    expect(screen.getByRole("main").compareDocumentPosition(chat()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("main").contains(chat())).toBe(false);
    expect(within(chat()).getByText(CHAT_NOTE)).toBeTruthy();
    expect(CHAT_NOTE).toMatch(/^Asking before you answer counts as help: the question will come back later\./);
    expect(box().getAttribute("aria-describedby")!.split(" ")).toContain(within(chat()).getByText(CHAT_NOTE).id);
    expect(within(chat()).queryByRole("list")).toBeNull();
    const tabs = within(screen.getByRole("group", { name: "Beside the question" }));
    const side = document.querySelector(".side")!;
    expect(side.className).toBe("side on-topics");
    expect(tabs.getByRole("button", { name: "Topics" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(tabs.getByRole("button", { name: "Chat" }));
    expect(side.className).toBe("side on-chat");
    expect(tabs.getByRole("button", { name: "Chat" }).getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("drill-side")).toBe("chat");
    localStorage.removeItem("drill-side");
  });

  it("Enter sends the message, the wait and the reply are said in the live region, and the focus stays where it was", async () => {
    const api = fakeApi();
    let reply = (_: ChatResult) => {};
    api.chat.mockImplementationOnce((_c, _q, message) => new Promise<ChatResult>((go) => {
      reply = () => go({ state: "replied", reply: "It is $12\\pi$ wide.", exchanges: [{ role: "student", text: message, beforeCommit: true }, { role: "tutor", text: "It is $12\\pi$ wide.", beforeCommit: true }] });
    }));
    const { user } = await shown(api);
    await user.type(box(), "What is a flux?{Shift>}{Enter}{/Shift}And a disc?");
    expect(box().value).toBe("What is a flux?\nAnd a disc?");
    expect(api.chat).not.toHaveBeenCalled();
    await user.type(box(), "{Enter}");
    expect(api.chat).toHaveBeenCalledWith(1, 7, "What is a flux?\nAnd a disc?");
    expect(within(chat()).getByText("Thinking…")).toBeTruthy();
    expect(live().textContent).toBe("The chat is thinking…");
    // A second Enter, or the button, while waiting sends nothing more.
    await user.type(box(), "{Enter}");
    await user.click(within(chat()).getByRole("button", { name: "Send" }));
    expect(api.chat).toHaveBeenCalledTimes(1);
    // The student goes on answering; the reply does not take the focus from the answer field.
    const answer = screen.getByLabelText("Answer to (a)");
    await user.click(answer);
    await act(async () => reply({ state: "no reply" }));
    await waitFor(() => expect(within(chat()).queryByText("Thinking…")).toBeNull());
    expect(document.activeElement).toBe(answer);
    expect(live().textContent).toBe("The chat replied: It is $12\\pi$ wide.");
    expect(turnsOf().map(([role]) => role)).toEqual(["turn student", "turn tutor"]);
    expect(turnsOf()[0]![1]).toBe("YouWhat is a flux?\nAnd a disc?");
    expect(box().value).toBe("");
  });

  it("the reply is placed as text with its TeX set, never as HTML", async () => {
    const api = fakeApi();
    const text = "<img src=x onerror=alert(1)> <b>bold</b> and $x^2$";
    api.chat.mockResolvedValueOnce({ state: "replied", reply: text, exchanges: [{ role: "student", text: "<i>hi</i>", beforeCommit: true }, { role: "tutor", text, beforeCommit: true }] });
    const { user } = await shown(api);
    await user.type(box(), "hi");
    await user.click(within(chat()).getByRole("button", { name: "Send" }));
    const log = await within(chat()).findByRole("list", { name: "Messages so far" });
    expect(log.querySelector("img, b, i")).toBeNull();
    expect(log.textContent).toContain("<img src=x onerror=alert(1)> <b>bold</b> and ");
    expect(log.textContent).toContain("<i>hi</i>");
    expect(log.querySelector(".turn.tutor .katex")).not.toBeNull();
  });

  it("an empty message is not sent", async () => {
    const { api, user } = await shown();
    await user.type(box(), "   {Enter}");
    await user.click(within(chat()).getByRole("button", { name: "Send" }));
    expect(api.chat).not.toHaveBeenCalled();
    expect(within(chat()).getByRole("button", { name: "Send" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("a failed message stays in the box with a plain line saying why", async () => {
    const api = fakeApi();
    const { user } = await shown(api);
    const failing: Array<[() => void, RegExp]> = [
      [() => api.chat.mockResolvedValueOnce({ state: "no reply" }), /reply could not be read\. Your message is kept/],
      [() => api.chat.mockResolvedValueOnce({ state: "not allowed" }), /cannot take a message for this question just now/],
      [() => api.chat.mockRejectedValueOnce(new ApiError(500)), /Something went wrong on the server\. Your message is kept/],
      [() => api.chat.mockRejectedValueOnce(new TypeError("fetch failed")), /The drill server did not answer\. Your message is kept/],
    ];
    await user.type(box(), "What is a flux?");
    for (const [arrange, words] of failing) {
      arrange();
      await user.click(within(chat()).getByRole("button", { name: "Send" }));
      expect((await within(chat()).findByRole("alert")).textContent).toMatch(words);
      expect(box().value).toBe("What is a flux?");
      expect(within(chat()).queryByRole("list")).toBeNull();
    }
    // The next one goes through, and the line goes.
    await user.click(within(chat()).getByRole("button", { name: "Send" }));
    await within(chat()).findByRole("list", { name: "Messages so far" });
    expect(within(chat()).queryByRole("alert")).toBeNull();
  });

  it("over the monthly limit the message is kept and the limit can be raised there, then sent again", async () => {
    const api = fakeApi();
    api.chat.mockResolvedValueOnce({ state: "over ceiling" });
    const { user } = await shown(api);
    await user.type(box(), "What is a flux?{Enter}");
    expect((await within(chat()).findByRole("alert")).textContent).toMatch(/monthly limit below/);
    const limit = within(chat()).getByLabelText("Monthly limit ($)");
    await user.clear(limit);
    await user.type(limit, "30");
    await user.click(within(chat()).getByRole("button", { name: "Save limit" }));
    expect(api.setCeiling).toHaveBeenCalledWith(30);
    await waitFor(() => expect(within(chat()).queryByLabelText("Monthly limit ($)")).toBeNull());
    expect(within(chat()).getByRole("alert").textContent).toBe("The monthly limit is now $30.00. Send your message again.");
    expect(document.activeElement).toBe(box());
    expect(box().value).toBe("What is a flux?");
    expect(screen.getByText("Spent $19.42 of $30.00 this month")).toBeTruthy();
  });

  it("shows the exchanges stored with the question, and starts empty on the next question", async () => {
    const api = fakeApi([{ state: "block", block: { ...block, chat: stored } }, { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } }]);
    const { user } = await shown(api);
    expect(turnsOf().map(([, text]) => text)).toEqual(["YouWhat is $E$?", expect.stringMatching(/^ChatThe solid between the two surfaces/)]);
    // The student's own text is shown as typed; the reply has its TeX set.
    expect(chat().querySelector(".turn.student .katex")).toBeNull();
    expect(chat().querySelector(".turn.tutor .katex")).not.toBeNull();
    await user.type(box(), "left unsent");
    await answerAll(user);
    await user.click(check());
    await screen.findByText(/This answer can come from:/);
    // Under the marking the same chat goes on, and no longer says that asking counts.
    expect(turnsOf()).toHaveLength(2);
    expect(box().value).toBe("left unsent");
    expect(within(chat()).queryByText(CHAT_NOTE)).toBeNull();
    expect(within(chat()).getByText(CHAT_OPEN_NOTE)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next question" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Multiple integrals/));
    expect(within(chat()).queryByRole("list")).toBeNull();
    expect(box().value).toBe("");
    expect(within(chat()).getByText(CHAT_NOTE)).toBeTruthy();
  });

  it("a reply that arrives while the answers are being checked is still shown under the marking", async () => {
    const api = fakeApi();
    let reply = () => {};
    api.chat.mockImplementationOnce(() => new Promise<ChatResult>((go) => {
      reply = () => go({ state: "replied", reply: "LATE-REPLY", exchanges: [{ role: "student", text: "late", beforeCommit: true }, { role: "tutor", text: "LATE-REPLY", beforeCommit: true }] });
    }));
    let mark = () => {};
    api.commit.mockImplementationOnce(() => new Promise((go) => {
      mark = () => go({ state: "marked", feedback });
    }));
    const { user } = await shown(api);
    await answerAll(user);
    await user.type(box(), "late{Enter}");
    await user.click(check());
    await act(async () => reply());
    await act(async () => mark());
    await screen.findByText(/This answer can come from:/);
    expect(within(chat()).getByText("LATE-REPLY")).toBeTruthy();
  });

  it("typed, unsent chat text is kept by question for the caller, and gone once it is sent", async () => {
    const chatDrafts = new Map<number, string>();
    const api = fakeApi();
    const user = userEvent.setup();
    const { unmount } = render(<Drill api={api} course={course} chatDrafts={chatDrafts} />);
    await screen.findByText(/Compute the volume/);
    await user.type(box(), "half a quest");
    expect(chatDrafts.get(7)).toBe("half a quest");
    unmount();
    render(<Drill api={api} course={course} chatDrafts={chatDrafts} />);
    await screen.findByText(/Compute the volume/);
    expect(box().value).toBe("half a quest");
    await user.type(box(), "ion{Enter}");
    await within(chat()).findByRole("list", { name: "Messages so far" });
    expect(api.chat).toHaveBeenCalledWith(1, 7, "half a question");
    expect(chatDrafts.has(7)).toBe(false);
  });

  it("a message sent just before the chat goes away does not come back as an unsent draft; one that failed does", async () => {
    const chatDrafts = new Map<number, string>();
    const api = fakeApi();
    let settle: { reply: (r: ChatResult) => void; fail: (e: Error) => void } = { reply: () => {}, fail: () => {} };
    api.chat.mockImplementation(() => new Promise<ChatResult>((reply, fail) => {
      settle = { reply, fail };
    }));
    const user = userEvent.setup();
    const first = render(<Drill api={api} course={course} chatDrafts={chatDrafts} />);
    await screen.findByText(/Compute the volume/);
    await user.type(box(), "sent and gone{Enter}");
    expect(api.chat).toHaveBeenCalledWith(1, 7, "sent and gone");
    first.unmount();
    expect(chatDrafts.has(7)).toBe(false);
    await act(async () => settle.reply({ state: "replied", reply: "R", exchanges: [] }));
    expect(chatDrafts.has(7)).toBe(false);

    const second = render(<Drill api={api} course={course} chatDrafts={chatDrafts} />);
    await screen.findByText(/Compute the volume/);
    expect(box().value).toBe("");
    await user.type(box(), "sent and lost{Enter}");
    second.unmount();
    await act(async () => settle.fail(new TypeError("fetch failed")));
    expect(chatDrafts.get(7)).toBe("sent and lost");
  });

  it("with no question on the page there is no chat box, only a line saying when it opens", async () => {
    render(<Drill api={fakeApi([{ state: "preparing", topic: "Change of variables", sinceSeconds: 3 }])} course={course} />);
    await screen.findByText(/Writing a question on Change of variables, then/);
    expect(within(chat()).queryByLabelText("Your message")).toBeNull();
    expect(within(chat()).getByText("The chat is about one question. It opens with the next one.")).toBeTruthy();
  });
});
