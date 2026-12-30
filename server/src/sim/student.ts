import type { Cause, Purpose } from "../types.js";
import { COURSE } from "./course.js";
import { draw, drawOne } from "./draw.js";
import type { Case, Plant, Protocol } from "./protocol.js";

/* The simulated student. The rules are stated in docs/reports/f7-protocol.md; nothing here knows which strategy is running. */

export type Weakness = {
  angle: number;
  cause: Exclude<Plant, "mixed">;
  /** How much practice after the first miss clears it. */
  needed: number;
  /** For a `prerequisite` weakness, the angle whose skill is missing, and why that one is missed itself. Null otherwise. */
  missing: number | null;
  missingCause: "method" | "setup" | null;
};
export type Student = { index: number; seed: number; weaknesses: Weakness[] };
/** A student during one run. `missed` and `credit` go with the weaknesses, in order. */
export type Learning = Student & { missed: boolean[]; credit: number[] };

const CAUSES = ["method", "setup", "slip", "prerequisite"] as const;
/** The purpose that answers each cause on the angle itself. */
const ANSWERS: Partial<Record<Cause, Purpose>> = { method: "recognise", setup: "setup", slip: "check" };

export function studentsOf(c: Case, protocol: Protocol): Student[] {
  return Array.from({ length: protocol.students }, (_, index) => {
    const at = (...keys: Array<string | number>) => draw(protocol.seed, "student", index, ...keys);
    const weaknesses: Weakness[] = [];
    c.plants.forEach((plant, i) => {
      const cause = plant === "mixed" ? drawOne(CAUSES, at("cause", i)) : plant;
      const taken = new Set(weaknesses.flatMap((w) => [w.angle, w.missing]));
      const free = COURSE.filter((a) => !taken.has(a.id) && (cause !== "prerequisite" || a.requires.some((id) => !taken.has(id))));
      const angle = drawOne(free, at("angle", i));
      const missing = cause === "prerequisite" ? angle.requires.find((id) => !taken.has(id))! : null;
      weaknesses.push({
        angle: angle.id, cause, needed: drawOne(protocol.practiceNeeded, at("needed", i)), missing,
        missingCause: missing === null ? null : drawOne(["method", "setup"] as const, at("missing cause", i)),
      });
    });
    return { index, seed: protocol.seed, weaknesses };
  });
}

export const freshStudent = (s: Student): Learning => ({ ...s, missed: s.weaknesses.map(() => false), credit: s.weaknesses.map(() => 0) });

/** Which weakness covers the angle, cleared or not; -1 for none. */
export const weaknessOn = (s: Student, angleId: number): number => s.weaknesses.findIndex((w) => w.angle === angleId || w.missing === angleId);

export function canDo(s: Learning, angleId: number): boolean {
  const i = weaknessOn(s, angleId);
  return i < 0 || s.credit[i]! >= s.weaknesses[i]!.needed;
}

/** Why the angle is missed while its weakness lasts. */
const causeOn = (w: Weakness, angleId: number): Cause => (angleId === w.missing ? w.missingCause! : w.cause);

/** Whether the student's answer number `nth` on the angle, counted from 0, is right. */
export function answerOf(s: Learning, angleId: number, nth: number, c: Case): boolean {
  if (canDo(s, angleId)) return true;
  const at = (what: string) => draw(s.seed, what, s.index, angleId, nth);
  const slips = causeOn(s.weaknesses[weaknessOn(s, angleId)]!, angleId) === "slip";
  return (slips && at("slip") >= c.slipRate) || at("guess") < c.guess;
}

/** What the student takes from a block once it is answered. */
export function practise(s: Learning, angleId: number, purpose: Purpose, right: boolean, { credit }: Protocol): void {
  const i = weaknessOn(s, angleId);
  if (i < 0) return;
  const w = s.weaknesses[i]!;
  const answers = purpose === ANSWERS[causeOn(w, angleId)] || (angleId === w.missing && purpose === "stepback");
  if (s.missed[i]) s.credit[i]! += answers ? credit.rightPurpose : credit.other;
  else if (!right) s.missed[i] = true;
}

export type FakeDiagnosis = { cause: Cause; prerequisiteAngleId: number | null; true: boolean };

/** The fake diagnosis of a miss on answer number `nth` on the angle: the true cause at the case's accuracy, else another. */
export function diagnose(s: Student, angleId: number, nth: number, c: Case): FakeDiagnosis {
  const w = s.weaknesses[weaknessOn(s, angleId)]!;
  const cause = causeOn(w, angleId);
  if (draw(s.seed, "diagnosis", s.index, angleId, nth) < c.accuracy) {
    return { cause, prerequisiteAngleId: cause === "prerequisite" ? w.missing : null, true: true };
  }
  const requires = COURSE.find((a) => a.id === angleId)!.requires;
  const others = ([...CAUSES, "misread"] as const).filter((o) => o !== cause && (o !== "prerequisite" || requires.length > 0));
  const wrong = drawOne(others, draw(s.seed, "wrong cause", s.index, angleId, nth));
  return { cause: wrong, prerequisiteAngleId: wrong === "prerequisite" ? requires[0]! : null, true: false };
}
