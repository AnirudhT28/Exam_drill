import { fileURLToPath } from "node:url";
import type { Purpose } from "../types.js";
import { angleKey } from "./course.js";
import { STRATEGIES, type Case, type Protocol, type Strategy } from "./protocol.js";
import { run, type RunResult } from "./run.js";
import { studentsOf, type Student } from "./student.js";

export const REPORT_JSON = fileURLToPath(new URL("../../../docs/reports/f7-simulation.json", import.meta.url));
export const REPORT_MD = fileURLToPath(new URL("../../../docs/reports/f7-simulation.md", import.meta.url));

export type Row = { student: Student; results: Record<Strategy, RunResult> };

/** Adaptive against another, student by student: a run not completed is slower than any that is, and two of them are `neither`. */
export type Paired = { fewer: number; equal: number; more: number; neither: number };
export type StrategySummary = {
  students: number; notCompleted: number;
  /** Nearest rank over every student; null when that one did not complete. */
  medianBlocks: number | null; p90Blocks: number | null;
  /** Every weakness flagged with its true cause within the mark's blocks on its topic; and the same counted from first contact. */
  identifiedInTime: number; identifiedInTimeSinceContact: number;
  /** Students with a weakness that never was. */
  neverIdentified: number;
  /** For the weakness identified last; null when that student's never was. */
  medianOnTopic: number | null; p90OnTopic: number | null;
  declarations: number; weakDeclarations: number; falseDeclarations: number; studentsWithFalse: number;
  knownBlocks: number; knownBeyond: number;
  purposes: Partial<Record<Purpose, number>>;
};
export type CaseSummary = {
  case: Case; differentStudents: number;
  strategies: Record<Strategy, StrategySummary>;
  paired: Record<Exclude<Strategy, "adaptive">, Paired>;
};
export type Mark = { id: string; what: string; case: string; count: number; of: number; needed: string; pass: boolean };
export type Report = {
  protocol: Protocol; marks: Mark[]; cases: CaseSummary[];
  /** For each case, one line a student: the weaknesses, then blocks to mastery by strategy, and the adaptive blocks on the topic at identification. */
  students: Array<{ case: string; rows: string[] }>;
};

const sum = (of: number[]) => of.reduce((a, b) => a + b, 0);

function rank(values: Array<number | null>, share: number): number | null {
  const sorted = values.map((v) => v ?? Infinity).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const at = sorted[Math.ceil(share * sorted.length) - 1]!;
  return at === Infinity ? null : at;
}

const describeStudent = ({ weaknesses }: Student): string => weaknesses.map((w) =>
  `${angleKey(w.angle)} ${w.cause}${w.missing === null ? "" : ` on ${angleKey(w.missing)} (${w.missingCause})`} x${w.needed}`).join(" + ") || "none";

function summariseStrategy(results: RunResult[], within: number): StrategySummary {
  const last = (r: RunResult) => (r.identified.length === 0 || r.identified.includes(null) ? null : Math.max(...r.identified.map((i) => i!.onTopic)));
  const inTime = (by: "onTopic" | "sinceContact") => results.filter((r) => r.identified.length > 0 && r.identified.every((i) => i !== null && i[by] <= within)).length;
  const purposes: StrategySummary["purposes"] = {};
  for (const r of results) for (const [p, n] of Object.entries(r.purposes) as Array<[Purpose, number]>) purposes[p] = (purposes[p] ?? 0) + n;
  return {
    students: results.length, notCompleted: results.filter((r) => r.blocks === null).length,
    medianBlocks: rank(results.map((r) => r.blocks), 0.5), p90Blocks: rank(results.map((r) => r.blocks), 0.9),
    identifiedInTime: inTime("onTopic"), identifiedInTimeSinceContact: inTime("sinceContact"),
    neverIdentified: results.filter((r) => r.identified.includes(null)).length,
    medianOnTopic: rank(results.map(last), 0.5), p90OnTopic: rank(results.map(last), 0.9),
    declarations: sum(results.map((r) => r.declarations)), weakDeclarations: sum(results.map((r) => r.weakDeclarations)),
    falseDeclarations: sum(results.map((r) => r.falseDeclarations)), studentsWithFalse: results.filter((r) => r.falseDeclarations > 0).length,
    knownBlocks: sum(results.map((r) => r.knownBlocks)), knownBeyond: sum(results.map((r) => r.knownBeyond)), purposes,
  };
}

