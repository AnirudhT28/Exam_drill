import { describe, expect, it } from "vitest";
import { assumeRight, pickNext } from "../src/drill/choose.js";
import { foldAngle, type PartEvidence } from "../src/drill/learner.js";
import { PURPOSE_INSTRUCTIONS, rankTargets, selectNext, type SelectorAngle, type SelectorInput, type SelectorMiss, type Target } from "../src/drill/select.js";
import type { Cause, Purpose } from "../src/types.js";
import { ANGLES as FIXTURE } from "./angleFixture.js";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 9);
const at = (hours: number) => new Date(START + hours * HOUR);

/** What was done on one part: right, right with help, or the cause of a miss, with the prerequisite it names. */
type Did = "right" | "helped" | Cause | { needs: number | null };
/** One committed block: hours since the start, then each part as its angle and what was done on it. */
type Said = [hours: number, ...parts: Array<[angleId: number, did: Did]>];

const angle = (id: number, more: Partial<SelectorAngle> = {}): SelectorAngle =>
  ({ id, typeId: id, topicId: id, name: `Angle ${id}`, requires: [], share: 0.1, available: true, ...more });
const ANGLES = [angle(1), angle(2), angle(3)];

/** The input after `said`, the blocks numbered from 1 in the order given. */
function after(said: Said[], more: Partial<SelectorInput> = {}): SelectorInput {
  const evidence: PartEvidence[] = [];
  const misses: SelectorMiss[] = [];
  said.forEach(([hours, ...parts], i) => parts.forEach(([angleId, did], position) => {
    const questionId = i + 1;
    const label = "abcdef"[position]!;
    const right = did === "right" || did === "helped";
    evidence.push({ angleId, questionId, label, position, at: at(hours), purpose: "first", right, helped: did === "helped" });
    if (right) return;
    const cause = typeof did === "object" ? "prerequisite" : did as Cause;
    misses.push({ questionId, label, cause, description: cause === "unknown" ? null : `mistake ${questionId}${label}`, prerequisiteAngleId: typeof did === "object" ? did.needs : null });
  }));
  const now = more.now ?? at(said.at(-1)?.[0] ?? 0);
  return { angles: ANGLES, evidence, misses, blocks: [], skips: [], focus: [], request: null, now, ...more };
}

function target(input: SelectorInput): Target {
  const next = selectNext(input);
  if (next.kind !== "target") throw new Error(`expected a target, got ${JSON.stringify(next)}`);
  return next;
}
const pick = (input: SelectorInput): [number, Purpose] => { const t = target(input); return [t.angleId, t.purpose]; };

describe("what follows each result", () => {
  it.each<[Did, number, Purpose]>([
    ["method", 1, "recognise"], ["setup", 1, "setup"], ["slip", 1, "check"], [{ needs: 3 }, 3, "stepback"], ["misread", 1, "variation"], ["unknown", 1, "variation"],
  ])("a miss of cause %j is followed on angle %i by %s", (did, angleId, purpose) => {
    const next = target(after([[0, [1, did]], [1, [2, "right"]]]));
    expect(next).toMatchObject({ angleId, purpose, followUp: true, instruction: PURPOSE_INSTRUCTIONS[purpose], owed: { angleId: 1, questionId: 1 } });
    expect(next.reason).toContain("Angle 1");
  });

  it("an unseen angle gets a plain first question", () => {
    expect(target(after([]))).toMatchObject({ angleId: 1, purpose: "first", followUp: false, owed: null, instruction: PURPOSE_INSTRUCTIONS.first });
  });

  it("a probably known angle is left alone until exactly 48 hours after its first success, then rechecked", () => {
    const said: Said[] = [[0, [1, "right"]], [1, [1, "right"]], [2, [2, "right"]]];
    expect(rankTargets(after(said, { now: new Date(at(48).getTime() - 1) })).map((t) => t.angleId)).not.toContain(1);
    expect(target(after(said, { now: at(48) }))).toMatchObject({ angleId: 1, purpose: "recheck", followUp: false });
  });

  it("an angle with some success and nothing owed goes on with a variation", () => {
    const angles = [angle(1)];
    expect(pick(after([[0, [1, "right"]]], { angles }))).toEqual([1, "variation"]);
    expect(pick(after([[0, [1, "helped"]]], { angles }))).toEqual([1, "variation"]);
  });

  it("has a different instruction for every purpose, and none gives the reason", () => {
    expect(new Set(Object.values(PURPOSE_INSTRUCTIONS)).size).toBe(7);
    const next = target(after([[0, [1, "method"]], [1, [2, "right"]]]));
    expect(next.reason).toContain("mistake 1a");
    expect(next.instruction).not.toContain("mistake 1a");
  });

  it("a miss with no diagnosis on record counts as unknown, and a diagnosis of a part no longer in evidence is ignored", () => {
    const input = after([[0, [1, "method"]], [1, [2, "right"]]]);
    expect(pick({ ...input, misses: [] })).toEqual([1, "variation"]);
    expect(rankTargets({ ...input, evidence: input.evidence.filter((e) => e.questionId !== 1) }).some((t) => t.followUp)).toBe(false);
  });
});

