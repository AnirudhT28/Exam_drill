import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitResult, NextResult, OpenResult, Progress, SkipResult } from "../src/api";
import { App } from "../src/App";
import { HOLD_MS, LOST_MS } from "../src/changes";
import { block, fakeApi, feedback, mappedCourse, progress } from "./fixtures";

/*
 * Two windows of the drill side by side: one shows the set or the mistakes and is never hidden or focused unless a test says
 * so; the other answers questions. Each is its own <App>, and they hear of each other only through the channel.
 */

/** A channel that delivers at once to every other one of its name. */
class FakeChannel {
  static open = new Set<FakeChannel>();
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    FakeChannel.open.add(this);
  }
  postMessage(data: unknown) {
    for (const c of [...FakeChannel.open]) if (c !== this && c.name === this.name) c.onmessage?.({ data: structuredClone(data) });
  }
  close() {
    FakeChannel.open.delete(this);
  }
}

const REASON = /This is your first question on/;
const CUES = /This is your first question on|Next: |Drops the sign|Puts the item back|see the mistakes/;
const answering: Progress = {
  ...progress, answering: true, next: null, lastReason: null, mistakes: null, angles: progress.angles.map((a) => ({ ...a, recurring: null })),
};
const served: NextResult = { state: "block", block };

function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
/** Lets what was started go on, without moving any timer. */
const settle = () => act(async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
});
const apiOf = (results?: NextResult[]) => {
  const api = fakeApi(results);
  api.courses.mockResolvedValue([mappedCourse]);
  return api;
};
/** Opens a window at an address, without telling the windows already open. */
async function open(hash: string, api = apiOf()) {
  history.replaceState(null, "", hash);
  const view = render(<App api={api} />);
  await settle();
  return { ...view, api, text: () => view.container.textContent! };
}
const setView = async (hash = "#set") => {
  const view = await open(hash);
  await waitFor(() => expect(view.text()).toMatch(CUES));
  view.api.progress.mockClear();
  return view;
};

beforeEach(() => {
  FakeChannel.open.clear();
  vi.stubGlobal("BroadcastChannel", FakeChannel);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "#");
});

