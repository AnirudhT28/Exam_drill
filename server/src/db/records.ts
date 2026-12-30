import type { Db } from "./open.js";
import type { Block, Difficulty } from "../drill/block.js";
import type {
  Angle, Box, ChatExchange, Diagnosis, DiagnosisRow, PartAngle, Purpose, QuestionRow, Retest, SetItem, SetRow, SetStage, StreakEntry, ExamMap, ExtractedFigure, ExtractedQuestion, GenerationSource, Kind, PaperFacts, StoredFigure, StoredPart,
  StoredQuestion, Verdict,
} from "../types.js";

export type PaperRow = {
  id: number; courseId: number; stem: string; kind: "blank" | "solution"; blankId: number | null;
  sha256: string; pdfPath: string; pageCount: number | null; weight: number; excluded: boolean;
  facts: PaperFacts | null; error: string | null;
};
export type PageRow = { number: number; imagePath: string; regions: Box[] };

type Row = Record<string, any>;

const json = (value: unknown): string => JSON.stringify(value);
const parse = <T>(text: string | null): T | null => (text === null ? null : (JSON.parse(text) as T));

// ---- courses, settings ----

export function createCourse(db: Db, name: string): { id: number; name: string } {
  const info = db.prepare("INSERT INTO course (name, created_at) VALUES (?, ?)").run(name, new Date().toISOString());
  return { id: Number(info.lastInsertRowid), name };
}

export function courseByName(db: Db, name: string): { id: number; name: string } | null {
  const row = db.prepare("SELECT id, name FROM course WHERE name = ?").get(name) as { id: number; name: string } | undefined;
  return row ?? null;
}

export function getSetting(db: Db, key: string, fallback: string): string {
  const row = db.prepare("SELECT value FROM setting WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare("INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}

// ---- papers and pages ----

function paperRow(r: Row): PaperRow {
  return {
    id: r.id, courseId: r.course_id, stem: r.stem, kind: r.kind, blankId: r.blank_id, sha256: r.sha256,
    pdfPath: r.pdf_path, pageCount: r.page_count, weight: r.weight, excluded: r.excluded === 1,
    facts: parse<PaperFacts>(r.facts_json), error: r.error,
  };
}

export function addPaper(
  db: Db,
  p: { courseId: number; stem: string; kind: "blank" | "solution"; blankId: number | null; sha256: string; pdfPath: string },
): PaperRow {
  db.prepare(
    `INSERT INTO paper (course_id, stem, kind, blank_id, sha256, pdf_path) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (course_id, sha256) DO NOTHING`,
  ).run(p.courseId, p.stem, p.kind, p.blankId, p.sha256, p.pdfPath);
  return paperRow(db.prepare("SELECT * FROM paper WHERE course_id = ? AND sha256 = ?").get(p.courseId, p.sha256) as Row);
}

export function papersOf(db: Db, courseId: number): PaperRow[] {
  return (db.prepare("SELECT * FROM paper WHERE course_id = ? ORDER BY id").all(courseId) as Row[]).map(paperRow);
}

export function setPaperError(db: Db, paperId: number, error: string | null): void {
  db.prepare("UPDATE paper SET error = ? WHERE id = ?").run(error, paperId);
}

export function setPaperFacts(db: Db, paperId: number, facts: PaperFacts): void {
  db.prepare("UPDATE paper SET facts_json = ? WHERE id = ?").run(json(facts), paperId);
}

export function setPages(db: Db, paperId: number, pages: PageRow[]): void {
  db.transaction(() => {
    db.prepare("DELETE FROM page WHERE paper_id = ?").run(paperId);
    const insert = db.prepare("INSERT INTO page (paper_id, number, image_path, regions_json) VALUES (?, ?, ?, ?)");
    for (const p of pages) insert.run(paperId, p.number, p.imagePath, json(p.regions));
    db.prepare("UPDATE paper SET page_count = ? WHERE id = ?").run(pages.length, paperId);
  })();
}

export function pagesOf(db: Db, paperId: number): PageRow[] {
  return (db.prepare("SELECT * FROM page WHERE paper_id = ? ORDER BY number").all(paperId) as Row[]).map((r) => ({
    number: r.number, imagePath: r.image_path, regions: JSON.parse(r.regions_json) as Box[],
  }));
}

// ---- questions ----

export function replaceQuestions(db: Db, paperId: number, questions: ExtractedQuestion[]): void {
  db.transaction(() => {
    // Figure rows are rebuilt, so an exclusion is carried over by where the figure sits; one whose place is gone is dropped.
    const excludedKeys = new Set(
      (db.prepare(
        `SELECT q.ref AS ref, s.label AS label, f.page AS page, f.position AS position
         FROM figure f JOIN source_question q ON q.id = f.question_id LEFT JOIN source_part s ON s.id = f.part_id
         WHERE q.paper_id = ? AND f.excluded = 1`,
      ).all(paperId) as Row[]).map((r) => json([r.ref, r.label, r.page, r.position])),
    );
    const keep = db.prepare("UPDATE figure SET excluded = 1 WHERE id = ?");
    db.prepare("DELETE FROM source_question WHERE paper_id = ?").run(paperId);
    const insQuestion = db.prepare(
      "INSERT INTO source_question (paper_id, position, ref, first_number, setup) VALUES (?, ?, ?, ?, ?)",
    );
    const insPart = db.prepare(
      "INSERT INTO source_part (question_id, position, label, prompt, kind, choices_json, points) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    const insFigure = db.prepare(
      "INSERT INTO figure (question_id, part_id, position, page, box_json, start_box_json, source, slots_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const figures = (questionId: number, partId: number | null, ref: string, label: string | null, list: ExtractedFigure[]) =>
      list.forEach((f, i) => {
        const figureId = Number(insFigure.run(questionId, partId, i, f.page, json(f.box), json(f.box), f.source, json(f.slots)).lastInsertRowid);
        if (excludedKeys.has(json([ref, label, f.page, i]))) keep.run(figureId);
      });
    questions.forEach((q, qi) => {
      const questionId = Number(insQuestion.run(paperId, qi, q.ref, q.firstNumber, q.setup).lastInsertRowid);
      figures(questionId, null, q.ref, null, q.figures);
      q.parts.forEach((part, pi) => {
        const partId = Number(
          insPart.run(questionId, pi, part.label, part.prompt, part.kind, json(part.choices), part.points).lastInsertRowid,
        );
        figures(questionId, partId, q.ref, part.label, part.figures);
      });
    });
  })();
}

function figureOf(r: Row): StoredFigure {
  return {
    id: r.id, questionId: r.question_id, partId: r.part_id, position: r.position, page: r.page,
    box: JSON.parse(r.box_json) as Box, startBox: JSON.parse(r.start_box_json) as Box, source: r.source,
    slots: JSON.parse(r.slots_json) as string[], verdict: r.verdict as Verdict | null, reason: r.reason,
    imagePath: r.image_path, printed: parse<string[]>(r.printed_json), description: r.description,
    marked: r.marked === 1, excluded: r.excluded === 1,
  };
}

function partOf(r: Row, figures: StoredFigure[]): StoredPart {
  return {
    id: r.id, questionId: r.question_id, position: r.position, label: r.label, prompt: r.prompt,
    kind: r.kind as Kind, choices: JSON.parse(r.choices_json) as string[], points: r.points,
    officialAnswer: r.official_answer, officialSteps: parse<string[]>(r.official_steps_json),
    answerLegible: r.answer_legible === null ? null : r.answer_legible === 1,
    unofficialAnswer: r.unofficial_answer,
    mistakes: parse<Array<{ choice: string; mistake: string }>>(r.mistakes_json), figures,
  };
}

export function questionsOf(db: Db, paperId: number): StoredQuestion[] {
  const questions = db.prepare("SELECT * FROM source_question WHERE paper_id = ? ORDER BY position").all(paperId) as Row[];
  const parts = db.prepare(
    "SELECT p.* FROM source_part p JOIN source_question q ON q.id = p.question_id WHERE q.paper_id = ? ORDER BY p.position",
  ).all(paperId) as Row[];
  const figures = (db.prepare(
    "SELECT f.* FROM figure f JOIN source_question q ON q.id = f.question_id WHERE q.paper_id = ? ORDER BY f.position",
  ).all(paperId) as Row[]).map(figureOf);

  return questions.map((q) => ({
    id: q.id, paperId: q.paper_id, position: q.position, ref: q.ref, firstNumber: q.first_number,
    setup: q.setup, typeId: q.type_id,
    figures: figures.filter((f) => f.questionId === q.id && f.partId === null),
    parts: parts
      .filter((p) => p.question_id === q.id)
      .map((p) => partOf(p, figures.filter((f) => f.partId === p.id))),
  }));
}

function update(db: Db, table: string, id: number, columns: Array<[column: string, value: unknown]>): void {
  if (columns.length === 0) return;
  const set = columns.map(([c]) => `${c} = ?`).join(", ");
  db.prepare(`UPDATE ${table} SET ${set} WHERE id = ?`).run(...columns.map(([, v]) => v), id);
}

/** Writes each field present in `fields` (an explicit `undefined` is skipped; `null` clears). */
function present<T extends object>(fields: T, spec: { [K in keyof T]-?: [string, (v: NonNullable<T[K]>) => unknown] }): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const key of Object.keys(spec) as Array<keyof T>) {
    const value = fields[key];
    if (value === undefined) continue;
    const [column, encode] = spec[key];
    out.push([column, value === null ? null : encode(value as NonNullable<T[typeof key]>)]);
  }
  return out;
}

