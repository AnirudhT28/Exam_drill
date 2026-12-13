import { describe, expect, it } from "vitest";
import type { Block, ChoicePart, ExpressionPart, Part, ValuePart } from "../src/drill/block.js";
import { checkBlock } from "../src/drill/checks.js";
import type { Kind } from "../src/types.js";

const kinds: Kind[] = ["choice", "value", "expression", "self_marked"];
const ctx = (over: Partial<{ kinds: Kind[]; hasFigure: boolean; slots: string[] }> = {}) => ({ kinds, hasFigure: false, slots: [], ...over });
const hints = ["Look at $x$.", "A comparison.", "Ordering of reals.", "Write both down."];
const choice = (over: Partial<ChoicePart> = {}): ChoicePart => ({
  label: "a", prompt: "Which is larger?", steps: ["compare"], decidingStep: "compare", hints, kind: "choice",
  choices: ["$2$", "$3$", "$4$"], correct: 2, mistakes: ["slip", "slip", null], ...over,
});
const value = (over: Partial<ValuePart> = {}): ValuePart => ({
  label: "b", prompt: "Find $x$.", steps: ["solve"], decidingStep: "solve", hints, kind: "value", answer: 4, unit: "m", tolerance: 0.02, ...over,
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
    const byMarkers = checkBlock(block([choice({ prompt: "Pick one: (a) 4.0 m (b) 6.0 m" })]), ctx());
    expect(byMarkers).toHaveLength(1);
    const both = checkBlock(block([choice({ prompt: "(a) $2$ or (b) $3$ and $4$ and $3$" })]), ctx());
    expect(both).toHaveLength(1);
    const quoted = checkBlock(block([choice({ choices: ["red car", "blue car", "green car"], mistakes: ["m", "m", null], prompt: "Is it a red car or a blue car?" })]), ctx());
    expect(quoted).toHaveLength(1);
    expect(quoted[0]).toContain("a");
  });

  it("rule 2: ordinary prompts pass", () => {
    const pass = (choices: string[], prompt: string) => {
      const mistakes = choices.map((_, i) => (i === choices.length - 1 ? null : "m"));
      expect(checkBlock(block([choice({ choices, mistakes, correct: choices.length - 1, prompt })]), ctx()), prompt).toEqual([]);
    };
    pass(["$x$", "$y$"], "Let $x$ and $y$ be reals. Which is larger?");
    pass(["$0$", "$1$"], "Let $X$ take values $0$ and $1$.");
    pass(["2", "3"], "A sample of 20 from year 2021.");
    pass(["No", "Yes"], "Note: is it so?");
    pass(["$2$", "$3$"], "A line through A and B. Find C. Then D.");
    pass(["$2$", "$3$"], "Which is larger than $2$? A) is a label (a) only.");
  });

  it("rule 3: a kind outside the allowed kinds", () => {
    const out = checkBlock(block([choice(), value()]), ctx({ kinds: ["choice"] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("b");
  });

  it("rule 4: e-notation, but not words or TeX", () => {
    for (const text of ["Take 6.0e-6 T", "speed 3E8 m/s", "about 2e+3 units", "1e5"]) {
      const out = checkBlock(block([value({ prompt: text })]), ctx());
      expect(out, text).toHaveLength(1);
      expect(out[0]).toContain("b");
    }
    for (const text of ["$2e-2$", "$4e-1\\pi$", "$e^{-2}$", "$2e^{x}$", "the 2eV gap", "see 3e", "area x2e3", "2e3x", "one hundred and one e"]) {
      expect(checkBlock(block([value({ prompt: text })]), ctx()), text).toEqual([]);
    }
    expect(checkBlock(block([value()], "Mass 6.0e-6 kg"), ctx())).toHaveLength(1);
  });

  it("rule 5: unbalanced dollar signs, ignoring escaped ones", () => {
    const out = checkBlock(block([value({ prompt: "Find $x." })]), ctx());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("b");
    expect(checkBlock(block([value({ prompt: "Costs \\$5 and $x$." })]), ctx())).toEqual([]);
    expect(checkBlock(block([value({ prompt: "a \\\\$x$" })]), ctx())).toEqual([]);
    expect(checkBlock(block([value({ steps: ["$a$", "$b$ and $c"] })]), ctx())).toHaveLength(1);
  });

  it("rule 6: figure references without a figure", () => {
    for (const text of ["See the figure.", "Use figure above.", "as shown here", "the pictured beam", "as shown in the figure", "the graph above", "plot shown", "shown below"]) {
      const out = checkBlock(block([value({ prompt: text })]), ctx());
      expect(out, text).toHaveLength(1);
      expect(out[0]).toContain("b");
    }
    for (const text of ["It can be shown that $x>0$.", "shown in Table 1", "3 significant figure", "a tree diagram", "a Venn diagram"]) {
      expect(checkBlock(block([value({ prompt: text })]), ctx()), text).toEqual([]);
    }
    expect(checkBlock(block([value({ steps: ["as shown in the figure"], decidingStep: "the figure" })]), ctx())).toEqual([]);
    expect(checkBlock(block([value()], "As shown in the figure"), ctx())).toHaveLength(1);
    expect(checkBlock(block([value({ prompt: "as shown in the figure" })]), ctx({ hasFigure: true }))).toEqual([]);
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

  it("rule 7: a choice names a slot when it is the slot or ends with it after a space", () => {
    const slots = ["1", "2", "3", "4", "5", "6"];
    const part = (choices: string[]) => choice({ choices, correct: 0, mistakes: choices.map((_, i) => (i === 0 ? null : "slip")) });
    const solids = slots.map((s) => `Solid ${s}`);
    expect(checkBlock(block([part(solids)]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part([...solids].reverse().map((c) => c.toLowerCase()))]), ctx({ slots }))).toEqual([]);
    const missing = checkBlock(block([part(solids.slice(0, 5))]), ctx({ slots }));
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("part a");
    const repeated = checkBlock(block([part([...solids.slice(0, 5), "Shape 1"])]), ctx({ slots }));
    expect(repeated).toHaveLength(1);
    expect(repeated[0]).toContain("part a");
    expect(checkBlock(block([part(slots)]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part(["1", "2", "3", "4", "5"])]), ctx({ slots }))).toHaveLength(1);
    // Ordinary choices are not a slot part, even when some of them end with a slot.
    expect(checkBlock(block([part(["$2$", "$3$", "$4$"])]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part(["Solid 1", "Solid 2", "a cube"])]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part(["Solid1", "Solid2", "Solid3", "Solid4", "Solid5", "Solid6"])]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part(["Graph A", "Graph B"])]), ctx({ slots: ["A", "B"] }))).toEqual([]);
    expect(checkBlock(block([part(["Graph A", "Graph A again"])]), ctx({ slots: ["A", "B"] }))).toEqual([]);
    expect(checkBlock(block([part(["Graph A", "Plot A"])]), ctx({ slots: ["A", "B"] }))).toHaveLength(1);
  });

  it("rule 7: a choice names only the longest slot it ends with", () => {
    const slots = ["B", "A B"];
    const part = (choices: string[]) => choice({ choices, correct: 0, mistakes: choices.map((_, i) => (i === 0 ? null : "slip")) });
    expect(checkBlock(block([part(["Graph A B", "Graph B"])]), ctx({ slots }))).toEqual([]);
    expect(checkBlock(block([part(["Graph A B", "Plot A B"])]), ctx({ slots }))).toHaveLength(1);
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

  describe("hints", () => {
    const text = (over: Partial<ExpressionPart> = {}): ExpressionPart => ({
      label: "c", prompt: "Differentiate.", steps: ["d"], decidingStep: "d", hints, kind: "expression", answer: "$3x^2 + 1$", ...over,
    });

    it("a part needs exactly four rungs, none empty", () => {
      for (const given of [undefined, [], hints.slice(0, 3), [...hints, "a fifth"]]) {
        const out = checkBlock(block([value({ hints: given })]), ctx());
        expect(out, JSON.stringify(given)).toEqual([`part b has ${given?.length ?? 0} hints; it must have exactly 4`]);
      }
      expect(checkBlock(block([value({ hints: ["one", "two", "  ", "four"] })]), ctx())).toEqual(["part b hint 3 is empty"]);
    });

    it("a rung is read like the prompt: TeX numbers, balanced $ signs, no figure that is not there", () => {
      expect(checkBlock(block([value({ hints: ["Use 3e8 here.", "two", "three", "four"] })]), ctx())).toHaveLength(1);
      expect(checkBlock(block([value({ hints: ["one", "Find $x.", "three", "four"] })]), ctx())).toHaveLength(1);
      const figure = ["Look at the slope shown in the figure.", "two", "three", "four"];
      expect(checkBlock(block([value({ hints: figure })]), ctx())).toEqual(["part b hint 1 refers to a figure that does not exist"]);
      expect(checkBlock(block([value({ hints: figure })]), ctx({ hasFigure: true }))).toEqual([]);
    });

    it("a rung must not state a written answer, whatever the case, spacing or $ signs", () => {
      const leak = ["one", "two", "three", "So the derivative is  $3X^2 + 1$."];
      expect(checkBlock(block([text({ hints: leak })]), ctx())).toEqual(["part c hint 4 states the answer"]);
      expect(checkBlock(block([{ ...text({ hints: leak }), kind: "self_marked" }]), ctx())).toEqual(["part c hint 4 states the answer"]);
      expect(checkBlock(block([text({ hints: ["one", "two", "three", "Differentiate $x^3$ first to get $3x^2$."] })]), ctx())).toEqual([]);
    });

    it("a rung must not name the correct choice, unless it names a wrong one too", () => {
      const part = (rung: string) => choice({
        choices: ["increasing", "decreasing", "constant"], correct: 0, mistakes: [null, "slip", "slip"], hints: ["one", "two", "three", rung],
      });
      expect(checkBlock(block([part("The slope is positive, so it is increasing.")]), ctx())).toEqual(["part a hint 4 states the answer"]);
      expect(checkBlock(block([part("Decide whether it is increasing or decreasing from the sign of the slope.")]), ctx())).toEqual([]);
      expect(checkBlock(block([part("Find the sign of the slope.")]), ctx())).toEqual([]);
    });

    it("short answers and values are not looked for", () => {
      expect(checkBlock(block([choice({ hints: ["one", "two", "three", "Compare $4$ with the others."] })]), ctx())).toEqual([]);
      expect(checkBlock(block([text({ answer: "$2x$", hints: ["one", "two", "three", "Start from $2x$."] })]), ctx())).toEqual([]);
      expect(checkBlock(block([value({ answer: 12345, hints: ["one", "two", "three", "You should reach 12345."] })]), ctx())).toEqual([]);
    });
  });
});
