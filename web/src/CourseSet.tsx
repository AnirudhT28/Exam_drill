import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ApiError, type Api, type Cause, type Course, type Progress, type ProgressAngle, type Upcoming } from "./api";
import type { Changes } from "./changes";
import { drilled, dueTime } from "./Drill";
import { MathText } from "./MathText";

const STATES: Record<ProgressAngle["state"], string> = { unseen: "Not seen", learning: "Learning", shaky: "Shaky", mastered: "Mastered" };

/** What kind of mistake it is, in a few words. */
const CAUSES: Record<Cause, string> = {
  method: "Choosing the method", setup: "Setting it up", slip: "A slip in the working", prerequisite: "An earlier skill is missing",
  misread: "Misreading the question", unknown: "The cause is not clear",
};

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const rowId = (angleId: number) => `set-angle-${angleId}`;

type Read = {
  progress: Progress | null;
  /** Whether `progress` is the answer to the newest read. When it is not, a question may have been given since. */
  fresh: boolean;
  failed: "server" | "offline" | null;
};

/**
 * The course's progress, read when the view appears, when the student comes back to it, and on every change made in this window
 * or another: once a question is given, a named mistake or why the last one was given could be a cue to it. So whatever was read
 * is stale from then on, an answer counts only while no newer read was asked for and the tab was not left, and nothing is read
 * while a question is on its way. `heading` takes the focus of a link that goes with what is stale.
 */
function useProgress(api: Api, changes: Changes, courseId: number, heading: RefObject<HTMLHeadingElement | null>) {
  const [read, setRead] = useState<Read>({ progress: null, fresh: false, failed: null });
  const newest = useRef(0);
  const focused = useRef(false);
  const put = useCallback((next: (r: Read) => Read) => {
    focused.current ||= document.activeElement?.closest("main") != null;
    setRead(next);
  }, []);
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    focused.current = false;
  }, [read, heading]);
  const stale = useCallback(() => {
    newest.current += 1;
    put((r) => ({ ...r, fresh: false }));
  }, [put]);
  const load = useCallback(async () => {
    stale();
    const mine = newest.current;
    put((r) => ({ ...r, failed: null }));
    // It is read once that has ended, of which `changes` tells.
    if (changes.busy(courseId)) return;
    try {
      const progress = await api.progress(courseId);
      if (mine === newest.current) put(() => ({ progress, fresh: true, failed: null }));
    } catch (error) {
      if (mine === newest.current) put(() => ({ progress: null, fresh: false, failed: error instanceof ApiError ? "server" : "offline" }));
    }
  }, [api, changes, courseId, stale, put]);
  useEffect(() => {
    const again = () => (document.hidden ? stale() : void load());
    void load();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    const stop = changes.listen(courseId, again);
    return () => {
      newest.current += 1;
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
      stop();
    };
  }, [load, stale, changes, courseId]);
  return { ...read, load };
}

/** The page of either view: its heading, which takes focus when it appears, and what to do while there is nothing to show. */
function View({ title, intro, name, waiting, failed, onRetry, heading, children }: {
  title: string; intro: string; name: string; waiting: boolean; failed: Read["failed"]; onRetry: () => void;
  heading: RefObject<HTMLHeadingElement | null>; children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title}: exam drill`;
    heading.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [title, heading]);
  const retry = () => {
    // The button goes once it is pressed.
    heading.current?.focus({ preventScroll: true });
    onRetry();
  };
  return (
    <main className="paper questions" id={`${name}-list`} tabIndex={-1}>
      <div className="measure">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p className="intro">{intro}</p>
        {failed ? (
          <>
            <p className="problem" role="alert">
              {failed === "server" ? "Something went wrong on the server." : "The drill server did not answer."} The {name} could not be loaded.
            </p>
            <button type="button" className="btn secondary small-btn" onClick={retry}>Try again</button>
          </>
        ) : waiting ? <p className="quiet">Loading the {name}…</p> : children}
      </div>
    </main>
  );
}

function AngleLink({ angleId, name }: { angleId: number; name: string }) {
  return <a href={`#${rowId(angleId)}`}><MathText text={name} flat /></a>;
}

