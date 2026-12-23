import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draw } from "../src/sim/draw.js";
import { PROTOCOL, STRATEGIES, type Case } from "../src/sim/protocol.js";
import { markdownOf, marksOf, REPORT_JSON, REPORT_MD, serialize, simulate, summarise, type Report } from "../src/sim/report.js";
import { run, type RunResult } from "../src/sim/run.js";
import { angleByKey, COURSE, previousScheduler, slotAt } from "../src/sim/strategies.js";
import { answerOf, canDo, diagnose, freshStudent, practise, studentsOf, type Student, type Weakness } from "../src/sim/student.js";

const HOUR = 3_600_000;
const plain: Case = { name: "test", plants: ["method"], slipRate: 1, accuracy: 1, guess: 0 };
const weak = (key: string, more: Partial<Weakness> = {}): Weakness => ({ angle: angleByKey(key), cause: "method", needed: 1, missing: null, missingCause: null, ...more });
const student = (...weaknesses: Weakness[]): Student => ({ index: 0, seed: 7, weaknesses });

describe("draws", () => {
  it("depend on the seed and every key, and on nothing else", () => {
    expect(draw(1, "a", 2)).toBe(draw(1, "a", 2));
    expect(new Set([draw(1, "a", 2), draw(2, "a", 2), draw(1, "b", 2), draw(1, "a", 3)]).size).toBe(4);
  });
  it("are spread evenly over 0 to 1", () => {
    const tenths = Array.from({ length: 10 }, () => 0);
    for (let i = 0; i < 20_000; i++) tenths[Math.floor(draw(i, "even") * 10)]!++;
    for (const n of tenths) expect(Math.abs(n - 2000)).toBeLessThan(200);
  });
});

