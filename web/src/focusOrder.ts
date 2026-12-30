import type { Api } from "./api";

/** The last change of focus not answered yet, by the API it goes through and by course. It outlives the view that asked for it. */
const lastOut = new WeakMap<Pick<Api, "setFocus">, Map<number, Promise<void>>>();

/** Resolves once every change of the course's focus asked for so far is answered; null when none is on its way. */
export const focusAnswered = (api: Pick<Api, "setFocus">, courseId: number): Promise<void> | null => lastOut.get(api)?.get(courseId) ?? null;

/**
 * Stores the topics to drill, once the change asked for before it is answered: the server stores changes in the order they reach
 * it, so two on their way at once could leave it with the older one.
 */
export function storeFocus(api: Pick<Api, "setFocus">, courseId: number, topicIds: number[]): ReturnType<Api["setFocus"]> {
  const out = lastOut.get(api) ?? new Map<number, Promise<void>>();
  lastOut.set(api, out);
  const send = () => api.setFocus(courseId, topicIds);
  const before = out.get(courseId);
  const reply = before ? before.then(send) : send();
  const answered: Promise<void> = reply.then(() => {}, () => {}).then(() => {
    if (out.get(courseId) === answered) out.delete(courseId);
  });
  out.set(courseId, answered);
  return reply;
}

/**
 * Which focus to show while changes to it and reads that carry it are answered in any order. A change is shown at once, unless
 * it is asked to wait, and stands until it is answered; of the changes stored, the one asked for last stands; and a read is believed only when it was asked for
 * with no change on its way, as the server may have answered it before storing one. `ask` numbers the requests in order.
 */
export function focusOrder() {
  let asked = 0;
  /** Changes on their way, and when the last of them was answered. */
  let out = 0;
  let settled = 0;
  let stored: { at: number; focus: number[] } = { at: 0, focus: [] };
  let wanted: { at: number; focus: number[] } | null = null;
  let newest = 0;
  const ask = () => ++asked;
  return {
    ask,
    focus: () => wanted?.focus ?? stored.focus,
    read(at: number, focus: number[]) {
      if (out === 0 && at > settled && at > stored.at) stored = { at, focus };
    },
    /** A change is about to be asked for. With `atOnce` false it is shown only once it is stored. */
    want(focus: number[], atOnce = true): number {
      newest = ask();
      if (atOnce) wanted = { at: newest, focus };
      out += 1;
      return newest;
    },
    /** The change was answered: with the focus as stored, or null when it was not. Returns whether no later one was asked for. */
    done(at: number, focus: number[] | null): boolean {
      out -= 1;
      settled = ask();
      if (focus && at > stored.at) stored = { at, focus };
      if (wanted?.at === at) wanted = null;
      return at === newest;
    },
  };
}
