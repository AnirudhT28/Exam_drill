import type { Cause } from "../src/types.js";
import { questionKey, QUESTIONS, type FixturePart, type FixtureQuestion } from "./angleFixture.js";

/*
 * Twenty wrong answers to parts of the made-up Larkmoor course, each with what a student typed and the cause a person gave it.
 * Written by hand and fixed before any model saw them. This file must stay free of the test runner, because a command loads it.
 */

/**
 * `question` and `part` name a reference part of the fixture; `answer` is what the student gave, for a choice part the text of
 * the choice. `line` is null when the student typed nothing. `prerequisite` is the key of the missing earlier angle.
 */
export type DiagnosisCase = { id: string; question: string; part: string; answer: string; line: string | null; cause: Cause; prerequisite: string | null };

const c = (id: string, question: string, part: string, answer: string, line: string | null, cause: Cause, prerequisite: string | null = null): DiagnosisCase =>
  ({ id, question: `larkmoor-${question}`, part, answer, line, cause, prerequisite });

export const DIAGNOSIS_CASES: DiagnosisCase[] = [
  c("method-1", "2031:2", "b", "40", "half a percent a month and it needs to go up 20 percent, so 20 over 0.5 is 40 months", "method"),
  c("method-2", "2032:5", "b", "2/5", "wasn't sure what you do for at least one so I used the chance of drawing a winner, 4 out of 10", "method"),
  c("method-3", "2032:1", "a", "It is 5% higher", "minus 20 plus 25 is plus 5", "method"),
  c("method-4", "2031:6", "b", "0.8", "it says 80% for leaking valves so I read it off, didn't know there was anything to work out", "method"),
  c("setup-1", "2031:4", "a", "x(40 - x)", "area is width times length, and I took the wall side as 40 minus x", "setup"),
  c("setup-2", "2031:6", "a", "0.85", "leaking ones that alarm plus sound ones that alarm, 0.8 + 0.05", "setup"),
  c("setup-3", "2031:2", "a", "2000(1.005)^{3}", "the monthly factor is 1.005 and it is 3 years so to the power 3", "setup"),
  c("setup-4", "2032:4", "a", "$p(40 - 10p)$", "takings are price times sales, and sales are 40 minus 10 for every crown", "setup"),
  c("slip-1", "2032:3", "b", "64 - 4t", "it loses 4 a minute so at the start it had 54 + 12 which is 64", "slip"),
  c("slip-2", "2032:2", "a", "24", "20 days is 4 doublings so 3 times 2^4, 2^4 is 8, 24", "slip"),
  c("slip-3", "2031:3", "b", "9", "4 kg at 3 each is 12, and 19 take away 12 is 9", "slip"),
  c("slip-4", "2032:3", "a", "4", null, "slip"),
  c("prerequisite-1", "2031:6", "b", "0.08", "I know you divide by the chance of any alarm but I don't know how you get that total, so I stopped at 0.08", "prerequisite", "total-chance"),
  c("prerequisite-2", "2031:4", "b", "8", "I know to check the turning point against the limit of 8 but I can't write the area using x, so I had nothing to put 8 into", "prerequisite", "build-quadratic"),
  c("prerequisite-3", "2031:3", "b", "19", "you take off what the mass adds, but I never learned how to get the cost per kilo from two crates so I left it at 19", "prerequisite", "rate-from-two-points"),
  c("misread-1", "2031:2", "b", "3.05", "got the time in years, didn't notice it asked for whole months", "misread"),
  c("misread-2", "2032:6", "b", "0.3", "I thought it asked for the old machine so I did 0.012 over 0.04", "misread"),
  c("misread-3", "2032:5", "a", "1/30", "I read it as all three winning, 4/10 x 3/9 x 2/8", "misread"),
  c("unknown-1", "2032:8", "b", "30", "not sure, just guessed", "unknown"),
  c("unknown-2", "2032:7", "a", "28", "ran out of time", "unknown"),
];

/** The fixture part a case is about. */
export function partOf(item: Pick<DiagnosisCase, "question" | "part">): { question: FixtureQuestion; part: FixturePart } {
  const question = QUESTIONS.find((q) => questionKey(q) === item.question);
  const part = question?.parts.find((p) => p.label === item.part);
  if (!question || !part) throw new Error(`the fixture has no part ${item.question} (${item.part})`);
  return { question, part };
}
