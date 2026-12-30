import type { Cause } from "../types.js";

/*
 * What is measured, on whom and against which marks. Fixed before any result was looked at; the reasons are in
 * docs/reports/f7-protocol.md. A change here is a new protocol, and has to be recorded with its reason.
 */

export const STRATEGIES = ["adaptive", "fixed", "random", "previous"] as const;
export type Strategy = (typeof STRATEGIES)[number];

/** `mixed` draws one of the four causes for each student. */
export type Plant = Exclude<Cause, "misread" | "unknown"> | "mixed";
export type Case = {
  name: string;
  /** One entry for each planted weakness; empty for a student who can do everything. */
  plants: Plant[];
  /** How often a slip weakness gives a wrong answer while it lasts. At 1 nothing about the student's answers is left to chance. */
  slipRate: number;
  /** The chance that a missed part is diagnosed with its true cause; otherwise it is given a different one. */
  accuracy: number;
  /** The chance of a right answer on an angle the student cannot do. Every part then counts as a choice part. */
  guess: number;
};

const SINGLES: Array<[string, Plant[], number]> = [
  ["method", ["method"], 1], ["setup", ["setup"], 1], ["slip", ["slip"], 1], ["slip half the time", ["slip"], 0.5],
  ["prerequisite", ["prerequisite"], 1], ["two weaknesses", ["mixed", "mixed"], 1],
];
const cases = (suffix: string, from: typeof SINGLES, accuracy: number, guess: number): Case[] =>
  from.map(([name, plants, slipRate]) => ({ name: `${name}${suffix}`, plants, slipRate, accuracy, guess }));

export const PROTOCOL = {
  seed: 20261223,
  students: 200,
  cases: [
    { name: "no weakness", plants: [], slipRate: 1, accuracy: 1, guess: 0 },
    ...cases("", SINGLES, 1, 0),
    ...cases(", guessing", SINGLES.filter(([, , rate]) => rate === 1), 1, 0.2),
    ...cases(", 70% diagnosis", SINGLES, 0.7, 0),
    { name: "one weakness, always misdiagnosed", plants: ["mixed"], slipRate: 1, accuracy: 0, guess: 0 },
    { name: "two weaknesses, 70% diagnosis, guessing", plants: ["mixed", "mixed"], slipRate: 1, accuracy: 0.7, guess: 0.2 },
  ] as Case[],
  /** How much right practice clears a weakness: each student has one of these for each weakness, all equally likely. */
  practiceNeeded: [1, 2, 3],
  /** What one block after the first miss is worth: with the purpose that answers the cause, and with any other. */
  credit: { rightPurpose: 1, other: 0.5 },
  clock: { start: Date.UTC(2026, 0, 5, 9), blockMinutes: 15, sessionHours: 6, sessionEveryHours: 48 },
  /** A run stops here, not completed. */
  maxBlocks: 480,
  marks: { identifiedWithin: 6, identified: 0.9, fasterThanFixed: 0.9, noMoreThanFixed: 1, falseWhenGuessing: 0.05, fasterAt70: 0.75 },
};
export type Protocol = typeof PROTOCOL;
