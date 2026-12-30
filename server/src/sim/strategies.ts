import type { Difficulty } from "../drill/block.js";
import { applyEvidence, evidenceOf } from "../drill/level.js";
import { chooseAngle, chooseTopic, chooseType, difficultyFor } from "../drill/schedule.js";
import { BUFFER, needsRetest, RETEST_GAP } from "../drill/session.js";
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

/** A question written ahead and not yet given; which of these is a retest is decided when it is given. */
type Written = { topicId: number; typeId: number; angleId: number; difficulty: Difficulty };

/**
 * The questions as the app gives them in a course with no angle map, by its own rules and with its own BUFFER of questions
 * written ahead. A question is chosen when it is written, which is while an earlier one is being answered: by the levels
 * of that moment, and on neither the topic being answered nor that of the newest question. The writer never fails and is
 * always done before the student is. `simPrevious.test.ts` holds this against the app's own session.
 */
export function previousScheduler() {
  const levels = new Map<number, { level: number; streak: StreakEntry[] }>(COURSE_TOPICS.map((t) => [t.id, { level: START_LEVEL, streak: [] }]));
  /** The topic of each committed question, in order. */
  const committed: number[] = [];
  /** Oldest first. */
  const ready: Written[] = [];
  let newest: number | null = null;
  let answering: (Written & { retest: boolean }) | null = null;
  const angleUses = new Map<number, number>();
  const typeUses = new Map<number, number>();
  const count = (of: Map<number, number>, id: number) => of.set(id, (of.get(id) ?? 0) + 1);
  /** The types waiting for a retest, the earliest miss first, each with how many questions were committed up to that miss. */
  const retests = new Map<number, { topicId: number; upTo: number }>();

  const write = (topicId: number, typeId: number): void => {
    const angleId = chooseAngle(COURSE.filter((a) => a.typeId === typeId).map((a) => ({ angleId: a.id, uses: angleUses.get(a.id) ?? 0 })));
    ready.push({ topicId, typeId, angleId, difficulty: difficultyFor(levels.get(topicId)!.level) });
    newest = topicId;
    count(angleUses, angleId);
    count(typeUses, typeId);
  };

  /** A type waiting for a retest with no question ready for it, unless its retest is the question being answered. */
  const unwrittenRetest = () =>
    [...retests].find(([typeId]) => !(answering?.retest && answering.typeId === typeId) && !ready.some((q) => q.typeId === typeId));

  const writeNext = (): void => {
    const topics = (left: Array<number | null>) => COURSE_TOPICS.map((t) => ({ topicId: t.id, share: t.share, level: levels.get(t.id)!.level, usable: !left.includes(t.id) }));
    const topicId = (chooseTopic(topics([newest, answering?.topicId ?? null]), null) ?? chooseTopic(topics([]), newest))!;
    const { types } = COURSE_TOPICS.find((t) => t.id === topicId)!;
    write(topicId, chooseType(types.map((t) => ({ typeId: t.id, references: t.references, servedCount: typeUses.get(t.id) ?? 0 }))));
  };

  /** Writes until the buffer is full and every waiting retest has a question; retests first. */
  const fill = (): void => {
    for (;;) {
      const waiting = unwrittenRetest();
      if (waiting) write(waiting[1].topicId, waiting[0]);
      else if (ready.length < BUFFER) writeNext();
      else return;
    }
  };

  /** The place in `ready` of the first due retest's question; -1 when none is due. */
  const dueRetest = (): number => {
    for (const [typeId, { topicId, upTo }] of retests) {
      if (committed.slice(upTo).filter((t) => t !== topicId).length >= RETEST_GAP) return ready.findIndex((q) => q.typeId === typeId);
    }
    return -1;
  };

  fill();
  return {
    /** Gives the next question, to be followed by `committed`. */
    next(): OldBlock {
      const due = dueRetest();
      const retest = due >= 0;
      const [given] = ready.splice(retest ? due : 0, 1);
      answering = { ...given!, retest };
      fill();
      return { angleId: answering.angleId, purpose: retest ? "variation" : "first", difficulty: answering.difficulty, retest };
    },
    committed({ angleId, difficulty, retest }: OldBlock, right: boolean): void {
      const { topicId, typeId } = COURSE.find((a) => a.id === angleId)!;
      const singleType = COURSE_TOPICS.find((t) => t.id === topicId)!.types.length === 1;
      levels.set(topicId, applyEvidence(levels.get(topicId)!, { evidence: evidenceOf([right]), typeId, difficulty }, { singleType }));
      committed.push(topicId);
      if (retest) retests.delete(typeId);
      if (needsRetest([{ right, reason: "" }]) && !retests.has(typeId)) retests.set(typeId, { topicId, upTo: committed.length });
      answering = null;
      fill();
    },
  };
}