describe("students", () => {
  it.each(PROTOCOL.cases)("$name: the cohort is repeatable and planted as stated", (c) => {
    const cohort = studentsOf(c, PROTOCOL);
    expect(cohort).toEqual(studentsOf(c, PROTOCOL));
    expect(cohort).toHaveLength(200);
    for (const { weaknesses } of cohort) {
      expect(weaknesses).toHaveLength(c.plants.length);
      const covered = weaknesses.flatMap((w) => [w.angle, ...(w.missing === null ? [] : [w.missing])]);
      expect(new Set(covered).size).toBe(covered.length);
      for (const [i, w] of weaknesses.entries()) {
        if (c.plants[i] !== "mixed") expect(w.cause).toBe(c.plants[i]);
        expect(PROTOCOL.practiceNeeded).toContain(w.needed);
        if (w.cause === "prerequisite") expect(COURSE.find((a) => a.id === w.angle)!.requires).toContain(w.missing);
        else expect(w.missing).toBeNull();
      }
    }
  });

  it("a weakness is drawn from every angle and every amount of practice", () => {
    const all = studentsOf(plain, PROTOCOL).map((s) => s.weaknesses[0]!);
    expect(new Set(all.map((w) => w.angle)).size).toBe(12);
    expect(new Set(all.map((w) => w.needed)).size).toBe(3);
  });

  it("the first miss counts nothing; then the right purpose counts one and any other a half", () => {
    const at = angleByKey("fixed-part");
    const s = freshStudent(student(weak("fixed-part", { needed: 2 })));
    practise(s, at, "recognise", true, PROTOCOL);
    practise(s, at, "first", false, PROTOCOL);
    expect(s.credit).toEqual([0]);
    practise(s, at, "recognise", false, PROTOCOL);
    practise(s, at, "setup", false, PROTOCOL);
    practise(s, angleByKey("at-least-one"), "recognise", true, PROTOCOL);
    expect([s.credit, canDo(s, at)]).toEqual([[1.5], false]);
    practise(s, at, "variation", false, PROTOCOL);
    expect(canDo(s, at)).toBe(true);
  });

  it.each([["setup", "setup"], ["slip", "check"]] as const)("the purpose that answers %s is %s", (cause, purpose) => {
    const s = freshStudent(student(weak("fixed-part", { cause })));
    practise(s, angleByKey("fixed-part"), "first", false, PROTOCOL);
    practise(s, angleByKey("fixed-part"), purpose, false, PROTOCOL);
    expect(s.credit).toEqual([1]);
  });

  it("a missing skill blocks both angles, and stepping back to it clears both", () => {
    const [needs, missing] = [angleByKey("solve-time"), angleByKey("growth-periods")];
    const s = freshStudent(student(weak("solve-time", { cause: "prerequisite", missing, missingCause: "setup", needed: 2 })));
    expect([canDo(s, needs), canDo(s, missing)]).toEqual([false, false]);
    expect(diagnose(s, needs, 0, plain)).toEqual({ cause: "prerequisite", prerequisiteAngleId: missing, true: true });
    expect(diagnose(s, missing, 0, plain)).toEqual({ cause: "setup", prerequisiteAngleId: null, true: true });
    practise(s, needs, "first", false, PROTOCOL);
    practise(s, needs, "variation", false, PROTOCOL);
    expect(s.credit).toEqual([0.5]);
    practise(s, missing, "stepback", false, PROTOCOL);
    practise(s, missing, "first", false, PROTOCOL);
    expect([canDo(s, needs), canDo(s, missing)]).toEqual([true, true]);
  });

  it("answers what they can do right and what they cannot wrong, but for slips and guesses at the stated rates", () => {
    const at = angleByKey("fixed-part");
    const s = freshStudent(student(weak("fixed-part")));
    const rate = (of: typeof s, c: Case) => Array.from({ length: 5000 }, (_, n) => answerOf(of, at, n, c)).filter(Boolean).length / 5000;
    expect(answerOf(s, angleByKey("solve-time"), 0, plain)).toBe(true);
    expect(rate(s, plain)).toBe(0);
    expect(rate(s, { ...plain, guess: 0.2 })).toBeCloseTo(0.2, 1);
    expect(rate(freshStudent(student(weak("fixed-part", { cause: "slip" }))), { ...plain, slipRate: 0.5 })).toBeCloseTo(0.5, 1);
  });

  it("a wrong diagnosis is always a different cause, and names only a linked prerequisite", () => {
    const s = freshStudent(student(weak("fixed-part")));
    const at = (accuracy: number) => Array.from({ length: 3000 }, (_, n) => diagnose(s, angleByKey("fixed-part"), n, { ...plain, accuracy }));
    expect(at(1).every((d) => d.true && d.cause === "method")).toBe(true);
    expect(new Set(at(0).map((d) => d.cause))).toEqual(new Set(["setup", "slip", "misread", "prerequisite"]));
    expect(at(0).every((d) => d.prerequisiteAngleId === (d.cause === "prerequisite" ? angleByKey("rate-from-two-points") : null))).toBe(true);
    expect(at(0.7).filter((d) => d.true).length / 3000).toBeCloseTo(0.7, 1);
    const first = freshStudent(student(weak("without-replacement")));
    expect(Array.from({ length: 500 }, (_, n) => diagnose(first, angleByKey("without-replacement"), n, { ...plain, accuracy: 0 }).cause)).not.toContain("prerequisite");
  });
});