function pair(rows: Row[], other: Strategy): Paired {
  const paired: Paired = { fewer: 0, equal: 0, more: 0, neither: 0 };
  for (const { results } of rows) {
    const [a, b] = [results.adaptive.blocks, results[other].blocks];
    if (a === null && b === null) paired.neither++;
    else if (a === b) paired.equal++;
    else if ((a ?? Infinity) < (b ?? Infinity)) paired.fewer++;
    else paired.more++;
  }
  return paired;
}

export function summarise(c: Case, rows: Row[], protocol: Protocol): CaseSummary {
  const of = (s: Strategy) => summariseStrategy(rows.map((r) => r.results[s]), protocol.marks.identifiedWithin);
  return {
    case: c, differentStudents: new Set(rows.map((r) => describeStudent(r.student))).size,
    strategies: { adaptive: of("adaptive"), fixed: of("fixed"), random: of("random"), previous: of("previous") },
    paired: { fixed: pair(rows, "fixed"), random: pair(rows, "random"), previous: pair(rows, "previous") },
  };
}

/** Every mark on every case it covers, as the protocol states them. */
export function marksOf(cases: CaseSummary[], { marks }: Protocol): Mark[] {
  const found: Mark[] = [];
  const least = (id: string, what: string, s: CaseSummary, count: number, share: number) => {
    const of = s.strategies.adaptive.students;
    found.push({ id, what, case: s.case.name, count, of, needed: `at least ${Math.ceil(share * of)}`, pass: count >= share * of });
  };
  for (const s of cases) {
    const { plants, accuracy, guess, slipRate } = s.case;
    const { adaptive } = s.strategies;
    const { fewer, equal } = s.paired.fixed;
    if (plants.length > 0 && accuracy === 1) {
      least("1", `identified within ${marks.identifiedWithin} blocks on the topic`, s, adaptive.identifiedInTime, marks.identified);
      least("2a", "mastery in fewer blocks than the fixed set", s, fewer, marks.fasterThanFixed);
    }
    if (plants.length === 0) least("2b", "no more blocks than the fixed set", s, fewer + equal, marks.noMoreThanFixed);
    const declared = { case: s.case.name, count: adaptive.falseDeclarations, of: adaptive.declarations };
    if (guess > 0) {
      const most = marks.falseWhenGuessing * adaptive.declarations;
      found.push({ id: "3b", what: "false declarations when guessing", ...declared, needed: `at most ${Math.floor(most)}`, pass: adaptive.falseDeclarations <= most });
    } else if (slipRate === 1) {
      found.push({ id: "3a", what: "false declarations with nothing left to chance", ...declared, needed: "0", pass: adaptive.falseDeclarations === 0 });
    }
    if (accuracy === 0.7) least("4", "mastery in fewer blocks than the fixed set at 70% diagnosis", s, fewer, marks.fasterAt70);
  }
  return found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function simulate(protocol: Protocol): Report {
  const cases: CaseSummary[] = [];
  const students: Report["students"] = [];
  for (const c of protocol.cases) {
    const rows: Row[] = studentsOf(c, protocol).map((student) => {
      const of = (s: Strategy) => run(student, s, c, protocol);
      return { student, results: { adaptive: of("adaptive"), fixed: of("fixed"), random: of("random"), previous: of("previous") } };
    });
    cases.push(summarise(c, rows, protocol));
    students.push({
      case: c.name,
      rows: rows.map(({ student, results }) =>
        `${describeStudent(student)}; blocks ${STRATEGIES.map((s) => results[s].blocks ?? "-").join(" ")}; topic ${results.adaptive.identified.map((i) => i?.onTopic ?? "-").join(" ") || "-"}`),
    });
  }
  return { protocol, marks: marksOf(cases, protocol), cases, students };
}

export const serialize = (report: Report): string => `${JSON.stringify(report, null, 1)}\n`;

const percent = (n: number, of: number) => (of === 0 ? "-" : `${((100 * n) / of).toFixed(1)}%`);

export function markdownOf({ protocol, marks, cases }: Report): string {
  const over = `>${protocol.maxBlocks}`;
  const share = (n: number, of: number) => `${n}/${of} (${percent(n, of)})`;
  const table = (head: string[], rows: Array<Array<string | number>>) =>
    [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
  const planted = cases.filter((c) => c.case.plants.length > 0);
  const blocks = ({ medianBlocks, p90Blocks, notCompleted }: StrategySummary) => `${medianBlocks ?? over} / ${p90Blocks ?? over} / ${notCompleted}`;
  const pairs = ({ fewer, equal, more, neither }: Paired) => `${fewer} / ${equal} / ${more} / ${neither}`;
  const ids = [...new Set(marks.map((m) => m.id))];

  return `# F7 simulation results

Written by \`npm run simulate\`; do not edit. Seed ${protocol.seed}, ${protocol.students} students in each of ${cases.length} cases, the same students for all four strategies. The rules, denominators and marks were fixed first, in [the protocol](f7-protocol.md), which ends with what was corrected since. Simulated students are stated rules, not people.

## Marks

${table(["Mark", "What", "Cases passed", "Result"], ids.map((id) => {
    const of = marks.filter((m) => m.id === id);
    const passed = of.filter((m) => m.pass).length;
    return [id, of[0]!.what, `${passed}/${of.length}`, passed === of.length ? "Pass" : "**Fail**"];
  }))}

${table(["Mark", "Case", "Count", "Needed", "Result"], marks.map((m) => [m.id, m.case, share(m.count, m.of), m.needed, m.pass ? "Pass" : "**Fail**"]))}

## Blocks to mastery

Median / 90th percentile / runs not completed in ${protocol.maxBlocks} blocks.

${table(["Case", "Different students", "Adaptive", "Fixed", "Random", "Previous"], cases.map((c) => [c.case.name, c.differentStudents, ...STRATEGIES.map((s) => blocks(c.strategies[s]))]))}

Student by student, adaptive took fewer / equal / more blocks, or neither completed.

${table(["Case", "Against fixed", "Against random", "Against previous"], cases.map((c) => [c.case.name, pairs(c.paired.fixed), pairs(c.paired.random), pairs(c.paired.previous)]))}

## Identification

Students with every weakness flagged with its true cause within ${protocol.marks.identifiedWithin} blocks on its topic, counted from the start. The last three columns are for adaptive.

${table(["Case", "Adaptive", "Fixed", "Random", "Previous", "Counted from first contact", "Median / 90th percentile on topic", "Never identified"], planted.map((c) => {
    const a = c.strategies.adaptive;
    return [c.case.name, ...STRATEGIES.map((s) => c.strategies[s].identifiedInTime), a.identifiedInTimeSinceContact, `${a.medianOnTopic ?? "never"} / ${a.p90OnTopic ?? "never"}`, a.neverIdentified];
  }))}

## False declarations of mastery

False / all declarations. For adaptive also the share, the declarations on weak angles alone, and the students with at least one false one.

${table(["Case", "Adaptive", "Share", "On weak angles", "Students", "Fixed", "Random", "Previous"], cases.map((c) => {
    const { adaptive: a, ...rest } = c.strategies;
    return [c.case.name, `${a.falseDeclarations}/${a.declarations}`, percent(a.falseDeclarations, a.declarations), `${a.falseDeclarations}/${a.weakDeclarations} (${percent(a.falseDeclarations, a.weakDeclarations)})`, a.studentsWithFalse,
      ...[rest.fixed, rest.random, rest.previous].map((s) => `${s.falseDeclarations}/${s.declarations}`)];
  }))}

## Blocks on angles the student already knew

Mean a student, and how many of those are beyond the 3 an angle that mastery takes.

${table(["Case", "Adaptive", "Fixed", "Random", "Previous"], cases.map((c) => [c.case.name, ...STRATEGIES.map((s) => {
    const { knownBlocks, knownBeyond, students } = c.strategies[s];
    return `${(knownBlocks / students).toFixed(1)} (${(knownBeyond / students).toFixed(1)})`;
  })]))}
`;
}