describe("slips", () => {
  const purposeAfter = (...said: Said[]) => rankTargets(after([...said, [90, [2, "right"]]])).find((t) => t.owed?.angleId === 1)?.purpose;

  it("two running count as setup, and so does a third", () => {
    expect(purposeAfter([0, [1, "slip"]], [1, [2, "right"]], [2, [1, "slip"]])).toBe("setup");
    expect(purposeAfter([0, [1, "slip"]], [1, [1, "slip"]], [2, [1, "slip"]])).toBe("setup");
    expect(purposeAfter([0, [1, "slip"], [1, "slip"]])).toBe("setup");
  });

  it("are not running with an unaided success or another cause between them, or on another angle", () => {
    expect(purposeAfter([0, [1, "slip"]], [1, [1, "right"]], [2, [1, "slip"]])).toBe("check");
    expect(purposeAfter([0, [1, "slip"]], [1, [1, "misread"]], [2, [1, "slip"]])).toBe("check");
    expect(purposeAfter([0, [3, "slip"]], [1, [1, "slip"]])).toBe("check");
  });

  it("a success with help between them does not break the run", () => {
    expect(purposeAfter([0, [1, "slip"]], [1, [1, "helped"]], [2, [1, "slip"]])).toBe("setup");
  });
});

describe("when a follow-up is due", () => {
  it("not straight after the miss, but after one block on another angle", () => {
    expect(target(after([[0, [1, "method"]]])).angleId).toBe(2);
    expect(pick(after([[0, [1, "method"]], [1, [2, "right"]]]))).toEqual([1, "recognise"]);
  });

  it("a block that also touches the angle is no gap: a second is needed", () => {
    expect(target(after([[0, [1, "method"]], [1, [2, "right"], [1, "helped"]]])).angleId).toBe(3);
    expect(pick(after([[0, [1, "method"]], [1, [2, "right"], [1, "helped"]], [2, [2, "right"]]]))).toEqual([1, "recognise"]);
  });

  it("a committed block with no mark that counts is a gap all the same", () => {
    expect(pick(after([[0, [1, "method"]]], { blocks: [{ questionId: 9, at: at(1), angleIds: [2] }] }))).toEqual([1, "recognise"]);
    expect(target(after([[0, [1, "method"]], [1, [2, "right"]]], { blocks: [{ questionId: 9, at: at(2), angleIds: [1] }] })).angleId).not.toBe(1);
  });

  it("straight away when nothing else can be given", () => {
    expect(pick(after([[0, [1, "method"]]], { angles: [angle(1)] }))).toEqual([1, "recognise"]);
    expect(pick(after([[0, [1, "method"]]], { angles: [angle(1), angle(2, { available: false })] }))).toEqual([1, "recognise"]);
    expect(pick(after([[0, [1, "method"]]], { focus: [1] }))).toEqual([1, "recognise"]);
  });

  it("other practice from the same block comes before a back-to-back follow-up", () => {
    expect(pick(after([[0, [1, "method"], [2, "right"]]], { angles: [angle(1), angle(2)] }))).toEqual([2, "variation"]);
  });

  it("follow-ups go oldest miss first and are owed one by one", () => {
    const said: Said[] = [[0, [2, "setup"]], [1, [1, "method"]], [2, [3, "right"]]];
    expect(pick(after(said))).toEqual([2, "setup"]);
    expect(pick(after([...said, [3, [2, "right"]]]))).toEqual([1, "recognise"]);
  });
});

