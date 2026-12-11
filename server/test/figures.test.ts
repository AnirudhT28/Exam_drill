import { describe, expect, it } from "vitest";
import { chooseMaterial } from "../src/drill/figures.js";
import type { GenerationSource, StoredFigure, StoredQuestion } from "../src/types.js";

const figure = (id: number) => ({ id, imagePath: `/f${id}.png`, slots: [] }) as unknown as StoredFigure;
const question = (id: number, figures: StoredFigure[], kind: "choice" | "value" = "value") =>
  ({ id, figures, parts: [{ kind, figures: [] }] }) as unknown as StoredQuestion;

function source(refs: StoredQuestion[]): GenerationSource {
  const figures = refs.flatMap((q) => q.figures);
  return {
    typeId: 1, typeName: "t", topicName: "T", toolkit: [], usualMistakes: [], kinds: ["value", "choice"], references: refs, figures,
    needsFigure: figures.length > 0, plain: refs.filter((q) => q.figures.length === 0),
  };
}
const uses = (entries: Array<[number, number]> = []) => new Map(entries);
const none = new Set<number>();

describe("chooseMaterial", () => {
  it("a type with no references has nothing to write from", () => {
    expect(chooseMaterial(source([]), uses(), none)).toBeNull();
  });

  it("a type without figures is written without one, from every reference", () => {
    const s = source([question(1, []), question(2, [])]);
    expect(chooseMaterial(s, uses(), none)).toEqual({ figure: null, source: s });
  });

  it("a type with only figure references takes the least used figure, ties in reference order, and reuses figures", () => {
    const s = source([question(1, [figure(10)]), question(2, [figure(11)])]);
    expect(chooseMaterial(s, uses(), none)?.figure?.id).toBe(10);
    expect(chooseMaterial(s, uses([[10, 1]]), none)?.figure?.id).toBe(11);
    expect(chooseMaterial(s, uses([[10, 1], [11, 1]]), none)?.figure?.id).toBe(10);
    expect(chooseMaterial(s, uses([[10, 2], [11, 1]]), none)?.source).toBe(s);
  });

  it("a used-up or taken figure is not chosen, and a figure-only type with none left cannot be written", () => {
    const s = source([question(1, [figure(10)]), question(2, [figure(11)])]);
    expect(chooseMaterial(s, uses(), new Set([10]))?.figure?.id).toBe(11);
    expect(chooseMaterial(s, uses(), new Set([10]), new Set([11]))).toBeNull();
    expect(chooseMaterial(s, uses(), new Set([10, 11]))).toBeNull();
  });

  it("a type that also has figure-less references uses each figure once, then is written without a figure from those references", () => {
    const plain = question(3, [], "choice");
    const s = source([question(1, [figure(10)]), question(2, [figure(11)]), plain]);
    expect(chooseMaterial(s, uses(), none)).toEqual({ figure: s.figures[0], source: s });
    expect(chooseMaterial(s, uses([[10, 1]]), none)?.figure?.id).toBe(11);
    const after = chooseMaterial(s, uses([[10, 1], [11, 1]]), none)!;
    expect(after.figure).toBeNull();
    expect(after.source).toMatchObject({ references: [plain], kinds: ["choice"], figures: [], needsFigure: false });
  });

  it("a type whose figures are all unusable is still written from its figure-less references", () => {
    const s = { ...source([question(1, []), question(2, [])]), needsFigure: true };
    expect(chooseMaterial(s, uses(), none)?.figure).toBeNull();
    expect(chooseMaterial({ ...s, plain: [] }, uses(), none)).toBeNull();
  });
});
