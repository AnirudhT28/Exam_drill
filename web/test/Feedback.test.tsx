import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Feedback as FeedbackData } from "../src/api";
import { Feedback } from "../src/Feedback";
import { block, feedback } from "./fixtures";

afterEach(() => vi.restoreAllMocks());

function show(data: FeedbackData = feedback, over: Partial<Parameters<typeof Feedback>[0]> = {}) {
  const props = {
    block, feedback: data, onSelfMark: vi.fn(async () => {}), onNext: vi.fn(), onReport: vi.fn(), ...over,
  };
  render(<Feedback {...props} />);
  return props;
}

const partOf = (label: string) => screen.getByRole("listitem", { name: `Part (${label})` });

describe("feedback", () => {
  it("marks each part right or wrong in words, never with a strike-through", () => {
    show();
    expect(within(partOf("a")).getByText("Right.")).toBeTruthy();
    expect(within(partOf("b")).getByText("Wrong.")).toBeTruthy();
    expect(document.querySelector("s, del, [style*=line-through]")).toBeNull();
    expect(within(partOf("a")).getByText("8pi")).toBeTruthy();
    expect(within(partOf("a")).getByText("25.1327")).toBeTruthy();
  });

  it("says a new question of the type will come back, only when the question queued a retest", () => {
    const line = "A new question of this type will come back in a couple of questions.";
    const first = render(<Feedback block={block} feedback={feedback} onSelfMark={async () => {}} />);
    expect(screen.queryByText(line)).toBeNull();
    first.unmount();
    show({ ...feedback, retestQueued: true });
    expect(screen.getByText(line)).toBeTruthy();
  });

  it("says in one quiet line how far the hints went, and that it counts as help from the third on", () => {
    show();
    expect(screen.queryByText(/^You used/)).toBeNull();
    cleanup();
    show({ ...feedback, hint: { rung: 1, label: "a" } });
    expect(screen.getByText("You used the first hint on part (a).")).toBeTruthy();
    cleanup();
    show({ ...feedback, hint: { rung: 2, label: "b" } });
    expect(screen.getByText("You used hints up to step 2 on part (b).")).toBeTruthy();
    cleanup();
    show({ ...feedback, evidence: "correct", retestQueued: true, hint: { rung: 3, label: "b" } });
    const line = screen.getByText("You used hints up to step 3 on part (b), which counts as help.");
    const retest = screen.getByText("A new question of this type will come back in a couple of questions.");
    expect(line.compareDocumentPosition(retest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says that the chat was asked before answering, beside the hint line when there is one, and nothing otherwise", () => {
    show();
    expect(screen.queryByText(/asked the chat/)).toBeNull();
    cleanup();
    show({ ...feedback, evidence: "correct", retestQueued: true, chat: true });
    const line = screen.getByText("You asked the chat before answering, which counts as help.");
    expect(line.compareDocumentPosition(screen.getByText("A new question of this type will come back in a couple of questions.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/^You used/)).toBeNull();
    cleanup();
    show({ ...feedback, hint: { rung: 2, label: "b" }, chat: true });
    expect(screen.getByText("You used hints up to step 2 on part (b).")).toBeTruthy();
    expect(screen.getByText("You asked the chat before answering, which counts as help.")).toBeTruthy();
  });

  it("shows every choice with its tag, then the named mistake and the steps", () => {
    show();
    const b = partOf("b");
    const choices = within(b).getByRole("list", { name: "Choices" });
    const rows = within(choices).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(rows[1]!.textContent).toContain("your choice");
    expect(rows[2]!.textContent).toContain("correct");
    expect(rows[0]!.textContent).not.toMatch(/your choice|correct/);
    const cause = within(b).getByText(/This answer can come from:/).closest("p")!;
    expect(cause.textContent).toContain("taking the normal component to be zero on the disc");
    expect(choices.compareDocumentPosition(cause) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(b).getAllByRole("listitem").length).toBeGreaterThanOrEqual(6);
  });

  it("stored feedback without choice indexes still tags the choices by their text", () => {
    const old = {
      ...feedback,
      parts: feedback.parts.map((p) => {
        if (p.label !== "b") return p;
        const { correctChoice: _c, yourChoice: _y, ...rest } = p;
        return rest as typeof p;
      }),
    };
    show(old);
    const rows = within(within(partOf("b")).getByRole("list", { name: "Choices" })).getAllByRole("listitem");
    expect(rows[1]!.textContent).toContain("your choice");
    expect(rows[2]!.textContent).toContain("correct");
  });

  it("a right part keeps its working behind a button that stays in place and says whether it is open", async () => {
    const user = userEvent.setup();
    show();
    const toggle = within(partOf("a")).getByRole("button", { name: "Show the working for (a)" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(partOf("a")).getByText("Volume step.").closest("[hidden]")).not.toBeNull();
    await user.click(toggle);
    expect(toggle.isConnected).toBe(true);
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)?.hidden).toBe(false);
    expect(toggle.getAttribute("aria-label")).toBe("Hide the working for (a)");
  });

  it("a wrong part's working is open, under a heading one level below the page's", () => {
    show();
    const b = partOf("b");
    expect(within(b).getByRole("button", { name: "Hide the working for (b)" }).getAttribute("aria-expanded")).toBe("true");
    expect(within(b).getByRole("heading", { level: 2, name: "Working" })).toBeTruthy();
  });

  it("the correct choice is found by its index, and is in ink on a right part", () => {
    const same = { ...block, parts: block.parts.map((p) => (p.label === "b" ? { ...p, choices: ["$1$", "$1$", "$2$", "$1$"] } : p)) };
    const right = {
      ...feedback,
      parts: feedback.parts.map((p) => (p.label === "b" ? { ...p, right: true, correctChoice: 3, yourChoice: 3, correctAnswer: "$1$", mistake: null } : p)),
    };
    render(<Feedback block={same} feedback={right} onSelfMark={vi.fn(async () => {})} onNext={vi.fn()} onReport={vi.fn()} />);
    const rows = within(within(partOf("b")).getByRole("list", { name: "Choices" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent?.includes("correct"))).toEqual([false, false, false, true]);
    expect(rows[3]!.closest(".marked.right")).not.toBeNull();
  });

  it("a self-marked part shows the model answer and the two marks, and the mark is given once", async () => {
    const user = userEvent.setup();
    let finish = () => {};
    const onSelfMark = vi.fn(() => new Promise<void>((go) => (finish = go)));
    show(feedback, { onSelfMark });
    const d = partOf("d");
    expect(within(d).getByText(/MODEL ANSWER/)).toBeTruthy();
    expect(within(d).getByText("The field points inward.")).toBeTruthy();
    await user.click(within(d).getByRole("button", { name: "I had this right" }));
    expect(within(d).getByRole("button", { name: "I had this wrong" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(within(d).getByRole("button", { name: "I had this right" }));
    expect(onSelfMark).toHaveBeenCalledTimes(1);
    expect(onSelfMark).toHaveBeenCalledWith("d", true);
    finish();
  });

  it("after the self-mark, focus moves to the part's new verdict", () => {
    const props = { block, feedback, onSelfMark: vi.fn(async () => {}), onNext: vi.fn(), onReport: vi.fn() };
    const { rerender } = render(<Feedback {...props} />);
    const marked = { ...feedback, parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, right: true, selfMarked: true } : p)) };
    rerender(<Feedback {...props} feedback={marked} />);
    expect(document.activeElement?.textContent).toBe("Right. (your own mark)");
    expect(partOf("d").contains(document.activeElement)).toBe(true);
  });

  it("after the self-mark the part shows the student's mark", () => {
    show({ ...feedback, parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, right: true, selfMarked: true } : p)) });
    const d = partOf("d");
    expect(within(d).queryByRole("button", { name: /I had this/ })).toBeNull();
    expect(within(d).getByText("Right.")).toBeTruthy();
    expect(within(d).getByText(/your own mark/)).toBeTruthy();
  });

  it("ends with a tally of the parts to revisit and the level line", () => {
    show();
    expect(screen.getByText(/parts to revisit:/).textContent).toBe("2 parts to revisit: (b) and (d).");
    expect(screen.getByText(/Your level in/).textContent).toBe("Your level in Flux, Stokes and Divergence stays at 2.");
  });

  it("says when the level changes, and when every part is right", () => {
    const allRight = { ...feedback, parts: feedback.parts.map((p) => ({ ...p, right: true, selfMarked: true })), level: { ...feedback.level, after: 3 } };
    show(allRight);
    expect(screen.getByText("All 4 parts right.")).toBeTruthy();
    expect(screen.getByText(/Your level in/).textContent).toBe("Your level in Flux, Stokes and Divergence goes up from 2 to 3.");
  });

  it("a level that goes down says so", () => {
    show({ ...feedback, level: { ...feedback.level, after: 1 } });
    expect(screen.getByText(/Your level in/).textContent).toBe("Your level in Flux, Stokes and Divergence goes down from 2 to 1.");
  });

  it("Next question and This question is wrong, the second after a confirm", async () => {
    const user = userEvent.setup();
    const props = show();
    await user.click(screen.getByRole("button", { name: "Next question" }));
    expect(props.onNext).toHaveBeenCalledTimes(1);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    expect(props.onReport).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "This question is wrong" }));
    expect(props.onReport).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("a number that was not read as one says so beside the answer", () => {
    show({ ...feedback, parts: feedback.parts.map((p) => (p.label === "a" ? { ...p, right: false, reason: "not read as a number", yourAnswer: "sqrt(2)" } : p)) });
    const a = partOf("a");
    expect(within(a).getByText("Your answer, not read as a number")).toBeTruthy();
    expect(within(a).getByText("sqrt(2)")).toBeTruthy();
  });
});
