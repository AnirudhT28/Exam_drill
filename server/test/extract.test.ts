import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { extractPaper, EXTRACT_VERSION } from "../src/ingest/extract.js";
import { StoppedEarly, type Ask, type AskRequest } from "../src/llm/ask.js";
import { makePdf, tmpDir } from "./fixtures.js";

const TWO_BOXES = "0 0 0 RG 1 w 72 512 100 80 re S 300 300 100 80 re S";

function paper(pages: string[]): { pdfPath: string; workDir: string } {
  const dir = tmpDir();
  const pdfPath = join(dir, "exam.pdf");
  writeFileSync(pdfPath, makePdf(pages));
  return { pdfPath, workDir: join(dir, "work") };
}

type Fig = { page: number; region_ids: number[]; box: number[] | null; slots: string[] };
const FACTS: { format: string; time_limit_minutes: number | null; allowed_aids: string } = { format: "multiple choice", time_limit_minutes: 90, allowed_aids: "none" };

function reply(figures: Fig[], partFigures: Fig[] = [], facts = FACTS) {
  return {
    facts,
    questions: [
      {
        id: "1",
        first_number: 1,
        setup: "s",
        figures,
        parts: [{ label: "1", prompt: "p", kind: "choice", choices: ["a"], points: null, figures: partFigures }],
      },
    ],
  };
}

function fake(answer: unknown): { ask: Ask; requests: AskRequest[] } {
  const requests: AskRequest[] = [];
  return {
    requests,
    ask: async (request) => {
      requests.push(request);
      return answer;
    },
  };
}

async function run(pages: string[], answer: unknown) {
  const { pdfPath, workDir } = paper(pages);
  const { ask, requests } = fake(answer);
  const result = await extractPaper({ pdfPath, workDir, courseId: 3, ask });
  return { result, requests };
}

const fig = (over: Partial<Fig>): Fig => ({ page: 1, region_ids: [], box: null, slots: [], ...over });

describe("extractPaper", () => {
  it("joins every listed region into one box", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([fig({ region_ids: [0, 1] })]));
    const [a, b] = result.pages[0]!.regions;
    expect(result.pages[0]!.regions).toHaveLength(2);
    const f = result.questions[0]!.figures[0]!;
    expect(f.source).toBe("region");
    expect(f.box).toEqual([Math.min(a![0], b![0]), Math.min(a![1], b![1]), Math.max(a![2], b![2]), Math.max(a![3], b![3])]);
    expect(result.dropped).toBe(0);
    expect(result.ignoredRegions).toBe(0);
  });

  it("ignores region ids outside the page but keeps the valid ones", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([], [fig({ region_ids: [1, 7] })]));
    const f = result.questions[0]!.parts[0]!.figures[0]!;
    expect(f.box).toEqual(result.pages[0]!.regions[1]);
    expect(f.source).toBe("region");
    expect(result.ignoredRegions).toBe(1);
  });

  it("counts ignored region ids only on figures that were kept", async () => {
    const { result } = await run([TWO_BOXES, ""], reply(
      [fig({ region_ids: [0, 7, 7, 8] }), fig({ region_ids: [9], box: [0.1, 0.1, 0.5, 0.5] })],
      [fig({ region_ids: [5] })],
    ));
    expect(result.questions[0]!.figures).toHaveLength(2);
    expect(result.dropped).toBe(1);
    expect(result.ignoredRegions).toBe(3);
  });

  it("uses the model's box when no region is listed", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([fig({ box: [0.1, 0.2, 0.5, 0.6] })]));
    expect(result.questions[0]!.figures[0]).toEqual({ page: 1, box: [0.1, 0.2, 0.5, 0.6], source: "model", slots: [] });
  });

  it("drops a figure on a page that does not exist, and keeps the question", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([fig({ page: 9, box: [0.1, 0.1, 0.5, 0.5] })]));
    expect(result.dropped).toBe(1);
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]!.figures).toEqual([]);
  });

  it("drops a figure with an unknown region and no box", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([fig({ region_ids: [7] })]));
    expect(result.dropped).toBe(1);
    expect(result.questions[0]!.figures).toEqual([]);
  });

  it("drops an inverted or empty box", async () => {
    const { result } = await run(
      [TWO_BOXES, ""],
      reply([fig({ box: [0.5, 0.5, 0.2, 0.9] }), fig({ box: [0.1, 0.1, 0.1, 0.5] }), fig({ box: [0.1, 0.1, 0.5] })]),
    );
    expect(result.dropped).toBe(3);
    expect(result.questions[0]!.figures).toEqual([]);
  });

  it("clamps a box that spills outside the page", async () => {
    const { result } = await run([TWO_BOXES, ""], reply([fig({ box: [-0.2, 0.1, 1.3, 0.5] })]));
    expect(result.questions[0]!.figures[0]!.box).toEqual([0, 0.1, 1, 0.5]);
  });

  it("a paper with no drawn regions still sends one request with every page", async () => {
    const { result, requests } = await run(["", ""], reply([]));
    expect(requests).toHaveLength(1);
    expect(requests[0]!.step).toBe("extract");
    expect(requests[0]!.courseId).toBe(3);
    expect(requests[0]!.content.filter((c) => c.type === "image")).toHaveLength(2);
    expect(result.pages.map((p) => p.number)).toEqual([1, 2]);
    expect(result.pages[0]!.regions).toEqual([]);
  });

  it("sends the numbered-box copy but returns the plain render path", async () => {
    const { result, requests } = await run([TWO_BOXES, ""], reply([]));
    const images = requests[0]!.content.filter((c): c is { type: "image"; path: string } => c.type === "image");
    expect(result.pages[0]!.imagePath).toMatch(/exam-01\.png$/);
    expect(images[0]!.path).toMatch(/exam-01-boxes\.png$/);
  });

  it("returns the exam facts and keeps slots", async () => {
    const { result } = await run(
      [TWO_BOXES, ""],
      reply([fig({ region_ids: [0, 1], slots: ["A", "B"] })], [], { format: "f", time_limit_minutes: null, allowed_aids: "" }),
    );
    expect(result.facts).toEqual({ format: "f", timeLimitMinutes: null, allowedAids: "" });
    const q = result.questions[0]!;
    expect(q.figures[0]!.slots).toEqual(["A", "B"]);
    expect(q).toMatchObject({ ref: "1", firstNumber: 1, setup: "s" });
    expect(q.parts[0]).toMatchObject({ label: "1", kind: "choice", choices: ["a"], points: null });
    expect(EXTRACT_VERSION).toBe(1);
  });

  it("a reply that stopped early propagates StoppedEarly", async () => {
    const { pdfPath, workDir } = paper([""]);
    const ask: Ask = async () => {
      throw new StoppedEarly("max_tokens");
    };
    await expect(extractPaper({ pdfPath, workDir, courseId: 1, ask })).rejects.toBeInstanceOf(StoppedEarly);
  });
});
