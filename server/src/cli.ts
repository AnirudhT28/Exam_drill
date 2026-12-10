import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openDb } from "./db/open.js";
import { courseByName } from "./db/records.js";
import { exportSpikeShape } from "./ingest/export.js";
import { ingestCourse } from "./ingest/pipeline.js";
import { makeAsk } from "./llm/ask.js";

const USAGE = `\
usage:
  npm run ingest -- --course "<name>" <blank.pdf>... [--pair <blank.pdf>=<solution.pdf>]... [--data <dir>]
  npm run export -- --course "<name>" --out <file> [--data <dir>]`;

type Args = { course: string | null; data: string; out: string | null; pairs: Array<{ blank: string; solution: string }>; files: string[] };

class UsageError extends Error {}

function parse(argv: string[]): Args {
  const args: Args = { course: null, data: "data", out: null, pairs: [], files: [] };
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

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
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
