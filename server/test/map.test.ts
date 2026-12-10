import { describe, expect, it } from "vitest";
import { buildMap, repairMap, topicShares } from "../src/ingest/map.js";
import { openDb } from "../src/db/open.js";
import { addPaper, createCourse, mapOf, replaceMap, replaceQuestions } from "../src/db/records.js";
import type { ExamMap, ExtractedQuestion } from "../src/types.js";
import { FakeAskSeq } from "./fixtures.js";

const topic = (name: string, keys: string[]): ExamMap["topics"][number] => ({
  name, toolkit: [], usualMistakes: [], types: [{ name: `${name} type`, questionKeys: keys }],
});

const question = (ref: string): ExtractedQuestion => ({
  ref, firstNumber: Number(ref), setup: `setup ${ref}`,
  parts: [{ label: "a", prompt: "p", kind: "choice", choices: ["x", "y"], points: 1, figures: [] }], figures: [],
});

describe("repairMap", () => {
  it("a key listed twice keeps its first place", () => {
    const { map, moved } = repairMap({ topics: [topic("A", ["P:1", "P:2"]), topic("B", ["P:2", "P:3"])] }, ["P:1", "P:2", "P:3"]);
    expect(map.topics.map((t) => t.types[0]!.questionKeys)).toEqual([["P:1", "P:2"], ["P:3"]]);
    expect(moved).toEqual(["P:2"]);
  });

  it("a key the model left out goes to Unsorted", () => {
    const { map, moved } = repairMap({ topics: [topic("Circuits", ["A:1"])] }, ["A:1", "A:2"]);
    expect(map.topics.map((t) => t.name)).toEqual(["Circuits", "Unsorted"]);
    expect(map.topics[1]!.types).toEqual([{ name: "Unsorted", questionKeys: ["A:2"] }]);
    expect(moved).toEqual(["A:2"]);
  });

  it("an invented key is removed, and a topic left empty is removed", () => {
    const { map, moved } = repairMap({ topics: [topic("Real", ["A:1"]), topic("Ghost", ["Z:9"])] }, ["A:1"]);
    expect(map.topics.map((t) => t.name)).toEqual(["Real"]);
    expect(moved).toEqual(["Z:9"]);
  });

  it("a valid map is returned unchanged with nothing moved", () => {
    const input: ExamMap = { topics: [topic("A", ["A:1"]), topic("B", ["A:2"])] };
    const { map, moved } = repairMap(structuredClone(input), ["A:1", "A:2"]);
    expect(map).toEqual(input);
    expect(moved).toEqual([]);
  });
});

describe("topicShares", () => {
  it("shares follow paper weights and skip excluded papers", () => {
    const db = openDb(":memory:");
    const course = createCourse(db, "c");
    const mk = (stem: string, refs: string[], weight: number, excluded = 0, error: string | null = null) => {
      const paper = addPaper(db, { courseId: course.id, stem, kind: "blank", blankId: null, sha256: stem, pdfPath: `${stem}.pdf` });
      replaceQuestions(db, paper.id, refs.map(question));
      db.prepare("UPDATE paper SET weight = ?, excluded = ?, error = ? WHERE id = ?").run(weight, excluded, error, paper.id);
    };
    mk("A", ["1", "2", "3", "4"], 1);
    mk("B", ["1"], 2);
    mk("C", ["1", "2", "3", "4", "5"], 1, 1);
    mk("D", ["1"], 5, 0, "failed");
    replaceMap(db, course.id, {
      topics: [
        topic("T1", ["A:1", "A:2", "A:3", "C:1", "C:2", "C:3", "C:4", "C:5", "D:1"]),
        topic("T2", ["A:4", "B:1"]),
      ],
    });
    const [t1, t2] = mapOf(db, course.id).topics.map((t) => t.id);
    expect(topicShares(db, course.id)).toEqual([
      { topicId: t1, name: "T1", share: 0.5 },
      { topicId: t2, name: "T2", share: 0.5 },
    ]);
  });

  it("is empty with no questions", () => {
    const db = openDb(":memory:");
    const course = createCourse(db, "c");
    expect(topicShares(db, course.id)).toEqual([]);
  });
});

describe("buildMap", () => {
  it("sends the questions and returns the repaired map with the keys it moved", async () => {
    const fake = new FakeAskSeq([{
      topics: [{
        name: "T", question_ids: ["A:1", "A:1", "X:1"], toolkit: ["f"], usual_mistakes: ["m"],
        types: [{ name: "ty", question_ids: ["A:1", "X:1"] }],
      }],
    }]);
    const { map, moved } = await buildMap({
      questions: [{ key: "A:1", question: question("1") }, { key: "A:2", question: question("2") }],
      courseId: 4, ask: fake.ask,
    });
    expect(map).toEqual({
      topics: [
        { name: "T", toolkit: ["f"], usualMistakes: ["m"], types: [{ name: "ty", questionKeys: ["A:1"] }] },
        { name: "Unsorted", toolkit: [], usualMistakes: [], types: [{ name: "Unsorted", questionKeys: ["A:2"] }] },
      ],
    });
    expect(moved).toEqual(["X:1", "A:2"]);
    expect(fake.requests[0]).toMatchObject({ step: "map", courseId: 4 });
    const text = fake.requests[0]!.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    expect(text).toContain('"key":"A:2"');
    expect(text).toContain("setup 2");
  });
});