describe("clock and strategies", () => {
  it("a time past the last whole block of a session moves to the next session", () => {
    const { start } = PROTOCOL.clock;
    expect(slotAt(start, PROTOCOL)).toBe(start);
    expect(slotAt(start + 5.75 * HOUR, PROTOCOL)).toBe(start + 5.75 * HOUR);
    expect(slotAt(start + 6 * HOUR, PROTOCOL)).toBe(start + 48 * HOUR);
    expect(slotAt(start + 49 * HOUR, PROTOCOL)).toBe(start + 49 * HOUR);
  });

  it("the course has the fixture's shares and links", () => {
    expect(COURSE).toHaveLength(12);
    expect(COURSE.map((a) => Math.round(a.share * 14))).toEqual([3, 3, 2, 2, 3, 3, 2, 2, 2, 2, 2, 2]);
    expect(COURSE.reduce((n, a) => n + a.requires.length, 0)).toBe(9);
  });

  it("the fixed set takes three rounds with no weakness", () => {
    expect(run(student(), "fixed", { ...plain, plants: [] }, PROTOCOL)).toMatchObject({ blocks: 36, declarations: 12, falseDeclarations: 0, knownBlocks: 36, knownBeyond: 0 });
  });

  it("the fixed set by hand: missed in rounds 1 to 3, right in rounds 4 to 6, so done on block 61", () => {
    const r = run(student(weak("successive-changes")), "fixed", plain, PROTOCOL);
    expect(r).toMatchObject({ blocks: 61, declarations: 12, weakDeclarations: 1, falseDeclarations: 0, identified: [{ block: 1, onTopic: 1, sinceContact: 1 }], knownBlocks: 55, knownBeyond: 22 });
  });

  it("identification counts the topic's blocks from the start, also when the weak angle is met late", () => {
    const r = run(student(weak("best-within-limits")), "fixed", plain, PROTOCOL);
    expect(r.identified).toEqual([{ block: 8, onTopic: 4, sinceContact: 1 }]);
  });

  it("a run that never gets there stops at the limit and is not completed", () => {
    const r = run(student(weak("successive-changes", { needed: 1000 })), "fixed", plain, PROTOCOL);
    expect(r).toMatchObject({ blocks: null, served: 480 });
  });

  it("the previous scheduler retests a missed type after two blocks on other topics, then drops it", () => {
    const old = previousScheduler();
    const topicOf = (id: number) => COURSE.find((a) => a.id === id)!.topicId;
    const first = old.next();
    old.committed(first, false);
    expect(first).toMatchObject({ retest: false, purpose: "first", difficulty: "exam" });
    // Topics 1 and 2 have the same share and level, so they alternate, and the second block on another topic is the third after the miss.
    const between = [0, 1, 2].map(() => { const b = old.next(); old.committed(b, true); return b; });
    expect(between.map((b) => [topicOf(b.angleId), b.retest])).toEqual([[2, false], [1, false], [2, false]]);
    const back = old.next();
    expect(back).toMatchObject({ retest: true, purpose: "variation" });
    expect(COURSE.find((a) => a.id === back.angleId)!.typeId).toBe(COURSE.find((a) => a.id === first.angleId)!.typeId);
    old.committed(back, true);
    expect(old.next().retest).toBe(false);
  });

  it("the previous scheduler stops serving the third topic once every topic scores zero, which is why its runs do not complete", () => {
    const old = previousScheduler();
    const topics = Array.from({ length: 480 }, () => {
      const block = old.next();
      old.committed(block, true);
      return COURSE.find((a) => a.id === block.angleId)!.topicId;
    });
    expect([topics.filter((t) => t === 3).length, topics.lastIndexOf(3) + 1]).toEqual([4, 12]);
  });
});

const result = (blocks: number | null, more: Partial<RunResult> = {}): RunResult => ({
  blocks, served: blocks ?? 480, identified: [{ block: 3, onTopic: 2, sinceContact: 1 }], declarations: 12, weakDeclarations: 1, falseDeclarations: 0,
  knownBlocks: 33, knownBeyond: 0, purposes: {}, ...more,
});
type Four = [RunResult, RunResult, RunResult, RunResult];
const rows = (...of: Four[]) => of.map(([adaptive, fixed, random, previous]) => ({ student: student(weak("fixed-part")), results: { adaptive, fixed, random, previous } }));

