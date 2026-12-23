import { describe, expect, it } from "vitest";
import { chooseTopic, chooseType, difficultyFor } from "../src/drill/schedule.js";

const t = (topicId: number, share: number, level: number, usable = true) => ({ topicId, share, level, usable });

describe("difficultyFor", () => {
  it.each([[0, "easy"], [1, "easy"], [2, "exam"], [3, "exam"], [4, "stretch"], [5, "stretch"]])("level %i", (level, want) => {
    expect(difficultyFor(level)).toBe(want);
    expect(difficultyFor(level, "variation")).toBe(want);
    expect(difficultyFor(level, "recheck")).toBe("exam");
  });
});

describe("chooseTopic", () => {
  it("never picks the last topic when another is usable", () => {
    expect(chooseTopic([t(1, 10, 0), t(2, 1, 4)], 1)).toBe(2);
  });
  it("picks the last topic when it is the only usable one", () => {
    expect(chooseTopic([t(1, 1, 2), t(2, 5, 0, false)], 1)).toBe(1);
  });
  it("follows share times (4 - level), capping level at 4", () => {
    expect(chooseTopic([t(1, 4, 3), t(2, 2, 1), t(3, 9, 5)], null)).toBe(2);
  });
  it("breaks ties by lower topic id", () => {
    expect(chooseTopic([t(5, 2, 2), t(3, 2, 2), t(4, 2, 2)], null)).toBe(3);
  });
  it("with every score zero returns the lowest usable id other than the last", () => {
    expect(chooseTopic([t(1, 1, 4), t(2, 1, 5), t(3, 0, 0)], 1)).toBe(2);
    expect(chooseTopic([t(1, 1, 4), t(2, 1, 5)], null)).toBe(1);
  });
  it("is null when nothing is usable", () => {
    expect(chooseTopic([t(1, 1, 0, false)], null)).toBeNull();
    expect(chooseTopic([], null)).toBeNull();
  });
});

describe("chooseType", () => {
  it("prefers the least served, then more references, then lower id", () => {
    expect(chooseType([{ typeId: 1, references: 9, servedCount: 2 }, { typeId: 2, references: 1, servedCount: 1 }])).toBe(2);
    expect(chooseType([{ typeId: 1, references: 1, servedCount: 1 }, { typeId: 2, references: 3, servedCount: 1 }])).toBe(2);
    expect(chooseType([{ typeId: 4, references: 3, servedCount: 1 }, { typeId: 2, references: 3, servedCount: 1 }])).toBe(2);
  });
});
