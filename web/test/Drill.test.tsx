import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Drill } from "../src/Drill";
import { course, fakeApi } from "./fixtures";

afterEach(() => vi.restoreAllMocks());

async function shown(api = fakeApi()) {
  const user = userEvent.setup();
  render(<Drill api={api} course={course} />);
  await screen.findByText(/Compute the volume/);
  return { api, user };
}

const check = () => screen.getByRole("button", { name: "Check answers" });

describe("drill view", () => {
  it("shows the quiet line, the parts and their controls", async () => {
    await shown();
    expect(screen.getByText("Flux, Stokes and Divergence, Flux through a capped surface, exam level")).toBeTruthy();
    expect(screen.getByRole("radiogroup").querySelectorAll("input[type=radio]")).toHaveLength(4);
    expect(screen.getAllByText("Write π as pi. Fractions are fine.")).toHaveLength(1);
    expect(screen.getByLabelText("Answer to (c)").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Answer to (d)").tagName).toBe("TEXTAREA");
    expect(document.querySelector("[placeholder]")).toBeNull();
  });

  it("disables Check answers until every choice and value part has an answer", async () => {
    const { user } = await shown();
    expect(check()).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("Answer to (a)"), "128pi/3");
    expect(check()).toHaveProperty("disabled", true);
    await user.click(screen.getAllByRole("radio")[1]!);
    expect(check()).toHaveProperty("disabled", false);
    await user.clear(screen.getByLabelText("Answer to (a)"));
    await user.type(screen.getByLabelText("Answer to (a)"), "   ");
    expect(check()).toHaveProperty("disabled", true);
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

  it("committing shows the feedback from the API with the named mistake", async () => {
    const { api, user } = await shown();
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "\\int r");
    await user.type(screen.getByLabelText("Answer to (d)"), "The field points inward.");
    await user.click(check());
    const cause = await screen.findByText(/This answer can come from:/);
    expect(cause.closest("p")?.textContent).toContain("taking the normal component to be zero on the disc");
    expect(screen.getByRole("button", { name: "Next question" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check answers" })).toBeNull();
    expect(api.map).toHaveBeenCalledTimes(2);
  });

  it("keeps the typed answers when the spend ceiling stops the commit", async () => {
    const api = fakeApi(undefined, { commit: vi.fn(async () => ({ state: "over ceiling" as const })) });
    const { user } = await shown(api);
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "y");
    await user.click(check());
    await screen.findByText(/spending limit/);
    expect(screen.getByText(/\$19\.42 of \$20\.00/)).toBeTruthy();
    expect(screen.getByLabelText("Answer to (a)")).toHaveProperty("value", "8pi");
    expect(check()).toBeTruthy();
  });

  it("a self-marked part offers I had this right after commit, and calls the route once", async () => {
    const { api, user } = await shown();
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "The field points inward.");
    await user.click(check());
    const right = await screen.findByRole("button", { name: "I had this right" });
    expect(screen.getByText(/MODEL ANSWER/)).toBeTruthy();
    await user.click(right);
    await waitFor(() => expect(screen.queryByRole("button", { name: "I had this right" })).toBeNull());
    expect(screen.queryByRole("button", { name: "I had this wrong" })).toBeNull();
    expect(api.selfMark).toHaveBeenCalledTimes(1);
    expect(api.selfMark).toHaveBeenCalledWith(1, 7, "d", true);
  });

  it("This question is wrong reports the block after a confirm and moves on", async () => {
    const api = fakeApi();
    const { user } = await shown(api);
    await user.type(screen.getByLabelText("Answer to (a)"), "8pi");
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "y");
    await user.click(check());
    const report = await screen.findByRole("button", { name: "This question is wrong" });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.click(report);
    expect(api.report).not.toHaveBeenCalled();
    await user.click(report);
    await waitFor(() => expect(api.report).toHaveBeenCalledWith(1, 7));
    await waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
  });

  it("the waiting view shows the topic being prepared, then offers both buttons on failed", async () => {
    const api = fakeApi([
      { state: "preparing", topic: "Change of variables", sinceSeconds: 14 },
      { state: "failed", reason: "The question could not be prepared." },
    ]);
    const user = userEvent.setup();
    render(<Drill api={api} course={course} />);
    expect(await screen.findByText(/Writing a question on Change of variables/)).toBeTruthy();
    expect(screen.getByText(/14 seconds so far/)).toBeTruthy();
    // The seconds counter is outside the live region, so it is not read out every second.
    expect(screen.getByText(/14 seconds so far/).closest("[aria-live]")).toBeNull();
    expect(screen.getByText("Change of variables: level 1 of 5")).toBeTruthy();

    const another = await screen.findByRole("button", { name: "Another topic" }, { timeout: 2500 });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText("The question could not be prepared.")).toBeTruthy();
    expect(screen.queryByText(/seconds so far/)).toBeNull();
    await user.click(another);
    expect(api.skipTopic).toHaveBeenCalledWith(1);
    expect(await screen.findByText(/Writing a question on Multiple integrals/)).toBeTruthy();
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
