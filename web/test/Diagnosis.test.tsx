import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, httpApi, type Diagnosis, type DiagnosisResult, type Feedback as FeedbackData } from "../src/api";
import { Drill } from "../src/Drill";
import { Feedback } from "../src/Feedback";
import { Questions } from "../src/Questions";
import { block, course, fakeApi, feedback, why, withWhy } from "./fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Fake = ReturnType<typeof fakeApi>;
const bothOpen: Diagnosis = { parts: [why("b"), why("d")], unmarked: [] };
const slip = (label: string, line = "") => why(label, { state: "done", line, cause: "slip", confident: true, description: "dropped the sign of the normal" });
const setup = (label: string, line = "") => why(label, { state: "done", line, cause: "setup", confident: true, description: "used the wrong bounds" });
const diagnosed = (...parts: Diagnosis["parts"]): DiagnosisResult => ({ state: "diagnosed", diagnosis: { parts, unmarked: [] } });

/** A reply that arrives when the test says so. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

function show(data: FeedbackData, api: Fake = fakeApi()) {
  const say = vi.fn();
  const onNext = vi.fn();
  const view = (fb: FeedbackData, b = block) => (
    <Feedback block={b} feedback={fb} onSelfMark={async () => {}} onNext={onNext} onReport={vi.fn()} why={{ api, courseId: 1, say }} />
  );
  const { rerender, unmount } = render(view(data));
  return { api, say, onNext, unmount, user: userEvent.setup(), update: (fb: FeedbackData, b = block) => rerender(view(fb, b)) };
}

const partOf = (label: string) => screen.getByRole("listitem", { name: `Part (${label})` });
const lineOf = (label: string) => screen.getByRole<HTMLInputElement>("textbox", { name: `What did you do? (optional), part (${label})` });
const submit = () => screen.getByRole("button", { name: "Find out why" });
const decline = (label: string) => screen.getByRole("button", { name: `That’s not it, for part (${label})` });
const WAITING = /Working out what went wrong/;

describe("why a part was missed: asking", () => {
  it("feedback without a diagnosis looks as it did: no field, no button, no request", () => {
    const { api } = show(feedback);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Find out why" })).toBeNull();
    expect(api.diagnose).not.toHaveBeenCalled();
  });

  it("asks one labelled, optional line for each missed part and none for a right one, with one button for the block", () => {
    const { api } = show(withWhy(bothOpen));
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    expect(partOf("b").contains(lineOf("b"))).toBe(true);
    expect(partOf("d").contains(lineOf("d"))).toBe(true);
    expect(lineOf("b").maxLength).toBe(300);
    expect(lineOf("b").autocomplete).toBe("off");
    expect(screen.getAllByRole("button", { name: "Find out why" })).toHaveLength(1);
    expect(api.diagnose).not.toHaveBeenCalled();
  });

  it("sends every open part's line once, exactly as typed", async () => {
    const { api, user } = show(withWhy(bothOpen));
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.type(lineOf("b"), "  took  k = 0 ");
    await user.dblClick(submit());
    expect(api.diagnose).toHaveBeenCalledTimes(1);
    expect(api.diagnose).toHaveBeenCalledWith(1, 7, { b: "  took  k = 0 ", d: "" });
    await act(async () => reply.resolve(diagnosed(slip("b", "  took  k = 0 "), slip("d"))));
    expect(within(partOf("b")).getByText("What you wrote").nextElementSibling!.textContent).toBe("  took  k = 0 ");
    expect(within(partOf("d")).queryByText("What you wrote")).toBeNull();
  });

  it("takes 300 UTF-16 units and no more", async () => {
    const { user } = show(withWhy(bothOpen));
    await user.click(lineOf("b"));
    await user.paste("x".repeat(299) + "yz");
    expect(lineOf("b").value).toBe("x".repeat(299) + "y");
  });

  it("Enter in a line does not send the block with the other lines still empty", async () => {
    const { api, user } = show(withWhy(bothOpen));
    await user.type(lineOf("b"), "guessed{Enter}");
    expect(api.diagnose).not.toHaveBeenCalled();
  });

  it("can be sent with every line empty", async () => {
    const { api, user } = show(withWhy(bothOpen));
    await user.click(submit());
    expect(api.diagnose).toHaveBeenCalledWith(1, 7, { b: "", d: "" });
  });

  it("waits for the student's own marks, keeps what is typed meanwhile, then asks about a part marked wrong too", async () => {
    const { api, user, update } = show(withWhy({ parts: [why("b")], unmarked: ["d"] }));
    await user.type(lineOf("b"), "guessed");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(submit().getAttribute("aria-describedby")!)!.textContent).toBe("Mark part (d) first.");
    await user.click(submit());
    expect(api.diagnose).not.toHaveBeenCalled();
    update(withWhy(bothOpen));
    expect(lineOf("b").value).toBe("guessed");
    await user.click(submit());
    expect(api.diagnose).toHaveBeenCalledWith(1, 7, { b: "guessed", d: "" });
  });

  it("a part marked right by the student is not asked about", async () => {
    const { api, user, update } = show(withWhy({ parts: [why("b")], unmarked: ["d"] }));
    update(withWhy({ parts: [why("b")], unmarked: [] }));
    await user.click(submit());
    expect(api.diagnose).toHaveBeenCalledWith(1, 7, { b: "" });
  });

  it("with only parts still to be marked, there is nothing to send", () => {
    show(withWhy({ parts: [], unmarked: ["d"] }));
    expect(screen.queryByRole("button", { name: "Find out why" })).toBeNull();
  });
});

describe("why a part was missed: the wait and its end", () => {
  it("says that it is waiting, keeps the lines, and Next question still works", async () => {
    const { api, user, onNext, say } = show(withWhy(bothOpen));
    api.diagnose.mockReturnValueOnce(later<DiagnosisResult>().promise);
    await user.type(lineOf("b"), "guessed");
    await user.click(submit());
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(say).toHaveBeenCalledWith(expect.stringMatching(WAITING));
    expect(lineOf("b").readOnly).toBe(true);
    expect(document.activeElement).toBe(submit());
    await user.click(screen.getByRole("button", { name: "Next question" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["method", "You did not see which method applies."],
    ["setup", "You had the right method but set it up wrong."],
    ["slip", "Your method was right, with a slip in the arithmetic, algebra, a sign or copying."],
    ["prerequisite", "An earlier skill is missing."],
    ["misread", "You misread the question or the figure."],
  ] as const)("says the cause %s in plain words, with the specific mistake", (cause, words) => {
    show(withWhy({ parts: [why("b", { state: "done", line: "", cause, confident: true, description: "took $\\mathbf{n}$ inward" })], unmarked: [] }));
    const b = within(partOf("b"));
    expect(b.getByText("What went wrong")).toBeTruthy();
    expect(b.getByText(words)).toBeTruthy();
    expect(b.getByText(/^The mistake:/).closest("p")!.querySelector(".katex")).not.toBeNull();
    expect(decline("b")).toBeTruthy();
  });

  it("names the missing skill, and says so when it is not sure", () => {
    show(withWhy({
      parts: [why("b", { state: "done", line: "", cause: "prerequisite", confident: false, description: "no unit normal", prerequisite: { angleId: 4, name: "Unit normals" } })], unmarked: [],
    }));
    expect(within(partOf("b")).getByText("What may have gone wrong")).toBeTruthy();
    expect(within(partOf("b")).getByText("An earlier skill is missing: Unit normals.")).toBeTruthy();
  });

  it("an unknown cause is said plainly, with nothing to decline", () => {
    show(withWhy({ parts: [why("b", { state: "done", line: "", cause: "unknown", confident: false }), why("d", { state: "failed", line: "hm", cause: "unknown", confident: false })], unmarked: [] }));
    expect(within(partOf("b")).getByText("The cause is not clear from this answer.")).toBeTruthy();
    expect(within(partOf("d")).getByText("The cause could not be worked out this time. You can go on.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /not it/ })).toBeNull();
  });

  it("model and student text is placed as text, never as HTML", () => {
    show(withWhy({ parts: [why("b", { ...slip("b", "<img src=x>"), description: "<b id=bad>sign</b>" })], unmarked: [] }));
    expect(document.querySelector("#bad, img")).toBeNull();
    expect(screen.getByText("<img src=x>")).toBeTruthy();
  });

  it("the result is read out, and focus goes to it when the control that held it is gone", async () => {
    const { api, user, say } = show(withWhy(bothOpen));
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b"), setup("d")));
    await user.click(submit());
    await screen.findAllByText("What went wrong");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Why part (b) was missed" }));
    const words = say.mock.calls.at(-1)![0] as string;
    expect(words).toContain("Part (b): Your method was right");
    expect(words).toContain("Part (d): You had the right method but set it up wrong.");
  });

  it("focus the student has moved elsewhere stays there", async () => {
    const { api, user } = show(withWhy(bothOpen));
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.click(submit());
    screen.getByRole("button", { name: "Next question" }).focus();
    await act(async () => reply.resolve(diagnosed(slip("b"), slip("d"))));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next question" }));
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("no network"))],
    ["a server error", () => Promise.reject(new ApiError(500))],
    ["a refusal", () => Promise.resolve<DiagnosisResult>({ state: "not allowed" })],
  ])("%s leaves the lines to send again and Next question working", async (_name, answer) => {
    const { api, user, onNext } = show(withWhy(bothOpen));
    api.diagnose.mockImplementationOnce(answer);
    await user.type(lineOf("b"), " guessed");
    await user.click(submit());
    expect((await screen.findByRole("alert")).textContent).toContain("You can try again or go on.");
    expect(lineOf("b").value).toBe(" guessed");
    expect(lineOf("b").readOnly).toBe(false);
    await user.click(screen.getByRole("button", { name: "Next question" }));
    expect(onNext).toHaveBeenCalled();
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b"), slip("d")));
    await user.click(submit());
    await screen.findAllByText("What went wrong");
    expect(api.diagnose).toHaveBeenLastCalledWith(1, 7, { b: " guessed", d: "" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("why a part was missed: reopening", () => {
  const pending = withWhy({ parts: [why("b", { state: "pending", line: "guessed" })], unmarked: [] });

  it("a request still out is joined once, without lines, and its result shown", async () => {
    const reply = later<DiagnosisResult>();
    const api = fakeApi();
    api.diagnose.mockReturnValueOnce(reply.promise);
    show(pending, api);
    expect(within(partOf("b")).getByText(WAITING)).toBeTruthy();
    expect(within(partOf("b")).getByText("guessed")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(api.diagnose.mock.calls).toEqual([[1, 7]]);
    await act(async () => reply.resolve(diagnosed(slip("b", "guessed"))));
    expect(within(partOf("b")).getByText("What went wrong")).toBeTruthy();
    expect(api.diagnose).toHaveBeenCalledTimes(1);
  });

  it("is joined once under StrictMode too, as the page runs", async () => {
    const api = fakeApi();
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b", "guessed")));
    render(<StrictMode><Feedback block={block} feedback={pending} onSelfMark={async () => {}} why={{ api, courseId: 1, say: vi.fn() }} /></StrictMode>);
    await screen.findByText("What went wrong");
    expect(api.diagnose).toHaveBeenCalledTimes(1);
  });

  it("a join that fails says so and can be tried again", async () => {
    const api = fakeApi();
    api.diagnose.mockRejectedValueOnce(new TypeError("no network"));
    const { user } = show(pending, api);
    await screen.findByRole("alert");
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Check again" }));
    await act(async () => reply.resolve(diagnosed(slip("b", "guessed"))));
    expect(screen.getByText("What went wrong")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Why part (b) was missed" }));
    expect(api.diagnose.mock.calls).toEqual([[1, 7], [1, 7]]);
  });

  it("a finished or declined one is shown as stored, with no request", () => {
    const { api } = show(withWhy({ parts: [slip("b", "guessed"), why("d", { state: "declined", line: "", cause: "unknown", confident: false })], unmarked: [] }));
    expect(within(partOf("b")).getByText("What went wrong")).toBeTruthy();
    expect(within(partOf("d")).getByText("You said that was not it, so the cause is left as unknown.")).toBeTruthy();
    expect(api.diagnose).not.toHaveBeenCalled();
  });
});

describe("why a part was missed: the mistake already named by the marking", () => {
  const NAMED = "taking the normal component to be zero on the disc";
  const found = (description: string) => why("b", { state: "done", line: "", cause: "method", confident: false, description });

  it("is not said a second time under the part when the diagnosis gives the same words", () => {
    show(withWhy({ parts: [found(` ${NAMED.toUpperCase()}. `)], unmarked: [] }));
    const b = within(partOf("b"));
    expect(b.getByText("This answer can come from:")).toBeTruthy();
    expect(b.getByText("You did not see which method applies.")).toBeTruthy();
    expect(b.queryByText(/^The mistake:/)).toBeNull();
    expect(decline("b")).toBeTruthy();
  });

  it("is still followed by the diagnosis's own sentence when that says something else", () => {
    show(withWhy({ parts: [found("dropped the sign of the normal")], unmarked: [] }));
    expect(within(partOf("b")).getByText(/^The mistake:/).textContent).toBe("The mistake: dropped the sign of the normal");
  });
});

describe("why a part was missed: that's not it", () => {
  const declined = (label: string) => why(label, { state: "declined", line: "", cause: "unknown", confident: false });

  it("takes back the cause of that part alone, once, and moves focus to what replaced it", async () => {
    const { api, user } = show(withWhy({ parts: [slip("b"), setup("d")], unmarked: [] }));
    const reply = later<DiagnosisResult>();
    api.declineDiagnosis.mockReturnValueOnce(reply.promise);
    await user.dblClick(decline("b"));
    expect(api.declineDiagnosis.mock.calls).toEqual([[1, 7, "b"]]);
    await act(async () => reply.resolve(diagnosed(declined("b"), setup("d"))));
    expect(within(partOf("b")).getByText(/You said that was not it/)).toBeTruthy();
    expect(within(partOf("b")).queryByText(/The mistake:/)).toBeNull();
    expect(within(partOf("d")).getByText("What went wrong")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Why part (b) was missed" }));
  });

  it("one that is not saved keeps the cause and says so by the part", async () => {
    const { api, user } = show(withWhy({ parts: [slip("b")], unmarked: [] }));
    api.declineDiagnosis.mockRejectedValueOnce(new ApiError(500));
    await user.click(decline("b"));
    expect((await within(partOf("b")).findByRole("alert")).textContent).toBe("That was not saved. Try again.");
    expect(within(partOf("b")).getByText("What went wrong")).toBeTruthy();
    expect(decline("b").getAttribute("aria-disabled")).toBe("false");
  });

  it("two replies in the wrong order do not bring a declined cause back", async () => {
    const { api, user } = show(withWhy({ parts: [slip("b"), setup("d")], unmarked: [] }));
    const [first, second] = [later<DiagnosisResult>(), later<DiagnosisResult>()];
    api.declineDiagnosis.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await user.click(decline("b"));
    await user.click(decline("d"));
    await act(async () => second.resolve(diagnosed(declined("b"), declined("d"))));
    await act(async () => first.resolve(diagnosed(declined("b"), setup("d"))));
    expect(screen.getAllByText(/You said that was not it/)).toHaveLength(2);
  });
});

describe("why a part was missed: one question never shows in another", () => {
  const other = { ...block, questionId: 8 };
  const otherFeedback = { ...withWhy(bothOpen), questionId: 8 };

  it("a late reply is dropped and the typed text is gone", async () => {
    const { api, user, update, say } = show(withWhy(bothOpen));
    const reply = later<DiagnosisResult>();
    api.diagnose.mockReturnValueOnce(reply.promise);
    await user.type(lineOf("b"), "about question seven");
    await user.click(submit());
    update(otherFeedback, other);
    say.mockClear();
    await act(async () => reply.resolve(diagnosed(slip("b", "about question seven"), slip("d"))));
    expect(lineOf("b").value).toBe("");
    expect(screen.queryByText("What went wrong")).toBeNull();
    expect(document.body.innerHTML).not.toContain("about question seven");
    expect(say).not.toHaveBeenCalled();
    await user.click(submit());
    expect(api.diagnose).toHaveBeenLastCalledWith(1, 8, { b: "", d: "" });
  });
});

describe("why a part was missed: on the two screens", () => {
  it("the drill asks after the commit, and never before it", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    api.commit.mockResolvedValueOnce({ state: "marked", feedback: withWhy({ parts: [why("b")], unmarked: ["d"] }) });
    api.selfMark.mockResolvedValueOnce({
      state: "marked",
      feedback: { ...withWhy(bothOpen), parts: feedback.parts.map((p) => (p.label === "d" ? { ...p, selfMarked: true } : p)) },
    });
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b"), slip("d")));
    render(<Drill api={api} course={course} />);
    await user.type(await screen.findByLabelText("Answer to (a)"), "8pi");
    expect(screen.queryByText(/What did you do/)).toBeNull();
    await user.click(screen.getAllByRole("radio")[1]!);
    await user.type(screen.getByLabelText("Answer to (c)"), "x");
    await user.type(screen.getByLabelText("Answer to (d)"), "inward");
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await user.type(await screen.findByRole("textbox", { name: /part \(b\)/ }), "guessed");
    await user.click(screen.getByRole("button", { name: "I had this wrong" }));
    await user.click(submit());
    await screen.findAllByText("What went wrong");
    expect(api.diagnose.mock.calls).toEqual([[1, 7, { b: "guessed", d: "" }]]);
    expect(document.querySelector("[aria-live]")!.textContent).toContain("Part (b): Your method was right");
  });

  it("a done question read back joins the request that is out", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    api.open.mockResolvedValueOnce({ state: "done", block, feedback: withWhy({ parts: [why("b", { state: "pending", line: "guessed" })], unmarked: [] }) });
    api.diagnose.mockResolvedValueOnce(diagnosed(slip("b", "guessed")));
    render(<Questions api={api} course={course} onDrill={vi.fn()} />);
    await user.click((await screen.findByText(/A done question about/)).closest("button")!);
    await screen.findByText("What went wrong");
    await waitFor(() => expect(api.diagnose.mock.calls).toEqual([[1, 7]]));
  });
});

describe("why a part was missed: the requests", () => {
  const stub = (status: number, json: unknown) => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(json), { status }));
    vi.stubGlobal("fetch", fetched);
    return () => fetched.mock.calls.map(([url, init]) => [init.method, url, JSON.parse(init.body as string)]);
  };

  it("sends the lines as typed, or no lines at all to join, and the label to decline", async () => {
    const sent = stub(200, bothOpen);
    expect(await httpApi.diagnose(3, 7, { b: " x " })).toEqual({ state: "diagnosed", diagnosis: bothOpen });
    await httpApi.diagnose(3, 7);
    expect(await httpApi.declineDiagnosis(3, 7, "b")).toEqual({ state: "diagnosed", diagnosis: bothOpen });
    expect(sent()).toEqual([
      ["POST", "/api/courses/3/diagnose", { questionId: 7, lines: { b: " x " } }],
      ["POST", "/api/courses/3/diagnose", { questionId: 7 }],
      ["POST", "/api/courses/3/diagnose/decline", { questionId: 7, label: "b" }],
    ]);
  });

  it("a 409 is a refusal; any other failure is an error", async () => {
    stub(409, { error: "not allowed" });
    expect(await httpApi.diagnose(3, 7)).toEqual({ state: "not allowed" });
    expect(await httpApi.declineDiagnosis(3, 7, "b")).toEqual({ state: "not allowed" });
    stub(400, { error: "bad" });
    await expect(httpApi.diagnose(3, 7)).rejects.toBeInstanceOf(ApiError);
  });
});
