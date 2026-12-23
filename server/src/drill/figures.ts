import type { Angle, GenerationSource, Kind, StoredFigure, StoredPart, StoredQuestion } from "../types.js";

/** What the next block of a type is written from: a figure with every reference, or no figure with the figure-less references. */
export type Material = { figure: StoredFigure | null; source: GenerationSource };

/**
 * The figure for the next block of a type, or null when no block can be written.
 *
 * - A type whose references have no figures is written without one.
 * - A figure in `usedUp` (a repeat came out of it) or in `taken` (given to another block being written now) is not chosen.
 * - Among the rest, the least used wins, ties in reference order. `uses` counts the type's stored questions per figure.
 * - A type that also has figure-less references uses each figure once, then is written without a figure from those
 *   references. A type with only figure references reuses its figures until each is used up.
 */
export function chooseMaterial(
  source: GenerationSource, uses: Map<number, number>, usedUp: Set<number>, taken: Set<number> = new Set(),
): Material | null {
  if (source.references.length === 0) return null;
  if (!source.needsFigure) return { figure: null, source };
  const mixed = source.plain.length > 0;
  const free = source.figures.filter((f) => !usedUp.has(f.id) && !taken.has(f.id) && (!mixed || (uses.get(f.id) ?? 0) === 0));
  let figure: StoredFigure | null = null;
  for (const f of free) if (figure === null || (uses.get(f.id) ?? 0) < (uses.get(figure.id) ?? 0)) figure = f;
  if (figure) return { figure, source };
  return mixed ? { figure: null, source: plainSource(source) } : null;
}

/** The source cut down to its figure-less references, for a block written without a figure. */
export function plainSource(source: GenerationSource): GenerationSource {
  const kinds: Kind[] = [...new Set(source.plain.flatMap((q) => q.parts.map((part) => part.kind)))];
  return { ...source, references: source.plain, kinds, figures: [], needsFigure: false };
}

/** An angle a block of the type can be written for now, with the figure it would be written on. */
export type Target = { angle: Angle; figure: StoredFigure | null };
/** Each reference part's angle, by part id. */
export type PartAngles = Map<number, number>;

const testsAngle = (angleId: number, partAngles: PartAngles) => (part: StoredPart) => partAngles.get(part.id) === angleId;

/** The question without its parts that have a figure of their own; null when the whole question has a figure or no part is left. */
function withoutFigures(q: StoredQuestion): StoredQuestion | null {
  const parts = q.parts.filter((p) => p.figures.length === 0);
  return q.figures.length > 0 || parts.length === 0 ? null : { ...q, parts };
}

/** What a mapped angle can be written from, as a source of its own for `chooseMaterial`: the references with a part on it and their figures. */
function sourceOfAngle(source: GenerationSource, angleId: number, partAngles: PartAngles): GenerationSource {
  const on = testsAngle(angleId, partAngles);
  const references = source.references.filter((q) => q.parts.some(on));
  // A figure on one part belongs to that part's angle alone; one on the whole question, to every angle the question tests.
  const figureIds = new Set(references.flatMap((q) => [...q.figures, ...q.parts.filter(on).flatMap((p) => p.figures)]).map((f) => f.id));
  return {
    ...source, references, figures: source.figures.filter((f) => figureIds.has(f.id)), needsFigure: figureIds.size > 0,
    plain: references.flatMap((q) => withoutFigures(q) ?? []).filter((q) => q.parts.some(on)),
  };
}

/**
 * The type's angles that a block can be written for now, each with its figure by the rules of `chooseMaterial`: never a figure
 * of another angle, and none for an angle whose every reference has one. A mapped angle that no reference tests is not among them.
 */
export function targetsOf(
  source: GenerationSource, angles: Angle[], partAngles: PartAngles, uses: Map<number, number>, usedUp: Set<number>, taken: Set<number> = new Set(),
): Target[] {
  return angles.filter((a) => a.typeId === source.typeId).flatMap((angle) => {
    const material = chooseMaterial(angle.mapped ? sourceOfAngle(source, angle.id, partAngles) : source, uses, usedUp, taken);
    return material ? [{ angle, figure: material.figure }] : [];
  });
}

const rotated = <T>(items: T[], by: number): T[] => (items.length === 0 ? items : [...items.slice(by % items.length), ...items.slice(0, by % items.length)]);

/**
 * The source as the writer is given it for a block on the angle and figure. For a mapped angle the question the figure is from
 * leads, then the references that test the angle, then the rest; without a figure, nothing that has one is left in them.
 * `turn` starts the references that lead from another one of them.
 */
export function sourceFor(source: GenerationSource, angle: Pick<Angle, "id" | "mapped">, partAngles: PartAngles, figure: StoredFigure | null, turn = 0): GenerationSource {
  if (!angle.mapped) {
    const whole = figure === null && source.needsFigure ? plainSource(source) : source;
    return { ...whole, references: rotated(whole.references, turn) };
  }
  const usable = figure ? source : plainSource({ ...source, plain: source.references.flatMap((q) => withoutFigures(q) ?? []) });
  const on = testsAngle(angle.id, partAngles);
  const matching = rotated(usable.references.filter((q) => q.parts.some(on)), turn);
  const owner = matching.filter((q) => q.id === figure?.questionId);
  return { ...usable, references: [...new Set([...owner, ...matching, ...usable.references])] };
}
