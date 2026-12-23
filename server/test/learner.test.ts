import { describe, expect, it } from "vitest";
import { blocksToMastery, foldAngle, foldAngles, type PartEvidence } from "../src/drill/learner.js";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const at = (hours: number, ms = 0) => new Date(START + hours * HOUR + ms);
const LATER = at(10_000);

/** One attempt: hours since the start, then "right", "wrong" or "helped" (right, with help), then its block. */
type Said = [hours: number, what: "right" | "wrong" | "helped", block: number, position?: number];
const history = (...said: Said[]): PartEvidence[] => said.map(([hours, what, questionId, position = 0]) => ({
  questionId, position, label: String(position), angleId: 1, at: at(hours), purpose: "first", right: what !== "wrong", helped: what === "helped",
}));
const fold = (...said: Said[]) => foldAngle(history(...said), LATER);

const MASTERED: Said[] = [[0, "right", 1], [1, "right", 2], [48, "right", 3]];

describe("mastery", () => {
  it("an angle with no attempts is unseen", () => {
    expect(fold()).toEqual({ state: "unseen", probablyKnown: false, attempts: 0, successes: 0, recheckAt: null, recheckDue: false });
  });

  it("takes three unaided right attempts, the last exactly 48 hours after the first; one millisecond less is not enough", () => {
    expect(fold(...MASTERED)).toEqual({ state: "mastered", probablyKnown: false, attempts: 3, successes: 3, recheckAt: null, recheckDue: false });
    const early = history(...MASTERED);
    early[2]!.at = at(48, -1);
    expect(foldAngle(early, LATER).state).toBe("learning");
  });

  it("two right attempts are not enough however far apart", () => {
    expect(fold([0, "right", 1], [500, "right", 2]).state).toBe("learning");
  });

  it("needs two different blocks", () => {
    expect(fold([0, "right", 1], [1, "right", 1, 1], [48, "right", 1, 2]).state).toBe("learning");
    expect(fold([0, "right", 1, 0], [0, "right", 1, 1], [48, "right", 2]).state).toBe("mastered");
  });

  it("three right within two days wait for one more after them", () => {
    const quick: Said[] = [[0, "right", 1], [1, "right", 2], [2, "right", 3]];
    expect(fold(...quick)).toMatchObject({ state: "learning", successes: 3, recheckAt: at(48) });
    expect(fold(...quick, [50, "right", 4]).state).toBe("mastered");
  });

  it("help on every attempt never gives it, and a helped attempt is not the one that completes it", () => {
    expect(fold([0, "helped", 1], [50, "helped", 2], [100, "helped", 3], [150, "helped", 4])).toMatchObject({ state: "learning", attempts: 4, successes: 0 });
    expect(fold([0, "right", 1], [1, "right", 2], [48, "helped", 3])).toMatchObject({ state: "learning", successes: 2 });
    // Nor does the two days start at a helped attempt.
    expect(fold([0, "helped", 1], [24, "right", 2], [47, "right", 3], [71, "right", 4]).state).toBe("learning");
    expect(fold(...MASTERED, [60, "helped", 4]).state).toBe("mastered");
  });
});

describe("a miss", () => {
  it("resets what counts towards mastery", () => {
    expect(fold([0, "right", 1], [1, "right", 2], [47, "wrong", 3], [48, "right", 4])).toMatchObject({ state: "learning", successes: 1, recheckAt: null });
    expect(fold([0, "wrong", 1], [1, "right", 2], [2, "right", 3], [49, "right", 4]).state).toBe("mastered");
  });

  it("makes a mastered angle shaky, with help or without, until all three are earned again", () => {
    const missed: Said[] = [...MASTERED, [100, "wrong", 4]];
    expect(fold(...missed)).toMatchObject({ state: "shaky", successes: 0, probablyKnown: false });
    const again: Said[] = [...missed, [101, "right", 5], [102, "right", 6]];
    expect(fold(...again)).toMatchObject({ state: "shaky", probablyKnown: false, recheckAt: at(149) });
    expect(fold(...again, [148, "right", 7]).state).toBe("shaky");
    expect(fold(...again, [148, "right", 7], [149, "right", 8]).state).toBe("mastered");
    expect(fold(...missed, [101, "wrong", 5], [102, "helped", 6]).state).toBe("shaky");
    const helped = history(...missed);
    helped[3]!.helped = true;
    expect(foldAngle(helped, LATER).state).toBe("shaky");
  });
});

describe("probably known", () => {
  it("is two unaided right attempts on first contact, checked again 48 hours after the first", () => {
    const two = history([0, "right", 1], [5, "right", 2]);
    expect(foldAngle(two, at(48, -1))).toEqual({ state: "learning", probablyKnown: true, attempts: 2, successes: 2, recheckAt: at(48), recheckDue: false });
    expect(foldAngle(two, at(48))).toMatchObject({ probablyKnown: true, recheckDue: true });
    expect(fold([0, "right", 1], [5, "right", 2], [48, "right", 3])).toMatchObject({ state: "mastered", probablyKnown: false, recheckDue: false });
  });

  it("is not given after one, after a miss at any time, or when the first contact took help", () => {
    expect(fold([0, "right", 1]).probablyKnown).toBe(false);
    expect(fold([0, "wrong", 1], [1, "right", 2], [2, "right", 3]).probablyKnown).toBe(false);
    expect(fold([0, "right", 1], [1, "right", 2], [48, "wrong", 3], [49, "right", 4], [50, "right", 5]).probablyKnown).toBe(false);
    expect(fold([0, "helped", 1], [1, "right", 2], [2, "right", 3]).probablyKnown).toBe(false);
  });
});

describe("order", () => {
  it("is by time, then block, then the part's place in it, whatever order the attempts come in", () => {
    const said = history([0, "right", 1], [1, "wrong", 3, 0], [1, "right", 3, 1], [1, "right", 2], [2, "right", 4]);
    const want = { state: "learning", attempts: 5, successes: 2, recheckAt: at(49) };
    expect(foldAngle(said, LATER)).toMatchObject(want);
    expect(foldAngle([...said].reverse(), LATER)).toMatchObject(want);
    expect(said[1]!.questionId).toBe(3);
  });

  it("keeps each angle's attempts to itself", () => {
    const mixed = history(...MASTERED).map((e, i) => ({ ...e, angleId: i === 2 ? 2 : 1 }));
    const records = foldAngles(mixed, LATER);
    expect([...records.keys()].sort()).toEqual([1, 2]);
    expect(records.get(1)).toMatchObject({ state: "learning", attempts: 2 });
    expect(records.get(2)).toMatchObject({ state: "learning", attempts: 1 });
  });
});

describe("the fewest blocks left to mastery", () => {
  it("is what right answers alone take: that many blocks give mastery, and one fewer does not, after every short history", () => {
    const kinds = ["right", "wrong", "helped"] as const;
    for (let n = 0; n < 3 ** 6; n++) {
      const all = Array.from({ length: 6 }, (_, i): Said => [i * 24, kinds[Math.floor(n / 3 ** i) % 3]!, i]);
      for (let length = 0; length <= 6; length++) {
        const said = all.slice(0, length);
        const left = blocksToMastery(fold(...said));
        // Each of those blocks with three parts, and two days between them.
        const then = (blocks: number) => fold(...said, ...Array.from({ length: blocks * 3 }, (_, i): Said => [1000 + 48 * Math.floor(i / 3), "right", 100 + Math.floor(i / 3), i % 3])).state;
        expect(then(left)).toBe("mastered");
        if (left > 0) expect(then(left - 1)).not.toBe("mastered");
      }
    }
  });
});