export function updateFigure(
  db: Db,
  figureId: number,
  fields: Partial<{
    box: Box; verdict: Verdict | null; reason: string | null; imagePath: string | null;
    printed: string[] | null; description: string | null; marked: boolean;
  }>,
): void {
  update(db, "figure", figureId, present(fields, {
    box: ["box_json", json], verdict: ["verdict", (v) => v], reason: ["reason", (v) => v],
    imagePath: ["image_path", (v) => v], printed: ["printed_json", json],
    description: ["description", (v) => v], marked: ["marked", (v) => (v ? 1 : 0)],
  }));
}

export function setPartAnswers(
  db: Db,
  partId: number,
  fields: Partial<{
    officialAnswer: string | null; officialSteps: string[] | null; answerLegible: boolean | null;
    unofficialAnswer: string | null; mistakes: Array<{ choice: string; mistake: string }> | null;
  }>,
): void {
  update(db, "source_part", partId, present(fields, {
    officialAnswer: ["official_answer", (v) => v], officialSteps: ["official_steps_json", json],
    answerLegible: ["answer_legible", (v) => (v ? 1 : 0)], unofficialAnswer: ["unofficial_answer", (v) => v],
    mistakes: ["mistakes_json", json],
  }));
}

// ---- exam map ----

/** Thrown by `replaceMap` when replacing the topics would delete generated questions or levels. */
export class DrillProgressExists extends Error {
  constructor() {
    super("this course has drill progress; building a new topic map would delete it");
    this.name = "DrillProgressExists";
  }
}

/** True when the course has generated questions or topic levels. */
export function hasDrillProgress(db: Db, courseId: number): boolean {
  const row = db.prepare(
    "SELECT (SELECT count(*) FROM question WHERE course_id = ?) + (SELECT count(*) FROM topic_level WHERE course_id = ?) AS n",
  ).get(courseId, courseId) as { n: number };
  return row.n > 0;
}

/** Replaces the course's topic map. Refuses (before changing anything) when drill progress exists, unless `discardProgress`. */
export function replaceMap(db: Db, courseId: number, map: ExamMap, opts: { discardProgress?: boolean } = {}): void {
  db.transaction(() => {
    if (opts.discardProgress !== true && hasDrillProgress(db, courseId)) throw new DrillProgressExists();
    db.prepare("DELETE FROM topic WHERE course_id = ?").run(courseId);
    const insTopic = db.prepare("INSERT INTO topic (course_id, name, toolkit_json, usual_mistakes_json) VALUES (?, ?, ?, ?)");
    const insType = db.prepare("INSERT INTO question_type (topic_id, name) VALUES (?, ?)");
    const insWhole = db.prepare("INSERT INTO angle (type_id, kind, name, description, mistakes_json) VALUES (?, 'type', ?, '', '[]')");
    const assign = db.prepare(
      `UPDATE source_question SET type_id = ?
       WHERE id IN (SELECT q.id FROM source_question q JOIN paper p ON p.id = q.paper_id
                    WHERE p.course_id = ? AND p.kind = 'blank' AND p.stem || ':' || q.ref = ?)`,
    );
    for (const topic of map.topics) {
      const topicId = Number(insTopic.run(courseId, topic.name, json(topic.toolkit), json(topic.usualMistakes)).lastInsertRowid);
      for (const type of topic.types) {
        const typeId = Number(insType.run(topicId, type.name).lastInsertRowid);
        insWhole.run(typeId, type.name);
        for (const key of type.questionKeys) assign.run(typeId, courseId, key);
      }
    }
  })();
}

