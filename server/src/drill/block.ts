export type Difficulty = "easy" | "exam" | "stretch";
/** How many hint rungs a part has: where to look, what kind of problem, the rule by name, the first step. */
export const HINT_RUNGS = 4;
/** The first rung that counts as help: from the rule's name on, the block was answered "with a hint". */
export const HELP_RUNG = 3;
/** `hints` is the part's hint rungs in order; absent on blocks stored before hints were written. */
export type PartBase = { label: string; prompt: string; steps: string[]; decidingStep: string; hints?: string[] };
/** `correct` is 0-based; `mistakes[i]` is null at the correct index. */
export type ChoicePart = PartBase & { kind: "choice"; choices: string[]; correct: number; mistakes: Array<string | null> };
/** `tolerance` is relative. */
export type ValuePart = PartBase & { kind: "value"; answer: number; unit: string; tolerance: number };
export type ExpressionPart = PartBase & { kind: "expression"; answer: string };
export type SelfMarkedPart = PartBase & { kind: "self_marked"; answer: string };
export type Part = ChoicePart | ValuePart | ExpressionPart | SelfMarkedPart;
export type Block = { setup: string; parts: Part[] };

export const DEFAULT_TOLERANCE = 0.02;

const PART_PROPERTIES = {
  label: { type: "string" },
  prompt: { type: "string" },
  kind: { type: "string", enum: ["choice", "value", "expression", "self_marked"] },
  choices: { type: "array", items: { type: "string" } },
  correct_choice: { type: ["integer", "null"] },
  mistakes: { type: "array", items: { type: "string" } },
  value: { type: ["number", "null"] },
  unit: { type: "string" },
  tolerance: { type: ["number", "null"] },
  answer_text: { type: "string" },
  steps: { type: "array", items: { type: "string" } },
  deciding_step: { type: "string" },
  hints: { type: "array", items: { type: "string" } },
};

/** The structured-output schema is flat: it cannot branch on kind. */
export const BLOCK_SCHEMA: object = {
  type: "object",
  properties: {
    setup: { type: "string" },
    parts: {
      type: "array",
      items: { type: "object", properties: PART_PROPERTIES, required: Object.keys(PART_PROPERTIES), additionalProperties: false },
    },
  },
  required: ["setup", "parts"],
  additionalProperties: false,
};

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

function parsePart(raw: unknown, at: string, problems: string[]): Part | null {
  const before = problems.length;
  const bad = (why: string) => problems.push(`${at}: ${why}`);
  if (!isObject(raw)) {
    bad("is not an object");
    return null;
  }
  if (!isText(raw.label)) bad("has no label");
  if (!isText(raw.prompt)) bad("has an empty prompt");
  if (!isStrings(raw.steps) || raw.steps.filter((s) => s.trim() !== "").length === 0) bad("has no worked steps");
  if (!isText(raw.deciding_step)) bad("has no deciding step");
  // A block stored before hints were written has none; how many a new block must have is a check, not part of the form.
  if (raw.hints != null && !isStrings(raw.hints)) bad("hints must be a list of texts");
  const base: PartBase = {
    label: String(raw.label ?? ""), prompt: String(raw.prompt ?? ""),
    steps: isStrings(raw.steps) ? raw.steps : [], decidingStep: String(raw.deciding_step ?? ""),
    ...(isStrings(raw.hints) ? { hints: raw.hints } : {}),
  };

  let part: Part | null = null;
  switch (raw.kind) {
    case "choice": {
      const { choices, mistakes, correct_choice: pick } = raw;
      if (!isStrings(choices) || choices.length < 2 || choices.some((c) => c.trim() === "")) {
        bad("a choice part needs at least two non-empty choices");
      } else if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 1 || pick > choices.length) {
        bad(`correct_choice ${String(pick)} is not a position from 1 to ${choices.length}`);
      } else if (!isStrings(mistakes) || mistakes.length !== choices.length) {
        bad("mistakes must have one entry per choice");
      } else {
        const correct = pick - 1;
        mistakes.forEach((m, i) => {
          if (i === correct && m.trim() !== "") bad(`the correct choice ${pick} has a named mistake`);
          if (i !== correct && m.trim() === "") bad(`wrong choice ${i + 1} has no named mistake`);
        });
        part = { ...base, kind: "choice", choices, correct, mistakes: mistakes.map((m, i) => (i === correct ? null : m)) };
      }
      break;
    }
    case "value": {
      const { value, tolerance } = raw;
      if (typeof value !== "number" || !Number.isFinite(value)) bad("a value part needs a finite value");
      else if (tolerance != null && (typeof tolerance !== "number" || !Number.isFinite(tolerance) || tolerance < 0)) {
        bad("tolerance must be a non-negative number");
      } else {
        part = { ...base, kind: "value", answer: value, unit: typeof raw.unit === "string" ? raw.unit : "", tolerance: (tolerance as number | null | undefined) ?? DEFAULT_TOLERANCE };
      }
      break;
    }
    case "expression":
    case "self_marked":
      if (!isText(raw.answer_text)) bad(`a ${raw.kind} part needs answer_text`);
      else part = { ...base, kind: raw.kind, answer: raw.answer_text };
      break;
    default:
      bad(`unknown kind ${JSON.stringify(raw.kind)}`);
  }
  return problems.length === before ? part : null;
}

/** Turns the model's flat reply into a Block, or lists every reason it cannot. */
export function parseBlock(reply: unknown): { block: Block } | { problems: string[] } {
  if (!isObject(reply)) return { problems: ["the reply is not an object"] };
  const problems: string[] = [];
  if (typeof reply.setup !== "string") problems.push("setup is missing");
  if (!Array.isArray(reply.parts) || reply.parts.length === 0) return { problems: [...problems, "the block has no parts"] };
  const parts: Part[] = [];
  const labels = new Set<string>();
  reply.parts.forEach((raw, i) => {
    const part = parsePart(raw, `part ${i + 1}`, problems);
    if (isObject(raw) && typeof raw.label === "string" && raw.label.trim() !== "") {
      if (labels.has(raw.label)) problems.push(`part ${i + 1}: label "${raw.label}" is used twice`);
      labels.add(raw.label);
    }
    if (part) parts.push(part);
  });
  if (problems.length > 0) return { problems };
  return { block: { setup: reply.setup as string, parts } };
}