/** Said where mistakes are left out. It does not say that there are any, as that would be a cue to the question put aside. */
const LEFT_OUT = "While a question you put aside can still be answered, any mistake that could be a cue to it is left out.";

/** What the drill would give now, in words. */
function Next({ next, focus }: { next: Upcoming; focus: number[] }) {
  const place = drilled(focus);
  const lead = focus.length > 0 ? `Next in ${place}: ` : "Next: ";
  switch (next.state) {
    case "question": return <p>{lead}{next.followUp ? "a follow-up question." : "a new question."}</p>;
    case "asked for": return <p>Next: a question of the type you asked for.</p>;
    case "deciding": return <p>{lead}a follow-up to a part you missed. What it is about waits on why you missed it.</p>;
    case "waiting": return <p>Next: nothing in {place} is due before {dueTime(next.until)}.</p>;
    case "mastered": return <p>Next: nothing. You have mastered everything in {place}.</p>;
    case "over ceiling": return <p>Next: no new question, because this month’s spending limit is reached. You can raise it on the drill screen.</p>;
    case "unavailable": return <p>Next: something is left to master in {place}, but no question can be prepared for it.</p>;
  }
}

/** The fewest questions left, said to be the fewest, and what it is made of. */
function LowerBound({ bound, noun }: { bound: Progress["lowerBound"]; noun: string }) {
  if (bound.blocks === 0) return <p>No more questions are needed: the whole course is mastered.</p>;
  const needs = (n: number, least: number) => (n > 0 ? [`${count(n, noun)} ${n === 1 ? "needs" : "need"} at least ${least} more`] : []);
  const made = [...needs(bound.needTwo, 2), ...needs(bound.needOne, 1), ...(bound.needNone > 0 ? [`${bound.needNone} ${bound.needNone === 1 ? "needs" : "need"} none`] : [])];
  return (
    <>
      <p>At least {count(bound.blocks, "more question")} to master the whole course.</p>
      <p className="quiet small">
        This is an optimistic lower bound: it assumes every answer from now on is right and without help.{" "}
        {made.length > 1 ? `${made.slice(0, -1).join(", ")} and ${made.at(-1)}` : made[0]}.
      </p>
    </>
  );
}

function AngleRow({ angle, mapped, cues, here, head }: {
  angle: ProgressAngle; mapped: boolean; cues: boolean; here: boolean; head?: RefObject<HTMLTableCellElement | null>;
}) {
  return (
    <tr className={here ? "here" : undefined} aria-current={here ? "true" : undefined}>
      <th scope="row" id={rowId(angle.angleId)} tabIndex={-1} ref={head}>
        <span className="anglename"><MathText text={angle.name} /></span>
        <span className="angleof">{mapped ? `${angle.topic}, ${angle.type}` : angle.topic}</span>
      </th>
      <td>{STATES[angle.state]}</td>
      <td className="n">{angle.attempts}</td>
      {cues && (
        <td className="n">
          {angle.recurring === null ? <><span aria-hidden="true">–</span><span className="sr">not shown</span></>
            : angle.recurring > 0 ? <a href="#mistakes">{angle.recurring}<span className="sr">, see the mistakes</span></a> : 0}
        </td>
      )}
    </tr>
  );
}

type Props = { api: Api; changes: Changes; course: Course };

/**
 * The set of a course: how much of it is mastered, what is next in general, why the last question was given, the fewest
 * questions left, and a row for each angle in the order the server gives. `target` is the angle whose row was linked to; it
 * takes focus once it is there.
 */
