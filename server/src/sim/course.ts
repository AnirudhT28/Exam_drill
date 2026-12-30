import type { SelectorAngle } from "../drill/select.js";
import { ANGLES, QUESTIONS, TOPICS } from "../../test/angleFixture.js";

/* The fixture course as the selector and the older rules see it. Nothing is stored; ids are places in the fixture, from 1. */

const TYPES = TOPICS.flatMap((t, i) => t.types.map((name) => ({ name, topicId: i + 1 }))).map((t, i) => ({
  ...t, id: i + 1, references: QUESTIONS.filter((q) => q.type === t.name).length,
}));

export const angleByKey = (key: string): number => {
  const i = ANGLES.findIndex((a) => a.key === key);
  if (i < 0) throw new Error(`no angle "${key}" in the fixture`);
  return i + 1;
};

export const COURSE: SelectorAngle[] = ANGLES.map((a, i) => {
  const type = TYPES.find((t) => t.name === a.type)!;
  return { id: i + 1, typeId: type.id, topicId: type.topicId, name: a.name, requires: a.requires.map(angleByKey), share: type.references / QUESTIONS.length, available: true };
});

/** The question types of each topic, with how many reference questions each has, and the topic's share of the exam. */
export const COURSE_TOPICS = TOPICS.map((_, i) => {
  const types = TYPES.filter((t) => t.topicId === i + 1);
  return { id: i + 1, share: types.reduce((n, t) => n + t.references, 0) / QUESTIONS.length, types };
});

export const angleKey = (id: number): string => ANGLES[id - 1]!.key;