describe("what settles a follow-up", () => {
  const owes = (input: SelectorInput) => rankTargets(input).some((t) => t.owed?.angleId === 1);
  const missed: Said[] = [[0, [1, "method"]], [1, [2, "right"]]];

  it("an unaided success in a later block, not one with help and not one in the missed block", () => {
    expect(owes(after([...missed, [2, [1, "right"]]]))).toBe(false);
    expect(owes(after([...missed, [2, [1, "helped"]]]))).toBe(true);
    expect(owes(after([[0, [1, "method"], [1, "right"]], [1, [2, "right"]]]))).toBe(true);
    expect(owes(after([...missed, [2, [1, "right"], [1, "setup"]]]))).toBe(true);
  });

  it("a new miss replaces the old one", () => {
    expect(pick(after([...missed, [2, [1, "setup"]], [3, [2, "right"]]]))).toEqual([1, "setup"]);
  });

  it("a skip does not: another angle comes next, and the follow-up again after a block", () => {
    const skips = [{ angleId: 1, at: at(2) }];
    const next = after(missed, { skips, now: at(2) });
    expect(target(next).angleId).not.toBe(1);
    expect(owes(next)).toBe(true);
    expect(pick(after([...missed, [3, [3, "right"]]], { skips }))).toEqual([1, "recognise"]);
  });

  it("skipping everything goes round, the longest skipped first, and never runs dry", () => {
    const skips = [{ angleId: 2, at: at(2) }, { angleId: 1, at: at(3) }, { angleId: 3, at: at(4) }, { angleId: 2, at: at(5) }];
    expect(target(after(missed, { skips, now: at(5) })).angleId).toBe(1);
  });
});

describe("stepping back", () => {
  const missed: Said[] = [[0, [1, { needs: 3 }]], [1, [2, "right"]]];

  it("stays on the prerequisite until an unaided success, then returns to the original angle", () => {
    expect(pick(after(missed))).toEqual([3, "stepback"]);
    expect(pick(after([...missed, [2, [3, "helped"]], [3, [2, "right"]]]))).toEqual([3, "stepback"]);
    const back = target(after([...missed, [2, [3, "right"]]]));
    expect(back).toMatchObject({ angleId: 1, purpose: "variation", followUp: true, owed: { angleId: 1, questionId: 1 } });
    expect(back.reason).toContain("Angle 3");
    expect(rankTargets(after([...missed, [2, [3, "right"]], [3, [1, "right"]]])).some((t) => t.followUp)).toBe(false);
  });

  it("an earlier success, or one in the missed block, does not count: it even goes back to a mastered prerequisite", () => {
    const mastered: Said[] = [[0, [3, "right"]], [1, [3, "right"]], [48, [3, "right"]]];
    expect(pick(after([...mastered, [49, [1, { needs: 3 }]], [50, [2, "right"]]]))).toEqual([3, "stepback"]);
    expect(pick(after([[0, [1, { needs: 3 }], [3, "right"]], [1, [2, "right"]]]))).toEqual([3, "stepback"]);
  });

  it("the prerequisite is not served as ordinary practice in the gap", () => {
    const angles = [angle(1), angle(2), angle(3, { share: 0.9 })];
    expect(target(after([[0, [1, { needs: 3 }]]], { angles })).angleId).toBe(2);
  });

  it("a miss on the prerequisite is followed by its own cause, down a chain and back up", () => {
    const angles = [angle(1), angle(2), angle(3), angle(4)];
    const chain: Said[] = [...missed, [2, [3, { needs: 4 }]], [3, [2, "right"]]];
    expect(pick(after([...missed, [2, [3, "method"]], [3, [2, "right"]]], { angles }))).toEqual([3, "recognise"]);
    expect(pick(after(chain, { angles }))).toEqual([4, "stepback"]);
    expect(pick(after([...chain, [4, [4, "right"]]], { angles }))).toEqual([3, "variation"]);
    expect(pick(after([...chain, [4, [4, "right"]], [5, [3, "right"]]], { angles }))).toEqual([1, "variation"]);
  });

  it.each<[string, Partial<SelectorInput>, number | null]>([
    ["not named", {}, null], ["not on the map", {}, 77], ["the angle itself", {}, 1],
    ["without material", { angles: [angle(1), angle(2), angle(3, { available: false })] }, 3],
    ["outside the focus", { focus: [1, 2] }, 3],
  ])("a prerequisite %s gives a variation of the missed angle instead", (_, more, needs) => {
    expect(pick(after([[0, [1, { needs }]], [1, [2, "right"]]], more))).toEqual([1, "variation"]);
  });

  it("two angles that name each other do not wait for each other for ever", () => {
    expect(pick(after([[0, [1, { needs: 3 }]], [1, [3, { needs: 1 }]], [2, [2, "right"]]]))).toEqual([1, "variation"]);
  });
});

