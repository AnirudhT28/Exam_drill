import { describe, expect, it } from "vitest";
import { BLOCK_SCHEMA, parseBlock } from "../src/drill/block.js";

type Raw = Record<string, unknown>;

function rawPart(over: Raw = {}): Raw {
  return {
    label: "a", prompt: "Which is right?", kind: "choice", choices: ["$1$", "$2$", "$3$"], correct_choice: 2,
    mistakes: ["forgot the factor", "", "added instead of multiplied"], value: null, unit: "", tolerance: null,
    answer_text: "", steps: ["do it", "finish"], deciding_step: "finish", ...over,
  };
}
const valuePart = (over: Raw = {}) =>
  rawPart({ label: "b", kind: "value", choices: [], correct_choice: null, mistakes: [], value: 4.5, unit: "m", tolerance: 0.05, ...over });
const textPart = (kind: string, over: Raw = {}) =>
  rawPart({ label: "c", kind, choices: [], correct_choice: null, mistakes: [], answer_text: "$x^2$", ...over });
const reply = (parts: Raw[]) => ({ setup: "Let $x$ be real.", parts });

describe("parseBlock", () => {
  it("a well-formed reply becomes a Block with a 0-based correct index and a null mistake at it", () => {
    const result = parseBlock(reply([rawPart(), valuePart(), textPart("expression"), textPart("self_marked", { label: "d", answer_text: "because" })]));
    expect(result).toEqual({
      block: {
        setup: "Let $x$ be real.",
        parts: [
          { kind: "choice", label: "a", prompt: "Which is right?", steps: ["do it", "finish"], decidingStep: "finish",
            choices: ["$1$", "$2$", "$3$"], correct: 1, mistakes: ["forgot the factor", null, "added instead of multiplied"] },
          { kind: "value", label: "b", prompt: "Which is right?", steps: ["do it", "finish"], decidingStep: "finish", answer: 4.5, unit: "m", tolerance: 0.05 },
          { kind: "expression", label: "c", prompt: "Which is right?", steps: ["do it", "finish"], decidingStep: "finish", answer: "$x^2$" },
          { kind: "self_marked", label: "d", prompt: "Which is right?", steps: ["do it", "finish"], decidingStep: "finish", answer: "because" },
        ],
      },
    });
  });

  it("a value part with no tolerance gets 0.02", () => {
    const result = parseBlock(reply([valuePart({ tolerance: null })]));
    expect("block" in result && result.block.parts[0]).toMatchObject({ kind: "value", tolerance: 0.02 });
  });

  it.each<[string, unknown]>([
    ["choice part with one choice", reply([rawPart({ choices: ["$1$"], correct_choice: 1, mistakes: [""] })])],
    ["correct_choice 0", reply([rawPart({ correct_choice: 0 })])],
    ["correct_choice past the last choice", reply([rawPart({ correct_choice: 4 })])],
    ["correct_choice null on a choice part", reply([rawPart({ correct_choice: null })])],
    ["mistakes shorter than choices", reply([rawPart({ mistakes: ["a", ""] })])],
    ["value part with value null", reply([valuePart({ value: null })])],
    ["value part with a non-finite value", reply([valuePart({ value: Number.POSITIVE_INFINITY })])],
    ["expression part with empty answer_text", reply([textPart("expression", { answer_text: "  " })])],
    ["no parts", reply([])],
    ["two parts with the same label", reply([rawPart(), valuePart({ label: "a" })])],
    ["empty prompt", reply([rawPart({ prompt: " " })])],
    ["a wrong choice with no named mistake", reply([rawPart({ mistakes: ["x", "", ""] })])],
    ["an unknown kind", reply([rawPart({ kind: "essay" })])],
    ["no deciding step", reply([rawPart({ deciding_step: "" })])],
    ["a reply that is not an object", "nope"],
  ])("%s is reported as a problem and no block is returned", (_name, input) => {
    const result = parseBlock(input);
    expect("block" in result).toBe(false);
    expect("problems" in result && result.problems.length).toBeGreaterThan(0);
  });

  it("the schema asks for every field of a part", () => {
    const parts = (BLOCK_SCHEMA as any).properties.parts.items;
    expect(parts.required).toEqual(Object.keys(parts.properties));
  });

  it("keeps a part's hint rungs, and a block stored before hints parses with none", () => {
    const hints = ["look here", "what kind", "the rule", "first step"];
    const withHints = parseBlock(reply([valuePart({ hints })]));
    expect("block" in withHints && withHints.block.parts[0]!.hints).toEqual(hints);
    const older = parseBlock(reply([valuePart()]));
    expect("block" in older && "hints" in older.block.parts[0]!).toBe(false);
    expect("block" in parseBlock(reply([valuePart({ hints: null })]))).toBe(true);
    expect(parseBlock(reply([valuePart({ hints: "look here" })]))).toEqual({ problems: ["part 1: hints must be a list of texts"] });
    expect((BLOCK_SCHEMA as any).properties.parts.items.required).toContain("hints");
  });
});