describe("another window is given a question while this one stays visible", () => {
  it.each(["#set", "#mistakes"])("%s: the cues go when it is asked for, before it can be read, and stay away once it is served", async (hash) => {
    const shown = await setView(hash);
    const next = later<NextResult>();
    const other = apiOf();
    other.next.mockImplementation(() => next.promise);
    shown.api.progress.mockResolvedValue(answering);
    await open("#drill", other);
    expect(other.next).toHaveBeenCalledTimes(1);
    expect(shown.text()).not.toMatch(CUES);
    // Read once the server has answered, not before, when it could still say what was next.
    expect(shown.api.progress).not.toHaveBeenCalled();
    await act(async () => next.resolve(served));
    await settle();
    expect(shown.api.progress).toHaveBeenCalledTimes(1);
    expect(shown.text()).toMatch(/hidden until/);
    expect(shown.text()).not.toMatch(CUES);
  });

  it("a reply that was on its way is dropped, and so is one read again too early", async () => {
    const shown = await setView();
    const slow = later<Progress>();
    shown.api.progress.mockImplementationOnce(() => slow.promise).mockResolvedValue(answering);
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(shown.api.progress).toHaveBeenCalledTimes(1);
    await open("#drill");
    await act(async () => slow.resolve(progress));
    await settle();
    expect(shown.text()).toMatch(/hidden until/);
    expect(shown.text()).not.toMatch(CUES);
  });

  it("coming back to the window while the question is still being asked for does not bring the cues back", async () => {
    const shown = await setView();
    const next = later<NextResult>();
    const other = apiOf();
    other.next.mockImplementation(() => next.promise);
    await open("#drill", other);
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(shown.text()).not.toMatch(CUES);
    shown.api.progress.mockResolvedValue(answering);
    await act(async () => next.resolve(served));
    await settle();
    expect(shown.text()).toMatch(/hidden until/);
  });

  it("while its question is being written the cues stay away, without a read for every poll", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const shown = await open("#set");
    expect(shown.text()).toMatch(CUES);
    shown.api.progress.mockClear();
    const preparing: NextResult = { state: "preparing", topic: "Chance", sinceSeconds: 1 };
    await open("#drill", apiOf([preparing, preparing, preparing, preparing, preparing, served]));
    for (let i = 0; i < 4; i++) {
      await act(async () => void vi.advanceTimersByTime(1000));
      await settle();
      expect(shown.text()).not.toMatch(CUES);
    }
    expect(shown.api.progress).not.toHaveBeenCalled();
    shown.api.progress.mockResolvedValue(answering);
    await act(async () => void vi.advanceTimersByTime(1000));
    await settle();
    expect(shown.api.progress).toHaveBeenCalledTimes(1);
    expect(shown.text()).toMatch(/hidden until/);
  });

  it("when it stops asking for the one being written, the set is read again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const shown = await open("#set");
    const other = await open("#drill", apiOf([{ state: "preparing", topic: "Chance", sinceSeconds: 1 }]));
    expect(shown.text()).not.toMatch(CUES);
    other.unmount();
    await act(async () => void vi.advanceTimersByTime(HOLD_MS));
    await settle();
    expect(shown.text()).toMatch(CUES);
  });

  it("when it is closed before its answer came, the set does not wait for ever", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const shown = await open("#set");
    shown.api.progress.mockClear();
    const other = apiOf();
    other.next.mockImplementation(() => new Promise(() => {}));
    (await open("#drill", other)).unmount();
    await act(async () => void vi.advanceTimersByTime(LOST_MS - 1));
    expect(shown.api.progress).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(1));
    await settle();
    expect(shown.api.progress).toHaveBeenCalledTimes(1);
  });
});

describe("what else the other window does", () => {
  /** The other window, with a question on it and the set already told of it. */
  async function both() {
    const shown = await setView();
    const other = await open("#drill");
    await waitFor(() => expect(shown.text()).toMatch(CUES));
    shown.api.progress.mockClear();
    return { shown, other, on: within(other.container), user: userEvent.setup() };
  }

  it("a skip hides the cues at once, and what is left out from then on is what the server leaves out", async () => {
    const { shown, other, on, user } = await both();
    const skip = later<SkipResult>();
    other.api.skip.mockImplementation(() => skip.promise);
    await user.click(on.getByRole("button", { name: "Skip this question" }));
    expect(shown.text()).not.toMatch(CUES);
    shown.api.progress.mockResolvedValue({ ...progress, lastReason: null, mistakes: [], mistakesPartial: true });
    await act(async () => skip.resolve({ state: "waiting", until: "2026-12-26T10:00:00.000Z" }));
    await settle();
    expect(shown.text()).toMatch(/While a question you put aside can still be answered/);
    expect(shown.text()).not.toMatch(REASON);
  });

  it("a skip whose answer is lost still reads again, as it may have been done", async () => {
    const { shown, other, on, user } = await both();
    other.api.skip.mockRejectedValue(new TypeError("no answer"));
    await user.click(on.getByRole("button", { name: "Skip this question" }));
    await settle();
    expect(shown.api.progress).toHaveBeenCalledTimes(1);
  });

  it("opening a question put aside hides them at once", async () => {
    const shown = await setView();
    const other = await open("#questions");
    const opened = later<OpenResult>();
    other.api.open.mockImplementation(() => opened.promise);
    expect(shown.text()).toMatch(CUES);
    await userEvent.setup().click(await within(other.container).findByRole("button", { name: /A skipped question/ }));
    expect(other.api.open).toHaveBeenCalledWith(mappedCourse.id, 8);
    expect(shown.text()).not.toMatch(CUES);
    shown.api.progress.mockResolvedValue(answering);
    await act(async () => opened.resolve({ state: "not current" }));
    await settle();
    expect(shown.text()).toMatch(/hidden until/);
  });

  it("checked, then reported: read again after each", async () => {
    const { shown, other, on, user } = await both();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const marked = later<CommitResult>();
    other.api.commit.mockImplementation(() => marked.promise);
    await user.type(on.getByLabelText("Answer to (a)"), "1");
    await user.click(on.getAllByRole("radio")[0]!);
    await user.click(on.getByRole("button", { name: "Check answers" }));
    expect(shown.api.progress).not.toHaveBeenCalled();
    await act(async () => marked.resolve({ state: "marked", feedback }));
    await settle();
    expect(shown.api.progress).toHaveBeenCalledTimes(1);

    // The next question is not to come yet, so the read is the report's.
    other.api.next.mockImplementation(() => new Promise(() => {}));
    const reported = later<{ ok: boolean }>();
    other.api.report.mockImplementation(() => reported.promise);
    await user.click(on.getByRole("button", { name: "This question is wrong" }));
    expect(other.api.report).toHaveBeenCalledTimes(1);
    const reads = shown.api.progress.mock.calls.length;
    await act(async () => reported.resolve({ ok: true }));
    await settle();
    expect(shown.api.progress.mock.calls.length).toBe(reads + 1);
    expect(shown.text()).not.toMatch(CUES);
  });

  it("another course's questions change nothing here", async () => {
    const shown = await setView();
    const other = apiOf();
    other.courses.mockResolvedValue([{ ...mappedCourse, id: 9 }]);
    await open("#drill", other);
    expect(other.next).toHaveBeenCalled();
    expect(shown.api.progress).not.toHaveBeenCalled();
    expect(shown.text()).toMatch(CUES);
  });
});