export function CourseSet({ api, changes, course, target }: Props & { target: number | null }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { progress, fresh, failed, load } = useProgress(api, changes, course.id, heading);
  const linked = useRef<HTMLTableCellElement>(null);
  const loaded = progress !== null;
  useEffect(() => {
    if (loaded) linked.current?.focus();
  }, [loaded, target]);

  let body: ReactNode = null;
  if (progress) {
    const { mapped, angles, total } = progress;
    const noun = mapped ? "angle" : "question type";
    const cues = mapped && fresh && !progress.answering;
    body = (
      <>
        {!mapped && total > 0 && (
          <p className="quiet">This course has no angle map, so each question type counts as one angle. Nothing is recommended and no mistakes are recorded.</p>
        )}
        {total === 0 ? (
          <p>{mapped ? "There is no angle to practise: every question type of this course is excluded." : "There is no question type to practise in this course."}</p>
        ) : (
          <>
            <div className="standing">
              <p className="mastered">Mastered {progress.mastered} of {count(total, noun)} in the whole course.</p>
              {cues && progress.next && <Next next={progress.next} focus={progress.focus} />}
              {cues && progress.lastReason && (
                <p className="quiet">Why you were given the last question you checked: <MathText text={progress.lastReason} /></p>
              )}
              {mapped && fresh && progress.answering && (
                <p className="quiet">What is next and your recurring mistakes are hidden until you have checked or put aside the question you are answering.</p>
              )}
              {mapped && !fresh && <p className="quiet">Checking what is next…</p>}
              <LowerBound bound={progress.lowerBound} noun={noun} />
            </div>
            <p className="quiet small setnote">
              An attempt is one part you answered. Mastered means three parts right without help since the last miss, in at least two questions, the last at least 2 days after the first.
            </p>
            {cues && progress.mistakesPartial && <p className="quiet small setnote">{LEFT_OUT} A dash does not mean there are none.</p>}
            <table className="settable">
              <thead>
                <tr>
                  <th scope="col">{mapped ? "Angle" : "Question type"}</th><th scope="col">State</th><th scope="col" className="n">Attempts</th>
                  {cues && <th scope="col" className="n">Recurring mistakes</th>}
                </tr>
              </thead>
              <tbody>
                {angles.map((a) => (
                  <AngleRow key={a.angleId} angle={a} mapped={mapped} cues={cues} here={a.angleId === target} head={a.angleId === target ? linked : undefined} />
                ))}
              </tbody>
            </table>
          </>
        )}
      </>
    );
  }
  return (
    <View
      title="Set" name="set" waiting={!loaded} failed={failed} onRetry={() => void load()} heading={heading}
      intro="Everything to master in this course, earlier skills first and then by share of the exam."
    >
      {body}
    </View>
  );
}

/** The mistakes made twice or more in the whole course, the most frequent first, each with a link to its angle's row in the set. */
export function Mistakes({ api, changes, course }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { progress, fresh, failed, load } = useProgress(api, changes, course.id, heading);
  const read = fresh ? progress : null;
  let body: ReactNode = null;
  if (read && !read.mapped) body = <p>This course has no angle map, so no mistakes are recorded.</p>;
  else if (read?.answering || read?.mistakes === null) {
    body = <p>Your recurring mistakes are hidden until you have checked or put aside the question you are answering.</p>;
  } else if (read?.mistakes.length === 0 && read.mistakesPartial) {
    body = <><p>No mistake can be listed just now.</p><p className="quiet small">{LEFT_OUT} This does not mean there are none.</p></>;
  } else if (read?.mistakes.length === 0) body = <p>No mistake has come back yet. One is listed here once you have made it twice.</p>;
  else if (read) {
    body = (
      <>
        {read.mistakesPartial && <p className="quiet small">{LEFT_OUT}</p>}
        <ol className="mistakes" role="list" aria-label="Recurring mistakes">
          {read.mistakes.map((m, i) => (
            <li key={i}>
              <p><MathText text={m.description} /></p>
              <p className="quiet small">
                {count(m.count, "time")}. {CAUSES[m.cause]}. Angle: {m.angleId === null ? <MathText text={m.angle} /> : <AngleLink angleId={m.angleId} name={m.angle} />}
              </p>
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <View
      title="Mistakes" name="mistakes" waiting={read === null} failed={failed} onRetry={() => void load()} heading={heading}
      intro="The mistakes you have made twice or more in this course, the most frequent first."
    >
      {body}
    </View>
  );
}
