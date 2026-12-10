import { describe, expect, it } from "vitest";
import type { Block, Part } from "../src/drill/block.js";
import { fingerprint, isRepeat, REPEAT_AT, similarity } from "../src/drill/repeats.js";

const base = { steps: ["s"], decidingStep: "s" };
const value = (answer: number, prompt = "Find the value."): Part => ({ ...base, label: "a", prompt, kind: "value", answer, unit: "", tolerance: 0.02 });
const expression = (answer: string, prompt = "Write it."): Part => ({ ...base, label: "b", prompt, kind: "expression", answer });
const block = (setup: string, ...parts: Part[]): Block => ({ setup, parts });

describe("fingerprint and similarity", () => {
  it("spans shorter than 4 characters are ignored, so sharing $x$ and $y$ is not similarity", () => {
    const a = block("Let $x$ and $y$ be real.", value(1, "Find $x$."));
    const b = block("Take $x$ and $y$ again.", value(2, "Find $y$."));
    expect(fingerprint(a)).toEqual([]);
    expect(similarity(fingerprint(a), fingerprint(b))).toBe(0);
  });

  it("whitespace is removed, case folded and duplicates dropped, across setup, prompts, choices and answers", () => {
    const part: Part = { ...base, label: "a", prompt: "Evaluate $\\int_0^1 X dx$.", kind: "choice", choices: ["$a + b + c$", "$A+B+C$"], correct: 0, mistakes: [null, "m"] };
    const b = block("Region $x ^ 2 + y ^ 2 = 1$.", part, expression("$\\sin 2x$"));
    expect(fingerprint(b).sort()).toEqual(["$\\int_0^1xdx$", "$\\sin2x$", "$a+b+c$", "$x^2+y^2=1$"].sort());
  });

  it("similarity is the Jaccard index, and 0 for two empty sets", () => {
    expect(similarity(["aaaa", "bbbb"], ["bbbb", "cccc"])).toBeCloseTo(1 / 3);
    expect(similarity([], [])).toBe(0);
  });
});

describe("isRepeat", () => {
  const integral = (limit: number, wording: string) =>
    block(`${wording} $\\iint_R x y \\, dA$ where $R$ is $0 \\le x \\le ${limit}$.`, value(4, `Evaluate $\\iint_R x y \\, dA$ with $0 \\le x \\le ${limit}$.`));

  it("two blocks with the same integrals and different wording are a repeat", () => {
    const result = isRepeat(integral(2, "Compute"), [block("unrelated $z^3 + 1 = 0$", value(9)), integral(2, "Find the value of")]);
    expect(result.repeat).toBe(true);
    expect(result.of).toBe(1);
    expect(result.score).toBeGreaterThanOrEqual(REPEAT_AT);
  });

  it("the same shape with a different integrand and limits is not a repeat", () => {
    const other = block("Compute $\\iint_R (x+y)^2 \\, dA$ where $R$ is $1 \\le x \\le 5$.", value(70, "Evaluate $\\iint_R (x+y)^2 \\, dA$ with $1 \\le x \\le 5$."));
    const result = isRepeat(integral(2, "Compute"), [other]);
    expect(result).toEqual({ repeat: false, of: null, score: expect.any(Number) });
    expect(result.score).toBeLessThan(REPEAT_AT);
  });

  it("equal value answers with similarity 0.3 or more are a repeat; equal answers on unrelated maths are not", () => {
    // Shares 1 of 3 spans: similarity 1/3, below 0.6.
    const a = block("Take $f(x)=x^3+2x$ and $g(x)=e^{2x}$.", value(6.5), expression("ab c"));
    const b = block("Take $f(x)=x^3+2x$ and $h(x)=\\ln(x+1)$.", value(6.5 * (1 + 1e-12)), expression("a bc"));
    const r = isRepeat(a, [b]);
    expect(r.score).toBeCloseTo(1 / 3);
    expect(r.repeat).toBe(true);
    // Different answer: same similarity, not a repeat.
    expect(isRepeat(a, [block(b.setup, value(7), expression("abc"))]).repeat).toBe(false);
    // Different number of answers: not a repeat.
    expect(isRepeat(a, [block(b.setup, value(6.5))]).repeat).toBe(false);
    // Same answers but unrelated maths.
    expect(isRepeat(a, [block("Take $q(t)=\\cos^2 t$.", value(6.5), expression("abc"))])).toMatchObject({ repeat: false, score: 0 });
  });

  it("choice and self-marked parts do not count as answers, and a block with none uses similarity alone", () => {
    const self: Part = { ...base, label: "c", prompt: "Explain.", kind: "self_marked", answer: "anything" };
    const a = block("Take $f(x)=x^3+2x$ and $g(x)=e^{2x}$.", self);
    const b = block("Take $f(x)=x^3+2x$ and $h(x)=\\ln(x+1)$.", self);
    expect(isRepeat(a, [b]).repeat).toBe(false);
  });

  it("an empty earlier list is never a repeat", () => {
    expect(isRepeat(integral(2, "Compute"), [])).toEqual({ repeat: false, of: null, score: 0 });
  });
});
