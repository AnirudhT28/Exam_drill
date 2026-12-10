import { describe, expect, it } from "vitest";
import { normalLabel, normalRef } from "../src/ingest/labels.js";

describe("normalLabel", () => {
  it("drops surrounding space, a leading Part and a trailing colon or full stop", () => {
    expect(["a", " a ", "Part a", "part  a", "PART a:", " a. ", "Part a.  "].map(normalLabel)).toEqual(["a", "a", "a", "a", "a", "a", "a"]);
  });

  it("keeps a label that only starts with the letters of Part", () => {
    expect(normalLabel("Partial")).toBe("Partial");
    expect(normalLabel("Part1")).toBe("1");
    expect(normalLabel("3.1")).toBe("3.1");
  });
});

describe("normalRef", () => {
  it("also drops a leading Q or Question", () => {
    expect(["3", "Q3", "q 3", "Q.3", "Question 3", "question 3:", " Q3. ", "Part 3"].map(normalRef)).toEqual(["3", "3", "3", "3", "3", "3", "3", "3"]);
    expect(normalRef("3-5")).toBe("3-5");
    expect(normalRef("Quiz 2")).toBe("Quiz 2");
  });
});
