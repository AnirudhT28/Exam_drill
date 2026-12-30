import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Api, Cause, Diagnosis, DiagnosisPart } from "./api";
import { letter, letters } from "./letters";
import { hasMath, MathText } from "./MathText";

/** The longest line the server takes about one part, in UTF-16 code units, which is also how a field's maxLength counts. */
const LINE_MAX = 300;
const WAITING = "Working out what went wrong… You can go on without waiting.";

/** Typed lines not stored yet, by course, question and part. */
export type LineDrafts = Map<string, string>;
const draftKey = (courseId: number, questionId: number, label: string) => `${courseId}:${questionId}:${label}`;
export function dropLines(drafts: LineDrafts, courseId: number, questionId: number, labels: string[]): void {
  for (const label of labels) drafts.delete(draftKey(courseId, questionId, label));
}

/**
 * What a marked block needs to ask why its parts were missed. `say` writes into the page's polite live region. `drafts` is kept
 * by the caller, so that a line typed and not sent survives a visit to another question or view.
 */
export type Why = { api: Pick<Api, "diagnose" | "declineDiagnosis">; courseId: number; say: (words: string) => void; drafts?: LineDrafts };

/** Each cause in plain words. */
const CAUSES: Record<Exclude<Cause, "prerequisite">, string> = {
  method: "You did not see which method applies.",
  setup: "You had the right method but set it up wrong.",
  slip: "Your method was right, with a slip in the arithmetic, algebra, a sign or copying.",
  misread: "You misread the question or the figure.",
  unknown: "The cause is not clear from this answer.",
};

function causeOf(part: DiagnosisPart): string {
  if (part.state === "failed") return "The cause could not be worked out this time. You can go on.";
  if (part.state === "declined") return "You said that was not it, so the cause is left as unknown.";
  if (part.cause === "prerequisite") return part.prerequisite ? `An earlier skill is missing: ${part.prerequisite.name}.` : "An earlier skill is missing.";
  return CAUSES[part.cause ?? "unknown"];
}

/** A cause was found, so there is something to show in full and to decline. */
const isFound = (part: DiagnosisPart) => part.state === "done" && part.cause !== null && part.cause !== "unknown";
const isSettled = (part: DiagnosisPart) => part.state !== "open" && part.state !== "pending";

/** The causes as they are read out. The mistake itself is left to the part's result, where its maths is set and not read as TeX. */
const spoken = (parts: DiagnosisPart[]) =>
  parts.map((p) => `Part ${letter(p.label)}: ${causeOf(p.prerequisite && hasMath(p.prerequisite.name) ? { ...p, prerequisite: null } : p)}`).join(" ");

const RANK: Record<DiagnosisPart["state"], number> = { open: 0, pending: 1, failed: 2, done: 2, declined: 3 };

/**
 * Two views of one block's diagnosis as one. A part only ever moves forward, from open to declined, so the one further on
 * is the newer whichever arrived last; a part is still to be marked only while both say so.
 */
function merged(a: Diagnosis, b: Diagnosis): Diagnosis {
  const later = new Map(b.parts.map((p) => [p.label, p]));
  const parts = a.parts.map((p) => {
    const other = later.get(p.label);
    later.delete(p.label);
    return other && RANK[other.state] >= RANK[p.state] ? other : p;
  });
  return { parts: [...parts, ...later.values()], unmarked: a.unmarked.filter((label) => b.unmarked.includes(label)) };
}

/**
 * Why the parts of one marked block were missed: the typed lines, the one request about the block, and taking a cause back.
 * `stored` is what came with the feedback; without it there is nothing to show. The state belongs to one question, so the
 * component using this is keyed by it.
 */
