import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openDb } from "./db/open.js";
import { courseByName } from "./db/records.js";
import { AngleMapRejected, buildAngles } from "./ingest/angles.js";
import { exportSpikeShape } from "./ingest/export.js";
import { ingestCourse } from "./ingest/pipeline.js";
import { isCeiling, makeAsk, OverCeiling, setCeiling } from "./llm/ask.js";
import { folderNameOf, runGentest } from "./measure/gentest.js";

const USAGE = `\
usage:
  npm run ingest -- --course "<name>" <blank.pdf>... [--pair <blank.pdf>=<solution.pdf>]... [--data <dir>]
  npm run export -- --course "<name>" --out <file> [--data <dir>]
  npm run gentest -- --course "<name>" [--types 6] [--per-type 4] [--type-ids 3,7,9] [--plant] [--out <dir>] [--data <dir>]
  npx tsx server/src/cli.ts angles --course "<name>" [--data <dir>]
  npm run ceiling -- <dollars> [--data <dir>]`;

type Args = {
  course: string | null; data: string; out: string | null; pairs: Array<{ blank: string; solution: string }>; files: string[];
  types: number; perType: number; typeIds: number[] | null; plant: boolean;
};

class UsageError extends Error {}

/** A whole number of at least 1, or a usage error naming the option. */
function count(option: string, text: string): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || n < 1) throw new UsageError(`${option} takes whole numbers of at least 1, got "${text}"`);
  return n;
}

function parse(argv: string[]): Args {
  const args: Args = { course: null, data: "data", out: null, pairs: [], files: [], types: 6, perType: 4, typeIds: null, plant: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new UsageError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--course") args.course = value();
    else if (arg === "--data") args.data = value();
    else if (arg === "--out") args.out = value();
    else if (arg === "--types") args.types = count(arg, value());
    else if (arg === "--per-type") args.perType = count(arg, value());
    else if (arg === "--type-ids") args.typeIds = value().split(",").map((id) => count(arg, id.trim()));
    else if (arg === "--plant") args.plant = true;
    else if (arg === "--pair") {
      const pair = value();
      const at = pair.indexOf("=");
      if (at <= 0 || at === pair.length - 1) throw new UsageError(`--pair takes <blank.pdf>=<solution.pdf>, got "${pair}"`);
      args.pairs.push({ blank: resolve(pair.slice(0, at)), solution: resolve(pair.slice(at + 1)) });
    } else if (arg.startsWith("--")) throw new UsageError(`unknown option ${arg}`);
    else args.files.push(resolve(arg));
  }
  return args;
}

/** `ceiling <dollars> [--data <dir>]`: sets the monthly spend limit. */
function ceiling(argv: string[]): number {
  let data = "data";
  const amounts: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--data") {
      const next = argv[++i];
      if (next === undefined) throw new UsageError("--data needs a value");
      data = next;
    } else if (arg.startsWith("--")) throw new UsageError(`unknown option ${arg}`);
    else amounts.push(arg);
  }
  if (amounts.length !== 1) throw new UsageError("give the monthly spend limit in dollars, once");
  const text = amounts[0]!;
  const dollars = Number(text);
  if (!/^\d+(\.\d{1,2})?$/.test(text) || !isCeiling(dollars)) {
    throw new UsageError(`the limit takes dollars from 1 to 500, to the cent, got "${text}"`);
  }
  const dataDir = resolve(data);
  mkdirSync(dataDir, { recursive: true });
  setCeiling(openDb(join(dataDir, "exam-drill.sqlite")), dollars);
  console.log(`monthly spend limit: $${dollars.toFixed(2)}`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "ceiling") return ceiling(rest);
  const args = parse(rest);
  if (args.course === null) throw new UsageError("--course is required");
  const dataDir = resolve(args.data);

  if (command === "ingest") {
    if (args.files.length === 0) throw new UsageError("give at least one blank paper");
    const missing = [...args.files, ...args.pairs.flatMap((p) => [p.blank, p.solution])].filter((f) => !existsSync(f));
    if (missing.length > 0) throw new UsageError(`no such file: ${missing.join(", ")}`);
    const db = openDb(join(dataDir, "exam-drill.sqlite"));
    const report = await ingestCourse(
      db,
      { courseName: args.course, blanks: args.files, solutions: args.pairs, dataDir },
      makeAsk(db),
      (line) => console.log(line),
    );
    console.log(JSON.stringify(report, null, 2));
    return report.stopped !== null || report.mapError !== null || report.papers.some((p) => p.error !== null) ? 1 : 0;
  }

  if (command === "export") {
    if (args.out === null) throw new UsageError("--out is required");
    const dbPath = join(dataDir, "exam-drill.sqlite");
    const db = existsSync(dbPath) ? openDb(dbPath) : null;
    const course = db && courseByName(db, args.course);
    if (!db || !course) {
      console.error(`no course named "${args.course}" in ${dataDir}`);
      return 1;
    }
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(exportSpikeShape(db, course.id), null, 2)}\n`);
    console.log(`wrote ${out}`);
    return 0;
  }

  if (command === "angles") {
    if (args.files.length > 0) throw new UsageError("angles takes no files");
    const dbPath = join(dataDir, "exam-drill.sqlite");
    const db = existsSync(dbPath) ? openDb(dbPath) : null;
    const course = db && courseByName(db, args.course);
    if (!db || !course) {
      console.error(`no course named "${args.course}" in ${dataDir}`);
      return 1;
    }
    try {
      const report = await buildAngles(db, course.id, makeAsk(db), (line) => console.log(line));
      console.log(JSON.stringify(report, null, 2));
      return 0;
    } catch (error) {
      if (!(error instanceof AngleMapRejected) && !(error instanceof OverCeiling)) throw error;
      console.error(`the angle map was not stored: ${error.message}`);
      return 1;
    }
  }

  if (command === "gentest") {
    const dbPath = join(dataDir, "exam-drill.sqlite");
    const db = existsSync(dbPath) ? openDb(dbPath) : null;
    const course = db && courseByName(db, args.course);
    if (!db || !course) {
      console.error(`no course named "${args.course}" in ${dataDir}`);
      return 1;
    }
    const outDir = resolve(args.out ?? join(dataDir, "gentest", folderNameOf(args.course)));
    const report = await runGentest(
      db,
      { courseName: course.name, typeIds: args.typeIds, types: args.types, perType: args.perType, plant: args.plant, outDir },
      makeAsk(db),
      (line) => console.log(line),
    );
    console.log(JSON.stringify(report, null, 2));
    console.log(`wrote ${join(outDir, "run.json")} and ${join(outDir, "blocks.md")}`);
    return report.stopped !== null || report.served === 0 ? 1 : 0;
  }

  throw new UsageError(`unknown command ${command ?? "(none)"}`);
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError) console.error(`${error.message}\n${USAGE}`);
    else console.error(error);
    process.exitCode = 1;
  },
);
