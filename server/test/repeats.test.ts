import { describe, expect, it } from "vitest";
import type { Block, Part } from "../src/drill/block.js";
import { fingerprint, isRepeat, REPEAT_AT, similarity } from "../src/drill/repeats.js";

const base = { steps: ["s"], decidingStep: "s" };
const value = (answer: number, prompt = "Find the value."): Part => ({ ...base, label: "a", prompt, kind: "value", answer, unit: "", tolerance: 0.02 });
const expression = (answer: string, prompt = "Write it."): Part => ({ ...base, label: "b", prompt, kind: "expression", answer });
const block = (setup: string, ...parts: Part[]): Block => ({ setup, parts });

describe("fingerprint and similarity", () => {
  it("spans with no digit are notation and are dropped; short spans with a digit are kept", () => {
    const a = block("Let $x$ and $\\mathbf{F}$ be real, with $x_1$.", value(3, "Find $\\iint_S \\mathbf{F}\\cdot\\mathbf{n}\\,dS$."));
    expect(fingerprint(a)).toEqual(["$x_1$"]);
  });

  it("whitespace, \\left \\right, spacing commands and single-character braces are removed; \\dfrac and \\tfrac become \\frac; case is kept; duplicates dropped", () => {
    const part: Part = { ...base, label: "a", prompt: "Evaluate $\\int_{0}^{2} \\dfrac{x}{3} \\, dx$.", kind: "choice", choices: ["$\\left( a + 1 \\right)$", "$X2$", "$x2$"], correct: 0, mistakes: [null, "m", "n"] };
    const b = block("Region $x ^ {2} + y ^ 2 = 1$ and $\\int_0^2 \\tfrac x3 \\; dx$.", part, expression("$\\sin\\ 2x$"));
    expect(fingerprint(b).sort()).toEqual(["$(a+1)$", "$X2$", "$\\int_0^2\\fracx3dx$", "$\\sin2x$", "$x2$", "$x^2+y^2=1$"].sort());
  });

  it("spans that are only a number are dropped; spans like $12\\pi$, $x=2$ and $0\\le x\\le2$ are kept", () => {
    const a = block("Take $1$, $-2$, $0.5$, $+3$, $12\\pi$, $x=2$, $0 \\le x \\le 2$.", value(3));
    expect(fingerprint(a).sort()).toEqual(["$0\\lex\\le2$", "$12\\pi$", "$x=2$"].sort());
  });

  it("two blocks sharing only the choices $1$, $2$, $4$ have similarity 0 and are not a repeat", () => {
    const choices = (extra: string): Part => ({ ...base, label: "a", prompt: `Pick ${extra}.`, kind: "choice", choices: ["$1$", "$2$", "$3$", "$4$"], correct: 2, mistakes: ["a", "b", null, "d"] });
    const a = block("Setup one.", choices("$x=5$"));
    const b = block("Setup two.", choices("$y=6$"));
    expect(similarity(fingerprint(a), fingerprint(b))).toBe(0);
    expect(isRepeat(a, [b])).toEqual({ repeat: false, of: null, score: 0 });
  });

  it("$X$ and $x$ are different spans", () => {
    expect(fingerprint(block("Take $X1$.", value(3)))).not.toEqual(fingerprint(block("Take $x1$.", value(3))));
  });

  it("similarity is the Jaccard index, and 0 for two empty sets", () => {
    expect(similarity(["aaaa", "bbbb"], ["bbbb", "cccc"])).toBeCloseTo(1 / 3);
    expect(similarity([], [])).toBe(0);
  });
});

