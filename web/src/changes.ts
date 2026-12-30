import type { Api } from "./api";

/** How long an unanswered request of another window is waited for: that window may have been closed since. */
export const LOST_MS = 10_000;
/** How long after a poll that found the question still being written the next poll of that window is waited for. */
export const HOLD_MS = 3_000;

/**
 * `start`: a request that may give the student a question, or put one aside, is about to go out. `hold`: it was answered, the
 * question is still being written, and the window will ask again. `done`: a request that changes the progress was answered.
 * `courseId` is null for a change to every course.
 */
type Told = { from: string; request: number; phase: "start" | "hold" | "done"; courseId: number | null };
type Open = { from: string; courseId: number | null; held: boolean; timer: number };

/**
 * What the windows of the drill tell each other, so that a view of the progress that stays visible in one drops its cues when
 * a question is given in another. Only that something changed is told, and in which course: never which question, or what of it.
 */
export type Changes = {
  /** Whether a question may be on its way to the student in this course, so that a read now could be out of date at once. */
  busy(courseId: number): boolean;
  /** Calls `heard` on every change to the course, in this window or another. Returns how to stop. */
  listen(courseId: number, heard: () => void): () => void;
  /** Joins the other windows. Returns how to leave. */
  connect(): () => void;
};

function windowChanges() {
  // Not randomUUID, which a page served over plain http from another address does not have.
  const from = `${Date.now()}-${Math.random()}`;
  const open = new Map<string, Open>();
  const listeners = new Set<{ courseId: number; heard: () => void }>();
  let channel: BroadcastChannel | null = null;
  let requests = 0;

  const drop = (key: string) => {
    window.clearTimeout(open.get(key)?.timer);
    open.delete(key);
  };
  const notify = (courseId: number | null) => {
    for (const l of [...listeners]) if (courseId === null || l.courseId === courseId) l.heard();
  };
  const wait = (key: string, told: Told, held: boolean) => {
    drop(key);
    const timer = window.setTimeout(() => {
      open.delete(key);
      notify(told.courseId);
    }, held ? HOLD_MS : LOST_MS);
    open.set(key, { from: told.from, courseId: told.courseId, held, timer });
  };
  const take = (told: Told) => {
    const key = `${told.from}:${told.request}`;
    if (told.phase === "hold") return wait(key, told, true);
    if (told.phase === "start") {
      // The poll that was waited for.
      for (const [other, o] of open) if (o.held && o.from === told.from) drop(other);
      wait(key, told, false);
    } else {
      drop(key);
    }
    notify(told.courseId);
  };
  const tell = (request: number, phase: Told["phase"], courseId: number | null) => {
    const told: Told = { from, request, phase, courseId };
    // Before this window's own views, which may read again at once.
    channel?.postMessage(told);
    // A view of the progress in this window has taken the place of the drill, so no other poll will come from here.
    take(phase === "hold" ? { ...told, phase: "done" } : told);
  };

  const changes: Changes = {
    busy: (courseId) => [...open.values()].some((o) => o.courseId === null || o.courseId === courseId),
    listen(courseId, heard) {
      const listener = { courseId, heard };
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    connect() {
      const joined = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("exam-drill-progress");
      if (joined) joined.onmessage = (e: MessageEvent<Told>) => take(e.data);
      channel = joined;
      return () => {
        joined?.close();
        if (channel === joined) channel = null;
        for (const key of [...open.keys()]) drop(key);
      };
    },
  };
  return { changes, tell, request: () => ++requests };
}

/** The same API, which tells every window, this one too, of each request that changes what the progress may show. */
export function announced(api: Api): { api: Api; changes: Changes } {
  const { changes, tell, request } = windowChanges();

  /** Told before it goes out, as the server may have given the question long before its answer is here; and once it is answered or lost. */
  const serving = <A extends [number, ...unknown[]], R extends { state: string }>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    const id = request();
    let phase: Told["phase"] = "done";
    tell(id, "start", args[0]);
    try {
      const result = await call(...args);
      if (result.state === "preparing") phase = "hold";
      return result;
    } finally {
      tell(id, phase, args[0]);
    }
  };
  /** Told once answered: until then what is shown is no more of a cue than it was. */
  const changing = <A extends unknown[], R>(call: (...args: A) => Promise<R>, courseOf: (...args: A) => number | null) => async (...args: A): Promise<R> => {
    try {
      return await call(...args);
    } finally {
      tell(request(), "done", courseOf(...args));
    }
  };
  const first = (courseId: number) => courseId;

  return {
    changes,
    api: {
      ...api,
      next: serving(api.next), skipTopic: serving(api.skipTopic), skip: serving(api.skip), open: serving(api.open), request: serving(api.request),
      commit: changing(api.commit, first), selfMark: changing(api.selfMark, first), report: changing(api.report, first),
      diagnose: changing(api.diagnose, first), declineDiagnosis: changing(api.declineDiagnosis, first), setFocus: changing(api.setFocus, first),
      setCeiling: changing(api.setCeiling, () => null),
    },
  };
}