describe("blocks with several parts", () => {
  it("each angle missed is owed for itself, with its own cause", () => {
    const owed = rankTargets(after([[0, [1, "method"], [2, "slip"]], [1, [3, "right"]]])).filter((t) => t.followUp);
    expect(owed.map((t) => [t.angleId, t.purpose])).toEqual([[1, "recognise"], [2, "check"]]);
  });

  it("several causes on one angle: the deepest is answered, in whichever order the parts come", () => {
    for (const causes of [["slip", "method"], ["method", "slip"]] as const) {
      expect(pick(after([[0, [1, causes[0]], [1, causes[1]]], [1, [2, "right"]]]))).toEqual([1, "recognise"]);
    }
    expect(pick(after([[0, [1, "unknown"], [1, "slip"]], [1, [2, "right"]]]))).toEqual([1, "check"]);
  });

  it("a method missed beside a missing prerequisite is still answered on the return", () => {
    const said: Said[] = [[0, [1, "method"], [1, { needs: 3 }]], [1, [2, "right"]]];
    expect(pick(after(said))).toEqual([3, "stepback"]);
    expect(pick(after([...said, [2, [3, "right"]]]))).toEqual([1, "recognise"]);
  });
});

describe("prerequisites of unseen angles", () => {
  const angles = [angle(1, { share: 0.9, requires: [2] }), angle(2)];

  it("wait until each is ready: probably known or mastered", () => {
    expect(rankTargets(after([], { angles })).map((t) => t.angleId)).toEqual([2]);
    expect(pick(after([[0, [2, "right"]]], { angles }))).toEqual([2, "variation"]);
    expect(pick(after([[0, [2, "right"]], [1, [2, "right"]]], { angles }))).toEqual([1, "first"]);
  });

  it.each<[string, Did[]]>([
    ["a miss", ["unknown", "right", "right"]], ["help at first", ["helped", "right", "right"]], ["help in between", ["slip", "right", "helped", "right"]],
    ["two misses", ["right", "slip", "setup", "right", "right"]],
  ])("go on after %s once two are right without help since, though the angle is not \"probably known\" and still waits for its own recheck", (_, dids) => {
    const input = after(dids.map((did, i): Said => [i, [2, did]]), { angles });
    expect(foldAngle(input.evidence, input.now)).toMatchObject({ state: "learning", probablyKnown: false, recheckDue: false });
    expect(rankTargets(input).map((t) => [t.angleId, t.purpose])).toEqual([[1, "first"]]);
  });

  it("go on after a mastered one was missed and is right twice again, while it is still shaky", () => {
    const input = after([[0, [2, "right"]], [1, [2, "right"]], [48, [2, "right"]], [49, [2, "slip"]], [50, [2, "right"]], [51, [2, "right"]]], { angles });
    expect(foldAngle(input.evidence, input.now).state).toBe("shaky");
    expect(pick(input)).toEqual([1, "first"]);
  });

  it.each<[string, Did[]]>([
    ["one right since the miss", ["unknown", "right"]], ["one right and one with help since the miss", ["unknown", "right", "helped"]], ["only help", ["helped", "helped", "helped"]],
    ["help and one right", ["helped", "right"]], ["two right before the miss", ["right", "right", "slip"]], ["one right on each side of the miss", ["right", "slip", "right"]],
  ])("still wait after %s", (_, dids) => {
    expect(rankTargets(after(dids.map((did, i): Said => [i, [2, did]]), { angles })).map((t) => t.angleId)).toEqual([2]);
  });

  it("one that cannot be given holds nothing back, but what it needs itself still does", () => {
    expect(pick(after([], { angles: [angle(1, { requires: [77] })] }))).toEqual([1, "first"]);
    expect(pick(after([], { angles, focus: [1] }))).toEqual([1, "first"]);
    const through = [angle(1, { share: 0.9, requires: [2] }), angle(2, { available: false, requires: [3] }), angle(3)];
    expect(pick(after([], { angles: through }))).toEqual([3, "first"]);
  });

  it("an angle already seen does not wait", () => {
    expect(pick(after([[0, [1, "right"]], [1, [2, "right"]]], { angles }))).toEqual([1, "variation"]);
  });
});

