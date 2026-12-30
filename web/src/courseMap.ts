import { useCallback, useEffect, useRef, useState } from "react";
import type { Api, CourseMap, Spend } from "./api";
import { focusAnswered, focusOrder, storeFocus } from "./focusOrder";

/** What came of a change of focus. `newest`: no later change was asked for, so this is the one to tell the student of. */
export type FocusChange = { saved: boolean; newest: boolean; topics: number };

/**
 * The course's topics with the student's standing, the month's spend and the focus, whatever order the replies arrive in: each
 * of the three is as in the reply to the request made last, and a change made here is never undone by an earlier read.
 */
export function useCourseMap(api: Api, courseId: number) {
  const [map, setMap] = useState<CourseMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [order] = useState(focusOrder);
  /** The map on the page, and the number of the request that its topics and its spend are from. */
  const shown = useRef<CourseMap | null>(null);
  const topicsAt = useRef(0);
  const spendAt = useRef(0);
  /** The newest spend told, which may come before there is a map to show it in. */
  const spend = useRef<Spend | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const put = useCallback((next: CourseMap | null) => {
    if (next === null || !alive.current) return;
    shown.current = { ...next, focus: order.focus() };
    setMap(shown.current);
  }, [order]);

  const take = useCallback((reply: CourseMap, at: number) => {
    const old = shown.current ?? reply;
    const next = { ...old };
    if (at > topicsAt.current) {
      topicsAt.current = at;
      next.topics = reply.topics;
    }
    if (at > spendAt.current) {
      spendAt.current = at;
      spend.current = { spentThisMonth: reply.spentThisMonth, ceiling: reply.ceiling };
    }
    put({ ...next, ...spend.current });
  }, [put]);

  /** Reads it again. Returns the map as it then is, or null when it could not be read. */
  const load = useCallback(async (): Promise<CourseMap | null> => {
    const at = order.ask();
    try {
      const reply = await api.map(courseId);
      order.read(at, reply.focus);
      take(reply, at);
      return shown.current;
    } catch {
      if (alive.current) setFailed(true);
      return null;
    }
  }, [api, courseId, order, take]);

  // A change asked for on a view the student has left may be stored after this view's first read.
  useEffect(() => {
    void focusAnswered(api, courseId)?.then(() => {
      if (alive.current) void load();
    });
  }, [api, courseId, load]);

  /** Stores the topics to drill. They are shown at once, unless `atOnce` is false, and as they were when the change is not stored. */
  const changeFocus = async (topicIds: number[], atOnce = true): Promise<FocusChange> => {
    const at = order.want(topicIds, atOnce);
    if (atOnce) put(shown.current);
    try {
      const reply = await storeFocus(api, courseId, topicIds);
      const newest = order.done(at, reply.focus);
      take(reply, at);
      return { saved: true, newest, topics: reply.focus.length };
    } catch {
      const newest = order.done(at, null);
      put(shown.current);
      return { saved: false, newest, topics: 0 };
    }
  };

  /** The spend as another request has just told it. */
  const spent = ({ spentThisMonth, ceiling }: Spend) => {
    spendAt.current = order.ask();
    spend.current = { spentThisMonth, ceiling };
    if (shown.current) put({ ...shown.current, ...spend.current });
  };

  return { map, failed, load, changeFocus, spent };
}