export function useDiagnosis(why: Why | undefined, questionId: number, stored: Diagnosis | undefined) {
  /** What the server has answered since. */
  const [replied, setReplied] = useState<Diagnosis | null>(null);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Joining a request failed: it is tried again only when the student asks. */
  const [joinFailed, setJoinFailed] = useState(false);
  const [declining, setDeclining] = useState<string[]>([]);
  const [declineFailed, setDeclineFailed] = useState<string[]>([]);
  /** Set the moment a request starts, before the page re-renders, so a second press is ignored at once. */
  const busy = useRef(false);
  const decliningNow = useRef(new Set<string>());
  const alive = useRef(true);
  const results = useRef(new Map<string, HTMLElement>());
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const view = why && stored ? (replied ? merged(stored, replied) : stored) : null;
  const open = view?.parts.filter((p) => p.state === "open") ?? [];
  const pending = view?.parts.filter((p) => p.state === "pending") ?? [];
  const drafts = why?.drafts;
  const courseId = why?.courseId;
  /** The parts whose line is stored, whoever sent it: what was typed here for them is no draft any more. */
  const drop = (parts: DiagnosisPart[]) => {
    if (drafts && courseId !== undefined) dropLines(drafts, courseId, questionId, parts.filter((p) => p.state !== "open").map((p) => p.label));
  };
  useEffect(() => {
    if (view) drop(view.parts);
  });
  const lineOf = (label: string) => lines[label] ?? (courseId === undefined ? undefined : drafts?.get(draftKey(courseId, questionId, label))) ?? "";

  const take = (diagnosis: Diagnosis, focusLabel: string | undefined) => {
    if (document.activeElement !== document.body) focusNext.current = focusLabel ?? null;
    setReplied((old) => (old ? merged(old, diagnosis) : diagnosis));
  };

  // The control that was used goes once it is answered; focus moves to the result rather than falling to the page.
  useLayoutEffect(() => {
    const label = focusNext.current;
    focusNext.current = null;
    if (label !== null && document.activeElement === document.body) results.current.get(label)?.focus();
  }, [replied]);

  /** Asks about the block with the open parts' lines, or joins the request that is out when `typed` is not given. */
  const ask = async (asked: string[], typed?: Record<string, string>) => {
    if (!why || busy.current) return;
    const fail = (words: string) => {
      setProblem(`${words} You can try again or go on.`);
      if (!typed) setJoinFailed(true);
    };
    busy.current = true;
    setSending(true);
    setProblem(null);
    try {
      const result = await (typed ? why.api.diagnose(why.courseId, questionId, typed) : why.api.diagnose(why.courseId, questionId));
      // Even when the student has left: a stored line must not come back as unsent.
      if (result.state === "diagnosed") drop(result.diagnosis.parts);
      if (!alive.current) return;
      const got = result.state === "diagnosed" ? result.diagnosis.parts.filter((p) => asked.includes(p.label) && isSettled(p)) : [];
      if (result.state !== "diagnosed" || got.length === 0) {
        fail("The cause could not be looked up for this question.");
        return;
      }
      take(result.diagnosis, got[0]!.label);
      why.say(spoken(got));
    } catch {
      if (alive.current) fail(`The cause could not be looked up.${typed ? " What you typed is kept." : ""}`);
    } finally {
      busy.current = false;
      if (alive.current) setSending(false);
    }
  };

  const submit = () => {
    if (!view || open.length === 0 || view.unmarked.length > 0 || busy.current) return;
    why?.say(WAITING);
    void ask(open.map((p) => p.label), Object.fromEntries(open.map((p) => [p.label, lineOf(p.label)])));
  };

  const join = () => void ask(pending.map((p) => p.label));
  const isPending = pending.length > 0;
  // A question opened while its request is still out: wait for that one, without sending anything again.
  useEffect(() => {
    if (isPending) join();
  }, [isPending]);

  const decline = async (label: string) => {
    if (!why || decliningNow.current.has(label)) return;
    decliningNow.current.add(label);
    setDeclining((all) => [...all, label]);
    setDeclineFailed((all) => all.filter((l) => l !== label));
    try {
      const result = await why.api.declineDiagnosis(why.courseId, questionId, label);
      if (!alive.current) return;
      if (result.state === "diagnosed") {
        take(result.diagnosis, label);
        why.say(spoken(result.diagnosis.parts.filter((p) => p.label === label)));
      } else {
        setDeclineFailed((all) => [...all, label]);
      }
    } catch {
      if (alive.current) setDeclineFailed((all) => [...all, label]);
    } finally {
      decliningNow.current.delete(label);
      if (alive.current) setDeclining((all) => all.filter((l) => l !== label));
    }
  };

  /** Every missed part is as the marking left it: none submitted or being submitted, none still to be marked, and nothing typed, not even a space. */
  const untouched = view !== null && !sending && view.unmarked.length === 0 && open.length === view.parts.length && open.every((p) => lineOf(p.label) === "");

  return {
    view, open, untouched, isPending, lineOf, sending, problem, joinFailed, declining, declineFailed, submit, join, decline,
    setLine: (label: string, line: string) => {
      setLines((all) => ({ ...all, [label]: line }));
      if (courseId !== undefined) drafts?.set(draftKey(courseId, questionId, label), line);
    },
    resultRef: (label: string) => (el: HTMLElement | null) => {
      if (el) results.current.set(label, el);
      else results.current.delete(label);
    },
  };
}
type State = ReturnType<typeof useDiagnosis>;

