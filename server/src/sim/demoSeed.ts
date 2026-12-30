import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openDb } from "../db/open.js";
import { COURSE_NAME, seedDemoCourse } from "./demoCourse.js";

/**
 * `npm run demo:seed -- --data <dir>`: puts the made-up course and its hand-written angle map into a database, so the
 * adaptive drill can be tried without ingesting a paper. It makes no model request and costs nothing; the drill started on
 * that directory afterwards writes its questions with the real model and does spend. `npm run demo` does this and the rest.
 */
async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, allowPositionals: false, options: { data: { type: "string" } } });
  if (!values.data) throw new Error("usage: npm run demo:seed -- --data <dir>");
  const dir = resolve(values.data);
  const db = openDb(join(dir, "exam-drill.sqlite"));
  const report = await seedDemoCourse(db);
  if (!report.seeded) {
    console.log(`"${COURSE_NAME}" is already in ${dir}; nothing was changed`);
    return;
  }
  console.log(`stored "${COURSE_NAME}" in ${dir}: ${report.angles} angles on ${report.types} question types, no model request made`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
