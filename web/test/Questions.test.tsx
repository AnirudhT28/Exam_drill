import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextResult, QuestionList } from "../src/api";
import { App } from "../src/App";
import { Questions } from "../src/Questions";
import { block, course, fakeApi, feedback, questionList } from "./fixtures";

beforeEach(() => {
  location.hash = "#questions";
});
afterEach(() => {
  vi.restoreAllMocks();
  location.hash = "";
});

async function shown(api: ReturnType<typeof fakeApi> = fakeApi()) {
  const user = userEvent.setup();
  render(<App api={api} />);
  await screen.findByRole("heading", { level: 1, name: "Questions" });
  await screen.findByText("A new question on a volume.");
  return { api, user };
}

const heading = () => screen.getByRole("heading", { level: 1 });
const live = () => document.querySelectorAll("[aria-live]");
const rowFor = (preview: string) => screen.getByText(preview).closest("li")!;

describe("questions view", () => {
  it("notes a question type that has a retest waiting", async () => {
    const list: QuestionList = {
      ...questionList,
      topics: questionList.topics.map((t) => ({ ...t, types: t.types.map((ty) => ({ ...ty, retest: ty.typeId === 11 })) })),
    };
    const api = fakeApi();
    api.questions.mockResolvedValue(list);
    await shown(api);
    const note = screen.getByText("A retest of this type is waiting.");
    expect(screen.getAllByText("A retest of this type is waiting.")).toHaveLength(1);
    expect(within(note.closest("section, li, div")!).getByRole("heading", { level: 3 }).textContent).toBe("Volume between surfaces");
  });

  it("lists topics in exam-share order with level and focus, their types, and every question with its status", async () => {
    await shown();
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    await screen.findByRole("heading", { level: 2, name: "Prepare a set for later" });
    const topics = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(topics).toEqual(["Prepare a set for later", "Flux, Stokes and Divergence", "Multiple integrals"]);
    expect(screen.getAllByText("Level 2 of 5")).toHaveLength(2);
    expect(screen.getByText("15% of the exam")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" })).toHaveProperty("checked", false);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Flux through a capped surface", "Stokes on a hemisphere", "Volume between surfaces",
    ]);

    expect(rowFor("A new question on a volume.").textContent).toMatch(/^New.*stretch level/);
    expect(rowFor("A skipped question.").textContent).toMatch(/^Skipped.*exam level/);
    expect(rowFor("A reported question.").textContent).toMatch(/^Reported/);
    expect(screen.getByText(/In progress/)).toBeTruthy();
    expect(screen.getByText("Done: missed")).toBeTruthy();
    // Previews are set as maths.
    expect(rowFor("A done question about").querySelector(".katex")).not.toBeNull();
    // A reported question cannot be opened; the others are buttons.
    expect(within(rowFor("A reported question.")).queryByRole("button")).toBeNull();
    expect(within(rowFor("A skipped question.")).getByRole("button")).toBeTruthy();

    const buttons = screen.getAllByRole("button", { name: /^New question/ });
    expect(buttons).toHaveLength(3);
    const cannot = buttons[1]!;
    expect(cannot.hasAttribute("disabled")).toBe(true);
    expect(document.getElementById(cannot.getAttribute("aria-describedby")!)!.textContent).toBe("No usable figure for this type.");
    expect(live()).toHaveLength(1);
  });

  it("opening a new question asks for it and shows it in the drill, with focus on its heading", async () => {
    const { api, user } = await shown();
    api.next.mockResolvedValue({ state: "block", block: { ...block, questionId: 9, topic: "Multiple integrals" } });
    await user.click(within(rowFor("A new question on a volume.")).getByRole("button"));
    expect(api.open).toHaveBeenCalledWith(1, 9);
    await screen.findByRole("button", { name: "Check answers" });
    expect(location.hash).toBe("#drill");
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(heading().textContent).toMatch(/^Multiple integrals/);
  });

  it("a done question opened read-only shows no hints, only the feedback line about them", async () => {
    const api = fakeApi();
    const parts = block.parts.map((p) => (p.label === "a" ? { ...p, hints: { shown: ["HINT-ONE", "HINT-TWO", "HINT-THREE"], left: 1 } } : p));
    api.open.mockResolvedValueOnce({ state: "done", block: { ...block, parts }, feedback: { ...feedback, hint: { rung: 3, label: "a" } } });
    const { user } = await shown(api);
    await user.click(within(rowFor("A done question about")).getByRole("button"));
    expect(await screen.findByText("You used hints up to step 3 on part (a), which counts as help.")).toBeTruthy();
    expect(screen.queryByText(/HINT-/)).toBeNull();
    expect(screen.queryByRole("button", { name: /hint for/i })).toBeNull();
  });

  it("a done question read back has its chat under the marking, where more can be asked about it", async () => {
    const api = fakeApi();
    const chat = [
      { role: "student" as const, text: "asked before", beforeCommit: true }, { role: "tutor" as const, text: "REPLY-BEFORE", beforeCommit: true },
    ];
    api.open.mockResolvedValueOnce({ state: "done", block: { ...block, chat }, feedback: { ...feedback, chat: true } });
    api.chat.mockResolvedValueOnce({
      state: "replied", reply: "REPLY-AFTER",
      exchanges: [...chat, { role: "student", text: "Why is (b) wrong?", beforeCommit: false }, { role: "tutor", text: "REPLY-AFTER", beforeCommit: false }],
    });
    const { user } = await shown(api);
    await user.click(within(rowFor("A done question about")).getByRole("button"));
    expect(await screen.findByText("You asked the chat before answering, which counts as help.")).toBeTruthy();
    const region = screen.getByRole("region", { name: "Chat about this question" });
    expect(screen.getByRole("main").contains(region)).toBe(true);
    expect(within(region).getByText("REPLY-BEFORE")).toBeTruthy();
    expect(within(region).queryByText(/Asking before you answer counts as help/)).toBeNull();
    await user.type(within(region).getByLabelText("Your message"), "Why is (b) wrong?{Enter}");
    expect(api.chat).toHaveBeenCalledWith(1, 7, "Why is (b) wrong?");
    expect(await within(region).findByText("REPLY-AFTER")).toBeTruthy();
    expect(within(region).getAllByRole("listitem")).toHaveLength(4);
    expect(live()[0]!.textContent).toBe("The chat replied: REPLY-AFTER");
  });

  it("opening a done question shows it read-only with its stored feedback, and Back to questions returns", async () => {
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block, feedback });
    const { user } = await shown(api);
    await user.click(within(rowFor("A done question about")).getByRole("button"));
    expect(api.open).toHaveBeenCalledWith(1, 6);
    await screen.findByText(/This answer can come from:/);
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(heading().textContent).toBe("Flux, Stokes and Divergence, Flux through a capped surface, exam level");
    expect(screen.queryByRole("button", { name: "Check answers" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip this question" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
    expect(document.querySelector(".reviewline span")!.textContent).toMatch(/^Answered on .+\. Read back only\.$/);
    expect(live()[0]!.textContent).toBe(document.querySelector(".reviewline span")!.textContent);
    expect(screen.getAllByRole("button", { name: "Back to questions" })).toHaveLength(2);
    // The self-marked part not yet marked can still be marked here.
    await user.click(screen.getByRole("button", { name: "I had this right" }));
    expect(api.selfMark).toHaveBeenCalledWith(1, 7, "d", true);
    await waitFor(() => expect(screen.queryByRole("button", { name: "I had this right" })).toBeNull());

    await user.click(screen.getAllByRole("button", { name: "Back to questions" })[1]!);
    await screen.findByText("A new question on a volume.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Questions" })));
  });

  it("New question asks for that type and shows the wait for its topic", async () => {
    const { api, user } = await shown();
    api.next.mockResolvedValue({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 });
    await user.click(screen.getAllByRole("button", { name: /^New question/ })[2]!);
    expect(api.request).toHaveBeenCalledWith(1, 11);
    expect(await screen.findByText(/Writing a question on Multiple integrals, then/)).toBeTruthy();
    expect(location.hash).toBe("#drill");
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("New question while a question is in progress keeps that one and says the new one comes next", async () => {
    const api = fakeApi();
    const current: NextResult = { state: "block", block };
    api.request.mockResolvedValueOnce(current);
    const { user } = await shown(api);
    await user.click(screen.getAllByRole("button", { name: /^New question/ })[2]!);
    await screen.findByRole("button", { name: "Check answers" });
    const words = "Your question on Multiple integrals is being prepared. It will come next.";
    expect(document.querySelector(".notice")?.textContent).toBe(words);
    expect(live()[0]!.textContent).toBe(words);
    expect(heading().textContent).toMatch(/^Flux, Stokes and Divergence/);
  });

  it("a focus checkbox here calls the focus route and shows the stored focus", async () => {
    const { api, user } = await shown();
    await user.click(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" }));
    expect(api.setFocus).toHaveBeenCalledWith(1, [1]);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Focus on Multiple integrals" })).toHaveProperty("checked", true));
    expect(screen.getByText("Drilling 1 topic")).toBeTruthy();
  });

  it("a course with no question type that can produce a question says so", async () => {
    const none: QuestionList = {
      preparing: null,
      topics: questionList.topics.map((t) => ({ ...t, types: t.types.map((ty) => ({ ...ty, canGenerate: false, why: "excluded" as const, questions: [] })) })),
    };
    const api = fakeApi();
    api.questions.mockResolvedValue(none);
    render(<App api={api} />);
    expect(await screen.findByText("No question type in this course can produce a question.")).toBeTruthy();
  });

  it("focus moves to the heading on each change of view: drill, questions, figures", async () => {
    location.hash = "#drill";
    const user = userEvent.setup();
    render(<App api={fakeApi()} />);
    await screen.findByRole("button", { name: "Check answers" });
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    await user.click(screen.getByRole("link", { name: "Questions" }));
    await screen.findByText("A new question on a volume.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Questions" })));
    await user.click(screen.getByRole("link", { name: "Figures" }));
    await screen.findByText("This course has no figures.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Figures" })));
    await user.click(screen.getByRole("link", { name: "Back to the drill" }));
    await screen.findByRole("button", { name: "Check answers" });
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("typed answers survive a visit to Questions and back to the same question", async () => {
    location.hash = "#drill";
    const user = userEvent.setup();
    render(<App api={fakeApi()} />);
    await user.type(await screen.findByLabelText("Answer to (a)"), "128pi/3");
    await user.click(screen.getByRole("link", { name: "Questions" }));
    await screen.findByText("A new question on a volume.");
    await user.click(screen.getByRole("link", { name: "Back to the drill" }));
    expect(await screen.findByLabelText("Answer to (a)")).toHaveProperty("value", "128pi/3");
  });

  it("while a question is being prepared, the list is fetched again every 3 seconds, not while the tab is hidden, and stops after", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const preparing: QuestionList = { ...questionList, preparing: { typeId: 11, topicId: 1 } };
      const arrived: QuestionList = {
        preparing: null,
        topics: questionList.topics.map((t) => (t.topicId !== 1 ? t : {
          ...t,
          types: t.types.map((ty) => ({
            ...ty, questions: [{ ...ty.questions[0]!, questionId: 10, preview: "The question just prepared." }, ...ty.questions],
          })),
        })),
      };
      const api = fakeApi();
      api.questions.mockResolvedValueOnce(preparing).mockResolvedValueOnce(preparing).mockResolvedValue(arrived);
      let hidden = false;
      vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
      render(<Questions api={api} course={course} onDrill={vi.fn()} />);
      await act(async () => {});
      expect(screen.getByText("A question of this type is being prepared.")).toBeTruthy();
      expect(api.questions).toHaveBeenCalledTimes(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(2900)));
      expect(api.questions).toHaveBeenCalledTimes(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
      expect(api.questions).toHaveBeenCalledTimes(2);

      hidden = true;
      await act(async () => void (await vi.advanceTimersByTimeAsync(9000)));
      expect(api.questions).toHaveBeenCalledTimes(2);
      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(api.questions).toHaveBeenCalledTimes(3);
      expect(screen.getByText("The question just prepared.")).toBeTruthy();
      expect(screen.queryByText("A question of this type is being prepared.")).toBeNull();

      await act(async () => void (await vi.advanceTimersByTimeAsync(10000)));
      expect(api.questions).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
