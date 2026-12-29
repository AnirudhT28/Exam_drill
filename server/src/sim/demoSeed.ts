import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { COURSE_NAME, seedAngleFixture } from "../../test/angleFixture.js";
import { fixtureReply } from "../../test/angleModel.js";
import { openDb } from "../db/open.js";
import { courseByName } from "../db/records.js";
import { buildAngles } from "../ingest/angles.js";

/**
 * `npm run demo:seed -- --data <dir>`: puts the made-up course and its hand-written angle map into a database, so the
 * adaptive drill can be tried without ingesting a paper. It makes no model request and costs nothing; the drill started on
 * that directory afterwards writes its questions with the real model and does spend.
 */
async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, strict: true, allowPositionals: false, options: { data: { type: "string" } } });
  if (!values.data) throw new Error("usage: npm run demo:seed -- --data <dir>");
  const dir = resolve(values.data);
  const db = openDb(join(dir, "exam-drill.sqlite"));
  if (courseByName(db, COURSE_NAME)) {
    console.log(`"${COURSE_NAME}" is already in ${dir}; nothing was changed`);
    return;
  }
  const { courseId } = seedAngleFixture(db);
  // The map is the hand-written one, given as the reply a model in full agreement with it would make: no request is sent.
  const report = await buildAngles(db, courseId, async (request) => fixtureReply(request));
  console.log(`stored "${COURSE_NAME}" in ${dir}: ${report.angles} angles on ${report.types} question types, no model request made`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
