import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/open.js";
import { courseByName, lastSpendId, questionTypesOf, spendSince, typeForGeneration } from "../db/records.js";
import type { Block, ChoicePart, Difficulty, Part } from "../drill/block.js";
import { summaryOf } from "../drill/generate.js";
import { produceBlock, type Attempt, type Produced } from "../drill/produce.js";
import { findPart, verifyBlock, type Verification } from "../drill/verify.js";
import { limiter } from "../ingest/pipeline.js";
import { OverCeiling, StoppedEarly, type Ask } from "../llm/ask.js";
import type { GenerationSource, Kind, StoredFigure } from "../types.js";

export type GentestArgs = { courseName: string; typeIds: number[] | null; types: number; perType: number; plant: boolean; outDir: string };
export type GentestReport = {
  types: Array<{ typeId: number; name: string; kinds: Kind[]; skipped: string | null; produced: number; served: number }>;
  blocks: number; served: number; attempts: number;
  discards: { unparsable: number; failedChecks: number; repeat: number; disagreed: number; stoppedEarly: number };
  plant: { parts: number; caught: number } | null;
  secondsPerServedBlock: { median: number; max: number };
  dollars: number; dollarsPerServedBlock: number;
  /** "error" when an error other than reaching the ceiling stopped the run; run.json then has a note with its message. */
  stopped: "over ceiling" | "error" | null;
};

/**
 * One block asked for, with every attempt that finished; `number` counts from 1 within its type. `stopped` is true
 * when the run stopped while the block was being produced.
 */
type BlockRecord = {
  typeId: number; typeName: string; number: number; seed: number; difficulty: Difficulty;
  figureId: number | null; figurePath: string | null; served: boolean; stopped: boolean; attempts: Attempt[];
};
/** One served block's choice part verified with its correct choice removed. */
type PlantRecord = {
  typeId: number; typeName: string; number: number; label: string; removed: string;
  status: string | null; caught: boolean; note: string | null; verification: Verification | null;
};
type Entry = { source: GenerationSource; report: GentestReport["types"][number] };

const TYPES_AT_ONCE = 3;
const DIFFICULTY: Difficulty = "exam";
const PLANT_MIN_CHOICES = 3;

const NOTES = [
  "dollars is the spend of the whole run, the plant run included; dollarsPerServedBlock is the spend before the plant run divided by the served blocks.",
  "secondsPerServedBlock adds up the wall-clock seconds of every attempt of each served block.",
  "A block still being produced when the run stopped is listed with stopped true and the attempts it finished; an attempt cut off part way is not listed, though its spend is in dollars.",
  "A plant part is caught when the verifier's status for it is none or ambiguous; a plant request that stopped early, or a reply without exactly one answer for the part, is not caught and has a note.",
];

/** The default output folder name for a course: characters outside [A-Za-z0-9._-] become "-"; "." and ".." become "course". */
export function folderNameOf(courseName: string): string {
  const name = courseName.replace(/[^A-Za-z0-9._-]/g, "-");
  return name === "." || name === ".." ? "course" : name;
}

/** Thrown in place of a model request once the run is stopping. */
class Halted extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Fixed by the type and block number, so a rerun shows the same choice order. */
const seedFor = (typeId: number, number: number) => typeId * 1000 + number;

function whySkipped(excluded: boolean, source: GenerationSource): string | null {
  if (excluded) return "excluded";
  if (source.references.length === 0) return "no reference questions";
  if (source.needsFigure && source.figures.length === 0) return "no usable figure";
  return null;
}

/** A copy of the block with part `at`'s correct choice deleted; the copy has no correct choice. */
function planted(block: Block, at: number): { copy: Block; removed: string } {
  const copy = structuredClone(block);
  const part = copy.parts[at] as ChoicePart;
  const [removed] = part.choices.splice(part.correct, 1);
  part.mistakes.splice(part.correct, 1);
  part.correct = -1;
  return { copy, removed: removed ?? "" };
}

