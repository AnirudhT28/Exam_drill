import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHECK_VERSION, checkFigure, figureContext } from "../src/ingest/check.js";
import { edgeMoves } from "../src/image/ink.js";
import { renderPage } from "../src/pdf/render.js";
import { StoppedEarly, type Ask } from "../src/llm/ask.js";
import type { Box, ExtractedQuestion } from "../src/types.js";
import { FakeAskSeq, makePdf, tmpDir } from "./fixtures.js";

const CONTEXT = "Find the area of the shaded rectangle.";
const SIDES = ["top", "bottom", "left", "right"] as const;
type Side = (typeof SIDES)[number];
const SLOT_BULLET = "When the figure is one of a set of pictured answer options";

function reply(verdict: string, reason = "because", moves: Partial<Record<Side, string>> = {}) {
  const edges: Record<string, string> = {};
  for (const side of SIDES) edges[side] = moves[side] ?? "keep";
  return { verdict, edges, reason };
}

// A 100x80 rectangle drawing with three short bars (standing in for lines of text) below it, on a 612x792 page.
const PAGE = "0 0 0 RG 1 w 72 512 100 80 re S 0 g 72 480 60 12 re f 72 456 60 12 re f 72 432 60 12 re f";

// Around the rectangle, with the bottom edge through the third bar.
const START: Box = [60 / 612, 190 / 792, 185 / 612, 354 / 792];

type Setup = { dir: string; pdfPath: string };
function setup(content = PAGE): Setup {
  const dir = tmpDir();
  const pdfPath = join(dir, "lines.pdf");
  writeFileSync(pdfPath, makePdf([content]));
  return { dir, pdfPath };
}

async function movesFor(s: Setup, box: Box) {
  const png = join(s.dir, "probe.png");
  await renderPage(s.pdfPath, 1, png);
  return edgeMoves(png, box);
}

async function run(s: Setup, replies: unknown[], over: { box?: Box; slots?: string[]; rounds?: number; ask?: Ask } = {}) {
  const fake = new FakeAskSeq(replies);
  const result = await checkFigure({
    pdfPath: s.pdfPath,
    page: 1,
    box: over.box ?? START,
    slots: over.slots ?? [],
    context: CONTEXT,
    workDir: join(s.dir, "work"),
    key: "q1",
    courseId: 3,
    ask: over.ask ?? fake.ask,
    ...(over.rounds === undefined ? {} : { rounds: over.rounds }),
  });
  return { result, fake };
}

/** `box` after tightening each of `sides` (top or bottom) one round after another. */
async function tightened(s: Setup, box: Box, ...sides: Array<"top" | "bottom">) {
  let b: Box = [...box];
  for (const side of sides) {
    const next: Box = [...b];
    next[side === "top" ? 1 : 3] = (await movesFor(s, b)).tighten[side]!;
    b = next;
  }
  return b;
}

const text = (fake: FakeAskSeq, n = 0) => {
  const item = fake.contents[n]![2]!;
  if (item.type !== "text") throw new Error("not text");
  return item.text;
};

