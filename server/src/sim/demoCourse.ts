import { join } from "node:path";
import { COURSE_NAME, seedAngleFixture } from "../../test/angleFixture.js";
import { fixtureReply } from "../../test/angleModel.js";
import { openDb, type Db } from "../db/open.js";
import { courseByName, getSetting } from "../db/records.js";
import { buildAngles } from "../ingest/angles.js";
import { ceilingOf, setCeiling } from "../llm/ask.js";

export { COURSE_NAME };

/** The monthly spend limit, in dollars, given to a demo database that has none stored. */
export const DEMO_LIMIT = 5;

export type Seeded = { seeded: boolean; angles: number; types: number };

/**
 * Puts the made-up course and its hand-written angle map into `db`, unless the course is already there. It makes no model
 * request and costs nothing.
 */
export async function seedDemoCourse(db: Db): Promise<Seeded> {
  if (courseByName(db, COURSE_NAME)) return { seeded: false, angles: 0, types: 0 };
  const { courseId } = seedAngleFixture(db);
  // The map is the hand-written one, given as the reply a model in full agreement with it would make: no request is sent.
  const report = await buildAngles(db, courseId, async (request) => fixtureReply(request));
  return { seeded: true, angles: report.angles, types: report.types };
}

export type Prepared = Seeded & { limitSet: boolean; limit: number };

/**
 * Makes `dir` ready for `npm run demo`: the made-up course is stored if it is missing, and a database with no spend limit
 * stored gets $5. A limit that is stored, whatever its amount, is left alone. `limit` is the one in force afterwards.
 */
export async function prepareDemoData(dir: string): Promise<Prepared> {
  const db = openDb(join(dir, "exam-drill.sqlite"));
  try {
    const seeded = await seedDemoCourse(db);
    const limitSet = getSetting(db, "spend_ceiling", "") === "";
    if (limitSet) setCeiling(db, DEMO_LIMIT);
    return { ...seeded, limitSet, limit: ceilingOf(db) };
  } finally {
    db.close();
  }
}
