import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Api, SetInfo, SetStatus } from "./api";
import { money } from "./SpendLimit";

/** How often an open set is looked at again. Its batch takes minutes to hours, so this is slow on purpose. */
const POLL_MS = 30_000;
const DEFAULT_COUNT = 20;

const timeOf = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const questions = (n: number) => `${n} question${n === 1 ? "" : "s"}`;
const isOpen = (set: SetStatus | null): set is SetStatus => set !== null && (set.stage === "writing" || set.stage === "checking");

/** What an open set is doing, in words. */
export function progressLine(set: SetStatus): string {
  const checking = set.planned - set.dropped;
  return set.stage === "writing"
    ? `${questions(set.planned)} being written (step 1 of 2), since ${timeOf(set.startedAt)}.`
    : `${questions(checking)} being checked (step 2 of 2), since ${timeOf(set.startedAt)}.`;
}

/** How the last finished set came out, in words. */
export function resultLine(set: SetStatus): string {
  const when = set.finishedAt ? ` on ${timeOf(set.finishedAt)}` : "";
  if (set.stage === "stopped") return `The last set was stopped${when} before it finished. ${questions(set.ready)} from it ${set.ready === 1 ? "is" : "are"} in the list.`;
  const lost = set.planned - set.ready;
  const kept = `The last set finished${when}: ${set.ready} of ${questions(set.planned)} ready.`;
  return lost === 0 ? kept : `${kept} ${lost} ${lost === 1 ? "was" : "were"} not kept: a question is dropped when it repeats an earlier one, does not pass the check, or gets no usable reply.`;
}

/**
 * Asks for a set of questions to be prepared ahead at half price, and shows how the set in progress is doing. `focused` is
 * how many topics the student is focusing on (0 for every topic); `onReady` is called when a set finishes, so the list is
 * read again.
 */
export function PrepareSet({ api, courseId, focused, onReady }: { api: Api; courseId: number; focused: number; onReady: (words: string) => void }) {
  const [info, setInfo] = useState<SetInfo | null>(null);
  /** What the student typed; until they type, the field shows 20 or the most that fits, whichever is less. */
  const [typed, setTyped] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const wasOpen = useRef(false);

  const load = useCallback(async () => {
    try {
      const fresh = await api.set(courseId);
      if (!alive.current) return;
      if (wasOpen.current && fresh.set && !isOpen(fresh.set)) onReady(resultLine(fresh.set));
      wasOpen.current = isOpen(fresh.set);
      setInfo(fresh);
    } catch {
      // The panel is an extra: when the set cannot be read, the list still works, and it is tried again in half a minute.
    } finally {
      if (alive.current) setLoads((n) => n + 1);
    }
  }, [api, courseId, onReady]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const open = isOpen(info?.set ?? null);
  const unread = info === null;
  useEffect(() => {
    if (!open && !unread) return;
    const poll = () => {
      if (document.hidden) document.addEventListener("visibilitychange", poll, { once: true });
      else void load();
    };
    const timer = window.setTimeout(poll, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loads, open, unread, load]);

  if (info === null) return null;
  const most = Math.min(info.max, info.fits);
  const text = typed ?? String(Math.min(DEFAULT_COUNT, most));
  const count = Number(text);
  const valid = Number.isInteger(count) && count >= 1 && count <= most;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    if (!valid) {
      setProblem(`Enter a whole number from 1 to ${most}.`);
      field.current?.focus();
      return;
    }
    setSending(true);
    setProblem(null);
    try {
      const result = await api.startSet(courseId, count);
      if (!alive.current) return;
      setInfo(result.info);
      wasOpen.current = isOpen(result.info.set);
      if (result.state === "over ceiling") {
        setProblem(result.info.fits === 0 ? "Your monthly limit leaves no room for a set." : `Your monthly limit leaves room for ${questions(result.info.fits)}.`);
      } else if (result.state === "nothing to prepare") {
        setProblem(focused > 0 ? "The topics you picked have nothing new to write a question from." : "No topic has anything new to write a question from.");
      }
    } catch {
      if (alive.current) setProblem("The set was not started. Try again.");
    } finally {
      if (alive.current) setSending(false);
    }
  };

  const set = info.set;
  return (
    <section className="prep" aria-labelledby="prep-title">
      <h2 id="prep-title">Prepare a set for later</h2>
      <p className="quiet small">
        Questions prepared ahead cost about half as much, and are ready with no wait when you drill. A set usually takes
        minutes to a few hours, and two days at the very most. Keep the drill server running, or start it again later, to
        collect it.
      </p>
      {isOpen(set) ? (
        <p className="prepstate" role="status">{progressLine(set)}</p>
      ) : most < 1 ? (
        <p className="prepstate">Your monthly limit leaves no room for a set. Raise it on the drill screen to prepare one.</p>
      ) : (
        <form className="limit" onSubmit={(e) => void send(e)} noValidate>
          <label className="alabel" htmlFor="set-count">How many questions (1 to {most})</label>
          <div className="limitrow">
            <input
              ref={field} id="set-count" name="set-count" className="write limitfield" type="number" inputMode="numeric" min={1} max={most} step={1}
              autoComplete="off" value={text} onChange={(e) => setTyped(e.currentTarget.value)}
              aria-invalid={problem ? true : undefined} aria-describedby={problem ? "set-count-note set-count-problem" : "set-count-note"}
            />
            <button type="submit" className="btn" aria-disabled={sending}>Prepare set</button>
          </div>
          <p className="quiet small" id="set-count-note">
            {valid ? `About ${money(count * info.likelyEach)}, ` : ""}{focused > 0 ? `on the ${focused} topic${focused === 1 ? "" : "s"} you are focusing on` : "spread over every topic by exam share and your level"}.
          </p>
          {problem && <p className="problem" id="set-count-problem" role="alert">{problem}</p>}
        </form>
      )}
      {set && !isOpen(set) && <p className="quiet small">{resultLine(set)}</p>}
    </section>
  );
}