describe("in one window", () => {
  it("focus reads again, showing no cue meanwhile", async () => {
    const shown = await setView();
    const read = later<Progress>();
    shown.api.progress.mockImplementationOnce(() => read.promise);
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(shown.text()).not.toMatch(CUES);
    await act(async () => read.resolve(answering));
    expect(shown.text()).toMatch(/hidden until/);
  });

  it("a question asked for just before going to the set is known there", async () => {
    const next = later<NextResult>();
    const api = apiOf();
    api.next.mockImplementation(() => next.promise);
    const view = await open("#drill", api);
    await userEvent.setup().click(screen.getByRole("link", { name: "Set" }));
    await screen.findByRole("heading", { level: 1, name: "Set" });
    await settle();
    expect(view.text()).not.toMatch(CUES);
    api.progress.mockResolvedValue(answering);
    await act(async () => next.resolve(served));
    expect(await screen.findByText(/hidden until/)).toBeTruthy();
    expect(view.text()).not.toMatch(CUES);
  });

  it("going to the set while a question is being written does not wait for it", async () => {
    const view = await open("#drill", apiOf([{ state: "preparing", topic: "Chance", sinceSeconds: 1 }]));
    await userEvent.setup().click(screen.getByRole("link", { name: "Set" }));
    await waitFor(() => expect(view.text()).toMatch(CUES), { timeout: 900 });
  });

  it("a link that goes with the cues leaves focus on the heading, not on nothing", async () => {
    const shown = await setView("#mistakes");
    act(() => within(shown.container).getByRole("link", { name: "Rate from two readings" }).focus());
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Mistakes" }));
  });

  it("a real channel carries it too", async () => {
    vi.unstubAllGlobals();
    const shown = await setView();
    shown.api.progress.mockResolvedValue(answering);
    await open("#drill");
    await waitFor(() => expect(shown.text()).toMatch(/hidden until/));
    expect(shown.text()).not.toMatch(CUES);
  });

  it("without channels in the browser the drill and the set still work", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const shown = await setView();
    shown.api.progress.mockResolvedValue(answering);
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    expect(shown.text()).toMatch(/hidden until/);
  });
});
