/** [x0, y0, x1, y1] in fractions of the page, origin top left. */
export type Box = [number, number, number, number];

export type Kind = "choice" | "value" | "expression" | "self_marked";

export type Effort = "low" | "medium";

export type ExtractedFigure = { page: number; box: Box; source: "region" | "model"; slots: string[] };
export type ExtractedPart = { label: string; prompt: string; kind: Kind; choices: string[]; points: number | null; figures: ExtractedFigure[] };
export type ExtractedQuestion = { ref: string; firstNumber: number; setup: string; parts: ExtractedPart[]; figures: ExtractedFigure[] };
export type PaperFacts = { format: string; timeLimitMinutes: number | null; allowedAids: string };
export type ExamMap = { topics: Array<{ name: string; toolkit: string[]; usualMistakes: string[]; types: Array<{ name: string; questionKeys: string[] }> }> };

export type Verdict = "ok" | "two_figures" | "unsettled" | "not_a_figure";
export type StoredFigure = { id: number; questionId: number; partId: number | null; position: number; page: number; box: Box; startBox: Box; source: "region" | "model"; slots: string[]; verdict: Verdict | null; reason: string | null; imagePath: string | null; printed: string[] | null; description: string | null; marked: boolean };
export type StoredPart = { id: number; questionId: number; position: number; label: string; prompt: string; kind: Kind; choices: string[]; points: number | null; officialAnswer: string | null; officialSteps: string[] | null; answerLegible: boolean | null; unofficialAnswer: string | null; mistakes: Array<{ choice: string; mistake: string }> | null; figures: StoredFigure[] };
export type StoredQuestion = { id: number; paperId: number; position: number; ref: string; firstNumber: number; setup: string; typeId: number | null; parts: StoredPart[]; figures: StoredFigure[] };