/** The verifier's status for part `at`, or null unless exactly one reply names it. */
function statusOf(block: Block, verification: Verification, at: number): string | null {
  const answers = verification.parts.filter((p) => typeof p?.label === "string" && findPart(block, p.label) === at);
  const status = answers.length === 1 ? answers[0]!.status : null;
  return typeof status === "string" ? status : null;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const letter = (i: number) => String.fromCharCode(65 + i);

function questionOf(part: Part): string[] {
  const lines = [`**Part ${part.label}.** ${part.prompt}`, ""];
  if (part.kind === "choice") lines.push(part.choices.map((c, i) => `${letter(i)}. ${c}`).join("  \n"));
  else if (part.kind === "value") lines.push(part.unit.trim() === "" ? "Give a number." : `Give a number in ${part.unit}.`);
  else lines.push("Write your answer.");
  return lines;
}

function keyOf(part: Part): string[] {
  const lines: string[] = [];
  if (part.kind === "choice") {
    lines.push(`**Part ${part.label}.** ${letter(part.correct)}. ${part.choices[part.correct]}`, "");
    part.mistakes.forEach((m, i) => {
      if (m !== null) lines.push(`- ${letter(i)} is wrong: ${m}`);
    });
  } else if (part.kind === "value") {
    lines.push(`**Part ${part.label}.** ${part.answer}${part.unit.trim() === "" ? "" : ` ${part.unit}`} (within ${Number((part.tolerance * 100).toPrecision(6))}%)`, "");
  } else {
    lines.push(`**Part ${part.label}.** ${part.answer}`, "");
  }
  lines.push("- Steps:", ...part.steps.map((s, i) => `  ${i + 1}. ${s}`), `- Deciding step: ${part.decidingStep}`, "");
  return lines;
}

/** Each served block as a student sees it (choices in their original order), then its key. */
function blocksMarkdown(courseName: string, served: Array<{ record: BlockRecord; block: Block }>): string {
  const lines = [`# Generated blocks: ${courseName}`, "", `${served.length} served block${served.length === 1 ? "" : "s"}. Each block shows the question as a student sees it, then its key.`, ""];
  served.forEach(({ record, block }, i) => {
    lines.push(
      `## Block ${i + 1}`, "",
      `Type: ${record.typeName} (type ${record.typeId}), block ${record.number}  `,
      `Figure: ${record.figurePath === null ? "none" : `\`${record.figurePath}\``}`, "",
      block.setup, "",
    );
    for (const part of block.parts) lines.push(...questionOf(part), "");
    lines.push("### Key", "");
    for (const part of block.parts) lines.push(...keyOf(part));
  });
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Produce `perType` blocks for each chosen question type, optionally test the verifier with planted errors, and write
 * `run.json` and `blocks.md` to `outDir`. Reaching the spend ceiling stops the run; what was produced is still written.
 * Any other error also stops the run: requests in flight finish, what was produced is written, then the error is thrown.
 */
export async function runGentest(db: Db, args: GentestArgs, ask: Ask, log: (line: string) => void = () => {}): Promise<GentestReport> {
  const course = courseByName(db, args.courseName);
  if (!course) throw new Error(`no course named "${args.courseName}"`);
  const all = questionTypesOf(db, course.id);
  const chosen = args.typeIds === null
    ? all.filter((t) => !t.excluded).slice(0, args.types)
    : [...new Set(args.typeIds)].map((id) => {
      const type = all.find((t) => t.id === id);
      if (!type) throw new Error(`question type ${id} is not in course "${args.courseName}"`);
      return type;
    });
  const entries: Entry[] = chosen.map((type) => {
    const source = typeForGeneration(db, type.id)!;
    const skipped = whySkipped(type.excluded, source);
    return { source, report: { typeId: type.id, name: type.name, kinds: source.kinds, skipped, produced: 0, served: 0 } };
  });

  let stopped: "over ceiling" | null = null;
  let fatal: { error: unknown } | null = null;
  const halting = () => stopped !== null || fatal !== null;
  // Every request goes through here: once the run is stopping, no new request starts.
  const guarded: Ask = async (request) => {
    if (halting()) throw new Halted("the run is stopping");
    try {
      return await ask(request);
    } catch (error) {
      if (error instanceof OverCeiling) {
        if (stopped === null) log(`stopping: ${error.message}`);
        stopped = "over ceiling";
      }
      throw error;
    }
  };
  /** Runs `work`; a stop ends it quietly, anything else halts the run and is thrown once the output is written. */
  const watch = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof OverCeiling) && !(error instanceof Halted) && fatal === null) {
        log(`stopping on an error: ${messageOf(error)}`);
        fatal = { error };
      }
    }
  };
  const slot = limiter(TYPES_AT_ONCE);
  const spendBefore = lastSpendId(db);

  const records: BlockRecord[] = [];
  const served: Array<{ record: BlockRecord; block: Block }> = [];
  await Promise.all(entries.map(({ source, report }) => slot(() => watch(async () => {
    const tag = `[type ${report.typeId} ${report.name}]`;
    if (report.skipped !== null) {
      log(`${tag} skipped: ${report.skipped}`);
      return;
    }
    // Blocks of this type served so far in this run, newest first.
    const earlier: Block[] = [];
    for (let number = 1; number <= args.perType && !halting(); number++) {
      const figure: StoredFigure | null = source.figures.length > 0 ? source.figures[(number - 1) % source.figures.length]! : null;
      const seed = seedFor(report.typeId, number);
      const record: BlockRecord = {
        typeId: report.typeId, typeName: report.name, number, seed, difficulty: DIFFICULTY,
        figureId: figure?.id ?? null, figurePath: figure?.imagePath ?? null, served: false, stopped: false, attempts: [],
      };
      // Recorded before it starts, so the attempts it finishes are kept even when a stop ends it part way.
      records.push(record);
      report.produced++;
      let produced: Produced;
      try {
        produced = await produceBlock({
          db, source, figure, difficulty: DIFFICULTY, avoid: earlier.map(summaryOf).reverse(), earlier: [...earlier], seed, courseId: course.id, ask: guarded,
          onAttempt: (a) => record.attempts.push(a),
        });
      } catch (error) {
        record.stopped = true;
        log(`${tag} block ${number}: stopped after ${record.attempts.length} finished attempt${record.attempts.length === 1 ? "" : "s"}`);
        throw error;
      }
      record.served = produced.served !== null;
      if (produced.served) {
        report.served++;
        earlier.unshift(produced.served);
        served.push({ record, block: produced.served });
      }
      log(`${tag} block ${number}: ${produced.attempts.map((a) => a.outcome).join(", ")}`);
    }
  }))));
  const productionDollars = spendSince(db, course.id, spendBefore).dollars;

  const typeOrder = new Map(entries.map((e, i) => [e.report.typeId, i]));
  const inOrder = (a: { typeId: number; number: number }, b: { typeId: number; number: number }) =>
    typeOrder.get(a.typeId)! - typeOrder.get(b.typeId)! || a.number - b.number;
  records.sort(inOrder);
  served.sort((a, b) => inOrder(a.record, b.record));

  const plants: PlantRecord[] = [];
  const notes = [...NOTES];
  const plantRuns = args.plant && !halting();
  if (args.plant && !plantRuns) notes.push("The plant run was skipped because the run stopped before it; plant is null.");
  if (plantRuns) {
    await Promise.all(served.map(({ record, block }) => slot(() => watch(async () => {
      for (const [at, part] of block.parts.entries()) {
        if (part.kind !== "choice" || part.choices.length < PLANT_MIN_CHOICES || halting()) continue;
        const { copy, removed } = planted(block, at);
        const plant: PlantRecord = {
          typeId: record.typeId, typeName: record.typeName, number: record.number, label: part.label, removed,
          status: null, caught: false, note: null, verification: null,
        };
        try {
          plant.verification = await verifyBlock({ block: copy, figurePath: record.figurePath, seed: record.seed, courseId: course.id, ask: guarded });
          plant.status = statusOf(copy, plant.verification, at);
          plant.caught = plant.status === "none" || plant.status === "ambiguous";
          if (plant.status === null) plant.note = "the verifier did not give exactly one answer for this part";
        } catch (error) {
          if (!(error instanceof StoppedEarly)) throw error;
          plant.note = `the plant request stopped early (${error.message}); counted as not caught`;
        }
        plants.push(plant);
        log(`[type ${record.typeId} ${record.typeName}] block ${record.number} plant part ${part.label}: ${plant.caught ? "caught" : "not caught"}`);
      }
    }))));
    plants.sort((a, b) => inOrder(a, b) || a.label.localeCompare(b.label));
  }
  const failed = fatal as { error: unknown } | null;
  if (failed) notes.push(`The run stopped on an error: ${messageOf(failed.error)}`);

  const attempts = records.flatMap((r) => r.attempts);
  const count = (outcome: Attempt["outcome"]) => attempts.filter((a) => a.outcome === outcome).length;
  const servedSeconds = served.map(({ record }) => record.attempts.reduce((sum, a) => sum + a.seconds, 0));
  const report: GentestReport = {
    types: entries.map((e) => e.report),
    blocks: records.length,
    served: served.length,
    attempts: attempts.length,
    discards: { unparsable: count("unparsable"), failedChecks: count("failed checks"), repeat: count("repeat"), disagreed: count("disagreed"), stoppedEarly: count("stopped early") },
    plant: plantRuns ? { parts: plants.length, caught: plants.filter((p) => p.caught).length } : null,
    secondsPerServedBlock: { median: median(servedSeconds), max: servedSeconds.length === 0 ? 0 : Math.max(...servedSeconds) },
    dollars: spendSince(db, course.id, spendBefore).dollars,
    dollarsPerServedBlock: served.length === 0 ? 0 : productionDollars / served.length,
    stopped: failed ? "error" : stopped,
  };

  mkdirSync(args.outDir, { recursive: true });
  const run = { course: args.courseName, args: { typeIds: args.typeIds, types: args.types, perType: args.perType, plant: args.plant }, notes, report, blocks: records, plant: plants };
  writeFileSync(join(args.outDir, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
  writeFileSync(join(args.outDir, "blocks.md"), blocksMarkdown(args.courseName, served));
  if (failed) throw failed.error;
  return report;
}
