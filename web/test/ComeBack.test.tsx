import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextResult } from "../src/api";
import { App } from "../src/App";
import { block, fakeApi, mappedCourse, why, withWhy } from "./fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  location.hash = "";
});

const REASON = "This is your first question on \"Closing the surface\".";
const asked = { ...withWhy({ parts: [why("b"), why("d")], unmarked: [] }), blockReason: REASON };
/** The same marking as the server has it once the cause of (b) is in. */
const stored = {
  ...asked,
  diagnosis: { parts: [why("b", { state: "done", line: "guessed", cause: "slip", confident: true, description: "dropped the sign of the normal" }), why("d")], unmarked: [] },
};
const other: NextResult = { state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } };
const link = (name: string) => screen.getByRole("link", { name });
const partOf = (label: string) => screen.getByRole("listitem", { name: `Part (${label})` });

/** The drill of a course with an angle map, at the marking of question 7. */
async function atMarking() {
  const api = fakeApi([{ state: "block", block }, other]);
  api.courses.mockResolvedValue([mappedCourse]);
  api.commit.mockResolvedValue({ state: "marked", feedback: asked });
  api.open.mockResolvedValue({ state: "done", block, feedback: stored });
  const user = userEvent.setup();
  render(<App api={api} />);
  await user.type(await screen.findByLabelText("Answer to (a)"), "8pi");
  await user.click(screen.getAllByRole("radio")[1]!);
  await user.type(screen.getByLabelText("Answer to (c)"), "x");
  await user.type(screen.getByLabelText("Answer to (d)"), "Inward.");
  await user.click(screen.getByRole("button", { name: "Check answers" }));
  await screen.findByRole("button", { name: "Next question" });
  return { api, user };
}

describe("coming back to the drill from another view", () => {
  it("shows the marking that was left, as the server has it now, and asks for no other question", async () => {
    const { api, user } = await atMarking();
    await user.click(link("Mistakes"));
    await screen.findByRole("heading", { level: 1, name: "Mistakes" });
    await user.click(link("Set"));
    await screen.findByRole("heading", { level: 1, name: "Set" });
    await user.click(link("Back to the drill"));
    await screen.findByRole("button", { name: "Next question" });
    expect(api.open.mock.calls).toEqual([[mappedCourse.id, block.questionId]]);
    expect(api.next).toHaveBeenCalledTimes(1);
    expect(within(partOf("b")).getByText("What went wrong")).toBeTruthy();
    expect(within(partOf("b")).getByText("guessed")).toBeTruthy();
    expect(screen.getByText(/^Why this question:/).textContent).toContain("Closing the surface");
    expect(screen.queryByRole("button", { name: "Check answers" })).toBeNull();
  });

  it("goes on to the next question once the student has asked for it, there or after coming back", async () => {
    const { api, user } = await atMarking();
    await user.click(link("Set"));
    await user.click(await screen.findByRole("link", { name: "Back to the drill" }));
    await user.click(await screen.findByRole("button", { name: "Next question" }));
    await screen.findByRole("button", { name: "Check answers" });
    await user.click(link("Set"));
    await user.click(await screen.findByRole("link", { name: "Back to the drill" }));
    await screen.findByRole("button", { name: "Check answers" });
    expect(api.open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
  });

  it("shows the question to answer when the marking can no longer be read", async () => {
    const { api, user } = await atMarking();
    api.open.mockResolvedValueOnce({ state: "not found" });
    await user.click(link("Set"));
    await user.click(await screen.findByRole("link", { name: "Back to the drill" }));
    await screen.findByRole("button", { name: "Check answers" });
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
    expect(api.next).toHaveBeenCalledTimes(2);
  });

  it("shows the question opened from the list, not the marking", async () => {
    const { api, user } = await atMarking();
    await user.click(link("Questions"));
    const row = (await screen.findByText("A new question on a volume.")).closest("li")!;
    api.open.mockResolvedValueOnce({ state: "block", block: { ...block, questionId: 8, topic: "Multiple integrals" } });
    await user.click(within(row).getByRole("button"));
    await screen.findByRole("button", { name: "Check answers" });
    expect(api.open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
  });
});