describe("order", () => {
  it("due follow-ups, then due rechecks, then practice", () => {
    const angles = [angle(1), angle(2), angle(3, { share: 0.9 }), angle(4)];
    const said: Said[] = [[0, [2, "right"]], [1, [2, "right"]], [60, [1, "slip"]], [61, [4, "right"]]];
    expect(rankTargets(after(said, { angles })).map((t) => [t.angleId, t.purpose])).toEqual([[1, "check"], [2, "recheck"], [3, "first"], [4, "variation"]]);
  });

  it("the recheck that has been due longest comes first", () => {
    const said: Said[] = [[0, [2, "right"]], [1, [2, "right"]], [2, [1, "right"]], [3, [1, "right"]], [4, [3, "right"]]];
    expect(rankTargets(after(said, { now: at(99) })).slice(0, 2).map((t) => t.angleId)).toEqual([2, 1]);
  });

  it("practice goes by exam share times what is left to show", () => {
    expect(target(after([], { angles: [angle(1, { share: 0.2 }), angle(2, { share: 0.3 })] })).angleId).toBe(2);
    // 0.3 with one success of three (0.2) falls behind 0.25 with none.
    const angles = [angle(1, { share: 0.3 }), angle(2, { share: 0.25 }), angle(3, { share: 0.01 })];
    expect(rankTargets(after([[0, [1, "right"]], [1, [3, "right"]]], { angles })).map((t) => t.angleId)).toEqual([2, 1, 3]);
  });

  it("ties go to the one longest untouched, then the lower id, whatever order the input is in", () => {
    const said: Said[] = [[0, [2, "right"]], [1, [1, "right"]], [2, [3, "right"]]];
    const input = after(said);
    expect(rankTargets(input).map((t) => t.angleId)).toEqual([2, 1, 3]);
    const shuffled = { ...input, angles: [...input.angles].reverse(), evidence: [...input.evidence].reverse(), misses: [...input.misses].reverse() };
    expect(rankTargets(shuffled)).toEqual(rankTargets(input));
    expect(rankTargets(after([], { angles: [...ANGLES].reverse() })).map((t) => t.angleId)).toEqual([1, 2, 3]);
  });

  it("does not repeat an angle back to back while another can be given", () => {
    expect(target(after([[0, [1, "right"]]], { angles: [angle(1, { share: 0.9 }), angle(2, { share: 0.01 })] })).angleId).toBe(2);
  });

  it("changes nothing it is given", () => {
    const input = after([[1, [1, "method"]], [0, [2, "right"]]]);
    const before = structuredClone(input);
    selectNext(input);
    expect(input).toEqual(before);
  });
});

