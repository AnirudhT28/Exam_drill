import type { Reply, SendBody } from "../src/llm/ask.js";
import { DIAGNOSIS_CASES, partOf } from "./diagnosisCases.js";
import { fixtureReply } from "./angleModel.js";

/* A made-up model behind the transport, for the real-model check's tests: it agrees with everything written by hand. */

export type Kind = "angles" | "generate" | "verify" | "diagnose" | "blind";
export const textOf = (body: SendBody): string => body.messages.flatMap((m) => m.content.map((c) => String(c.text ?? ""))).join("\n");

/** Which request a body is, by the fields its reply must have. */
export function kindOf(body: SendBody): Kind {
  const schema = JSON.stringify(body.output_config.format.schema);
  if (schema.includes('"requires"')) return "angles";
  if (schema.includes('"correct_choice"')) return "generate";
  if (schema.includes('"figure_conflict"')) return "verify";
  if (schema.includes('"cause"')) return "diagnose";
  if (schema.includes('"option"')) return "blind";
  throw new Error("a request the check should not make");
}

const dataOf = (text: string, name: string) => JSON.parse(new RegExp(`^<${name}>\\n(.*)\\n</${name}>$`, "m").exec(text)![1]!);

/** One choice part whose setup carries the logged mistake, so the blind judge of this model can recognise it. */
export function blockReply(mistake: string) {
  return {
    setup: `A made-up situation where a careless reader ${mistake}.`,
    parts: [{
      label: "a", prompt: "Which rule applies here?", kind: "choice", choices: ["Rule north", "Rule south", "Rule east", "Rule west"], correct_choice: 2,
      mistakes: [mistake, "", "KEY-ONLY other mistake", "KEY-ONLY third mistake"], value: null, unit: "", tolerance: null, answer_text: "",
      steps: ["KEY-ONLY the situation calls for the second rule."], deciding_step: "KEY-ONLY see which rule fits.",
      hints: ["Look at the first sentence.", "It is a question of picking.", "Think of the named rules.", "Write down what is given."],
    }],
  };
}

export function answer(body: SendBody): unknown {
  const text = textOf(body);
  switch (kindOf(body)) {
    case "angles": return fixtureReply({ content: [{ type: "text", text }] });
    case "generate": return blockReply(dataOf(text, "student_mistakes")[0].mistake);
    case "verify": {
      const letter = /^([A-D])\. Rule south$/m.exec(text)![1]!;
      return { parts: [{ label: "a", status: "answered", own_answer: "Rule south", choice: letter, choice_text: "Rule south", value: null, answer_text: "", rule: "picking", giveaway: false }], figure_conflict: "" };
    }
    case "diagnose": {
      const { parts: [asked] } = dataOf(text, "question_data");
      const { parts: [given] } = dataOf(text, "student_data");
      const item = DIAGNOSIS_CASES.find((x) => partOf(x).part.prompt === asked.prompt && x.answer === given.answer)!;
      const description = item.cause === "unknown" ? "" : "Made the mistake described.";
      return { parts: [{ label: item.part, cause: item.cause, description, confident: item.cause !== "unknown", prerequisite: item.prerequisite === null ? null : asked.prerequisites[0].key }] };
    }
    case "blind": {
      const { question, options } = dataOf(text, "judge_data") as { question: { setup: string }; options: Array<{ option: string; mistake: string }> };
      return { option: options.find((o) => question.setup.includes(o.mistake))?.option ?? "none", reason: "The situation invites it." };
    }
  }
}

export const reply = (value: unknown, more: Partial<Reply> = {}): Reply => ({ text: JSON.stringify(value), stopReason: "end_turn", tokensIn: 2000, tokensOut: 1000, ...more });

/** The transport itself; `change` may answer a request its own way, or throw. */
export function fakeTransport(change: (kind: Kind, n: number, body: SendBody) => Reply | undefined = () => undefined, attempts = 1) {
  const sent: Array<{ kind: Kind; body: SendBody; text: string }> = [];
  return {
    sent, attempts,
    send: async (body: SendBody): Promise<Reply> => {
      const kind = kindOf(body);
      sent.push({ kind, body, text: textOf(body) });
      return change(kind, sent.filter((s) => s.kind === kind).length, body) ?? reply(answer(body));
    },
  };
}
