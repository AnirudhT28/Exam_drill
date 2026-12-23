import { foldAngle, type PartEvidence } from "../drill/learner.js";
import { selectNext, type SelectorMiss } from "../drill/select.js";
import type { Purpose } from "../types.js";
import { COURSE } from "./course.js";
import { draw, drawOne } from "./draw.js";
import type { Case, Protocol, Strategy } from "./protocol.js";
import { previousScheduler, slotAt } from "./strategies.js";
import { answerOf, canDo, diagnose, freshStudent, practise, weaknessOn, type Student } from "./student.js";

/** When a weakness was first flagged with its true cause: the block of the run, how many on its topic by then, and how many of those since the topic's weak angle was first met. */
export type Identified = { block: number; onTopic: number; sinceContact: number };
export type RunResult = {
  /** Blocks until every angle was mastered at once; null when the run stopped before that. */
  blocks: number | null;
  served: number;
  /** One for each weakness; null when it never was. */
  identified: Array<Identified | null>;
  declarations: number; weakDeclarations: number; falseDeclarations: number;
  /** Blocks on angles outside every weakness, and those of them past the three each that mastery takes. */
  knownBlocks: number; knownBeyond: number;
  purposes: Partial<Record<Purpose, number>>;
};

const MASTERY_BLOCKS_EACH = 3;

export function run(student: Student, strategy: Strategy, c: Case, protocol: Protocol): RunResult {
  const s = freshStudent(student);
  const evidence: PartEvidence[] = [];
  const byAngle = new Map<number, PartEvidence[]>(COURSE.map((a) => [a.id, []]));
  const misses: SelectorMiss[] = [];
  const mastered = new Set<number>();
  const contact: Array<number | null> = s.weaknesses.map(() => null);
  const onTopic = new Map<number, number>();
  const old = strategy === "previous" ? previousScheduler() : null;
  const result: RunResult = {
    blocks: null, served: 0, identified: s.weaknesses.map(() => null), declarations: 0, weakDeclarations: 0, falseDeclarations: 0, knownBlocks: 0, knownBeyond: 0, purposes: {},
  };
  let now = protocol.clock.start;

  /** The next block, after any wait; null when the selector has nothing to give. */
  const choose = (): { angleId: number; purpose: Purpose; after?: (right: boolean) => void } | null => {
    now = slotAt(now, protocol);
    if (strategy === "fixed") return { angleId: COURSE[result.served % COURSE.length]!.id, purpose: "first" };
    if (strategy === "random") return { angleId: drawOne(COURSE, draw(s.seed, "random picker", s.index, result.served)).id, purpose: "first" };
    if (old) {
      const block = old.next();
      return { ...block, after: (right) => old.committed(block, right) };
    }
    for (;;) {
      const next = selectNext({ angles: COURSE, evidence, misses, blocks: [], skips: [], focus: [], request: null, now: new Date(now) });
      if (next.kind === "target") return next;
      if (next.until === null) return null;
      now = slotAt(next.until.getTime(), protocol);
    }
  };

  while (result.served < protocol.maxBlocks) {
    const block = choose();
    if (!block) break;
    const { angleId, purpose } = block;
    const attempts = byAngle.get(angleId)!;
    const nth = attempts.length;
    const topicId = COURSE.find((a) => a.id === angleId)!.topicId;
    const w = weaknessOn(s, angleId);

    now += protocol.clock.blockMinutes * 60_000;
    const questionId = ++result.served;
    onTopic.set(topicId, (onTopic.get(topicId) ?? 0) + 1);
    result.purposes[purpose] = (result.purposes[purpose] ?? 0) + 1;
    if (w < 0) {
      result.knownBlocks++;
      if (nth >= MASTERY_BLOCKS_EACH) result.knownBeyond++;
    } else contact[w] ??= onTopic.get(topicId)!;

    const able = canDo(s, angleId);
    const right = answerOf(s, angleId, nth, c);
    const attempt: PartEvidence = { angleId, questionId, label: "a", position: 0, at: new Date(now), purpose, right, helped: false };
    evidence.push(attempt);
    attempts.push(attempt);
    if (!right) {
      const { true: isTrue, ...diagnosis } = diagnose(s, angleId, nth, c);
      misses.push({ questionId, label: "a", description: null, ...diagnosis });
      if (isTrue) result.identified[w] ??= { block: questionId, onTopic: onTopic.get(topicId)!, sinceContact: onTopic.get(topicId)! - contact[w]! + 1 };
    }
    practise(s, angleId, purpose, right, protocol);
    block.after?.(right);

    if (foldAngle(attempts, new Date(now)).state !== "mastered") mastered.delete(angleId);
    else if (!mastered.has(angleId)) {
      mastered.add(angleId);
      result.declarations++;
      if (w >= 0) result.weakDeclarations++;
      if (!able) result.falseDeclarations++;
    }
    if (mastered.size === COURSE.length) {
      result.blocks = result.served;
      break;
    }
  }
  return result;
}