describe("isRepeat", () => {
  const original = block(
    "Compute $\\int_0^2 \\frac{x^2}{3} \\, dx$ over the region $0 \\le x \\le 2$.",
    value(4, "Evaluate $\\int_0^2 \\frac{x^2}{3} \\, dx$."),
  );

  it("two blocks with the same integrals and different wording are a repeat", () => {
    const reworded = block("Find the value of $\\int_0^2 \\frac{x^2}{3} \\, dx$ given $0 \\le x \\le 2$.", value(4));
    const result = isRepeat(reworded, [block("unrelated $z^3 + 1 = 0$ and $q = 5$", value(9)), original]);
    expect(result.repeat).toBe(true);
    expect(result.of).toBe(1);
    expect(result.score).toBeGreaterThanOrEqual(REPEAT_AT);
  });

  it("\\dfrac, \\left( \\right) and brace differences do not hide a repeat", () => {
    const rewritten = block(
      "Compute $\\int_{0}^{2} \\dfrac{x^{2}}{3} \\, dx$ over the region $0 \\le x \\le {2}$.",
      value(4, "Evaluate $\\int_{0}^{2} \\dfrac{x^{2}}{3} \\, dx$."),
    );
    expect(isRepeat(rewritten, [original])).toMatchObject({ repeat: true, of: 0 });
    const left = block("Take $\\left(x+1\\right)^2 = 9$ and $y = 12$.", value(3));
    const plain = block("Take $(x+1)^2 = 9$ and $y = 12$.", value(3));
    expect(isRepeat(left, [plain]).repeat).toBe(true);
  });

  it("blocks sharing only digit-free notation are not repeats, even with every such span equal", () => {
    const a = block("Let $\\mathbf{F}$ be a field; find $\\iint_S \\mathbf{F}\\cdot\\mathbf{n}\\,dS$ for $x^2 + y^2 = 4$.", value(7));
    const b = block("Let $\\mathbf{F}$ be a field; find $\\iint_S \\mathbf{F}\\cdot\\mathbf{n}\\,dS$ for $x^2 + y^2 = 9$.", value(8));
    expect(isRepeat(a, [b]).repeat).toBe(false);
  });

  it("the same shape with a different integrand and limits is not a repeat", () => {
    const other = block("Compute $\\int_1^5 (x+y)^2 \\, dx$ over $1 \\le x \\le 5$.", value(70, "Evaluate $\\int_1^5 (x+y)^2 \\, dx$."));
    const result = isRepeat(original, [other]);
    expect(result).toEqual({ repeat: false, of: null, score: expect.any(Number) });
    expect(result.score).toBeLessThan(REPEAT_AT);
  });

  it("the same distinctive value answer with completely renamed variables is a repeat", () => {
    const a = block("A body with $a = 3$ and $b = 7$.", value(5 / 4));
    const b = block("A beam with $p = 11$ and $q = 13$.", value(1.25));
    expect(isRepeat(a, [b])).toMatchObject({ repeat: true, of: 0, score: 0 });
    // Different answer: not a repeat.
    expect(isRepeat(a, [block(b.setup, value(1.5))]).repeat).toBe(false);
    // The answers must match element by element and in length.
    expect(isRepeat(a, [block(b.setup, value(1.25), value(3))]).repeat).toBe(false);
    expect(isRepeat(block(a.setup, value(3), value(1.25)), [block(b.setup, value(1.25), value(3))]).repeat).toBe(false);
  });

  it("equal answers that are all 0, 0.5, 1 or 2 are not a repeat by the answers rule", () => {
    const a = block("Take $a = 3$ and $b = 7$.", value(0), value(1), value(-2), value(0.5));
    const b = block("Take $p = 11$ and $q = 13$.", value(0), value(1), value(2), value(0.5));
    expect(isRepeat(a, [b]).repeat).toBe(false);
    expect(isRepeat(block(a.setup, value(0), value(1)), [block(b.setup, value(0), value(1))]).repeat).toBe(false);
  });

  it("equal long expression answers are a repeat, short ones are not", () => {
    const a = block("Take $a = 3$.", expression("\\frac{x^3}{3} + 2x"));
    const b = block("Take $p = 11$.", expression("\\frac{x^{3}}{3}+2 x"));
    expect(isRepeat(a, [b]).repeat).toBe(true);
    expect(isRepeat(block(a.setup, expression("x^2 + 1")), [block(b.setup, expression("x^2+1"))]).repeat).toBe(false);
  });

  it("choice and self-marked parts do not count as answers", () => {
    const self: Part = { ...base, label: "c", prompt: "Explain.", kind: "self_marked", answer: "a long enough answer text" };
    expect(isRepeat(block("Take $a = 3$.", self), [block("Take $p = 11$.", self)]).repeat).toBe(false);
  });

  it("a block with a single digit-bearing span equal to an earlier block's is not a repeat by similarity alone", () => {
    const a = block("Take $f(x) = x^3 + 2x$ and $\\mathbf{F}$.", value(7));
    const b = block("Take $f(x) = x^3 + 2x$ and $\\mathbf{G}$.", value(8));
    expect(similarity(fingerprint(a), fingerprint(b))).toBe(1);
    expect(isRepeat(a, [b]).repeat).toBe(false);
  });

  it("an empty earlier list is never a repeat", () => {
    expect(isRepeat(original, [])).toEqual({ repeat: false, of: null, score: 0 });
  });
});