export function mapOf(db: Db, courseId: number): {
  topics: Array<{
    id: number; name: string; toolkit: string[]; usualMistakes: string[];
    types: Array<{ id: number; name: string; excluded: boolean; questionKeys: string[] }>;
  }>;
} {
  const topics = db.prepare("SELECT * FROM topic WHERE course_id = ? ORDER BY id").all(courseId) as Row[];
  const types = db.prepare(
    "SELECT t.* FROM question_type t JOIN topic o ON o.id = t.topic_id WHERE o.course_id = ? ORDER BY t.id",
  ).all(courseId) as Row[];
  const keys = db.prepare(
    `SELECT q.type_id AS type_id, p.stem || ':' || q.ref AS key
     FROM source_question q JOIN paper p ON p.id = q.paper_id
     WHERE p.course_id = ? AND q.type_id IS NOT NULL ORDER BY p.id, q.position`,
  ).all(courseId) as Array<{ type_id: number; key: string }>;
  return {
    topics: topics.map((t) => ({
      id: t.id, name: t.name, toolkit: JSON.parse(t.toolkit_json) as string[],
      usualMistakes: JSON.parse(t.usual_mistakes_json) as string[],
      types: types.filter((ty) => ty.topic_id === t.id).map((ty) => ({
        id: ty.id, name: ty.name, excluded: ty.excluded === 1,
        questionKeys: keys.filter((k) => k.type_id === ty.id).map((k) => k.key),
      })),
    })),
  };
}

// ---- angles ----

/** One angle of a type's new map. `id` names a stored angle it is the same as; without it a new one is made. */
export type AngleDraft = {
  /** What the other drafts and the parts call it. */
  ref: string; id?: number; name: string; description: string; mistakes: string[];
  /** The refs of the angles it requires: other drafts, or `angleRef` of an angle already on the map. */
  requires: string[];
};
export type TypeAngles = { typeId: number; angles: AngleDraft[]; parts: Array<{ partId: number; ref: string }> };

export const angleRef = (id: number): string => `angle:${id}`;

/**
 * The course's angles, by question type and then in the order they were made. A type with no map has one, not `mapped`, that
 * stands for the whole type.
 */
export function anglesOf(db: Db, courseId: number): Angle[] {
  const rows = db.prepare(
    `SELECT a.* FROM angle a JOIN question_type t ON t.id = a.type_id JOIN topic o ON o.id = t.topic_id
     WHERE o.course_id = ? AND (a.kind = 'mapped'
       OR (a.kind = 'type' AND NOT EXISTS (SELECT 1 FROM angle m WHERE m.type_id = a.type_id AND m.kind = 'mapped')))
     ORDER BY a.type_id, a.id`,
  ).all(courseId) as Row[];
  const requires = db.prepare("SELECT requires_id AS id FROM angle_requires WHERE angle_id = ? ORDER BY requires_id");
  return rows.map((r) => ({
    id: r.id, typeId: r.type_id, name: r.name, description: r.description, mistakes: JSON.parse(r.mistakes_json) as string[],
    mapped: r.kind === "mapped", requires: (requires.all(r.id) as Array<{ id: number }>).map((q) => q.id),
  }));
}

/** Every angle a map has ever given the type, those no longer on it included, oldest first. */
export function pastAnglesOf(db: Db, typeId: number): Array<{ id: number; name: string; description: string }> {
  return db.prepare("SELECT id, name, description FROM angle WHERE type_id = ? AND kind != 'type' ORDER BY id")
    .all(typeId) as Array<{ id: number; name: string; description: string }>;
}

/** What the angle is to the question type (see the `angle` table), or null when it is not, and never was, one of the type's. */
export function angleKindOf(db: Db, angleId: number, typeId: number): "type" | "mapped" | "retired" | null {
  const row = db.prepare("SELECT kind FROM angle WHERE id = ? AND type_id = ?").get(angleId, typeId) as { kind: "type" | "mapped" | "retired" } | undefined;
  return row?.kind ?? null;
}

/**
 * The one angle of every reference part that counts (its question has a type, and its paper is not excluded and has no error):
 * the mapped one, or the whole-type angle of a type with no map. A part added to the count after its type was mapped is on no
 * angle, and not listed, until the map is built again.
 */
export function partAnglesOf(db: Db, courseId: number): Array<{ partId: number; angleId: number }> {
  return db.prepare(
    `SELECT s.id AS partId, COALESCE(s.angle_id, w.id) AS angleId
     FROM source_part s JOIN source_question q ON q.id = s.question_id JOIN paper p ON p.id = q.paper_id
     JOIN angle w ON w.type_id = q.type_id AND w.kind = 'type'
     WHERE p.course_id = ? AND p.excluded = 0 AND p.error IS NULL
       AND (s.angle_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM angle m WHERE m.type_id = q.type_id AND m.kind = 'mapped'))
     ORDER BY p.id, q.position, s.position`,
  ).all(courseId) as Array<{ partId: number; angleId: number }>;
}

/** The angle of each part of a generated question, by part label. */
export function partAnglesOfQuestion(db: Db, questionId: number): Record<string, number> {
  const rows = db.prepare("SELECT label, angle_id FROM question_part_angle WHERE question_id = ?").all(questionId) as Row[];
  return Object.fromEntries(rows.map((r) => [r.label, r.angle_id]));
}

/**
 * What the angle of each part of a generated question is, by part label, with the angles of this course it requires. An angle
 * no longer on the map requires none.
 */
export function partAngleDetails(db: Db, courseId: number, questionId: number): Map<string, PartAngle> {
  const here = new Map(anglesOf(db, courseId).map((a) => [a.id, a]));
  const past = db.prepare("SELECT name, description, mistakes_json FROM angle WHERE id = ?");
  return new Map(Object.entries(partAnglesOfQuestion(db, questionId)).map(([label, id]): [string, PartAngle] => {
    const angle = here.get(id);
    if (angle) {
      const requires = angle.requires.flatMap((r) => here.get(r) ?? []).map((r) => ({ id: r.id, name: r.name, description: r.description }));
      return [label, { name: angle.name, description: angle.description, mistakes: angle.mistakes, requires }];
    }
    const row = past.get(id) as Row;
    return [label, { name: row.name, description: row.description, mistakes: JSON.parse(row.mistakes_json) as string[], requires: [] }];
  }));
}

/** The angle's name, whether or not it is still on the map; null when there is no such angle. */
export function angleName(db: Db, angleId: number): string | null {
  return (db.prepare("SELECT name FROM angle WHERE id = ?").get(angleId) as { name: string } | undefined)?.name ?? null;
}

/** Every angle there has ever been of the course's question types, on the map or not. */
export function allAnglesOf(db: Db, courseId: number): Array<{ id: number; typeId: number; name: string }> {
  return db.prepare(
    `SELECT a.id, a.type_id AS typeId, a.name FROM angle a JOIN question_type t ON t.id = a.type_id JOIN topic o ON o.id = t.topic_id
     WHERE o.course_id = ? ORDER BY a.id`,
  ).all(courseId) as Array<{ id: number; typeId: number; name: string }>;
}

/** How many generated questions of the course, of any status, have each angle as their primary one. */
export function angleUses(db: Db, courseId: number): Map<number, number> {
  const rows = db.prepare("SELECT angle_id AS id, count(*) AS n FROM question WHERE course_id = ? GROUP BY angle_id").all(courseId) as Array<{ id: number; n: number }>;
  return new Map(rows.map((r) => [r.id, r.n]));
}