describe("checkFigure", () => {
  it("ok in the first round returns the start box", async () => {
    const s = setup();
    const { result, fake } = await run(s, [reply("ok", "all there")]);
    expect(result).toEqual({ box: START, verdict: "ok", rounds: 1, reason: "all there" });
    expect(existsSync(join(s.dir, "work", "q1-r1-view.png"))).toBe(true);
    expect(existsSync(join(s.dir, "work", "q1-r1-crop.png"))).toBe(true);
    expect(existsSync(join(s.dir, "work", "lines-p1-200.png"))).toBe(true);
    expect(fake.requests).toHaveLength(1);
  });

  it("sends the close-up, then the crop, then the text, at low effort", async () => {
    const { fake } = await run(setup(), [reply("ok")]);
    expect(fake.contents[0]!.map((b) => b.type)).toEqual(["image", "image", "text"]);
    expect(text(fake)).toContain(CONTEXT);
    const r = fake.requests[0]!;
    expect(r).toMatchObject({ step: "check", courseId: 3, effort: "low", maxTokens: 2000 });
    expect(r.schema).toMatchObject({ required: ["verdict", "edges", "reason"] });
  });

  it("states the measured facts for each edge", async () => {
    const { fake } = await run(setup(), [reply("ok")]);
    expect(text(fake)).toContain("bottom edge: passes through ink (something is cut here). tighten: available. extend: available.");
    expect(text(fake)).toContain("top edge: clean. tighten: available. extend: not available.");
  });

  it("tighten then ok returns the tightened box", async () => {
    const s = setup();
    const { result } = await run(s, [reply("adjust", "x", { bottom: "tighten" }), reply("ok")]);
    expect(result.verdict).toBe("ok");
    expect(result.rounds).toBe(2);
    expect(result.box).toEqual(await tightened(s, START, "bottom"));
  });

  it("ignores a move that is not available", async () => {
    const s = setup();
    expect((await movesFor(s, START)).extend.top).toBeNull();
    const { result } = await run(s, [reply("adjust", "x", { top: "extend", bottom: "tighten" }), reply("ok")]);
    expect(result.box).toEqual(await tightened(s, START, "bottom"));
  });

  it("keep everywhere is unsettled with the model's reason", async () => {
    const { result, fake } = await run(setup(), [reply("adjust", "the legend is cut and cannot be reached")]);
    expect(result.verdict).toBe("unsettled");
    expect(result.box).toEqual(START);
    expect(result.rounds).toBe(1);
    expect(fake.requests).toHaveLength(1);
    expect(result.reason).toContain("the legend is cut and cannot be reached");
  });

  it("stops early when a box repeats", async () => {
    const s = setup();
    const m = await movesFor(s, START);
    const start: Box = [START[0], START[1], START[2], m.extend.bottom!]; // under the third bar
    const { result, fake } = await run(s, [reply("adjust", "x", { bottom: "tighten" }), reply("adjust", "x", { bottom: "extend" })], { box: start });
    expect(result.verdict).toBe("unsettled");
    expect(fake.requests).toHaveLength(2);
    expect(result.reason).toContain("no new crop to show");
    expect(result.box).toEqual(await tightened(s, start, "bottom"));
  });

  it("does not apply an adjust on the last round", async () => {
    const s = setup();
    const { result } = await run(s, Array(4).fill(reply("adjust", "r", { bottom: "tighten" })));
    expect(result.verdict).toBe("unsettled");
    expect(result.rounds).toBe(4);
    expect(result.reason).toBe("still adjusting after 4 rounds: r");
    expect(result.box).toEqual(await tightened(s, START, "bottom", "bottom", "bottom"));
  });

  it("is unsettled when the moves would empty the crop", async () => {
    const s = setup();
    const box = await tightened(s, START, "bottom", "bottom"); // the rectangle and the first bar
    const { result, fake } = await run(s, [reply("adjust", "x", { top: "tighten", bottom: "tighten" })], { box });
    expect(result.verdict).toBe("unsettled");
    expect(result.reason).toContain("the moves would empty the crop");
    expect(result.box).toEqual(box);
    expect(fake.requests).toHaveLength(1);
  });

  it("two_figures returns the current box", async () => {
    const { result } = await run(setup(), [reply("two_figures", "both graphs are needed")]);
    expect(result).toEqual({ box: START, verdict: "two_figures", rounds: 1, reason: "both graphs are needed" });
  });

  it("not_a_figure returns no box", async () => {
    const { result } = await run(setup(), [reply("not_a_figure", "a table of values")]);
    expect(result).toEqual({ box: null, verdict: "not_a_figure", rounds: 1, reason: "a table of values" });
  });

  it("stopped early is unsettled with the box last shown", async () => {
    const s = setup();
    const replies = [reply("adjust", "x", { bottom: "tighten" })];
    const ask: Ask = async () => {
      const next = replies.shift();
      if (next) return next;
      throw new StoppedEarly("max_tokens");
    };
    const { result } = await run(s, [], { ask });
    expect(result.verdict).toBe("unsettled");
    expect(result.rounds).toBe(2);
    expect(result.box).toEqual(await tightened(s, START, "bottom"));
    expect(result.reason).toContain("max_tokens");
  });

  it("does not catch other errors", async () => {
    const ask: Ask = async () => {
      throw new Error("spent");
    };
    await expect(run(setup(), [], { ask })).rejects.toThrow("spent");
  });

  it("refuses fewer than one round", async () => {
    await expect(run(setup(), [], { rounds: 0 })).rejects.toThrow(RangeError);
  });

  it("a solid page offers no moves and still ends", async () => {
    const s = setup("0 g 0 0 612 792 re f");
    const box: Box = [0.3, 0.3, 0.6, 0.6];
    const { result, fake } = await run(s, [reply("adjust", "x", { top: "tighten", bottom: "extend" })], { box });
    expect(text(fake)).toContain("left edge: passes through ink (something is cut here). tighten: not available. extend: not available.");
    expect(result.verdict).toBe("unsettled");
    expect(result.box).toEqual(box);
    expect(result.rounds).toBe(1);
  });

  it("keeps the instructions of the protocol", async () => {
    expect(CHECK_VERSION).toBe(1);
    const { fake } = await run(setup(), [reply("ok")]);
    const t = text(fake);
    for (const words of ["tighten", "extend", "keep", "reliable", "two_figures", "not_a_figure", "not available", "sliver"]) {
      expect(t).toContain(words);
    }
    expect(t).toContain(SLOT_BULLET);
  });

  it("replaces the answer-options bullet when the figure has slots", async () => {
    const { fake } = await run(setup(), [reply("ok")], { slots: ["A", "B"] });
    const t = text(fake);
    expect(t).not.toContain(SLOT_BULLET);
    expect(t).toContain(
      "- This figure is a set of pictured answer options labelled A, B. The whole set, every option with its label, is one figure. Do not answer two_figures for it.",
    );
  });
});

describe("figureContext", () => {
  const part = (label: string, prompt: string) => ({ label, prompt, kind: "value" as const, choices: [], points: null, figures: [] });
  const question = (setup: string, parts: ReturnType<typeof part>[]): ExtractedQuestion => ({ ref: "1", firstNumber: 1, setup, parts, figures: [] });

  it("is the setup then each part as label: prompt", () => {
    expect(figureContext(question("Setup.", [part("1", "One?"), part("2", "Two?")]))).toBe("Setup.\n1: One?\n2: Two?");
  });

  it("is cut to 1,500 characters", () => {
    expect(figureContext(question("x".repeat(2000), []))).toHaveLength(1500);
  });
});
