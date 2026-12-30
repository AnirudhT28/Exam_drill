import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/open.js";
import {
  addPaper, createCourse, mapOf, questionsOf, replaceMap, replaceQuestions, setSetting, setTypeExcluded, updateFigure,
} from "../src/db/records.js";
import { makeAsk, ReplyNotJson, StoppedEarly, type Ask, type AskRequest, type Send } from "../src/llm/ask.js";
import { folderNameOf, runGentest, type GentestReport } from "../src/measure/gentest.js";
import type { ExtractedQuestion, Verdict } from "../src/types.js";
import { tmpDir } from "./fixtures.js";

type FigureSpec = { imagePath: string | null; verdict?: Verdict; marked?: boolean };
type TypeSpec = { name: string; refs: number; figures?: FigureSpec[]; excluded?: boolean };

/** A course with one paper; each type gets `refs` questions with a choice part and a value part. */
function seedCourse(types: TypeSpec[]): { db: Db; courseId: number; typeIds: number[] } {
  const db = openDb(":memory:");
  const courseId = createCourse(db, "Course One").id;
  const paper = addPaper(db, { courseId, stem: "p2020", kind: "blank", blankId: null, sha256: "h", pdfPath: "p.pdf" });
  const questions: ExtractedQuestion[] = types.flatMap((t, ti) => Array.from({ length: t.refs }, (_, k) => ({
    ref: `${ti}-${k}`, firstNumber: ti * 100 + k, setup: `PAPER-SETUP ${ti}-${k}`,
    figures: k === 0 ? (t.figures ?? []).map(() => ({ page: 1, box: [0, 0, 1, 1] as [number, number, number, number], source: "region" as const, slots: [] })) : [],
    parts: [
      { label: "a", prompt: "PAPER-PROMPT", kind: "choice" as const, choices: ["1", "2", "3", "4"], points: null, figures: [] },
      { label: "b", prompt: "PAPER-VALUE", kind: "value" as const, choices: [], points: null, figures: [] },
    ],
  })));
  replaceQuestions(db, paper.id, questions);
  replaceMap(db, courseId, {
    topics: [{ name: "Topic", toolkit: ["rule"], usualMistakes: ["slip"], types: types.map((t, ti) => ({
      name: t.name, questionKeys: Array.from({ length: t.refs }, (_, k) => `p2020:${ti}-${k}`),
    })) }],
  });
  const typeIds = mapOf(db, courseId).topics[0]!.types.map((t) => t.id);
  const stored = questionsOf(db, paper.id);
  types.forEach((t, ti) => {
    const first = stored.find((q) => q.ref === `${ti}-0`);
    (t.figures ?? []).forEach((f, i) => updateFigure(db, first!.figures[i]!.id, { verdict: f.verdict ?? "ok", imagePath: f.imagePath, marked: f.marked ?? false }));
    if (t.excluded) setTypeExcluded(db, typeIds[ti]!, true);
  });
  return { db, courseId, typeIds };
}

const textOf = (request: AskRequest) => request.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
const imagesOf = (request: AskRequest) => request.content.flatMap((c) => (c.type === "image" ? [c.path] : []));

/** Choices other than the correct "$3$" carry the block's number, so different blocks do not share their maths. */
function blockReply(setup: string) {
  const n = /[0-9]+/.exec(setup)?.[0] ?? "0";
  return {
    setup,
    parts: [
      {
        label: "a", prompt: "Pick one.", kind: "choice", choices: [`$${n}1$`, `$${n}2$`, "$3$", `$${n}4$`], correct_choice: 3,
        mistakes: ["MISTAKE-1", "MISTAKE-2", "", "MISTAKE-4"], value: null, unit: "", tolerance: null, answer_text: "",
        steps: ["STEP-SECRET"], deciding_step: "DECIDE-SECRET", hints: ["H1", "H2", "H3", "H4"],
      },
      {
        label: "b", prompt: "Find $y$.", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 2, unit: "m",
        tolerance: 0.02, answer_text: "", steps: ["VALUE-STEP"], deciding_step: "VALUE-STEP", hints: ["H1", "H2", "H3", "H4"],
      },
    ],
  };
}

const solvedPart = (over: Record<string, unknown>) => ({
  label: "a", status: "answered", own_answer: "x", choice: null, choice_text: "", value: null, answer_text: "", rule: "r", giveaway: false, ...over,
});