/**
 * Replaces the angles, prerequisites and reference-part assignments of the types given, all or nothing; other types are left
 * alone. An angle no longer on the map is retired, not deleted, and generated questions keep the angle they were written for.
 * Refuses anything that is not of this course.
 */
export function storeAngles(db: Db, courseId: number, types: TypeAngles[]): void {
  db.transaction(() => {
    const ofCourse = new Set(mapOf(db, courseId).topics.flatMap((t) => t.types.map((ty) => ty.id)));
    const ids = new Map(anglesOf(db, courseId).filter((a) => a.mapped).map((a) => [angleRef(a.id), a.id]));
    const clearParts = db.prepare("UPDATE source_part SET angle_id = NULL WHERE question_id IN (SELECT id FROM source_question WHERE type_id = ?)");
    const retire = db.prepare("UPDATE angle SET kind = 'retired' WHERE type_id = ? AND kind = 'mapped'");
    const restore = db.prepare("UPDATE angle SET kind = 'mapped', mistakes_json = ? WHERE id = ? AND type_id = ? AND kind = 'retired'");
    const insert = db.prepare("INSERT INTO angle (type_id, kind, name, description, mistakes_json) VALUES (?, 'mapped', ?, ?, ?)");
    const assign = db.prepare("UPDATE source_part SET angle_id = ? WHERE id = ? AND question_id IN (SELECT id FROM source_question WHERE type_id = ?)");
    const unlink = db.prepare("DELETE FROM angle_requires WHERE angle_id IN (SELECT id FROM angle WHERE type_id = ?)");
    const link = db.prepare("INSERT INTO angle_requires (angle_id, requires_id) SELECT ?, id FROM angle WHERE id = ? AND kind = 'mapped'");

    for (const { typeId, angles, parts } of types) {
      if (!ofCourse.has(typeId)) throw new Error(`question type ${typeId} is not of this course`);
      clearParts.run(typeId);
      retire.run(typeId);
      for (const a of angles) {
        if (a.id === undefined) ids.set(a.ref, Number(insert.run(typeId, a.name, a.description, json(a.mistakes)).lastInsertRowid));
        else if (restore.run(json(a.mistakes), a.id, typeId).changes === 1) ids.set(a.ref, a.id);
        else throw new Error(`angle ${a.id} is not one of question type ${typeId}`);
      }
      for (const p of parts) {
        if (assign.run(ids.get(p.ref), p.partId, typeId).changes !== 1) throw new Error(`reference part ${p.partId} is not of question type ${typeId}`);
      }
    }
    // Links go in once every angle is there.
    for (const { typeId, angles } of types) {
      unlink.run(typeId);
      for (const a of angles) {
        for (const ref of a.requires) {
          if (link.run(ids.get(a.ref), ids.get(ref) ?? null).changes !== 1) throw new Error(`the prerequisite ${ref} of "${a.name}" is not an angle of this course's map`);
        }
      }
    }
    db.prepare("DELETE FROM angle_requires WHERE requires_id IN (SELECT id FROM angle WHERE kind = 'retired')").run();
  })();
}

// ---- step bookkeeping and spend ----

export function stepDone(db: Db, courseId: number, scope: string, step: string, signature: string): boolean {
  const row = db.prepare("SELECT signature FROM step_done WHERE course_id = ? AND scope = ? AND step = ?")
    .get(courseId, scope, step) as { signature: string } | undefined;
  return row?.signature === signature;
}

export function markStep(db: Db, courseId: number, scope: string, step: string, signature: string): void {
  db.prepare(
    `INSERT INTO step_done (course_id, scope, step, signature) VALUES (?, ?, ?, ?)
     ON CONFLICT (course_id, scope, step) DO UPDATE SET signature = excluded.signature`,
  ).run(courseId, scope, step, signature);
}

/** Forget every step recorded for each of `scopes`, so those steps run again. */
export function clearSteps(db: Db, courseId: number, scopes: string[]): void {
  const remove = db.prepare("DELETE FROM step_done WHERE course_id = ? AND scope = ?");
  db.transaction(() => {
    for (const scope of scopes) remove.run(courseId, scope);
  })();
}

/** Forget one step of one scope, so it runs again. */
export function clearStep(db: Db, courseId: number, scope: string, step: string): void {
  db.prepare("DELETE FROM step_done WHERE course_id = ? AND scope = ? AND step = ?").run(courseId, scope, step);
}

