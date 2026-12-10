import type { Db } from "../db/open.js";
import { papersOf, questionsOf } from "../db/records.js";
import type { StoredFigure } from "../types.js";

/** A figure as the spike wrote it; a figure judged not a figure is left out. */
function figures(list: StoredFigure[]) {
  return list.filter((f) => f.verdict !== "not_a_figure").map((f) => ({ page: f.page, box: f.box, region_id: null }));
}

/** The course's blank papers in the shape of the spike's papers.json, which spike/ingest/score.py scores. */
export function exportSpikeShape(db: Db, courseId: number): Array<{ paper: string; questions: unknown[]; error: string | null }> {
  return papersOf(db, courseId)
    .filter((p) => p.kind === "blank")
    .map((p) => ({
      paper: p.stem,
      questions: questionsOf(db, p.id).map((q) => ({
        id: q.ref,
        first_number: q.firstNumber,
        setup: q.setup,
        parts: q.parts.map((part) => ({
          label: part.label,
          prompt: part.prompt,
          kind: part.kind,
          choices: part.choices,
          points: part.points,
          figures: figures(part.figures),
        })),
        figures: figures(q.figures),
      })),
      error: p.error,
    }));
}
