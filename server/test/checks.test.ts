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

    it("short written answers are not looked for", () => {
      expect(checkBlock(block([choice({ hints: ["one", "two", "three", "Compare $4$ with the others."] })]), ctx())).toEqual([]);
      expect(checkBlock(block([text({ answer: "$2x$", hints: ["one", "two", "three", "Start from $2x$."] })]), ctx())).toEqual([]);
    });

    it("a short wrong choice, or one that is part of the right one, does not excuse a rung that states the answer", () => {
      const leak = "The answer is it speeds up.";
      const part = (choices: string[], rung = leak) => choice({ choices, correct: 0, mistakes: [null, ...choices.slice(1).map(() => "slip")], hints: ["one", "two", "three", rung] });
      // "$s$" is in "speeds", "it" and "up" are in the answer itself.
      expect(checkBlock(block([part(["It speeds up", "$s$", "It slows down"])]), ctx())).toEqual(["part a hint 4 states the answer"]);
      expect(checkBlock(block([part(["It speeds up", "speeds", "It stops"])]), ctx())).toEqual(["part a hint 4 states the answer"]);
      expect(checkBlock(block([part(["It speeds up", "up", "It"])]), ctx())).toEqual(["part a hint 4 states the answer"]);
      // Weighing two full choices still passes, also when the other one contains the right one.
      expect(checkBlock(block([part(["It speeds up", "It slows down", "$s$"], "Does the force make it so that it speeds up, or that it slows down?")]), ctx())).toEqual([]);
      expect(checkBlock(block([part(["It speeds up", "It speeds up twice as fast", "$s$"], "Ask whether it speeds up twice as fast, or by less.")]), ctx())).toEqual([]);
    });

    it("a rung of a value part must not hold the answer's number", () => {
      const out = (answer: number, rung: string, over: Partial<ValuePart> = {}) =>
        checkBlock(block([value({ answer, hints: ["one", "two", "three", rung], ...over })]), ctx());
      const stated = ["part b hint 4 states the answer"];
      expect(out(12.5, "The answer is 12.5 m.")).toEqual(stated);
      expect(out(12.5, "You should reach $12.50\\,\\text{m}$.")).toEqual(stated);
      expect(out(12.5, "That gives $x = 12.5$.")).toEqual(stated);
      expect(out(-12.5, "Its size is 12.5.")).toEqual(stated);
      expect(out(12345, "You should reach 12345.")).toEqual(stated);
      expect(out(12500000, "It comes to $1.25 \\times 10^{7}$ m.")).toEqual(stated);
      // Rounded from the answer, with three digits or more.
      expect(out(12.4587, "So $x \\approx 12.5$ m.")).toEqual(stated);
      expect(out(12.4587, "About 12 m, roughly.")).toEqual([]);
      // A small whole number only with the unit right after it.
      expect(out(2, "The answer is 2 m.")).toEqual(stated);
      expect(out(2, "It is $2\\,\\text{m}$ long.")).toEqual(stated);
      expect(out(2, "Split the motion into 2 stages and treat each on its own.")).toEqual([]);
      expect(out(2, "Use 2 more steps.")).toEqual([]);
      expect(out(2, "The answer is 2.", { unit: "" })).toEqual([]);
      expect(out(0, "Set the net force to 0 and solve.")).toEqual([]);
    });

    it("a rung of a value part may use other numbers, and any number the student was given", () => {
      const out = (answer: number, rung: string, setup?: string, prompt = "Find $x$.") =>
        checkBlock(block([value({ answer, prompt, hints: ["one", "two", "three", rung] })], setup), ctx());
      expect(out(12.5, "Use $g = 9.81$ and the length 25 from the setup; halve it.", "A rod of length 25 m.")).toEqual([]);
      // The answer happens to equal a number in the setup or the prompt: repeating that number gives nothing away.
      expect(out(25, "Start from the length 25 m.", "A rod of length 25 m.")).toEqual([]);
      expect(out(40, "The 40 N force acts along the rod.", "A rod.", "A force of 40 N acts. Find the tension.")).toEqual([]);
      // Part of a name, a power or another number is not the number.
      expect(out(12, "Compare $v_{12}$ with $v_1$, and note $x^{12}$ grows fast; T12 is not needed; 0.12 and 12.7 are other numbers.")).toEqual([]);
      expect(out(125, "Use 12.5 and 1250, then 1.25.")).toEqual([]);
    });

    it("a rung of a choice part must not say which choice is right by its place or letter", () => {
      const out = (rung: string) => checkBlock(block([choice({ hints: ["one", "two", "three", rung] })]), ctx());
      const stated = ["part a hint 4 states the answer"];
      for (const rung of [
        "Choice B is what you get.", "So option 3 must be it.", "The second option is correct.", "The last choice is the answer.", "The answer is B.",
        "The correct choice is (c).", "The right option is 2.", "The answer is the third one.",
      ]) expect(out(rung), rung).toEqual(stated);
      for (const rung of [
        "Choice B is not possible, since energy would not be conserved.", "The first option is to use energy; the second is to use forces.",
        "The answer is a vector, so think about direction.", "Ask what each choice assumes about friction.", "The answer is between the two extremes.",
      ]) expect(out(rung), rung).toEqual([]);
    });
  });
});