/** The id of the newest spend row, or 0; spend rows added later have larger ids. */
export function lastSpendId(db: Db): number {
  return (db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM spend").get() as { id: number }).id;
}

/** Requests made and dollars spent for the course in spend rows after `afterId`. */
export function spendSince(db: Db, courseId: number, afterId: number): { requests: number; dollars: number } {
  return db.prepare(
    "SELECT count(*) AS requests, COALESCE(SUM(dollars), 0) AS dollars FROM spend WHERE course_id = ? AND id > ?",
  ).get(courseId, afterId) as { requests: number; dollars: number };
}

export function addSpend(
  db: Db,
  row: { at: Date; courseId: number | null; step: string; tokensIn: number; tokensOut: number; dollars: number },
): void {
  db.prepare("INSERT INTO spend (at, course_id, step, tokens_in, tokens_out, dollars) VALUES (?, ?, ?, ?, ?, ?)")
    .run(row.at.toISOString(), row.courseId, row.step, row.tokensIn, row.tokensOut, row.dollars);
}

/** Dollars spent in the calendar month (UTC) containing `now`. */
export function spentThisMonth(db: Db, now: Date): number {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  const row = db.prepare("SELECT COALESCE(SUM(dollars), 0) AS total FROM spend WHERE at >= ? AND at < ?")
    .get(start, end) as { total: number };
  return row.total;
}

/** Each topic's share of the exam: paper-weighted question counts, skipping excluded and failed papers. Empty when nothing counts. */
export function topicShares(db: Db, courseId: number): Array<{ topicId: number; name: string; share: number }> {
  const rows = db.prepare(
    `SELECT o.id AS topic_id, o.name AS name, COALESCE(SUM(p.weight), 0) AS weight
     FROM topic o
     LEFT JOIN question_type t ON t.topic_id = o.id
     LEFT JOIN source_question q ON q.type_id = t.id
     LEFT JOIN paper p ON p.id = q.paper_id AND p.excluded = 0 AND p.error IS NULL
     WHERE o.course_id = ? GROUP BY o.id ORDER BY o.id`,
  ).all(courseId) as Array<{ topic_id: number; name: string; weight: number }>;
  const total = rows.reduce((sum, r) => sum + r.weight, 0);
  if (total === 0) return [];
  return rows.map((r) => ({ topicId: r.topic_id, name: r.name, share: r.weight / total }));
}

/** Each question type's share of the exam, by type id: the weight of its reference questions over that of all of the course's. */
export function typeShares(db: Db, courseId: number): Map<number, number> {
  const rows = db.prepare(
    `SELECT q.type_id AS id, SUM(p.weight) AS weight
     FROM source_question q JOIN paper p ON p.id = q.paper_id JOIN question_type t ON t.id = q.type_id JOIN topic o ON o.id = t.topic_id
     WHERE o.course_id = ? AND p.excluded = 0 AND p.error IS NULL GROUP BY q.type_id`,
  ).all(courseId) as Array<{ id: number; weight: number }>;
  const total = rows.reduce((sum, r) => sum + r.weight, 0);
  return new Map(rows.map((r) => [r.id, total === 0 ? 0 : r.weight / total]));
}

// ---- generation ----

/** Everything needed to write a new block of one question type, or null when the type does not exist. */
export function typeForGeneration(db: Db, typeId: number): GenerationSource | null {
  const type = db.prepare(
    `SELECT t.id AS id, t.name AS name, o.name AS topic, o.toolkit_json AS toolkit, o.usual_mistakes_json AS mistakes
     FROM question_type t JOIN topic o ON o.id = t.topic_id WHERE t.id = ?`,
  ).get(typeId) as Row | undefined;
  if (!type) return null;
  // Stems end in a year or term, so the later paper sorts last in stem order; position breaks ties within a paper.
  const papers = db.prepare(
    `SELECT DISTINCT p.id AS id, p.stem AS stem FROM source_question q JOIN paper p ON p.id = q.paper_id
     WHERE q.type_id = ? AND p.excluded = 0 AND p.error IS NULL ORDER BY p.stem DESC, p.id DESC`,
  ).all(typeId) as Row[];
  const references = papers.flatMap((p) => questionsOf(db, p.id).filter((q) => q.typeId === typeId));
  const all = references.flatMap((q) => [...q.figures, ...q.parts.flatMap((part) => part.figures)]);
  const kinds = [...new Set(references.flatMap((q) => q.parts.map((part) => part.kind)))];
  return {
    typeId: type.id, typeName: type.name, topicName: type.topic,
    toolkit: JSON.parse(type.toolkit) as string[], usualMistakes: JSON.parse(type.mistakes) as string[],
    kinds, references,
    figures: all.filter((f) => f.imagePath !== null && !f.marked && f.verdict !== "not_a_figure" && !f.excluded),
    needsFigure: all.length > 0,
    plain: references.filter((q) => q.figures.length === 0 && q.parts.every((part) => part.figures.length === 0)),
  };
}

/**
 * The course's question types with how many reference questions each has (on papers that are not excluded and have
 * no error, as `typeForGeneration` counts them), most first, ties by id.
 */
export function questionTypesOf(db: Db, courseId: number): Array<{ id: number; name: string; excluded: boolean; references: number }> {
  const rows = db.prepare(
    `SELECT t.id AS id, t.name AS name, t.excluded AS excluded, COUNT(p.id) AS refs
     FROM question_type t
     JOIN topic o ON o.id = t.topic_id
     LEFT JOIN source_question q ON q.type_id = t.id
     LEFT JOIN paper p ON p.id = q.paper_id AND p.excluded = 0 AND p.error IS NULL
     WHERE o.course_id = ? GROUP BY t.id ORDER BY refs DESC, t.id`,
  ).all(courseId) as Row[];
  return rows.map((r) => ({ id: r.id, name: r.name, excluded: r.excluded === 1, references: r.refs }));
}

export function setTypeExcluded(db: Db, typeId: number, excluded: boolean): void {
  db.prepare("UPDATE question_type SET excluded = ? WHERE id = ?").run(excluded ? 1 : 0, typeId);
}

// ---- generated questions ----

function questionRow(r: Row): QuestionRow {
  return {
    id: r.id, courseId: r.course_id, topicId: r.topic_id, typeId: r.type_id, angleId: r.angle_id, purpose: r.purpose, reason: r.reason, followUp: r.follow_up === 1, figureId: r.figure_id,
    difficulty: r.difficulty as Difficulty, block: JSON.parse(r.block_json) as Block, status: r.status,
    createdAt: r.created_at, servedAt: r.served_at, committedAt: r.committed_at, skippedAt: r.skipped_at, requested: r.requested === 1, retest: r.retest === 1,
    hintsShown: JSON.parse(r.hints_json) as Record<string, number>, secondsToProduce: r.seconds_to_produce,
    answers: parse<unknown>(r.answers_json), result: parse<unknown>(r.result_json),
  };
}

/**
 * Stores a freshly produced block as `ready`; returns its id. `angleId` is the angle it was written for, given to the block
 * and each of its parts; without one that is the angle standing for the whole type. `purpose` is `first` when not given.
 */
export function addQuestion(
  db: Db,
  row: {
    courseId: number; topicId: number; typeId: number; angleId?: number; figureId: number | null; difficulty: Difficulty;
    block: Block; secondsToProduce: number; createdAt: Date; requested?: boolean; purpose?: Purpose; reason?: string; followUp?: boolean;
  },
): number {
  return db.transaction(() => {
    const angle = db.prepare("SELECT id FROM angle WHERE type_id = ? AND CASE WHEN ? IS NULL THEN kind = 'type' ELSE id = ? END")
      .get(row.typeId, row.angleId ?? null, row.angleId ?? null) as { id: number } | undefined;
    if (!angle) throw new Error(`question type ${row.typeId} has no angle ${row.angleId ?? "of its own"}`);
    const info = db.prepare(
      `INSERT INTO question (course_id, topic_id, type_id, angle_id, figure_id, difficulty, block_json, status, created_at, seconds_to_produce, requested, purpose, reason, follow_up)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.courseId, row.topicId, row.typeId, angle.id, row.figureId, row.difficulty, json(row.block), row.createdAt.toISOString(), row.secondsToProduce,
      row.requested === true ? 1 : 0, row.purpose ?? "first", row.reason ?? null, row.followUp === true ? 1 : 0,
    );
    const id = Number(info.lastInsertRowid);
    const assign = db.prepare("INSERT INTO question_part_angle (question_id, label, angle_id) VALUES (?, ?, ?)");
    for (const part of row.block.parts) assign.run(id, part.label, angle.id);
    return id;
  })();
}

export function questionById(db: Db, id: number): QuestionRow | null {
  const row = db.prepare("SELECT * FROM question WHERE id = ?").get(id) as Row | undefined;
  return row ? questionRow(row) : null;
}

/** The block being worked on: the oldest `served` one, if a fault left several. */
export function currentQuestion(db: Db, courseId: number): QuestionRow | null {
  const row = db.prepare("SELECT * FROM question WHERE course_id = ? AND status = 'served' ORDER BY id LIMIT 1").get(courseId) as Row | undefined;
  return row ? questionRow(row) : null;
}

/** Blocks produced and not yet shown, oldest first. */
export function readyQuestions(db: Db, courseId: number): QuestionRow[] {
  return (db.prepare("SELECT * FROM question WHERE course_id = ? AND status = 'ready' ORDER BY created_at, id").all(courseId) as Row[]).map(questionRow);
}

export function markServed(db: Db, id: number, at: Date): void {
  db.prepare("UPDATE question SET status = 'served', served_at = ? WHERE id = ?").run(at.toISOString(), id);
}

/** Stores why a question is given to the student now, in place of what was stored when it was planned. */
export function setReason(db: Db, id: number, why: { reason: string; followUp: boolean }): void {
  db.prepare("UPDATE question SET reason = ?, follow_up = ? WHERE id = ?").run(why.reason, why.followUp ? 1 : 0, id);
}

/**
 * Puts a served block back to ready, noting when it was skipped; false (and no change) from any other status. A block that
 * was served as a retest stops being one: a skipped block is only opened by choice, and the retest takes another block.
 */
export function skipQuestion(db: Db, id: number, at: Date): boolean {
  return db.prepare("UPDATE question SET status = 'ready', skipped_at = ?, retest = 0 WHERE id = ? AND status = 'served'").run(at.toISOString(), id).changes === 1;
}

/**
 * Shows one more hint rung on part `label` of a served block, up to `rungs`, and returns how many are now shown on it; null
 * (and no change) when the block is not being answered. The count is read and written in one step, so two calls never
 * show the same rung twice or skip one.
 */
export function showNextHint(db: Db, id: number, label: string, rungs: number): number | null {
  return db.transaction((): number | null => {
    const row = db.prepare("SELECT hints_json FROM question WHERE id = ? AND status = 'served'").get(id) as { hints_json: string } | undefined;
    if (!row) return null;
    const shown = JSON.parse(row.hints_json) as Record<string, number>;
    const count = Math.min(rungs, (shown[label] ?? 0) + 1);
    db.prepare("UPDATE question SET hints_json = ? WHERE id = ?").run(json({ ...shown, [label]: count }), id);
    return count;
  })();
}

/** Every generated question of the course, of any status, newest first. */
export function questionsOfCourse(db: Db, courseId: number): QuestionRow[] {
  return (db.prepare("SELECT * FROM question WHERE course_id = ? ORDER BY created_at DESC, id DESC").all(courseId) as Row[]).map(questionRow);
}

/** Commits a served block with its answers and result; false (and no change) from any other status. */
export function commitQuestion(db: Db, id: number, answers: unknown, result: unknown, at: Date): boolean {
  const info = db.prepare(
    "UPDATE question SET status = 'committed', answers_json = ?, result_json = ?, committed_at = ? WHERE id = ? AND status = 'served'",
  ).run(json(answers), json(result), at.toISOString(), id);
  return info.changes === 1;
}

export function reportQuestion(db: Db, id: number): void {
  db.prepare("UPDATE question SET status = 'reported' WHERE id = ?").run(id);
}

/** Replaces the result of a committed block. */
export function setQuestionResult(db: Db, id: number, result: unknown): void {
  db.prepare("UPDATE question SET result_json = ? WHERE id = ? AND status = 'committed'").run(json(result), id);
}

/** Committed blocks of one topic, oldest first, for recomputing its level. */
export function committedQuestionsOfTopic(db: Db, courseId: number, topicId: number): QuestionRow[] {
  return (db.prepare(
    "SELECT * FROM question WHERE course_id = ? AND topic_id = ? AND status = 'committed' ORDER BY committed_at, id",
  ).all(courseId, topicId) as Row[]).map(questionRow);
}

/** Topic ids of the most recent blocks (ready, served, committed or reported), newest first. */
export function lastTopics(db: Db, courseId: number, n: number): number[] {
  return (db.prepare(
    `SELECT topic_id FROM question WHERE course_id = ? AND status IN ('ready', 'served', 'committed', 'reported')
     ORDER BY created_at DESC, id DESC LIMIT ?`,
  ).all(courseId, n) as Row[]).map((r) => r.topic_id);
}

/** How many generated questions the course has, of any status. */
export function questionCount(db: Db, courseId: number): number {
  return (db.prepare("SELECT count(*) AS n FROM question WHERE course_id = ?").get(courseId) as { n: number }).n;
}

/** Every stored block of a type, of any status, newest first. */
export function blocksOfType(db: Db, courseId: number, typeId: number): Block[] {
  return (db.prepare("SELECT block_json FROM question WHERE course_id = ? AND type_id = ? ORDER BY created_at DESC, id DESC")
    .all(courseId, typeId) as Row[]).map((r) => JSON.parse(r.block_json) as Block);
}

/** How many stored questions of the type, of any status, were written on each figure. */
export function figureUses(db: Db, courseId: number, typeId: number): Map<number, number> {
  const rows = db.prepare(
    "SELECT figure_id AS id, count(*) AS n FROM question WHERE course_id = ? AND type_id = ? AND figure_id IS NOT NULL GROUP BY figure_id",
  ).all(courseId, typeId) as Array<{ id: number; n: number }>;
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** The figures on which a new question of the type came out as a repeat; no more are written on them. */
export function usedUpFigures(db: Db, typeId: number): Set<number> {
  return new Set((db.prepare("SELECT figure_id AS id FROM figure_used_up WHERE type_id = ?").all(typeId) as Array<{ id: number }>).map((r) => r.id));
}

export function markFigureUsedUp(db: Db, typeId: number, figureId: number): void {
  db.prepare("INSERT OR IGNORE INTO figure_used_up (type_id, figure_id) VALUES (?, ?)").run(typeId, figureId);
}

// ---- retests ----

/** Puts the type on the course's retest queue because of block `questionId`; no change when the type is already on it. */
export function queueRetest(db: Db, courseId: number, typeId: number, questionId: number): void {
  db.prepare("INSERT OR IGNORE INTO retest (course_id, type_id, question_id) VALUES (?, ?, ?)").run(courseId, typeId, questionId);
}

/** Makes block `questionId` the one the type's waiting retest is for; no change when the type is not on the queue. */
export function pointRetest(db: Db, courseId: number, typeId: number, questionId: number): void {
  db.prepare("UPDATE retest SET question_id = ? WHERE course_id = ? AND type_id = ?").run(questionId, courseId, typeId);
}

/**
 * The course's retest queue, the earliest miss first: each type with its topic and the block that put it there. That block
 * is a committed one, or one skipped after help was taken on it; its time is then the time of the skip.
 */
export function retestsOf(db: Db, courseId: number): Retest[] {
  const rows = db.prepare(
    `SELECT r.type_id AS type_id, r.question_id AS question_id, q.topic_id AS topic_id
     FROM retest r JOIN question q ON q.id = r.question_id
     WHERE r.course_id = ? ORDER BY coalesce(q.committed_at, q.skipped_at), q.id`,
  ).all(courseId) as Row[];
  return rows.map((r) => ({ typeId: r.type_id, topicId: r.topic_id, questionId: r.question_id }));
}

/** Takes the type off the course's retest queue. */
export function dropRetest(db: Db, courseId: number, typeId: number): void {
  db.prepare("DELETE FROM retest WHERE course_id = ? AND type_id = ?").run(courseId, typeId);
}

/** Takes off the queue the retest that block `questionId` caused, if it is still waiting. */
export function dropRetestCausedBy(db: Db, questionId: number): void {
  db.prepare("DELETE FROM retest WHERE question_id = ?").run(questionId);
}

/** Marks a block as served as a retest. */
export function markRetest(db: Db, id: number): void {
  db.prepare("UPDATE question SET retest = 1 WHERE id = ?").run(id);
}

/**
 * How many blocks of the course were committed after block `questionId` was (after it was skipped, when it was never
 * committed), leaving out those of topic `exceptTopicId` unless it is null. Reported blocks are not counted.
 */
export function committedSince(db: Db, courseId: number, questionId: number, exceptTopicId: number | null): number {
  return (db.prepare(
    `SELECT count(*) AS n FROM question q JOIN question m ON m.id = ?
     WHERE q.course_id = ? AND q.status = 'committed' AND q.id != m.id
       AND (q.committed_at > coalesce(m.committed_at, m.skipped_at) OR (q.committed_at = coalesce(m.committed_at, m.skipped_at) AND q.id > m.id))
       AND (? IS NULL OR q.topic_id != ?)`,
  ).get(questionId, courseId, exceptTopicId, exceptTopicId) as { n: number }).n;
}

// ---- side chat ----

/** Stores one exchange of the side chat with its question. */
export function addChatExchange(db: Db, row: { questionId: number; asked: string; reply: string; at: Date; beforeCommit: boolean }): void {
  db.prepare("INSERT INTO chat_exchange (question_id, asked, reply, at, before_commit) VALUES (?, ?, ?, ?, ?)")
    .run(row.questionId, row.asked, row.reply, row.at.toISOString(), row.beforeCommit ? 1 : 0);
}

/** The side-chat exchanges of one question, oldest first. */
export function chatOf(db: Db, questionId: number): ChatExchange[] {
  return (db.prepare("SELECT asked, reply, at, before_commit FROM chat_exchange WHERE question_id = ? ORDER BY id").all(questionId) as Row[])
    .map((r) => ({ asked: r.asked, reply: r.reply, at: r.at, beforeCommit: r.before_commit === 1 }));
}

/**
 * What the student typed into the side chat on the last `blocks` committed blocks of the topic that have any chat, newest
 * first. Reported blocks are left out.
 */
export function chatQuestionsOfTopic(db: Db, courseId: number, topicId: number, blocks: number): string[] {
  return (db.prepare(
    `SELECT e.asked AS asked FROM chat_exchange e JOIN question q ON q.id = e.question_id
     WHERE q.id IN (
       SELECT b.id FROM question b
       WHERE b.course_id = ? AND b.topic_id = ? AND b.status = 'committed' AND EXISTS (SELECT 1 FROM chat_exchange x WHERE x.question_id = b.id)
       ORDER BY b.committed_at DESC, b.id DESC LIMIT ?)
     ORDER BY q.committed_at DESC, q.id DESC, e.id DESC`,
  ).all(courseId, topicId, blocks) as Row[]).map((r) => r.asked as string);
}

// ---- why parts were missed ----

/** The stored diagnosis of each missed part of a question, by part label; a part nothing was submitted for has none. */
export function diagnosesOf(db: Db, questionId: number): Map<string, DiagnosisRow> {
  const rows = db.prepare("SELECT * FROM diagnosis WHERE question_id = ?").all(questionId) as Row[];
  return new Map(rows.map((r) => [r.label as string, {
    line: JSON.parse(r.line_json) as string, state: r.state, asked: r.asked === 1, cause: r.cause, description: r.description,
    confident: r.confident === 1, prerequisiteAngleId: r.prerequisite_angle_id,
  }]));
}

/**
 * Stores what the student typed for missed parts of a committed block, all or nothing, before any request: a part in
 * `asked` waits for its reply, any other is settled as `unknown`. False, and no change, when the block is not committed or
 * one of the parts is stored already, so a block is never asked about twice.
 */
export function claimDiagnoses(db: Db, questionId: number, lines: Array<{ label: string; line: string; asked: boolean }>, at: Date): boolean {
  return db.transaction(() => {
    const stored = diagnosesOf(db, questionId);
    if (questionById(db, questionId)?.status !== "committed" || lines.some((l) => stored.has(l.label))) return false;
    if (lines.some((l) => l.asked) && [...stored.values()].some((d) => d.asked)) return false;
    const insert = db.prepare("INSERT INTO diagnosis (question_id, label, line_json, state, asked, at) VALUES (?, ?, ?, ?, ?, ?)");
    for (const l of lines) insert.run(questionId, l.label, json(l.line), l.asked ? "waiting" : "done", l.asked ? 1 : 0, at.toISOString());
    return true;
  }).immediate();
}

/** Stores the reply for the parts still waiting; null marks them failed. A part the student declined meanwhile stays declined. */
export function settleDiagnoses(db: Db, questionId: number, found: Map<string, Diagnosis> | null): void {
  db.transaction(() => {
    if (found !== null) {
      // The prerequisite can have gone with its map since the request was made; its name is then lost and the cause stays.
      const settle = db.prepare(
        `UPDATE diagnosis SET state = 'done', cause = ?, description = ?, confident = ?, prerequisite_angle_id = (SELECT id FROM angle WHERE id = ?)
         WHERE question_id = ? AND label = ? AND state = 'waiting'`,
      );
      for (const [label, d] of found) settle.run(d.cause, d.description, d.confident ? 1 : 0, d.prerequisiteAngleId, questionId, label);
    }
    db.prepare("UPDATE diagnosis SET state = 'failed' WHERE question_id = ? AND state = 'waiting'").run(questionId);
  })();
}

/** Takes back the cause of one part because the student says it is wrong; the line stays. False when nothing is stored for the part. */
export function declineDiagnosis(db: Db, questionId: number, label: string): boolean {
  return db.prepare(
    `UPDATE diagnosis SET state = 'declined', cause = 'unknown', description = NULL, confident = 0, prerequisite_angle_id = NULL
     WHERE question_id = ? AND label = ?`,
  ).run(questionId, label).changes === 1;
}

const DEFAULT_LEVEL = 2;

/** Every topic of the course with its exam share, level (2 when never set) and recent evidence. */
export function levelsOf(db: Db, courseId: number): Array<{ topicId: number; name: string; share: number; level: number; streak: StreakEntry[] }> {
  const shares = new Map(topicShares(db, courseId).map((s) => [s.topicId, s.share]));
  const levels = new Map(
    (db.prepare("SELECT * FROM topic_level WHERE course_id = ?").all(courseId) as Row[]).map((r) => [r.topic_id as number, r]),
  );
  return (db.prepare("SELECT id, name FROM topic WHERE course_id = ? ORDER BY id").all(courseId) as Row[]).map((t) => {
    const stored = levels.get(t.id);
    return {
      topicId: t.id, name: t.name, share: shares.get(t.id) ?? 0, level: stored?.level ?? DEFAULT_LEVEL,
      streak: stored ? (JSON.parse(stored.streak_json) as StreakEntry[]) : [],
    };
  });
}

export function setLevel(db: Db, courseId: number, topicId: number, level: number, streak: StreakEntry[]): void {
  db.prepare(
    `INSERT INTO topic_level (course_id, topic_id, level, streak_json) VALUES (?, ?, ?, ?)
     ON CONFLICT (course_id, topic_id) DO UPDATE SET level = excluded.level, streak_json = excluded.streak_json`,
  ).run(courseId, topicId, level, json(streak));
}

// ---- focus ----

/** The topics the student chose to drill, by id; empty means every topic. */
export function focusOf(db: Db, courseId: number): number[] {
  return (db.prepare("SELECT topic_id FROM course_focus WHERE course_id = ? ORDER BY topic_id").all(courseId) as Row[]).map((r) => r.topic_id as number);
}

/** Replaces the course's focus; an empty list clears it. */
export function setFocus(db: Db, courseId: number, topicIds: number[]): void {
  db.transaction(() => {
    db.prepare("DELETE FROM course_focus WHERE course_id = ?").run(courseId);
    const insert = db.prepare("INSERT OR IGNORE INTO course_focus (course_id, topic_id) VALUES (?, ?)");
    for (const topicId of topicIds) insert.run(courseId, topicId);
  })();
}

// ---- figure review ----

/** Figures of the course with their paper and question, flagged verdicts (not `ok`) first, then by id. */
export function figuresForReview(db: Db, courseId: number): Array<StoredFigure & { paper: string; question: string; excluded: boolean }> {
  const rows = db.prepare(
    `SELECT f.*, p.stem AS paper, q.ref AS question
     FROM figure f JOIN source_question q ON q.id = f.question_id JOIN paper p ON p.id = q.paper_id
     WHERE p.course_id = ?
     ORDER BY (f.verdict IS NOT NULL AND f.verdict != 'ok') DESC, f.id`,
  ).all(courseId) as Row[];
  return rows.map((r) => ({ ...figureOf(r), paper: r.paper, question: r.question, excluded: r.excluded === 1 }));
}

export function setFigureExcluded(db: Db, figureId: number, excluded: boolean): void {
  db.prepare("UPDATE figure SET excluded = ? WHERE id = ?").run(excluded ? 1 : 0, figureId);
}

// ---- reads for the HTTP API ----

export function courseById(db: Db, id: number): { id: number; name: string } | null {
  return (db.prepare("SELECT id, name FROM course WHERE id = ?").get(id) as { id: number; name: string } | undefined) ?? null;
}

/** Every course with its number of topics and of source questions (on papers that are not excluded and have no error), and whether it has an angle map. */
export function courseSummaries(db: Db): Array<{ id: number; name: string; topics: number; questions: number; mapped: boolean }> {
  const rows = db.prepare(
    `SELECT c.id AS id, c.name AS name,
       (SELECT COUNT(*) FROM topic o WHERE o.course_id = c.id) AS topics,
       (SELECT COUNT(*) FROM source_question q JOIN paper p ON p.id = q.paper_id
         WHERE p.course_id = c.id AND p.excluded = 0 AND p.error IS NULL) AS questions,
       EXISTS (SELECT 1 FROM angle a JOIN question_type t ON t.id = a.type_id JOIN topic o ON o.id = t.topic_id
         WHERE o.course_id = c.id AND a.kind = 'mapped') AS mapped
     FROM course c ORDER BY c.id`,
  ).all() as Array<{ id: number; name: string; topics: number; questions: number; mapped: number }>;
  return rows.map((r) => ({ ...r, mapped: r.mapped === 1 }));
}

/** A figure's image file, whether it is excluded, and the course it belongs to, or null when no such figure exists. */
export function figureFile(db: Db, figureId: number): { courseId: number; imagePath: string | null; excluded: boolean } | null {
  const row = db.prepare(
    `SELECT p.course_id AS course_id, f.image_path AS image_path, f.excluded AS excluded
     FROM figure f JOIN source_question q ON q.id = f.question_id JOIN paper p ON p.id = q.paper_id WHERE f.id = ?`,
  ).get(figureId) as { course_id: number; image_path: string | null; excluded: number } | undefined;
  return row ? { courseId: row.course_id, imagePath: row.image_path, excluded: row.excluded === 1 } : null;
}

// ---- prepared sets ----

function setRow(r: Row): SetRow {
  return {
    id: r.id, courseId: r.course_id, stage: r.stage as SetStage, remoteId: r.remote_id, items: JSON.parse(r.items_json) as SetItem[],
    asked: r.asked, ready: r.ready, reserve: r.reserve, createdAt: r.created_at, finishedAt: r.finished_at, note: r.note,
  };
}

export function addSet(
  db: Db, row: { courseId: number; remoteId: string; items: SetItem[]; asked: number; reserve: number; createdAt: Date },
): number {
  const info = db.prepare(
    "INSERT INTO prepared_set (course_id, stage, remote_id, items_json, asked, reserve, created_at) VALUES (?, 'writing', ?, ?, ?, ?, ?)",
  ).run(row.courseId, row.remoteId, json(row.items), row.asked, row.reserve, row.createdAt.toISOString());
  return Number(info.lastInsertRowid);
}

/** Moves a set on: its stage, remote batch, items and what is still set aside. A final stage takes `finishedAt`. */
export function updateSet(
  db: Db, id: number,
  row: { stage: SetStage; remoteId: string | null; items: SetItem[]; ready: number; reserve: number; finishedAt?: Date; note?: string | null },
): void {
  db.prepare("UPDATE prepared_set SET stage = ?, remote_id = ?, items_json = ?, ready = ?, reserve = ?, finished_at = ?, note = ? WHERE id = ?")
    .run(row.stage, row.remoteId, json(row.items), row.ready, row.reserve, row.finishedAt?.toISOString() ?? null, row.note ?? null, id);
}

/** Sets still being written or checked, oldest first. */
export function openSets(db: Db): SetRow[] {
  return (db.prepare("SELECT * FROM prepared_set WHERE stage IN ('writing', 'checking') ORDER BY id").all() as Row[]).map(setRow);
}

/** The course's newest set, or null. */
export function latestSet(db: Db, courseId: number): SetRow | null {
  const row = db.prepare("SELECT * FROM prepared_set WHERE course_id = ? ORDER BY id DESC LIMIT 1").get(courseId) as Row | undefined;
  return row ? setRow(row) : null;
}

/** Dollars set aside for sets still being written or checked. */
export function setAsideForSets(db: Db): number {
  return (db.prepare("SELECT COALESCE(SUM(reserve), 0) AS total FROM prepared_set WHERE stage IN ('writing', 'checking')").get() as { total: number }).total;
}