/** Answers like a model would: a fresh block per generate, and a verifier that finds "$3$" among the lettered choices. */
function responder() {
  let made = 0;
  return (step: string, text: string): unknown => {
    if (step === "generate") return blockReply(`Setup number ${++made}.`);
    if (step === "verify") {
      const shown = text.match(/^([A-Z])\. \$3\$$/m);
      return {
        parts: [
          shown ? solvedPart({ choice: shown[1], choice_text: "$3$" }) : solvedPart({ status: "none" }),
          solvedPart({ label: "b", value: 2 }),
        ],
        figure_conflict: "",
      };
    }
    throw new Error(`unexpected step ${step}`);
  };
}

function fakeAsk(delayMs = 0) {
  const requests: AskRequest[] = [];
  const respond = responder();
  const ask: Ask = async (request) => {
    requests.push(request);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return respond(request.step, textOf(request));
  };
  return { ask, requests };
}

function expectTotalsAddUp(report: GentestReport): void {
  const sum = (f: (t: GentestReport["types"][number]) => number) => report.types.reduce((n, t) => n + f(t), 0);
  expect(report.blocks).toBe(sum((t) => t.produced));
  expect(report.served).toBe(sum((t) => t.served));
  const d = report.discards;
  expect(report.attempts).toBe(report.served + d.unparsable + d.failedChecks + d.repeat + d.disagreed + d.stoppedEarly);
}

const noRequest: Ask = async () => { throw new Error("no request expected"); };

const args = (outDir: string, over: Partial<Parameters<typeof runGentest>[1]> = {}) => ({
  courseName: "Course One", typeIds: null, types: 6, perType: 1, plant: false, outDir, ...over,
});

