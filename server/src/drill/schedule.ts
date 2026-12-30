import type { Purpose } from "../types.js";
import type { Difficulty } from "./block.js";

/** 0 to 1 easy, 2 to 3 exam, 4 to 5 stretch. A recheck is always at the exam's own difficulty. */
export function difficultyFor(level: number, purpose?: Purpose): Difficulty {
  if (purpose === "recheck") return "exam";
  return level <= 1 ? "easy" : level <= 3 ? "exam" : "stretch";
}

export type TopicState = { topicId: number; share: number; level: number; usable: boolean };

/**
 * The usable topic, other than the last one served unless it is the only usable one, with the highest
 * share * (4 - min(level, 4)); ties go to the lower topic id (so all-zero scores give the lowest id). Null when none is usable.
 */
export function chooseTopic(topics: TopicState[], lastTopicId: number | null): number | null {
  const usable = topics.filter((t) => t.usable);
  const others = usable.filter((t) => t.topicId !== lastTopicId);
  const pool = others.length > 0 ? others : usable;
  let best: TopicState | null = null;
  let bestScore = -Infinity;
  for (const t of pool) {
    const score = t.share * (4 - Math.min(t.level, 4));
    if (score > bestScore || (score === bestScore && best !== null && t.topicId < best.topicId)) {
      best = t;
      bestScore = score;
    }
  }
  return best ? best.topicId : null;
}

/** The angle with the fewest questions written for it; the first of those that tie. */
export function chooseAngle(angles: Array<{ angleId: number; uses: number }>): number {
  const first = angles[0];
  if (!first) throw new Error("no angles to choose from");
  return angles.reduce((best, a) => (a.uses < best.uses ? a : best), first).angleId;
}

/** The type served least; ties by more references, then lower id. */
export function chooseType(types: Array<{ typeId: number; references: number; servedCount: number }>): number {
  const sorted = [...types].sort((a, b) => a.servedCount - b.servedCount || b.references - a.references || a.typeId - b.typeId);
  const first = sorted[0];
  if (!first) throw new Error("no question types to choose from");
  return first.typeId;
}
