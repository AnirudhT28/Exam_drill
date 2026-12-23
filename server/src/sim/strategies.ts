import type { Difficulty } from "../drill/block.js";
import { applyEvidence, evidenceOf } from "../drill/level.js";
import { chooseAngle, chooseTopic, chooseType, difficultyFor } from "../drill/schedule.js";
import { needsRetest, RETEST_GAP } from "../drill/session.js";
import type { Purpose, StreakEntry } from "../types.js";
import { COURSE, COURSE_TOPICS } from "./course.js";
import type { Protocol } from "./protocol.js";

export { angleByKey, COURSE } from "./course.js";

/** The first time from `at` on at which a whole block fits in a session. */
export function slotAt(at: number, { clock }: Protocol): number {
  const every = clock.sessionEveryHours * 3_600_000;
  const session = clock.start + Math.floor((at - clock.start) / every) * every;
  return at + clock.blockMinutes * 60_000 <= session + clock.sessionHours * 3_600_000 ? at : session + every;
}

/** The level every topic starts at; `START_LEVEL` in session.ts. */
const START_LEVEL = 2;
export type OldBlock = { angleId: number; purpose: Purpose; difficulty: Difficulty; retest: boolean };

/**
 * The choice as the app makes it in a course with no angle map, from the app's own rules: a due retest first, the earliest
 * miss first, else the topic by its share and level, the type served least and the angle used least. Nothing is prepared ahead.
 */
export function previousScheduler() {
  const levels = new Map<number, { level: number; streak: StreakEntry[] }>(COURSE_TOPICS.map((t) => [t.id, { level: START_LEVEL, streak: [] }]));
  const committed: Array<{ topicId: number; typeId: number }> = [];
  const angleUses = new Map<number, number>();
  const typeUses = new Map<number, number>();
  const count = (of: Map<number, number>, id: number) => of.set(id, (of.get(id) ?? 0) + 1);
  /** By type, the place in `committed` of the miss that queued it. A type is on it once, for its earliest miss. */
  const retests = new Map<number, number>();
  const angleOf = (id: number) => COURSE.find((a) => a.id === id)!;

  const block = (topicId: number, typeId: number, retest: boolean): OldBlock => ({
    angleId: chooseAngle(COURSE.filter((a) => a.typeId === typeId).map((a) => ({ angleId: a.id, uses: angleUses.get(a.id) ?? 0 }))),
    purpose: retest ? "variation" : "first", difficulty: difficultyFor(levels.get(topicId)!.level), retest,
  });

  return {
    next(): OldBlock {
      for (const [typeId, missed] of [...retests].sort((a, b) => a[1] - b[1])) {
        const { topicId } = committed[missed]!;
        if (committed.slice(missed + 1).filter((b) => b.topicId !== topicId).length >= RETEST_GAP) return block(topicId, typeId, true);
      }
      const topicId = chooseTopic(COURSE_TOPICS.map((t) => ({ topicId: t.id, share: t.share, level: levels.get(t.id)!.level, usable: true })), committed.at(-1)?.topicId ?? null)!;
      const types = COURSE_TOPICS.find((t) => t.id === topicId)!.types;
      return block(topicId, chooseType(types.map((t) => ({ typeId: t.id, references: t.references, servedCount: typeUses.get(t.id) ?? 0 }))), false);
    },
    committed({ angleId, difficulty, retest }: OldBlock, right: boolean): void {
      const { topicId, typeId } = angleOf(angleId);
      const singleType = COURSE_TOPICS.find((t) => t.id === topicId)!.types.length === 1;
      levels.set(topicId, applyEvidence(levels.get(topicId)!, { evidence: evidenceOf([right]), typeId, difficulty }, { singleType }));
      committed.push({ topicId, typeId });
      count(angleUses, angleId);
      count(typeUses, typeId);
      if (retest) retests.delete(typeId);
      if (needsRetest([{ right, reason: "" }]) && !retests.has(typeId)) retests.set(typeId, committed.length - 1);
    },
  };
}