describe("focus, material and requests", () => {
  it("gives only angles in focus with material; what is owed elsewhere stays owed", () => {
    const said: Said[] = [[0, [1, "method"]], [1, [2, "right"]]];
    expect(rankTargets(after(said, { focus: [2, 3] })).map((t) => t.angleId)).toEqual([3, 2]);
    const without = [angle(1, { available: false }), angle(2), angle(3)];
    expect(rankTargets(after(said, { angles: without })).map((t) => t.angleId)).toEqual([3, 2]);
    expect(pick(after(said))).toEqual([1, "recognise"]);
  });

  it("misses on an angle that is no longer on the map are not followed up", () => {
    expect(rankTargets(after([[0, [77, "method"]], [1, [2, "right"]]])).some((t) => t.followUp)).toBe(false);
  });

  it("a request is for its type alone, over focus, prerequisites, waits and mastery", () => {
    const angles = [angle(1), angle(2, { requires: [1] }), angle(3)];
    expect(pick(after([], { angles, focus: [1], request: 2 }))).toEqual([2, "first"]);
    expect(pick(after([[0, [1, "right"]], [1, [1, "right"]]], { request: 1 }))).toEqual([1, "variation"]);
    expect(pick(after([[0, [1, "right"]], [1, [1, "right"]], [48, [1, "right"]]], { request: 1 }))).toEqual([1, "variation"]);
    expect(pick(after([[0, [1, "setup"]]], { request: 1 }))).toEqual([1, "setup"]);
    expect(pick(after([[0, [1, "setup"]], [1, [2, "right"]]], { request: 3 }))).toEqual([3, "first"]);
  });

  it("a request steps back only inside its type", () => {
    const said: Said[] = [[0, [1, { needs: 3 }]], [1, [2, "right"]]];
    expect(pick(after(said, { request: 1 }))).toEqual([1, "variation"]);
    expect(pick(after(said, { request: 1, angles: [angle(1), angle(2), angle(3, { typeId: 1 })] }))).toEqual([3, "stepback"]);
  });
});

describe("nothing to give", () => {
  const known: Said[] = [[0, [1, "right"]], [1, [1, "right"]], [2, [2, "right"]], [3, [2, "right"]]];
  const angles = [angle(1), angle(2)];

  it("waits for the earliest recheck", () => {
    expect(selectNext(after(known, { angles }))).toEqual({ kind: "idle", why: "waiting", until: at(48) });
    expect(selectNext(after(known, { angles, focus: [2] }))).toEqual({ kind: "idle", why: "waiting", until: at(50) });
  });

  it("holds an angle recovered after a miss in the same way, as one more success now would show nothing", () => {
    const said: Said[] = [[0, [1, "slip"]], [1, [1, "right"]], [2, [1, "right"]]];
    expect(selectNext(after(said, { angles: [angle(1)] }))).toEqual({ kind: "idle", why: "waiting", until: at(49) });
  });

  it("says when all is mastered, and when the rest has no material", () => {
    const said: Said[] = [...known, [50, [1, "right"], [2, "right"]]];
    expect(selectNext(after(said, { angles }))).toEqual({ kind: "idle", why: "mastered", until: null });
    expect(selectNext(after(said, { angles: [...angles, angle(3, { available: false })] }))).toEqual({ kind: "idle", why: "unavailable", until: null });
    expect(selectNext(after([], { angles: [] }))).toEqual({ kind: "idle", why: "unavailable", until: null });
    expect(selectNext(after([], { request: 77 }))).toEqual({ kind: "idle", why: "unavailable", until: null });
  });
});

describe("idle while something is left that cannot be given", () => {
  const known: Said[] = [[0, [1, "right"]], [1, [1, "right"]]];
  const with2 = [angle(1), angle(2, { available: false })];

  it("is not called waiting because another angle waits, whatever is left of the one without material", () => {
    const unavailable = { kind: "idle", why: "unavailable", until: null };
    expect(selectNext(after(known, { angles: with2 }))).toEqual(unavailable);
    expect(selectNext(after([[-2, [2, "right"]], [-1, [2, "method"]], ...known], { angles: with2 }))).toEqual(unavailable);
    // Its own recheck has come, and cannot be given.
    expect(selectNext(after([[-50, [2, "right"]], [-49, [2, "right"]], ...known], { angles: with2 }))).toEqual(unavailable);
    expect(pickNext(after(known, { angles: [angle(1), angle(2)] }), { ready: [], writable: new Set([1]), held: new Set(), passOver: null })).toEqual(unavailable);
  });

  it("is still waiting when the one without material is mastered, waits too, or is outside the focus", () => {
    const waiting = { kind: "idle", why: "waiting", until: at(48) };
    expect(selectNext(after([[-60, [2, "right"]], [-59, [2, "right"]], [-1, [2, "right"]], ...known], { angles: with2 }))).toEqual(waiting);
    expect(selectNext(after([[-2, [2, "right"]], [-1, [2, "right"]], ...known], { angles: with2 }))).toEqual(waiting);
    expect(selectNext(after(known, { angles: with2, focus: [1] }))).toEqual(waiting);
  });
});

