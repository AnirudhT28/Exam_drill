import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { hasDrillProgress, mapOf, papersOf, questionsOf, topicShares, typeForGeneration } from "../src/db/records.js";
import { ANGLES, PART_ANGLES, QUESTIONS, TOPICS, questionKey, seedAngleFixture } from "./angleFixture.js";

const types = TOPICS.flatMap((t) => t.types);
const parts = QUESTIONS.flatMap((q) => q.parts.map((p) => ({ ...p, at: `${questionKey(q)}${p.label}`, type: q.type })));
const angle = (key: string) => ANGLES.find((a) => a.key === key);
const unique = (items: readonly string[]) => new Set(items).size === items.length;

describe("the fixture's shape", () => {
  it("has 3 topics, 6 types and 12 angles, each under a name of its own", () => {
    expect([TOPICS.length, types.length, ANGLES.length]).toEqual([3, 6, 12]);
    expect(unique(TOPICS.map((t) => t.name))).toBe(true);
    expect(unique(types)).toBe(true);
    expect(unique(ANGLES.map((a) => a.key))).toBe(true);
    expect(unique(ANGLES.map((a) => a.name))).toBe(true);
  });

  it("puts every angle in a type that exists, and two angles in every type", () => {
    expect(types.map((type) => ANGLES.filter((a) => a.type === type).length)).toEqual([2, 2, 2, 2, 2, 2]);
  });

  it("describes every angle in one sentence and names mistakes typical of it", () => {
    for (const a of ANGLES) {
      expect(a.description, a.key).toMatch(/^[A-Z][^.]*\.$/);
      expect(a.mistakes.length, a.key).toBeGreaterThanOrEqual(2);
      expect(unique(a.mistakes), a.key).toBe(true);
    }
  });

  it("can be used outside the test runner", () => {
    const source = readFileSync(new URL("./angleFixture.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((i) => !i.startsWith("../src/"))).toEqual([]);
  });
});

describe("the expected graph", () => {
  const links = ANGLES.flatMap((a) => a.requires.map((to) => ({ from: a, to })));

  it("links only angles that exist, once each, and has at least 3 links with one between types", () => {
    for (const { from, to } of links) expect(angle(to), `${from.key} requires ${to}`).toBeDefined();
    for (const a of ANGLES) expect(unique(a.requires), a.key).toBe(true);
    expect(links.length).toBeGreaterThanOrEqual(3);
    expect(links.some(({ from, to }) => from.type !== angle(to)!.type)).toBe(true);
  });

  it("has no cycle", () => {
    const done = new Set<string>();
    let left = [...ANGLES];
    while (left.length > 0) {
      const ready = left.filter((a) => a.requires.every((r) => done.has(r)));
      expect(ready.length, `stuck on ${left.map((a) => a.key).join(", ")}`).toBeGreaterThan(0);
      for (const a of ready) done.add(a.key);
      left = left.filter((a) => !done.has(a.key));
    }
    expect(done.size).toBe(12);
  });
});

describe("the reference questions", () => {
  it("have keys of their own, a type that exists, and at least two questions per type", () => {
    expect(unique(QUESTIONS.map(questionKey))).toBe(true);
    for (const q of QUESTIONS) {
      expect(types, questionKey(q)).toContain(q.type);
      expect(unique(q.parts.map((p) => p.label)), questionKey(q)).toBe(true);
    }
    for (const type of types) expect(QUESTIONS.filter((q) => q.type === type).length, type).toBeGreaterThanOrEqual(2);
  });

  it("assign every part to exactly one angle, of the question's own type", () => {
    expect(PART_ANGLES.map((p) => `${p.question}${p.part}`)).toEqual(parts.map((p) => p.at));
    expect(unique(PART_ANGLES.map((p) => `${p.question}${p.part}`))).toBe(true);
    for (const [i, p] of parts.entries()) expect(angle(PART_ANGLES[i]!.angle)?.type, p.at).toBe(p.type);
  });

  it("show every angle in at least two questions", () => {
    for (const a of ANGLES) {
      const seen = new Set(PART_ANGLES.filter((p) => p.angle === a.key).map((p) => p.question));
      expect(seen.size, a.key).toBeGreaterThanOrEqual(2);
    }
  });

  it("use every kind of part, and give every part a key and steps", () => {
    expect(new Set(parts.map((p) => p.kind))).toEqual(new Set(["choice", "value", "expression", "self_marked"]));
    for (const p of parts) {
      expect(p.answer, p.at).not.toBe("");
      expect(p.steps.length, p.at).toBeGreaterThan(0);
    }
  });

  it("give a choice part four choices, one of them right, and a mistake for each other one", () => {
    for (const p of parts) {
      if (p.kind !== "choice") {
        expect([p.choices, p.mistakes], p.at).toEqual([undefined, undefined]);
        continue;
      }
      expect(p.choices, p.at).toHaveLength(4);
      expect(unique(p.choices!), p.at).toBe(true);
      expect(p.choices, p.at).toContain(p.answer);
      expect(p.mistakes!.map((m) => m.choice).sort(), p.at).toEqual(p.choices!.filter((c) => c !== p.answer).sort());
    }
  });

  it("have number keys that agree with working them out again", () => {
    const worked: Record<string, number> = {
      "larkmoor-2031:1a": 60 * 1.2 * 0.85,
      "larkmoor-2031:1b": 51 / 0.85,
      "larkmoor-2031:2b": Math.ceil(Math.log(2400 / 2000) / Math.log(1 + 0.06 / 12)),
      "larkmoor-2031:3a": (37 - 19) / (10 - 4),
      "larkmoor-2031:3b": 19 - 4 * ((37 - 19) / (10 - 4)),
      "larkmoor-2031:4b": Math.max(...Array.from({ length: 801 }, (_, i) => (i / 100) * (40 - 2 * (i / 100)))),
      "larkmoor-2031:5a": (5 * 4) / (8 * 7),
      "larkmoor-2031:5b": (3 * 2 + 2 * 3 * 5) / (8 * 7),
      "larkmoor-2031:6a": 0.1 * 0.8 + 0.9 * 0.05,
      "larkmoor-2031:6b": (0.1 * 0.8) / (0.1 * 0.8 + 0.9 * 0.05),
      "larkmoor-2032:2a": 3 * 2 ** (20 / 5),
      "larkmoor-2032:3a": (30 - 54) / (9 - 3),
      "larkmoor-2032:4b": Array.from({ length: 401 }, (_, i) => 1 + i / 100).reduce((a, b) => (b * (60 - 10 * b) > a * (60 - 10 * a) ? b : a)),
      "larkmoor-2032:5a": (4 * 3 * 6) / (10 * 9 * 8),
      "larkmoor-2032:5b": 1 - (6 * 5 * 4) / (10 * 9 * 8),
      "larkmoor-2032:6a": 0.6 * 0.02 + 0.4 * 0.07,
      "larkmoor-2032:6b": (0.4 * 0.07) / (0.6 * 0.02 + 0.4 * 0.07),
      "larkmoor-2032:7a": 36.3 / 1.1 ** 2,
      "larkmoor-2032:7b": (1.1 ** 2 - 1) * 100,
      "larkmoor-2032:8a": (125 - 65) / (50 - 20),
      "larkmoor-2032:8b": 65 - 20 * ((125 - 65) / (50 - 20)),
    };
    const numberOf = (text: string) => {
      const [top, bottom = "1"] = text.split(" ")[0]!.split("/");
      return Number(top) / Number(bottom);
    };
    for (const [at, value] of Object.entries(worked)) {
      expect(numberOf(parts.find((p) => p.at === at)!.answer), at).toBeCloseTo(value, 9);
    }
    expect(parts.filter((p) => p.kind === "value" && !(p.at in worked)).map((p) => p.at)).toEqual([]);
  });
});

describe("seedAngleFixture", () => {
  it("installs the topics, types and questions, with no drill progress", () => {
    const db = openDb(":memory:");
    const seeded = seedAngleFixture(db);
    const stored = mapOf(db, seeded.courseId).topics;
    expect(stored.map((t) => ({ name: t.name, toolkit: t.toolkit, usualMistakes: t.usualMistakes, types: t.types.map((ty) => ty.name) })))
      .toEqual(TOPICS);
    for (const type of stored.flatMap((t) => t.types)) {
      expect(seeded.typeIds[type.name]).toBe(type.id);
      expect(type.questionKeys).toEqual(QUESTIONS.filter((q) => q.type === type.name).map(questionKey));
    }
    expect(hasDrillProgress(db, seeded.courseId)).toBe(false);
  });

  it("stores each part as written, and says which stored part goes with which angle", () => {
    const db = openDb(":memory:");
    const seeded = seedAngleFixture(db);
    const stored = papersOf(db, seeded.courseId).flatMap((p) =>
      questionsOf(db, p.id).flatMap((q) => q.parts.map((part) => ({ ...part, question: `${p.stem}:${q.ref}` }))));
    expect(seeded.parts).toEqual(stored.map((p, i) => ({ ...PART_ANGLES[i], partId: p.id })));
    expect(stored.map((p) => ({ question: p.question, part: p.label }))).toEqual(PART_ANGLES.map(({ question, part }) => ({ question, part })));
    expect(stored.map((p) => [p.prompt, p.kind, p.choices, p.officialAnswer, p.officialSteps, p.answerLegible, p.mistakes]))
      .toEqual(parts.map((p) => [p.prompt, p.kind, p.choices ?? [], p.answer, p.steps, true, p.mistakes ?? null]));
  });

  it("leaves every type ready to write from without a figure, and gives the topics unequal shares", () => {
    const db = openDb(":memory:");
    const seeded = seedAngleFixture(db);
    for (const [name, id] of Object.entries(seeded.typeIds)) {
      const source = typeForGeneration(db, id)!;
      expect(source.needsFigure, name).toBe(false);
      expect(source.references.length, name).toBeGreaterThanOrEqual(2);
    }
    expect(topicShares(db, seeded.courseId).map((t) => t.share)).toEqual([5 / 14, 5 / 14, 4 / 14]);
  });

  it("can be installed twice in one database under two names, sharing no row", () => {
    const db = openDb(":memory:");
    const one = seedAngleFixture(db);
    const two = seedAngleFixture(db, "Larkmoor again");
    expect(two.courseId).not.toBe(one.courseId);
    const ids = [one, two].flatMap((s) => s.parts.map((p) => p.partId));
    expect(new Set(ids).size).toBe(2 * PART_ANGLES.length);
    expect(Object.values(one.typeIds).filter((id) => Object.values(two.typeIds).includes(id))).toEqual([]);
  });
});
