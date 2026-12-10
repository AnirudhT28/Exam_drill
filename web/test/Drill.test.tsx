import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type NextResult } from "../src/api";
import { Drill } from "../src/Drill";
import { block, course, fakeApi, feedback } from "./fixtures";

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
    for (const field of document.querySelectorAll("input[type=text], textarea")) {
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

  it("uses the figure's description as its alt text", async () => {
    await shown(fakeApi([{ state: "block", block: { ...block, figure: { id: 3, description: "A bowl and a disc." } } }]));
    expect(screen.getByRole("img").getAttribute("alt")).toBe("A bowl and a disc.");
  });

  it("an empty figure description falls back to a plain alt text", async () => {
    await shown(fakeApi([{ state: "block", block: { ...block, figure: { id: 3, description: " " } } }]));
    expect(screen.getByRole("img").getAttribute("alt")).toBe("Figure for this question");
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
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    expect(live().textContent).toBe("Marked. 2 parts to revisit: (b) and (d).");
  });

  it("keeps the typed answers when the spend ceiling stops the commit", async () => {
    const api = fakeApi();
    api.commit.mockResolvedValueOnce({ state: "over ceiling" });
    const { user } = await shown(api);
    await answerAll(user);
    await user.click(check());
    await screen.findByText(/spending limit/);
    expect(screen.getByText(/\$19\.42 of \$20\.00/)).toBeTruthy();
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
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
    expect(document.activeElement?.textContent).toBe("Right. (your own mark)");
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
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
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

  it("over the ceiling shows the spend and the ceiling", async () => {
    render(<Drill api={fakeApi([{ state: "over ceiling" }])} course={course} />);
    expect(await screen.findByText(/\$19\.42 of \$20\.00/)).toBeTruthy();
  });

  it("the skill map lists every topic with its level and share", async () => {
    await shown();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/^Multiple integrals.*2.*14%$/);
    expect(rows[1]!.textContent).toMatch(/^Flux, Stokes and Divergence.*2.*15%$/);
    expect(screen.getByRole("button", { name: /Show all/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Flux, Stokes and Divergence: level 2 of 5")).toBeTruthy();
  });
});