describe("choosing ahead", () => {
  it("takes the blocks assumed right in the order planned, whatever their ids, when all have the same time", () => {
    const angles = [angle(1), angle(2)];
    const now = at(3);
    // The current block, 10, is on angle 1; the ready one planned after it, 5, is on angle 2.
    const first = assumeRight(after([], { angles, now }), { questionId: 10, angleIds: [1], purpose: "first" });
    expect(pick(first)).toEqual([2, "first"]);
    const both = assumeRight(first, { questionId: 5, angleIds: [2], purpose: "first" });
    expect(pick(both)).toEqual([1, "variation"]);
    expect(both.evidence.map((e) => e.at)).toEqual([now, now]);
  });

  it("puts an assumed block after one committed at the same time with a higher id, marks or none", () => {
    const angles = [angle(1), angle(2)];
    const committed = after([], { angles, now: at(3), blocks: [{ questionId: 12, at: at(3), angleIds: [2] }] });
    expect(pick(assumeRight(committed, { questionId: 10, angleIds: [1], purpose: "first" }))).toEqual([2, "first"]);
  });
});

describe("over a whole course", () => {
  const idOf = (key: string) => FIXTURE.findIndex((a) => a.key === key) + 1;
  const types = [...new Set(FIXTURE.map((a) => a.type))];
  const angles = FIXTURE.map((a) => angle(idOf(a.key), { name: a.name, typeId: types.indexOf(a.type) + 1, topicId: Math.floor(types.indexOf(a.type) / 2) + 1, requires: a.requires.map(idOf) }));

  it.each<Did>(["unknown", "helped"])("each first answer %s and all later ones right: every angle is seen before the student has to wait", (first) => {
    const said: Said[] = [];
    const seen = new Set<number>();
    for (;;) {
      const next = selectNext(after(said, { angles, now: at(said.length / 4) }));
      if (next.kind === "idle") {
        expect(next.why).toBe("waiting");
        break;
      }
      said.push([said.length / 4, [next.angleId, seen.has(next.angleId) ? "right" : first]]);
      seen.add(next.angleId);
    }
    expect([seen.size, said.length]).toEqual([12, 36]);
  });

  /** A small seeded generator, so a failing walk can be run again. */
  const dice = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };

  it.each([1, 2, 3, 4, 5, 6])("60 blocks of any results and skips, then only right ones: never a dead end, and all is mastered (walk %i)", (seed) => {
    const roll = dice(seed);
    const said: Said[] = [];
    const skips: SelectorInput["skips"] = [];
    let hour = 0;
    for (let step = 0; step < 400; step++) {
      const input = after(said, { angles, skips, now: at(hour) });
      const next = selectNext(input);
      if (next.kind === "idle") {
        if (next.why === "mastered") break;
        expect(next.why).toBe("waiting");
        expect(next.until!.getTime()).toBeGreaterThan(at(hour).getTime());
        hour = (next.until!.getTime() - START) / HOUR;
        continue;
      }
      const last = said.at(-1)?.[1]?.[0];
      if (next.followUp && next.angleId === last) {
        // Back to back only when each of the others is a follow-up in the same place or was skipped.
        const others = rankTargets(input).filter((t) => t.angleId !== last);
        expect(others.every((t) => skips.some((s) => s.angleId === t.angleId && s.at >= at(said.at(-1)![0])))).toBe(true);
      }
      hour += 0.25;
      const free = said.length < 60;
      if (free && roll() < 0.2) { skips.push({ angleId: next.angleId, at: at(hour) }); continue; }
      const requires = angles.find((a) => a.id === next.angleId)!.requires;
      const causes: Did[] = ["method", "setup", "slip", "misread", "unknown", "helped", { needs: requires[0] ?? null }];
      said.push([hour, [next.angleId, free && roll() < 0.5 ? causes[Math.floor(roll() * causes.length)]! : "right"]]);
    }
    expect(said.length).toBeGreaterThanOrEqual(60);
    expect(selectNext(after(said, { angles, skips, now: at(hour) }))).toEqual({ kind: "idle", why: "mastered", until: null });
  });
});
