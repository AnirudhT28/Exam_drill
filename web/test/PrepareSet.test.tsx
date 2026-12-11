import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SetInfo, SetStatus } from "../src/api";
import { PrepareSet, progressLine, resultLine } from "../src/PrepareSet";
import { fakeApi } from "./fixtures";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const set = (over: Partial<SetStatus> = {}): SetStatus => ({
  id: 1, stage: "writing", asked: 20, planned: 20, ready: 0, dropped: 0, startedAt: "2026-12-11T20:00:00.000Z", finishedAt: null, ...over,
});
const info = (over: Partial<SetInfo> = {}): SetInfo => ({ set: null, max: 40, fits: 40, likelyEach: 0.06, ...over });

async function shown(api = fakeApi(), focused = 0) {
  const onReady = vi.fn();
  const user = userEvent.setup();
  render(<PrepareSet api={api} courseId={1} focused={focused} onReady={onReady} />);
  await screen.findByRole("heading", { name: "Prepare a set for later" });
  return { api, user, onReady };
}

describe("preparing a set", () => {
  it("asks for a number of questions with its likely cost, and starts the set", async () => {
    const { api, user } = await shown();
    const field = screen.getByLabelText("How many questions (1 to 40)");
    expect(field).toHaveProperty("value", "20");
    expect(screen.getByText("About $1.20, spread over every topic by exam share and your level.")).toBeTruthy();
    await user.clear(field);
    await user.type(field, "8");
    expect(screen.getByText(/^About \$0\.48, /)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Prepare set" }));
    expect(api.startSet).toHaveBeenCalledWith(1, 8);
    expect((await screen.findByRole("status")).textContent).toMatch(/^8 questions being written \(step 1 of 2\), since /);
    expect(screen.queryByRole("button", { name: "Prepare set" })).toBeNull();
  });

  it("says which topics a focused set is on", async () => {
    await shown(fakeApi(), 3);
    expect(screen.getByText("About $1.20, on the 3 topics you are focusing on.")).toBeTruthy();
  });

  it("does not send a number outside the range, and says what the range is", async () => {
    const api = fakeApi();
    api.set.mockResolvedValue(info({ fits: 6 }));
    const { user } = await shown(api);
    const field = screen.getByLabelText("How many questions (1 to 6)");
    // The untouched field holds the most that fits, not the usual 20.
    expect(field).toHaveProperty("value", "6");
    await user.clear(field);
    await user.type(field, "7");
    await user.click(screen.getByRole("button", { name: "Prepare set" }));
    expect(api.startSet).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Enter a whole number from 1 to 6.");
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("explains a refusal: no room under the limit, nothing new to write, or a failed request", async () => {
    const api = fakeApi();
    const { user } = await shown(api);
    api.startSet.mockResolvedValueOnce({ state: "over ceiling", info: info({ fits: 3 }) });
    await user.click(screen.getByRole("button", { name: "Prepare set" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Your monthly limit leaves room for 3 questions.");
    expect(screen.getByLabelText("How many questions (1 to 3)")).toBeTruthy();
    const field = screen.getByLabelText("How many questions (1 to 3)");
    await user.clear(field);
    await user.type(field, "2");
    api.startSet.mockResolvedValueOnce({ state: "nothing to prepare", info: info({ fits: 3 }) });
    await user.click(screen.getByRole("button", { name: "Prepare set" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No topic has anything new to write a question from.");
    api.startSet.mockRejectedValueOnce(new TypeError("fetch failed"));
    await user.click(screen.getByRole("button", { name: "Prepare set" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The set was not started. Try again."));
  });

  it("with no room under the limit, offers no form", async () => {
    const api = fakeApi();
    api.set.mockResolvedValue(info({ fits: 0 }));
    await shown(api);
    expect(screen.getByText("Your monthly limit leaves no room for a set. Raise it on the drill screen to prepare one.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare set" })).toBeNull();
  });

  it("shows a set in progress, looks again every half minute, and tells the list when it has finished", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    api.set.mockResolvedValueOnce(info({ set: set() }));
    const { onReady } = await shown(api);
    expect(screen.getByRole("status").textContent).toMatch(/^20 questions being written/);
    api.set.mockResolvedValueOnce(info({ set: set({ stage: "checking", dropped: 2 }) }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByRole("status").textContent).toMatch(/^18 questions being checked \(step 2 of 2\)/);
    expect(onReady).not.toHaveBeenCalled();
    api.set.mockResolvedValue(info({ set: set({ stage: "done", ready: 17, dropped: 3, finishedAt: "2026-12-11T21:00:00.000Z" }) }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]![0]).toMatch(/17 of 20 questions ready\. 3 were not kept/);
    expect(screen.getByRole("button", { name: "Prepare set" })).toBeTruthy();
    expect(screen.getByText(/^The last set finished on .*: 17 of 20 questions ready\./)).toBeTruthy();
    // A finished set is not polled.
    const calls = api.set.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(api.set.mock.calls.length).toBe(calls);
  });

  it("a set that was already finished when the page opened is not announced", async () => {
    const api = fakeApi();
    api.set.mockResolvedValue(info({ set: set({ stage: "done", ready: 20, finishedAt: "2026-12-11T21:00:00.000Z" }) }));
    const { onReady } = await shown(api);
    expect(screen.getByText(/20 of 20 questions ready\.$/)).toBeTruthy();
    expect(onReady).not.toHaveBeenCalled();
  });

  it("when the set cannot be read, shows nothing rather than an error, and tries again in half a minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    api.set.mockRejectedValueOnce(new TypeError("fetch failed"));
    render(<PrepareSet api={api} courseId={1} focused={0} onReady={() => {}} />);
    await waitFor(() => expect(api.set).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("heading", { name: "Prepare a set for later" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByRole("heading", { name: "Prepare a set for later" })).toBeTruthy();
  });
});

describe("set wording", () => {
  it("names the step and how many questions are in it", () => {
    expect(progressLine(set({ planned: 1 }))).toMatch(/^1 question being written \(step 1 of 2\), since /);
    expect(progressLine(set({ stage: "checking", planned: 9, dropped: 4 }))).toMatch(/^5 questions being checked \(step 2 of 2\), since /);
  });

  it("says how a finished or stopped set came out", () => {
    expect(resultLine(set({ stage: "done", planned: 5, ready: 5 }))).toBe("The last set finished: 5 of 5 questions ready.");
    expect(resultLine(set({ stage: "done", planned: 5, ready: 4, dropped: 1 })))
      .toBe("The last set finished: 4 of 5 questions ready. 1 was not kept: a question is dropped when it repeats an earlier one, does not pass the check, or gets no usable reply.");
    expect(resultLine(set({ stage: "stopped", planned: 5, ready: 0, dropped: 5 }))).toBe("The last set was stopped before it finished. 0 questions from it are in the list.");
  });
});
