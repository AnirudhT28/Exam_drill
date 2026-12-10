import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Feedback as FeedbackData } from "../src/api";
import { Feedback } from "../src/Feedback";
import { block, feedback } from "./fixtures";

afterEach(() => vi.restoreAllMocks());

const chosen = { a: { text: "8pi" }, b: { choice: 1 }, c: { text: "\\int r" }, d: { text: "The field points inward." } };

function show(data: FeedbackData = feedback, over: Partial<Parameters<typeof Feedback>[0]> = {}) {
  const props = {
    block, answers: chosen, feedback: data, onSelfMark: vi.fn(async () => {}), onNext: vi.fn(), onReport: vi.fn(), ...over,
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

  it("a right part keeps its working behind a button", async () => {
    const user = userEvent.setup();
    show();
    expect(within(partOf("a")).queryByText("Volume step.")).toBeNull();
    await user.click(within(partOf("a")).getByRole("button", { name: "Show the working for (a)" }));
    expect(within(partOf("a")).getByText("Volume step.")).toBeTruthy();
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
    expect(within(d).getByRole("button", { name: "I had this wrong" })).toHaveProperty("disabled", true);
    await user.click(within(d).getByRole("button", { name: "I had this right" }));
    expect(onSelfMark).toHaveBeenCalledTimes(1);
    expect(onSelfMark).toHaveBeenCalledWith("d", true);
    finish();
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
    expect(screen.getByText(/Two parts to revisit:/).textContent).toBe("Two parts to revisit: (b) and (d).");
    expect(screen.getByText(/Your level in/).textContent).toBe("Your level in Flux, Stokes and Divergence stays at 2.");
  });

  it("says when the level changes, and when every part is right", () => {
    const allRight = { ...feedback, parts: feedback.parts.map((p) => ({ ...p, right: true, selfMarked: true })), level: { ...feedback.level, after: 3 } };
    show(allRight);
    expect(screen.getByText("All four parts right.")).toBeTruthy();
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
});