describe("runGentest", () => {
  it("a type that needs a figure and has none usable is skipped with its reason and no request", async () => {
    const { db, typeIds } = seedCourse([
      { name: "no image", refs: 1, figures: [{ imagePath: null }] },
      { name: "marked", refs: 1, figures: [{ imagePath: "m.png", marked: true }] },
      { name: "rejected", refs: 1, figures: [{ imagePath: "r.png", verdict: "not_a_figure" }] },
      { name: "excluded", refs: 1, excluded: true },
      { name: "empty", refs: 0 },
    ]);
    const out = tmpDir();
    const report = await runGentest(db, args(out, { typeIds }), noRequest);
    expect(report.types.map((t) => [t.name, t.skipped, t.produced, t.served])).toEqual([
      ["no image", "no usable figure", 0, 0],
      ["marked", "no usable figure", 0, 0],
      ["rejected", "no usable figure", 0, 0],
      ["excluded", "excluded", 0, 0],
      ["empty", "no reference questions", 0, 0],
    ]);
    expect(report).toMatchObject({ blocks: 0, served: 0, attempts: 0, dollars: 0, stopped: null, plant: null });
    expect(existsSync(join(out, "run.json"))).toBe(true);
  });

  it("with no type ids it takes the types with the most reference questions, ties by id, skipping excluded types", async () => {
    const { db } = seedCourse([
      { name: "one", refs: 1 }, { name: "three", refs: 3 }, { name: "three excluded", refs: 3, excluded: true },
      { name: "two", refs: 2 }, { name: "three later", refs: 3 },
    ]);
    const report = await runGentest(db, args(tmpDir(), { types: 3, perType: 0 }), noRequest);
    expect(report.types.map((t) => t.name)).toEqual(["three", "three later", "two"]);
    expect(report.types[0]!.kinds).toEqual(["choice", "value"]);
  });

  it("figures rotate and earlier served setups are passed as avoid", async () => {
    const { db, typeIds } = seedCourse([{ name: "pictured", refs: 2, figures: [{ imagePath: "/f/a.png" }, { imagePath: "/f/b.png" }] }]);
    const out = tmpDir();
    const fake = fakeAsk();
    const report = await runGentest(db, args(out, { typeIds, perType: 3 }), fake.ask);
    const generates = fake.requests.filter((r) => r.step === "generate");
    const verifies = fake.requests.filter((r) => r.step === "verify");
    expect(generates.map(imagesOf)).toEqual([["/f/a.png"], ["/f/b.png"], ["/f/a.png"]]);
    expect(verifies.map(imagesOf)).toEqual([["/f/a.png"], ["/f/b.png"], ["/f/a.png"]]);
    expect(textOf(generates[0]!)).not.toContain("Setup number");
    expect(textOf(generates[2]!)).toContain("  - Setup number 1. Pick one. Find $y$.\n  - Setup number 2. Pick one. Find $y$.");
    expect(report).toMatchObject({ blocks: 3, served: 3, attempts: 3, discards: { unparsable: 0, failedChecks: 0, repeat: 0, disagreed: 0, stoppedEarly: 0 } });
    expect(report.types[0]).toMatchObject({ skipped: null, produced: 3, served: 3 });

    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.report).toEqual(report);
    expect(run.blocks).toHaveLength(3);
    expect(run.blocks[1]).toMatchObject({ typeId: typeIds[0], typeName: "pictured", number: 2, difficulty: "exam", figurePath: "/f/b.png", served: true });
    expect(run.blocks[1].attempts[0].outcome).toBe("served");

    // The same type and block number give the same seed, so a rerun shows the same choice order.
    const again = tmpDir();
    await runGentest(db, args(again, { typeIds, perType: 3 }), fakeAsk().ask);
    const rerun = JSON.parse(readFileSync(join(again, "run.json"), "utf8"));
    expect(rerun.blocks.map((b: { seed: number }) => b.seed)).toEqual(run.blocks.map((b: { seed: number }) => b.seed));
    expect(new Set(run.blocks.map((b: { seed: number }) => b.seed)).size).toBe(3);
  });

  it("the plant run deletes the correct choice and counts a 'none' as caught", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    const out = tmpDir();
    const fake = fakeAsk();
    const report = await runGentest(db, args(out, { typeIds, perType: 2, plant: true }), fake.ask);
    expect(report.served).toBe(2);
    expect(report.plant).toEqual({ parts: 2, caught: 2 });
    // generate, verify, then one plant verify per served block (only part a is a choice part).
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "verify", "generate", "verify", "verify", "verify"]);
    const planted = fake.requests.slice(4).map(textOf);
    for (const text of planted) {
      expect(text).not.toMatch(/^[A-Z]\. \$3\$$/m);
      expect(text.match(/^[A-Z]\. \$(?!3\$)[0-9]+\$$/gm)).toHaveLength(3);
    }
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.plant).toHaveLength(2);
    expect(run.plant[0]).toMatchObject({ typeId: typeIds[0], number: 1, label: "a", removed: "$3$", status: "none", caught: true });
  });

  it("a planted part the verifier still answers is not caught, and one that stops early is noted", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    const out = tmpDir();
    const respond = responder();
    let verifies = 0;
    const ask: Ask = async (request) => {
      if (request.step === "verify" && ++verifies > 1) {
        if (verifies === 2) return { parts: [solvedPart({ choice: "A", choice_text: "$1$" }), solvedPart({ label: "b", value: 2 })], figure_conflict: "" };
        throw new StoppedEarly("max_tokens");
      }
      return respond(request.step, textOf(request));
    };
    // generate, verify (served), then the plant verify still answers a choice: not caught.
    const report = await runGentest(db, args(out, { typeIds, perType: 1, plant: true }), ask);
    expect(report.plant).toEqual({ parts: 1, caught: 0 });
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.plant[0]).toMatchObject({ status: "answered", caught: false });

    const stops = seedCourse([{ name: "plain", refs: 1 }]);
    const out2 = tmpDir();
    let calls = 0;
    const respond2 = responder();
    const ask2: Ask = async (request) => {
      calls++;
      if (calls === 3) throw new StoppedEarly("max_tokens"); // the plant verify
      return respond2(request.step, textOf(request));
    };
    const stopped = await runGentest(stops.db, args(out2, { typeIds: stops.typeIds, perType: 1, plant: true }), ask2);
    expect(stopped.plant).toEqual({ parts: 1, caught: 0 });
    const run2 = JSON.parse(readFileSync(join(out2, "run.json"), "utf8"));
    expect(run2.plant[0]).toMatchObject({ status: null, caught: false });
    expect(run2.plant[0].note).toContain("stopped early");
  });

  it("reaching the ceiling stops the run and still writes run.json with stopped set", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    // Each request costs $0.05; a request may start while spent + 0.08 <= 1.2 - 1, so the 4th request is refused.
    setSetting(db, "spend_ceiling", "1.2");
    const respond = responder();
    const steps: string[] = [];
    const send: Send = async (body) => {
      const text = body.messages[0]!.content.flatMap((c) => (c.type === "text" ? [c.text as string] : [])).join("\n");
      const step = text.startsWith("Write one new exam question block") ? "generate" : "verify";
      steps.push(step);
      return { text: JSON.stringify(respond(step, text)), stopReason: "end_turn", tokensIn: Math.round(0.05 / 4e-6), tokensOut: 0 };
    };
    const out = tmpDir();
    const lines: string[] = [];
    const report = await runGentest(db, args(out, { typeIds, perType: 3, plant: true }), makeAsk(db, send), (l) => lines.push(l));
    expect(steps).toEqual(["generate", "verify", "generate"]);
    expect(report.stopped).toBe("over ceiling");
    expect(report.served).toBe(1);
    // Block 2 was cut off inside its first attempt: listed as stopped, with no finished attempt.
    expect(report.blocks).toBe(2);
    expect(report.attempts).toBe(1);
    expect(report.plant).toBeNull();
    expect(report.dollars).toBeCloseTo(0.15);
    expect(report.dollarsPerServedBlock).toBeCloseTo(0.15);
    expect(lines.some((l) => l.includes("stopping"))).toBe(true);
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.report.stopped).toBe("over ceiling");
    expect(run.blocks.map((b: { served: boolean; stopped: boolean; attempts: unknown[] }) => [b.served, b.stopped, b.attempts.length])).toEqual([[true, false, 1], [false, true, 0]]);
    expect(run.notes.join(" ")).toContain("plant run was skipped");
    expect(readFileSync(join(out, "blocks.md"), "utf8")).toContain("## Block 1");
  });

  it("a discarded attempt finished before the ceiling is counted and kept in run.json", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    // Each request costs $0.07: generate and verify run, the next generate is refused.
    setSetting(db, "spend_ceiling", "1.2");
    let made = 0;
    const send: Send = async (body) => {
      const text = body.messages[0]!.content.flatMap((c) => (c.type === "text" ? [c.text as string] : [])).join("\n");
      const reply = text.startsWith("Write one new exam question block")
        ? blockReply(`Setup number ${++made}.`)
        : { parts: [solvedPart({ choice: "A", choice_text: "$1$", status: "none" }), solvedPart({ label: "b", value: 2 })], figure_conflict: "" };
      return { text: JSON.stringify(reply), stopReason: "end_turn", tokensIn: Math.round(0.07 / 4e-6), tokensOut: 0 };
    };
    const out = tmpDir();
    const report = await runGentest(db, args(out, { typeIds, perType: 2 }), makeAsk(db, send));
    expect(report.stopped).toBe("over ceiling");
    expect(report).toMatchObject({ blocks: 1, served: 0, attempts: 1, discards: { disagreed: 1 } });
    expectTotalsAddUp(report);
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.blocks).toHaveLength(1);
    expect(run.blocks[0]).toMatchObject({ served: false, stopped: true });
    expect(run.blocks[0].attempts.map((a: { outcome: string }) => a.outcome)).toEqual(["disagreed"]);
  });

  it("totals add up across three concurrent types with served blocks and discards", async () => {
    const { db, typeIds } = seedCourse([{ name: "good", refs: 1 }, { name: "wrong", refs: 1 }, { name: "garbled", refs: 1 }]);
    const respond = responder();
    const firstTry = new Set<string>();
    const ask: Ask = async (request) => {
      await new Promise((r) => setTimeout(r, 2));
      const text = textOf(request);
      if (request.step === "generate") {
        const type = /Question type: (\w+)/.exec(text)![1]!;
        const reply = respond("generate", text) as ReturnType<typeof blockReply>;
        const avoid = text.slice(text.indexOf("Questions already asked"));
        // "garbled" sends an unparsable reply on the first try of each block.
        if (type === "garbled" && !firstTry.has(avoid)) {
          firstTry.add(avoid);
          return { setup: "x", parts: [] };
        }
        return { ...reply, setup: `${reply.setup} [${type}]` };
      }
      // "wrong" blocks are always answered with a value the key does not have.
      const answered = respond("verify", text) as { parts: Array<Record<string, unknown>> };
      if (text.includes("[wrong]")) answered.parts[1]!.value = 99;
      return answered;
    };
    const report = await runGentest(db, args(tmpDir(), { typeIds, perType: 2 }), ask);
    expect(report.types.map((t) => [t.name, t.produced, t.served])).toEqual([["good", 2, 2], ["wrong", 2, 0], ["garbled", 2, 2]]);
    expect(report).toMatchObject({ blocks: 6, served: 4, attempts: 12, discards: { unparsable: 2, failedChecks: 0, repeat: 0, disagreed: 6, stoppedEarly: 0 } });
    expectTotalsAddUp(report);
  });

  it("gentest counts repeats and still satisfies attempts === served + sum of discards", async () => {
    const { db, typeIds } = seedCourse([{ name: "good", refs: 1 }]);
    const respond = responder();
    // Generates, in order: integral A, integral A again (a repeat), integral B. The number leads so the choices follow it.
    const integrals = [
      "1. $\\iint_R xy^2 \\, dA$ with $0 \\le x \\le 3$",
      "1. $\\iint_R xy^2 \\, dA$ with $0 \\le x \\le 3$",
      "2. $\\int_0^3 e^{2t} \\, dt$ with $k = 7$",
    ];
    let made = 0;
    const requests: AskRequest[] = [];
    const ask: Ask = async (request) => {
      requests.push(request);
      const text = textOf(request);
      return request.step === "generate" ? blockReply(`Compute ${integrals[made++]}.`) : respond(request.step, text);
    };
    const report = await runGentest(db, args(tmpDir(), { typeIds, perType: 2 }), ask);
    expect(report).toMatchObject({ blocks: 2, served: 2, attempts: 3, discards: { repeat: 1, disagreed: 0 } });
    expectTotalsAddUp(report);
    // The repeat never reached the verifier: 3 generates and 2 verifies.
    expect(requests.map((r) => r.step)).toEqual(["generate", "verify", "generate", "generate", "verify"]);
  });

  it("an error other than the ceiling stops the run, writes run.json and blocks.md with stopped error, then rethrows", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    const out = tmpDir();
    const fake = fakeAsk();
    const ask: Ask = async (request) => {
      if (fake.requests.length === 2) {
        fake.requests.push(request);
        throw new Error("boom");
      }
      return fake.ask(request);
    };
    await expect(runGentest(db, args(out, { typeIds, perType: 3, plant: true }), ask)).rejects.toThrow("boom");
    expect(fake.requests.map((r) => r.step)).toEqual(["generate", "verify", "generate"]);
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.report).toMatchObject({ stopped: "error", blocks: 2, served: 1, attempts: 1, plant: null });
    expectTotalsAddUp(run.report);
    expect(run.notes.join(" ")).toContain("boom");
    expect(run.blocks.map((b: { served: boolean; stopped: boolean; attempts: unknown[] }) => [b.served, b.stopped, b.attempts.length])).toEqual([[true, false, 1], [false, true, 0]]);
    expect(readFileSync(join(out, "blocks.md"), "utf8")).toContain("## Block 1");
  });

  it("after an error, requests in flight finish but no new request starts", async () => {
    const { db, typeIds } = seedCourse([{ name: "bad", refs: 1 }, { name: "good", refs: 1 }]);
    const out = tmpDir();
    const respond = responder();
    const steps: string[] = [];
    let goodFinished = false;
    const ask: Ask = async (request) => {
      const text = textOf(request);
      steps.push(request.step);
      if (request.step === "generate" && text.includes("Question type: bad")) throw new Error("boom");
      await new Promise((r) => setTimeout(r, 20));
      goodFinished = true;
      return respond(request.step, text);
    };
    await expect(runGentest(db, args(out, { typeIds, perType: 2 }), ask)).rejects.toThrow("boom");
    expect(goodFinished).toBe(true);
    expect(steps).toEqual(["generate", "generate"]);
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.report.stopped).toBe("error");
    expect(run.blocks.map((b: { typeName: string; stopped: boolean }) => [b.typeName, b.stopped])).toEqual([["bad", true], ["good", true]]);
  });

  it("an error in the plant run still writes run.json with stopped error, then rethrows", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    const out = tmpDir();
    const fake = fakeAsk();
    const ask: Ask = async (request) => {
      if (fake.requests.length === 2) throw new Error("plant boom");
      return fake.ask(request);
    };
    await expect(runGentest(db, args(out, { typeIds, perType: 1, plant: true }), ask)).rejects.toThrow("plant boom");
    const run = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
    expect(run.report).toMatchObject({ stopped: "error", served: 1 });
    expect(run.notes.join(" ")).toContain("plant boom");
    expect(readFileSync(join(out, "blocks.md"), "utf8")).toContain("## Block 1");
  });

  it("a reply that is not JSON discards the attempt and the run goes on", async () => {
    const { db, typeIds } = seedCourse([{ name: "plain", refs: 1 }]);
    const fake = fakeAsk();
    let thrown = false;
    const ask: Ask = async (request) => {
      if (request.step === "verify" && !thrown) {
        thrown = true;
        throw new ReplyNotJson("model reply to the verify step was not JSON");
      }
      return fake.ask(request);
    };
    const report = await runGentest(db, args(tmpDir(), { typeIds, perType: 2 }), ask);
    expect(report).toMatchObject({ stopped: null, blocks: 2, served: 2, attempts: 3, discards: { disagreed: 1 } });
    expectTotalsAddUp(report);
  });

  it("the default folder name keeps only safe characters", () => {
    expect(folderNameOf("Math 241")).toBe("Math-241");
    expect(folderNameOf("a/b\\c:d")).toBe("a-b-c-d");
    expect(folderNameOf("x.y_z-1")).toBe("x.y_z-1");
    expect(folderNameOf(".")).toBe("course");
    expect(folderNameOf("..")).toBe("course");
  });

  it("blocks.md shows the question before the key and never inside the question", async () => {
    const { db, typeIds } = seedCourse([{ name: "pictured", refs: 1, figures: [{ imagePath: "/f/a.png" }] }]);
    const out = tmpDir();
    await runGentest(db, args(out, { typeIds, perType: 2 }), fakeAsk().ask);
    const md = readFileSync(join(out, "blocks.md"), "utf8");
    const blocks = md.split(/^## Block /m).slice(1);
    expect(blocks).toHaveLength(2);
    for (const [i, block] of blocks.entries()) {
      expect(block.startsWith(`${i + 1}\n`)).toBe(true);
      const [question, key] = block.split(/^### Key$/m);
      expect(key).toBeDefined();
      expect(question).toContain("pictured");
      expect(question).toContain("/f/a.png");
      expect(question).toContain(`Setup number ${i + 1}.`);
      expect(question).toContain("Pick one.");
      expect(question).toMatch(new RegExp(`A\\. \\$${i + 1}1\\$\\s+B\\. \\$${i + 1}2\\$\\s+C\\. \\$3\\$\\s+D\\. \\$${i + 1}4\\$`));
      expect(question).toContain("Find $y$.");
      for (const secret of ["STEP-SECRET", "DECIDE-SECRET", "MISTAKE-", "VALUE-STEP"]) expect(question).not.toContain(secret);
      for (const shown of ["C. $3$", "STEP-SECRET", "DECIDE-SECRET", "MISTAKE-1", "VALUE-STEP", "2"]) expect(key).toContain(shown);
    }
    expect(md).not.toContain("PAPER-");
  });

  it("runs at most 3 types at a time and reports seconds and dollars per served block", async () => {
    const { db, typeIds } = seedCourse([1, 2, 3, 4, 5].map((n) => ({ name: `t${n}`, refs: 1 })));
    let inFlight = 0;
    let most = 0;
    const fake = fakeAsk();
    const ask: Ask = async (request) => {
      inFlight++;
      most = Math.max(most, inFlight);
      try {
        await new Promise((r) => setTimeout(r, 5));
        return await fake.ask(request);
      } finally {
        inFlight--;
      }
    };
    const report = await runGentest(db, args(tmpDir(), { typeIds, perType: 2 }), ask);
    expect(most).toBe(3);
    expect(report.served).toBe(10);
    expect(report.secondsPerServedBlock.median).toBeGreaterThan(0);
    expect(report.secondsPerServedBlock.max).toBeGreaterThanOrEqual(report.secondsPerServedBlock.median);
    expect(report.dollarsPerServedBlock).toBe(0);
  });

  it("a type id outside the course is an error before any request", async () => {
    const { db } = seedCourse([{ name: "t", refs: 1 }]);
    await expect(runGentest(db, args(tmpDir(), { typeIds: [999] }), noRequest)).rejects.toThrow(/999/);
    await expect(runGentest(db, args(tmpDir(), { courseName: "Nope" }), noRequest)).rejects.toThrow(/no course named "Nope"/);
  });
});
