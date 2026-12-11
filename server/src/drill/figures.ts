import type { GenerationSource, Kind, StoredFigure } from "../types.js";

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
