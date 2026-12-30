import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { ALLOWANCE, KEPT_BACK, SaveFailed, type Transport } from "./budget.js";
import { leastBudget, runRealcheck } from "./realcheck.js";
import { reportFiles } from "./realcheckFiles.js";
import { restartNote } from "./realcheckReport.js";

const USAGE = `usage: npm run realcheck -- --budget <dollars, 1 to ${ALLOWANCE}> --out <a new or empty directory>\n`
  + `A run starts only on about $${leastBudget(1).toFixed(2)} or more: the angle map at its worst, and $${KEPT_BACK} that is kept back for the judge. Nothing is resumed, and a second run pays for everything again.`;
/** Directories nothing is written to, wherever they are: the app's own data and papers, and what tools keep. */
const OFF_LIMITS = new Set(["data", "papers", ".git", "node_modules"]);

class UsageError extends Error {}

function readArgs(args: string[]): { budget: number; out: string } {
  let values: { budget?: string[]; out?: string[] };
  try {
    ({ values } = parseArgs({ args, strict: true, allowPositionals: false, options: { budget: { type: "string", multiple: true }, out: { type: "string", multiple: true } } }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const once = (name: "budget" | "out") => {
    const given = values[name] ?? [];
    if (given.length !== 1) throw new UsageError(`--${name} must be given once`);
    return given[0]!;
  };
  const text = once("budget");
  const budget = Number(text);
  if (!/^\d+(\.\d{1,2})?$/.test(text) || budget < 1 || budget > ALLOWANCE) throw new UsageError(`--budget must be a number of dollars from 1 to ${ALLOWANCE}, to the cent`);
  const out = once("out");
  if (out.trim() === "") throw new UsageError("--out must name a directory");
  return { budget, out };
}

function refuseOffLimits(path: string): void {
  const name = path.split(sep).find((part) => OFF_LIMITS.has(part.toLowerCase()));
  if (name !== undefined) throw new UsageError(`--out must not be in a directory called "${name}"`);
}

/** The directory to write to, checked but not made: new or empty, its parent there already, and no link leading it elsewhere. */
function safeOut(out: string, cwd: string): string {
  const asked = resolve(cwd, out);
  refuseOffLimits(asked); // by name first, so that nothing in such a directory is even looked at
  let parent: string;
  try {
    parent = realpathSync(dirname(asked));
  } catch {
    throw new UsageError(`${dirname(asked)} does not exist`);
  }
  refuseOffLimits(parent);
  if (!statSync(parent).isDirectory()) throw new UsageError(`${parent} is not a directory`);
  const path = join(parent, basename(asked));
  const there = lstatSync(path, { throwIfNoEntry: false });
  if (there && !there.isDirectory()) throw new UsageError(`${path} is there already and is not a directory`);
  if (there && readdirSync(path).length > 0) throw new UsageError(`${path} is not empty; nothing is written over`);
  return path;
}

/** Everything `npm run realcheck` does. Returns the exit code: 0 ran to the end, 2 ended early with a partial report, 1 did not start. */
export async function realcheckCommand(
  args: string[], deps: { env: Record<string, string | undefined>; transport: Transport; cwd: string; log: (line: string) => void; now?: () => Date },
): Promise<number> {
  const { env, transport, cwd, log, now } = deps;
  try {
    const { budget, out } = readArgs(args);
    const dir = safeOut(out, cwd);
    if (!env.ANTHROPIC_API_KEY?.trim() && !env.ANTHROPIC_AUTH_TOKEN?.trim()) throw new UsageError("ANTHROPIC_API_KEY is not set; set it in the environment and start again");

    const files = reportFiles(dir);
    const report = await runRealcheck({ budget, transport, ...(now ? { now } : {}), save: files.save });
    if (report.status === "refused") {
      log(report.stopReason!);
      return 1;
    }
    log(`${report.status}${report.stopReason ? `: ${report.stopReason}` : ""}`);
    log(`${report.spend.requests} requests, $${report.spend.known.toFixed(3)} charged, at most $${report.spend.atMost.toFixed(3)} of $${budget.toFixed(2)}`);
    const note = restartNote(report);
    if (note !== null) log(note);
    log(files.current() ? `wrote ${files.md}\nwrote ${files.json}` : `the last save failed, so these files are out of date; go by the figures above\n${files.md}\n${files.json}`);
    return report.status === "complete" ? 0 : 2;
  } catch (error) {
    if (error instanceof SaveFailed) {
      log(`${error.message}\nnothing was sent`); // only the first save throws, and it comes before any request
      return 1;
    }
    if (!(error instanceof UsageError)) throw error;
    log(`${error.message}\n${USAGE}`);
    return 1;
  }
}
