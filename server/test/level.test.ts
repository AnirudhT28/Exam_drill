import { describe, expect, it } from "vitest";
import { applyEvidence, evidenceOf } from "../src/drill/level.js";
import type { Evidence, StreakEntry } from "../src/types.js";

const e = (evidence: Evidence, typeId = 1, difficulty: StreakEntry["difficulty"] = "exam"): StreakEntry => ({ evidence, typeId, difficulty });
const run = (level: number, entries: StreakEntry[], singleType = false) =>
  entries.reduce((s, n) => applyEvidence(s, n, { singleType }), { level, streak: [] as StreakEntry[] });

describe("evidenceOf", () => {
  it.each([
    [[true, true, true], "correct"], [[true, false, false], "miss"], [[true, true, false], "neutral"],
    [[true, false], "neutral"], [[false], "miss"], [[false, false], "miss"],
  ] as const)("%j", (parts, want) => {
    expect(evidenceOf([...parts])).toBe(want);
  });
});

describe("applyEvidence", () => {
  it("goes up on two correct blocks on different types and clears the streak", () => {
    expect(run(2, [e("correct", 1), e("correct", 2)])).toEqual({ level: 3, streak: [] });
  });
  it("does not go up on the same type twice", () => {
    expect(run(2, [e("correct", 1), e("correct", 1)]).level).toBe(2);
  });
  it("does not count correct blocks at another difficulty", () => {
    expect(run(2, [e("correct", 1, "easy"), e("correct", 2)]).level).toBe(2);
  });
  it("is not reset by a neutral between two correct blocks", () => {
    expect(run(2, [e("correct", 1), e("neutral", 3), e("correct", 2)]).level).toBe(3);
  });
  it("a miss between them resets", () => {
    expect(run(2, [e("correct", 1), e("miss", 2), e("correct", 2)]).level).toBe(2);
  });
  it("goes down on two misses in a row and clears the streak", () => {
    expect(run(2, [e("miss"), e("miss")])).toEqual({ level: 1, streak: [] });
  });
  it("a neutral between misses does not break the run", () => {
    expect(run(2, [e("miss"), e("neutral"), e("miss")]).level).toBe(1);
  });
  it("a correct ends a run of misses", () => {
    expect(run(2, [e("miss"), e("correct", 1), e("miss")]).level).toBe(2);
  });
  it("keeps neutral entries and only the last 6", () => {
    const s = run(2, [e("neutral"), e("neutral"), e("neutral"), e("neutral"), e("neutral"), e("neutral"), e("neutral", 9)]);
    expect(s.streak).toHaveLength(6);
    expect(s.streak[5]?.typeId).toBe(9);
  });
  it("a miss, six neutrals, then a miss does not go down: the first miss has left the streak", () => {
    const s = run(2, [e("miss"), ...Array.from({ length: 6 }, () => e("neutral")), e("miss")]);
    expect(s.level).toBe(2);
    expect(s.streak).toHaveLength(6);
  });
  it("in a topic with one question type, two correct blocks of that type are enough", () => {
    expect(run(2, [e("correct", 1), e("correct", 1)], true)).toEqual({ level: 3, streak: [] });
  });
  it("in a topic with one question type, the difficulty and miss rules still hold", () => {
    expect(run(2, [e("correct", 1, "easy"), e("correct", 1)], true).level).toBe(2);
    expect(run(2, [e("correct", 1), e("miss", 1), e("correct", 1)], true).level).toBe(2);
    expect(run(2, [e("correct", 1)], true).level).toBe(2);
  });
  it("stays within 0 to 5", () => {
    expect(run(5, [e("correct", 1, "stretch"), e("correct", 2, "stretch")]).level).toBe(5);
    expect(run(0, [e("miss", 1, "easy"), e("miss", 1, "easy")]).level).toBe(0);
  });

  describe("hints", () => {
    const h = (typeId: number, difficulty: StreakEntry["difficulty"] = "exam"): StreakEntry => ({ ...e("correct", typeId, difficulty), hint: true });

    it("goes up on two correct blocks when one of them was answered with a hint, in either order", () => {
      expect(run(2, [h(1), e("correct", 2)])).toEqual({ level: 3, streak: [] });
      expect(run(2, [e("correct", 1), h(2)])).toEqual({ level: 3, streak: [] });
    });
    it("does not go up on two correct blocks that both used a hint, until one without a hint follows", () => {
      expect(run(2, [h(1), h(2)]).level).toBe(2);
      expect(run(2, [h(1), h(2), e("correct", 1)])).toEqual({ level: 3, streak: [] });
      expect(run(2, [h(1), h(1)], true).level).toBe(2);
      expect(run(2, [h(1), e("correct", 1)], true).level).toBe(3);
    });
    it("the block without a hint must pair with a block of another type", () => {
      expect(run(2, [h(1), h(1), e("correct", 1)]).level).toBe(2);
    });
    it("moving to level 4 needs both without a hint", () => {
      expect(run(3, [h(1), e("correct", 2)]).level).toBe(3);
      expect(run(3, [e("correct", 1), h(2)]).level).toBe(3);
      expect(run(3, [e("correct", 1), h(2), e("correct", 2)]).level).toBe(4);
      expect(run(3, [e("correct", 1), h(2), e("correct", 1)]).level).toBe(3);
      expect(run(3, [h(1), e("correct", 1), e("correct", 1)], true).level).toBe(4);
    });
    it("moving to level 5 needs only one without a hint", () => {
      expect(run(4, [h(1, "stretch"), e("correct", 2, "stretch")]).level).toBe(5);
    });
    it("a correct block with a hint still ends a run of misses", () => {
      expect(run(2, [e("miss"), h(1), e("miss")]).level).toBe(2);
    });
    it("an entry stored before hints counts as without a hint", () => {
      const stored = JSON.parse('[{"evidence":"correct","typeId":1,"difficulty":"exam"}]') as StreakEntry[];
      expect(applyEvidence({ level: 3, streak: stored }, e("correct", 2), { singleType: false }).level).toBe(4);
    });
  });
});