describe("counting", () => {
  it("keeps runs not completed and weaknesses never identified in every denominator", () => {
    const s = summarise(plain, rows(
      [result(38), result(48), result(38), result(null)],
      [result(null, { identified: [null] }), result(null), result(60), result(null)],
      [result(50, { identified: [{ block: 20, onTopic: 7, sinceContact: 1 }] }), result(48), result(null), result(null)],
      [result(40), result(null), result(40), result(41)],
    ), PROTOCOL);
    expect(s.paired.fixed).toEqual({ fewer: 2, equal: 0, more: 1, neither: 1 });
    expect(s.paired.random).toEqual({ fewer: 1, equal: 2, more: 1, neither: 0 });
    expect(s.strategies.adaptive).toMatchObject({ students: 4, notCompleted: 1, medianBlocks: 40, p90Blocks: null, identifiedInTime: 2, neverIdentified: 1 });
    expect(s.strategies.previous).toMatchObject({ notCompleted: 3, medianBlocks: null });
  });

  it("two weaknesses count as identified only when both are, in time", () => {
    const both = [{ block: 3, onTopic: 2, sinceContact: 1 }, { block: 9, onTopic: 6, sinceContact: 1 }];
    const row = (identified: RunResult["identified"]): Four => [result(38, { identified }), result(48), result(48), result(48)];
    const s = summarise({ ...plain, plants: ["mixed", "mixed"] }, rows(row(both), row([both[0]!, null]), row([both[0]!, { ...both[1]!, onTopic: 7 }])), PROTOCOL);
    expect(s.strategies.adaptive).toMatchObject({ identifiedInTime: 1, neverIdentified: 1 });
  });

  it("a mark passes at its threshold and fails one student below it", () => {
    const mark = (c: Case, good: number, id: string, bad: RunResult) => {
      const all = Array.from({ length: 200 }, (_, i): Four => [i < good ? result(38) : bad, result(48), result(48), result(48)]);
      return marksOf([summarise(c, rows(...all), PROTOCOL)], PROTOCOL).find((m) => m.id === id)!.pass;
    };
    const late = result(38, { identified: [{ block: 30, onTopic: 7, sinceContact: 1 }] });
    expect([mark(plain, 180, "1", late), mark(plain, 179, "1", late)]).toEqual([true, false]);
    expect([mark(plain, 180, "2a", result(48)), mark(plain, 179, "2a", result(48))]).toEqual([true, false]);
    const none = { ...plain, plants: [] };
    expect([mark(none, 0, "2b", result(48)), mark(none, 199, "2b", result(49))]).toEqual([true, false]);
    const wrong = result(38, { falseDeclarations: 1 });
    expect([mark(plain, 200, "3a", wrong), mark(plain, 199, "3a", wrong)]).toEqual([true, false]);
    const guessing = { ...plain, guess: 0.2 };
    // 5% of 2,400 declarations is 120.
    expect([mark(guessing, 80, "3b", wrong), mark(guessing, 79, "3b", wrong)]).toEqual([true, false]);
    const unsure = { ...plain, accuracy: 0.7 };
    expect([mark(unsure, 150, "4", result(48)), mark(unsure, 149, "4", result(48))]).toEqual([true, false]);
  });
});

describe("the report", () => {
  const small = { ...PROTOCOL, students: 5 };

  it("is the same for the same seed, and every strategy has every student", () => {
    const once = simulate(small);
    expect(serialize(simulate(small))).toBe(serialize(once));
    expect(serialize(simulate({ ...small, seed: 1 }))).not.toBe(serialize(once));
    for (const c of once.cases) for (const s of STRATEGIES) expect(c.strategies[s].students).toBe(5);
  });

  it("is the one stored, byte for byte, with every case and mark in the table", () => {
    const fresh = simulate(PROTOCOL);
    const stored = readFileSync(REPORT_JSON, "utf8");
    expect(serialize(fresh) === stored).toBe(true);
    expect((JSON.parse(stored) as Report).protocol).toEqual(PROTOCOL);
    const table = readFileSync(REPORT_MD, "utf8");
    expect(markdownOf(fresh) === table).toBe(true);
    for (const c of PROTOCOL.cases) expect(table).toContain(`| ${c.name} |`);
    for (const m of fresh.marks) expect(table).toContain(m.pass ? "Pass" : "**Fail**");
  }, 300_000);
});
