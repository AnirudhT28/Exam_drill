import type { Evidence, StreakEntry } from "../types.js";
import { difficultyFor } from "./schedule.js";

const STREAK_LENGTH = 6;
const MIN_LEVEL = 0;
const MAX_LEVEL = 5;

/** All parts right is correct; fewer than half right is a miss; otherwise neutral. */
export function evidenceOf(partsRight: boolean[]): Evidence {
  if (partsRight.length === 0) return "neutral";
  const right = partsRight.filter(Boolean).length;
  if (right === partsRight.length) return "correct";
  return right * 2 < partsRight.length ? "miss" : "neutral";
}

/** The level a topic reaches only on two correct blocks that were both answered without a hint. */
const ALONE_LEVEL = 4;

/**
 * Whether `run` (correct blocks, in order) holds two that take the level up: on different question types unless the topic
 * has only one, and at least one of them without a hint, or both when `bothAlone`.
 */
function twoCount(run: StreakEntry[], singleType: boolean, bothAlone: boolean): boolean {
  return run.some((a, i) => !a.hint && run.some((b, j) => i !== j && (singleType || a.typeId !== b.typeId) && !(bothAlone && b.hint)));
}

/**
 * Moves the level by the new block's evidence; see the drill design for the two rules. Going up takes two correct blocks at
 * the level's difficulty on two different question types, or of any type when the topic has only one (`singleType`), at
 * least one of them answered without a hint; moving to level 4 takes both without a hint. An entry stored before hints has
 * no `hint` and counts as without one. A correct block ends a run of misses whether or not a hint was used.
 */
export function applyEvidence(
  state: { level: number; streak: StreakEntry[] },
  next: StreakEntry,
  topic: { singleType: boolean },
): { level: number; streak: StreakEntry[] } {
  const streak = [...state.streak, next];
  const decisive = streak.filter((e) => e.evidence !== "neutral");

  if (next.evidence === "correct") {
    let lastMiss = -1;
    streak.forEach((e, i) => {
      if (e.evidence === "miss") lastMiss = i;
    });
    const wanted = difficultyFor(state.level);
    const run = streak.slice(lastMiss + 1).filter((e) => e.evidence === "correct" && e.difficulty === wanted);
    if (twoCount(run, topic.singleType, state.level + 1 === ALONE_LEVEL)) {
      return { level: Math.min(MAX_LEVEL, state.level + 1), streak: [] };
    }
  }

  if (next.evidence === "miss") {
    const before = decisive[decisive.length - 2];
    if (before?.evidence === "miss") return { level: Math.max(MIN_LEVEL, state.level - 1), streak: [] };
  }

  return { level: state.level, streak: streak.slice(-STREAK_LENGTH) };
}