/** Two sentences that say the same thing: alike but for case, spacing and a closing full stop. */
const sameWords = (a: string, b: string) => {
  const plain = (s: string) => s.trim().replace(/\s+/g, " ").replace(/\.$/, "").toLowerCase();
  return plain(a) === plain(b);
};

/**
 * Under one missed part: the field for what the student did, or, once it is sent, why the part was missed. `named` is the
 * mistake the marking has already named for the chosen answer, just above: it is not said a second time.
 */
export function WhyPart({ label, why, named }: { label: string; why: State; named?: string | null }) {
  const id = useId();
  const part = why.view?.parts.find((p) => p.label === label);
  if (!part) return null;
  if (part.state === "open") {
    return (
      <div className="why">
        <label className="alabel" htmlFor={id}>What did you do? (optional)<span className="sr">, part {letter(label)}</span></label>
        <input
          id={id} className="write wide" type="text" maxLength={LINE_MAX} autoComplete="off" value={why.lineOf(label)} readOnly={why.sending}
          onChange={(e) => why.setLine(label, e.currentTarget.value)}
        />
      </div>
    );
  }
  const busy = why.declining.includes(label);
  return (
    <div className="why" role="group" tabIndex={-1} ref={why.resultRef(label)} aria-label={`Why part ${letter(label)} was missed`}>
      {part.line !== null && part.line.trim() !== "" && (
        <dl className="whyline"><dt>What you wrote</dt><dd>{part.line}</dd></dl>
      )}
      {part.state === "pending" ? (why.problem === null && <p className="quiet small">{WAITING}</p>)
        : isFound(part) ? (
          <>
            <p className="whyhead">{part.confident ? "What went wrong" : "What may have gone wrong"}</p>
            <p><MathText text={causeOf(part)} /></p>
            {part.description && !(named && sameWords(named, part.description)) && <p>The mistake: <MathText text={part.description} /></p>}
            <button
              type="button" className="quietlink" aria-disabled={busy} aria-label={`That’s not it, for part ${letter(label)}`}
              onClick={() => void why.decline(label)}
            >
              That’s not it
            </button>
            {why.declineFailed.includes(label) && <p className="problem" role="alert">That was not saved. Try again.</p>}
          </>
        ) : <p className="quiet small">{causeOf(part)}</p>}
    </div>
  );
}

/** Under the parts: the one button that sends the block's lines, the wait, and what to do when it fails. */
export function WhySubmit({ why }: { why: State }) {
  const id = useId();
  const { view, open, isPending, sending, problem, joinFailed } = why;
  if (!view || (open.length === 0 && !isPending)) return null;
  const unmarked = view.unmarked;
  return (
    <div className="whysend">
      {open.length > 0 ? (
        <>
          <button
            type="button" className="btn secondary small-btn" aria-disabled={sending || unmarked.length > 0}
            aria-describedby={unmarked.length > 0 ? id : undefined} onClick={why.submit}
          >
            Find out why
          </button>
          {unmarked.length > 0 && <span className="quiet small" id={id}>Mark {unmarked.length === 1 ? "part" : "parts"} {letters(unmarked)} first.</span>}
          {sending && !isPending && <span className="quiet small">{WAITING}</span>}
        </>
      ) : joinFailed && <button type="button" className="btn secondary small-btn" aria-disabled={sending} onClick={why.join}>Check again</button>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}
