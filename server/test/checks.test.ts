import { describe, expect, it } from "vitest";
import type { Block, ChoicePart, Part, ValuePart } from "../src/drill/block.js";
import { checkBlock } from "../src/drill/checks.js";
import type { Kind } from "../src/types.js";

const kinds: Kind[] = ["choice", "value", "expression", "self_marked"];
const ctx = (over: Partial<{ kinds: Kind[]; hasFigure: boolean; slots: string[] }> = {}) => ({ kinds, hasFigure: false, slots: [], ...over });
const choice = (over: Partial<ChoicePart> = {}): ChoicePart => ({
  label: "a", prompt: "Which is larger?", steps: ["compare"], decidingStep: "compare", kind: "choice",
  choices: ["$2$", "$3$", "$4$"], correct: 2, mistakes: ["slip", "slip", null], ...over,
});
const value = (over: Partial<ValuePart> = {}): ValuePart => ({
  label: "b", prompt: "Find $x$.", steps: ["solve"], decidingStep: "solve", kind: "value", answer: 4, unit: "m", tolerance: 0.02, ...over,
});
const block = (parts: Part[], setup = "A setup with $x$."): Block => ({ setup, parts });

describe("checkBlock", () => {
  it("passes a sound block", () => {
    expect(checkBlock(block([choice(), value()]), ctx())).toEqual([]);
  });

  it("rule 1: fewer than two choices, or equal choices", () => {
    const few = checkBlock(block([choice({ choices: ["$2$"], correct: 0, mistakes: [null] })]), ctx());
    expect(few).toHaveLength(1);
    expect(few[0]).toContain("a");
    const same = checkBlock(block([choice({ choices: ["$2$", "  $2$ ", "$4$"] })]), ctx());
    expect(same).toHaveLength(1);
    expect(same[0]).toContain("a");
    expect(checkBlock(block([choice({ choices: ["$2$", "$2   3$", "$2 3$"] })]), ctx())).toHaveLength(1);
  });

  it("rule 2: the prompt lists its own choices, reported once", () => {
    const byText = checkBlock(block([choice({ prompt: "Is it $2$ or $3$?" })]), ctx());
    expect(byText).toHaveLength(1);
    expect(byText[0]).toContain("a");
    const byMarkers = checkBlock(block([choice({ prompt: "Pick one.\n(a) first (b) second" })]), ctx());
    expect(byMarkers).toHaveLength(1);
    const both = checkBlock(block([choice({ prompt: "(a) $2$ or (b) $3$" })]), ctx());
    expect(both).toHaveLength(1);
    expect(checkBlock(block([choice({ prompt: "Which is larger than $2$?" })]), ctx())).toEqual([]);
    expect(checkBlock(block([choice({ prompt: "A) first B. second" })]), ctx())).toHaveLength(1);
  });

  it("rule 3: a kind outside the allowed kinds", () => {
    const out = checkBlock(block([choice(), value()]), ctx({ kinds: ["choice"] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("b");
  });

  it("rule 4: e-notation, but not words or TeX", () => {
    for (const text of ["Take $6.0e-6$ m", "speed 3E8", "about 2e+3 units", "1e5"]) {
      const out = checkBlock(block([value({ prompt: text })]), ctx());
      expect(out, text).toHaveLength(1);
      expect(out[0]).toContain("b");
    }
    for (const text of ["$e^{-2}$", "$2e^{x}$", "the 2eV gap", "see 3e", "area x2e3", "2e3x", "one hundred and one e"]) {
      expect(checkBlock(block([value({ prompt: text })]), ctx()), text).toEqual([]);
    }
    expect(checkBlock(block([value()], "Mass 6.0e-6 kg"), ctx())).toHaveLength(1);
  });

  it("rule 5: unbalanced dollar signs, ignoring escaped ones", () => {
    const out = checkBlock(block([value({ prompt: "Find $x." })]), ctx());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("b");
    expect(checkBlock(block([value({ prompt: "Costs \\$5 and $x$." })]), ctx())).toEqual([]);
    expect(checkBlock(block([value({ steps: ["$a$", "$b$ and $c"] })]), ctx())).toHaveLength(1);
  });

  it("rule 6: figure words without a figure", () => {
    for (const text of ["See the Figure.", "as is shown here", "the pictured beam", "a diagram of it", "the graph above", "the plot above"]) {
      const out = checkBlock(block([value({ prompt: text })]), ctx());
      expect(out, text).toHaveLength(1);
      expect(out[0]).toContain("b");
    }
    expect(checkBlock(block([value({ prompt: "A configuration of a graph." })]), ctx())).toEqual([]);
    expect(checkBlock(block([value({ prompt: "as is shown in the figure" })]), ctx({ hasFigure: true }))).toEqual([]);
  });

  it("rule 7: slot labels are each used once", () => {
    const slots = ["$A$", "$B$", "$C$"];
    const good = choice({ choices: ["$C$", "$A$", "$B$"] });
    expect(checkBlock(block([good]), ctx({ slots }))).toEqual([]);
    const few = checkBlock(block([choice({ choices: ["$A$", "$B$"], correct: 1, mistakes: ["slip", null] })]), ctx({ slots }));
    expect(few).toHaveLength(1);
    expect(few[0]).toContain("a");
    expect(checkBlock(block([choice()]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([good]), ctx({ slots: [] }))).toEqual([]);
  });

  it("rule 8: tolerance above 0 and at most 0.2", () => {
    for (const tolerance of [0, -0.1, 0.21]) {
      const out = checkBlock(block([value({ tolerance })]), ctx());
      expect(out, String(tolerance)).toHaveLength(1);
      expect(out[0]).toContain("b");
    }
    expect(checkBlock(block([value({ tolerance: 0.2 })]), ctx())).toEqual([]);
  });

  it("does not scan mistake names", () => {
    expect(checkBlock(block([choice({ mistakes: ["used $ and 3e8 shown", "x", null] })]), ctx())).toEqual([]);
  });
});
