import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { parseNumber } from "../../server/src/drill/number";
import {
  ApiError, type Answer, type Api, type ChatTurn, type Course, type Feedback as FeedbackData, type NextResult, type Spend, type StudentBlock,
  type StudentPart,
} from "./api";
import { Chat } from "./Chat";
import { useCourseMap } from "./courseMap";
import { dropLines, type LineDrafts } from "./Diagnosis";
import { Feedback, HELP_RUNG, laterMarking, tally, type Entered, type EnteredPart } from "./Feedback";
import { letter, letters } from "./letters";
import { asMath, hasMath, MathText, Scroller } from "./MathText";
import { drilling, SkillMap } from "./SkillMap";
import { money, SpendLimit } from "./SpendLimit";

/** About how long a question takes to prepare when none is ready, in seconds. */
const USUAL_SECONDS = 30;
/** How long the server may take to choose a question in a course with an angle map: DIAGNOSIS_HOLD_MS in server/src/drill/session.ts. */
const CHOOSING_SECONDS = 15;
const POLL_MS = 1000;
const NBSP = " ";

type Screen =
  | { kind: "loading" }
  | { kind: "answering"; block: StudentBlock }
  | { kind: "feedback"; block: StudentBlock; feedback: FeedbackData }
  | { kind: "preparing"; topic: string; sinceSeconds: number }
  | { kind: "failed"; reason: string; topic: string | null }
  | { kind: "over ceiling" }
  /** `changed`: the student has picked other topics since, so what the server said no longer answers for them. */
  | { kind: "waiting"; until: string; changed: boolean }
  | { kind: "mastered"; changed: boolean }
  | { kind: "offline" }
  | { kind: "server error" };

const SERVER_ERROR = "Something went wrong on the server.";
/** Said above a question that is served as a retest. */
export const RETEST_NOTE = "Retest: you missed a question of this type earlier, or needed a hint on it.";
/** Said above a question that follows up an earlier miss. It says no more: which miss, and why, would be a cue. */
export const FOLLOW_UP_NOTE = "Follow-up question.";
const NOTHING_DUE = "No question is due yet.";
const ALL_MASTERED = "Nothing is left to master here.";
/** Said beside the hint button before the first hint that counts. */
export const HELP_NOTE = "Hints 3 and 4 count as help: the question will come back later.";
/** The same in a course with an angle map, where help keeps the part from counting and brings no question back by itself. */
export const MAPPED_HELP_NOTE = "Hints 3 and 4 count as help: a right answer to this part will not count toward mastery.";
const SIDE_KEY = "drill-side";
type Side = "topics" | "chat";

/** Which of the two things beside the question was shown last: the topics, unless the chat was chosen. */
function rememberedSide(): Side {
  try {
    return localStorage.getItem(SIDE_KEY) === "chat" ? "chat" : "topics";
  } catch {
    return "topics";
  }
}

function rememberSide(side: Side): void {
  try {
    localStorage.setItem(SIDE_KEY, side);
  } catch {
    // Not remembered; the buttons still work.
  }
}

const spentOf = (spend: Spend) => `${money(spend.spentThisMonth)} spent of your ${money(spend.ceiling)} monthly limit`;

/** The running head of the page: a skip link, the course, where the student is, and the other views. */
export function Bar({ course, status, skipTo, skipLabel = "question", children }: {
  course: Course; status?: string; skipTo: string; skipLabel?: string; children?: ReactNode;
}) {
  return (
    <>
      <a className="skip" href={`#${skipTo}`}>Skip to the {skipLabel}</a>
      <header className="bar">
        <span><strong>{course.name}</strong> <span className="course">exam drill</span></span>
        <nav className="barright" aria-label="Views">
          {status && <span>{status}</span>}
          {children}
        </nav>
      </header>
    </>
  );
}

/** Wider than this (width over height), a figure is a grid of small pictures: it keeps its size and scrolls in its plate. */
const WIDE = 1.6;

/** A figure on its white plate. A wide figure scrolls inside the plate, never the page. */
export function FigurePlate({ src, alt, lazy }: { src: string; alt: string; lazy?: boolean }) {
  const [wide, setWide] = useState(false);
  return (
    <div className="mat">
      <Scroller label={alt} className={wide ? "plate wide" : "plate"}>
        <img
          src={src} alt={alt} width={400} height={300} loading={lazy ? "lazy" : undefined}
          onLoad={(e) => setWide(e.currentTarget.naturalWidth > WIDE * e.currentTarget.naturalHeight)}
        />
      </Scroller>
    </div>
  );
}

/** The line above the block: topic, question type and difficulty, separated by commas. */
const quietLine = (block: StudentBlock) => [block.topic, block.type, `${block.difficulty} level`].filter((s) => s.trim() !== "").join(", ");

const SIGNIFICANT = 6;

/** How a number field's text is read, with up to 6 significant digits; null when it is empty or cannot be read. */
function readingOf(text: string): { read: string } | { unread: true } | null {
  if (text.trim() === "") return null;
  const value = parseNumber(text);
  return value === null ? { unread: true } : { read: String(Number(value.toPrecision(SIGNIFICANT))) };
}

/** The attributes every answer field shares: no capitals, corrections or suggestions from the browser. */
const fieldProps = (label: string) => ({
  id: `answer-${label}`, name: `answer-${label}`, autoCapitalize: "none", autoCorrect: "off", autoComplete: "off", spellCheck: false,
});

function AnswerControl({ part, entered, onChange }: { part: StudentPart; entered: EnteredPart | undefined; onChange: (e: EnteredPart) => void }) {
  const id = `answer-${part.label}`;
  const name = <label className="alabel" htmlFor={id}>Answer<span className="sr"> to {letter(part.label)}</span></label>;
  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  switch (part.kind) {
    case "choice":
      return (
        <div className="answer choicerow" role="radiogroup" aria-labelledby={`prompt-${part.label}`}>
          {part.choices.map((choice, i) => (
            <label key={i} className="choice">
              <input type="radio" id={`${id}-${i}`} name={id} checked={entered?.choice === i} onChange={() => onChange({ choice: i })} />
              <MathText text={choice} />
            </label>
          ))}
        </div>
      );
    case "value": {
      const reading = readingOf(entered?.text ?? "");
      return (
        <div className="answer">
          <div className="aline">
            {name}
            <input
              {...fieldProps(part.label)} className="write" type="text" aria-describedby={reading ? `${id}-hint ${id}-read` : `${id}-hint`}
              value={entered?.text ?? ""} onChange={(e) => onChange({ text: e.currentTarget.value })}
            />
            {part.unit.trim() !== "" && <span className="unit"><MathText text={part.unit} /></span>}
          </div>
          <p className="hint" id={`${id}-hint`}>Write π as pi. Fractions are fine.</p>
          {reading && ("read" in reading
            ? <p className="reading" id={`${id}-read`}>Read as <span className="readnum">{reading.read}</span></p>
            : <p className="reading unread" id={`${id}-read`}>Can’t read this as a number. Use a decimal, a fraction like 3/4, or pi (128pi/3).</p>)}
        </div>
      );
    }
    case "expression": {
      const text = entered?.text ?? "";
      return (
        <div className="answer">
          <div className="aline">
            {name}
            <textarea
              {...fieldProps(part.label)} className="write wide" rows={1} value={text}
              onChange={(e) => {
                grow(e.currentTarget);
                onChange({ text: e.currentTarget.value });
              }}
            />
          </div>
          {text.trim() !== "" && (
            <Scroller label="Preview of your formula" className="preview">
              <span className="lab">Reads as</span><MathText text={asMath(text)} />
            </Scroller>
          )}
        </div>
      );
    }
    case "self_marked":
      return (
        <div className="answer">
          {name}
          <textarea
            {...fieldProps(part.label)} className="writebox" rows={4} value={entered?.text ?? ""} aria-describedby={`${id}-hint`}
            onChange={(e) => {
              grow(e.currentTarget);
              onChange({ text: e.currentTarget.value });
            }}
          />
          <p className="hint" id={`${id}-hint`}>You mark this part yourself, against the model answer.</p>
        </div>
      );
  }
}

/**
 * The hints of one part, under its answer field so that asking for one never moves the field: the hints shown so far,
 * numbered, then a button for the next one that says how many are left. Before the third it says that the next ones count.
 */
function Hints({ part, helpNote, asking, problem, onHint }: { part: StudentPart; helpNote: string; asking: boolean; problem: boolean; onHint: () => void }) {
  const { shown, left } = part.hints;
  const list = useRef<HTMLOListElement>(null);
  const hadButton = useRef(left > 0);
  // The button goes after the last hint; focus moves to the hints rather than falling to the page.
  useEffect(() => {
    if (hadButton.current && left === 0 && shown.length > 0) list.current?.focus();
    hadButton.current = left > 0;
  }, [left, shown.length]);
  if (shown.length === 0 && left === 0) return null;
  const counts = left > 0 && shown.length + 1 >= HELP_RUNG;
  const noteId = `hint-note-${part.label}`;
  return (
    <div className="rungs">
      {shown.length > 0 && (
        <ol className="runglist" role="list" ref={list} tabIndex={-1} aria-label={`Hints for ${letter(part.label)}`}>
          {shown.map((hint, i) => <li key={i}><span className="rungnum">Hint {i + 1}</span><div><MathText text={hint} /></div></li>)}
        </ol>
      )}
      {left > 0 && (
        <div className="rungrow">
          <button
            type="button" className="btn secondary small-btn" aria-disabled={asking} aria-describedby={counts ? noteId : undefined}
            aria-label={`${shown.length === 0 ? "Hint" : "Next hint"} for ${letter(part.label)}, ${left} left`} onClick={() => !asking && onHint()}
          >
            {shown.length === 0 ? "Hint" : "Next hint"} ({left} left)
          </button>
          {counts && <span className="quiet small" id={noteId}>{helpNote}</span>}
        </div>
      )}
      {problem && <p className="problem" role="alert">The hint could not be loaded. Try again.</p>}
    </div>
  );
}

const filled = (part: StudentPart, e: EnteredPart | undefined) => (part.kind === "choice" ? e?.choice !== undefined : (e?.text ?? "").trim() !== "");
const needed = (part: StudentPart) => part.kind === "choice" || part.kind === "value";
/** A number field with text that cannot be read as a number; it would be marked wrong, so it is not sent. */
const unreadable = (part: StudentPart, e: EnteredPart | undefined) => part.kind === "value" && filled(part, e) && parseNumber(e?.text ?? "") === null;

function answersFor(block: StudentBlock, entered: Entered): Answer[] {
  return block.parts.map((part): Answer => {
    const e = entered[part.label];
    if (part.kind === "choice") return e?.choice === undefined ? { label: part.label } : { label: part.label, choice: e.choice };
    if (part.kind === "self_marked") return { label: part.label, text: e?.text ?? "", selfMark: false };
    return { label: part.label, text: e?.text ?? "" };
  });
}

type Heading = RefObject<HTMLHeadingElement | null>;

/** The heading, setup and figure of a block, set like the top of a printed question. */
export function BlockHead({ api, block, heading }: { api: Api; block: StudentBlock; heading: Heading }) {
  // Nothing is known of what the figure shows before commit: its description could give the answer away.
  const alt = "Figure for this question";
  return (
    <>
      <h1 className="runhead" ref={heading} tabIndex={-1}>{quietLine(block)}</h1>
      <div className="setup"><p><MathText text={block.setup} /></p></div>
      {block.figure && (
        <figure className="fig">
          <FigurePlate src={api.figureUrl(block.figure.id)} alt={alt} />
        </figure>
      )}
    </>
  );
}

function Answering({ api, block, helpNote, heading, entered, setEntered, onCommit, onSkip, onHint, hinting, hintFailed, sending, skipping, problem, checkButton, limit }: {
  api: Api; block: StudentBlock; helpNote: string; heading: Heading; entered: Entered; setEntered: (e: Entered) => void; onCommit: () => void;
  onSkip: () => void; onHint: (label: string) => void;
  /** The part a hint is being fetched for, and the part whose last hint could not be fetched. */
  hinting: string | null; hintFailed: string | null;
  sending: boolean; skipping: boolean; problem: string | null; checkButton: RefObject<HTMLButtonElement | null>;
  limit: ReactNode;
}) {
  /** A commit or a skip is on its way: neither control acts until it is answered. */
  const busy = sending || skipping;
  const [askedEarly, setAskedEarly] = useState(false);
  const missing = block.parts.filter((p) => needed(p) && !filled(p, entered[p.label]));
  const unread = block.parts.filter((p) => unreadable(p, entered[p.label]));
  const labels = (parts: StudentPart[]) => letters(parts.map((p) => p.label));
  const note = askedEarly && missing.length + unread.length > 0
    ? [
      missing.length > 0 ? `Answer ${missing.length === 1 ? "part" : "parts"} ${labels(missing)} before checking.` : "",
      unread.length === 1 ? `Part ${labels(unread)} can’t be read as a number.` : unread.length > 1 ? `Parts ${labels(unread)} can’t be read as numbers.` : "",
    ].filter((s) => s !== "").join(" ")
    : null;
  const check = () => {
    if (busy) return;
    const stopped = block.parts.filter((p) => missing.includes(p) || unread.includes(p));
    if (stopped.length > 0) {
      setAskedEarly(true);
      const first = stopped[0]!;
      document.getElementById(first.kind === "choice" ? `answer-${first.label}-0` : `answer-${first.label}`)?.focus();
      return;
    }
    onCommit();
  };
  return (
    <>
      <BlockHead api={api} block={block} heading={heading} />
      <ol className="parts" role="list">
        {block.parts.map((part) => (
          // Keyed by question too: a part of the next question is a new part, with nothing kept from this one's hints.
          <li className="part" key={`${block.questionId}-${part.label}`} aria-label={`Part ${letter(part.label)}`}>
            <span className="letter">{letter(part.label)}</span>
            <div className="body">
              <p className="qtext" id={`prompt-${part.label}`}><MathText text={part.prompt} /></p>
              <AnswerControl part={part} entered={entered[part.label]} onChange={(e) => setEntered({ ...entered, [part.label]: e })} />
              <Hints part={part} helpNote={helpNote} asking={busy || hinting !== null} problem={hintFailed === part.label} onHint={() => onHint(part.label)} />
            </div>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" ref={checkButton} className="btn" aria-disabled={busy} aria-describedby={note ? "check-note" : undefined} onClick={check}>
          Check answers
        </button>
        <button type="button" className="quietlink" aria-disabled={busy} onClick={() => !busy && onSkip()}>Skip this question</button>
        {sending && <span className="quiet small">Checking your answers…</span>}
        {note && <span className="problem" id="check-note">{note}</span>}
      </div>
      {problem && <p className="problem actions-note" role="alert">{problem}</p>}
      {limit && <div className="actions-note">{limit}</div>}
    </>
  );
}

/**
 * The wait for a question. With an angle map the server may still be choosing it, for CHOOSING_SECONDS at most, and the topic
 * may change with the choice; which of the two it is doing is not told, and why it waits would be a cue.
 */
function Preparing({ topic, sinceSeconds, mapped, heading }: { topic: string; sinceSeconds: number; mapped: boolean; heading: Heading }) {
  const filledShare = Math.min(1, sinceSeconds / USUAL_SECONDS);
  const track = <div className="track" aria-hidden="true"><span style={{ width: `${filledShare * 100}%` }} /></div>;
  const soFar = sinceSeconds === 1 ? `1${NBSP}second` : `${sinceSeconds}${NBSP}seconds`;
  if (mapped) {
    return (
      <>
        <h1 className="runhead" ref={heading} tabIndex={-1}>Preparing your next question</h1>
        <div className="waiting">
          <p className="lead">It is likely to be on {topic}.</p>
          <p className="explain">
            Choosing it can take up to {CHOOSING_SECONDS} seconds. If none is ready, one is written and then solved a second time to
            check the answer. It is shown only when both solutions agree. If they do not, it is thrown away.
          </p>
          {track}
          <p className="timing">{soFar} so far on this step. Writing one usually takes about {USUAL_SECONDS}{NBSP}seconds.</p>
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="runhead" ref={heading} tabIndex={-1}>Next: {topic}</h1>
      <div className="waiting">
        <p className="lead">Writing a question on {topic}, then solving it a second time to check the answer.</p>
        <p className="explain">A question is shown only when both solutions agree. If they do not, it is thrown away.</p>
        {track}
        <p className="timing">
          {soFar} so far. This usually takes about {USUAL_SECONDS}.
        </p>
      </div>
    </>
  );
}

/** A state with no question: a headline, what it means, and what to do. */
function Stop({ title, heading, children, form, actions }: {
  title: string; heading: Heading; children: ReactNode; form?: ReactNode; actions: ReactNode;
}) {
  return (
    <div className="waiting">
      <h1 className="lead" ref={heading} tabIndex={-1}>{title}</h1>
      <p className="explain">{children}</p>
      {form}
      <div className="actions">{actions}</div>
    </div>
  );
}

/** The time a check is due, to the minute; rounded up, so it is never before the check can be had. */
export function dueTime(iso: string): string {
  const minute = 60_000;
  const due = new Date(Math.ceil(new Date(iso).getTime() / minute) * minute);
  return due.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The topics being drilled, as a place: "this course", "the 2 topics you are drilling". `focus` is null while it is not known. */
export const drilled = (focus: number[] | null) => (focus === null ? "the topics you are drilling"
  : focus.length === 0 ? "this course"
  : focus.length === 1 ? "the topic you are drilling"
  : `the ${focus.length} topics you are drilling`);

/**
 * Nothing to give for now: what is left is not due yet, or all of it is mastered. The page does not ask again by itself. The
 * student goes on by choosing a question, by drilling every topic when only some are picked, or by asking again.
 */
function Resting({ screen, focus, heading, problem, onNext, onAllTopics }: {
  screen: Extract<Screen, { kind: "waiting" | "mastered" }>; focus: number[] | null; heading: Heading; problem: string | null;
  onNext: () => void; onAllTopics: () => void;
}) {
  const { changed } = screen;
  const some = focus !== null && focus.length > 0;
  const style = (main: boolean) => (main ? "btn" : "btn secondary");
  return (
    <>
      <Stop
        title={changed ? "You changed the topics to drill." : screen.kind === "waiting" ? NOTHING_DUE : ALL_MASTERED} heading={heading}
        actions={<>
          {some && <button type="button" className={style(!changed)} onClick={onAllTopics}>Drill all topics</button>}
          <a className={style(!changed && !some)} href="#questions">Choose a question</a>
          <button type="button" className={style(changed)} onClick={onNext}>{changed ? "Next question" : "Check again"}</button>
        </>}
      >
        {changed ? "Go on to see what is next in them."
          : screen.kind === "waiting"
            ? `Nothing in ${drilled(focus)} needs another question before ${dueTime(screen.until)}. A question then checks that you still know what you got right. Until then you can choose one yourself.`
            : `You have mastered everything in ${drilled(focus)}. To keep in practice, choose a question yourself.`}
      </Stop>
      {problem && <p className="problem actions-note" role="alert">{problem}</p>}
    </>
  );
}

/**
 * The drill: one block at a time, its feedback, and the wait for the next one, with the skill map beside it. `notice` is
 * shown with the first block, and said in its place, when the student asked for a question while answering this one.
 */
export function Drill({ api, course, nav, notice, drafts, chatDrafts, lineDrafts, marked }: {
  api: Api; course: Course; nav?: ReactNode; notice?: string | null;
  /** Typed answers by question id, kept by the caller so they survive a visit to another view. */
  drafts?: Map<number, Entered>;
  /** Typed, unsent chat messages by question id, kept the same way. */
  chatDrafts?: Map<number, string>;
  /** Typed, unsent lines on why a part was missed, kept the same way. */
  lineDrafts?: LineDrafts;
  /**
   * The question whose marking is on the page, kept by the caller: on coming back from another view its marking is shown
   * again, as the server has it, rather than the next question.
   */
  marked?: { current: number | null };
}) {
  const [side, setSide] = useState<Side>(rememberedSide);
  const ownChatDrafts = useRef(new Map<number, string>());
  const [screen, setScreen] = useState<Screen>({ kind: "loading" });
  const [note, setNote] = useState<string | null>(notice ?? null);
  const [focusProblem, setFocusProblem] = useState<string | null>(null);
  const { map, failed: mapFailed, load: loadMap, changeFocus: storeFocus, spent } = useCourseMap(api, course.id);
  const [entered, setEntered] = useState<Entered>({});
  const [sending, setSending] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [hinting, setHinting] = useState<string | null>(null);
  const [hintFailed, setHintFailed] = useState<string | null>(null);
  /** Set the moment a commit or a skip starts, before the page re-renders, so a second click is ignored at once. */
  const busy = useRef(false);
  const ownDrafts = useRef(new Map<number, Entered>());
  const kept = drafts ?? ownDrafts.current;
  const ownLines = useRef<LineDrafts>(new Map());
  const keptLines = lineDrafts ?? ownLines.current;
  const [problem, setProblem] = useState<string | null>(null);
  /** The spend limit stopped a commit: the limit field shows under the note. */
  const [limitStopped, setLimitStopped] = useState(false);
  const [said, setSaid] = useState("");
  const [shownIds, setShownIds] = useState<number[]>([]);
  const lastTopic = useRef<string | null>(null);
  const shownId = useRef<number | null>(null);
  const preparing = useRef<string | null>(null);
  const alive = useRef(true);
  /** The marking on the page and its question, for a reply that may come after the student went on. */
  const marking = useRef<{ questionId: number; feedback: FeedbackData } | null>(null);
  marking.current = screen.kind === "feedback" ? { questionId: screen.block.questionId, feedback: screen.feedback } : null;
  /** The question whose marking the student has asked to leave: it stays on the page until the next step is answered. */
  const leaving = useRef<number | null>(null);
  /** The question whose Next was sent with its id. That is sent once: a second one could be answered first, and nothing be looked at. */
  const explaining = useRef<number | null>(null);
  /** Whether the student is still at the marking of this question, so that what comes of it may be said or acted on there. */
  const at = (questionId: number) => alive.current && marking.current?.questionId === questionId && leaving.current !== questionId;
  const heading = useRef<HTMLHeadingElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);

  /** Writes into the page's one live region; the same words twice are still read out. */
  const say = useCallback((words: string) => setSaid((old) => (old === words ? `${words}${NBSP}` : words)), []);

  const show = useCallback((result: NextResult) => {
    if (!alive.current) return;
    if (result.state !== "preparing") preparing.current = null;
    switch (result.state) {
      case "block":
        lastTopic.current = result.block.topic;
        setShownIds((ids) => (ids.includes(result.block.questionId) ? ids : [...ids, result.block.questionId]));
        // Typed answers stay while the same block is shown again, for instance after a failed commit.
        if (shownId.current !== result.block.questionId) {
          setEntered(kept.get(result.block.questionId) ?? {});
          setProblem(null);
          setHintFailed(null);
          setLimitStopped(false);
          // The notice belongs to the block shown first; it goes with the next one.
          if (shownId.current === null && notice) say(notice);
          else say(`New question: ${result.block.topic}.`);
          if (shownId.current !== null) setNote(null);
        }
        shownId.current = result.block.questionId;
        setScreen({ kind: "answering", block: result.block });
        break;
      case "preparing":
        // Announced once per wait, not on every poll.
        if (preparing.current !== result.topic) say(course.mapped ? `Preparing your next question, likely on ${result.topic}…` : `Writing a question on ${result.topic}…`);
        preparing.current = result.topic;
        lastTopic.current = result.topic;
        setScreen({ kind: "preparing", topic: result.topic, sinceSeconds: result.sinceSeconds });
        break;
      case "failed":
        say(`No question this time. ${result.reason}`);
        setScreen({ kind: "failed", reason: result.reason, topic: lastTopic.current });
        lastTopic.current = null;
        break;
      case "over ceiling":
        void loadMap();
        say("This month’s spending limit is reached.");
        setScreen({ kind: "over ceiling" });
        break;
      case "waiting":
      case "mastered":
        // What was said during a wait that ended here is over.
        setProblem(null);
        say(result.state === "waiting" ? NOTHING_DUE : ALL_MASTERED);
        setScreen(result.state === "waiting" ? { kind: "waiting", until: result.until, changed: false } : { kind: "mastered", changed: false });
        break;
    }
  }, [loadMap, say, notice, kept, course.mapped]);

  /** Shows what the server answered; the result, or null when it could not be had. */
  const request = useCallback(async (call: () => Promise<NextResult>): Promise<NextResult | null> => {
    try {
      const result = await call();
      show(result);
      return result;
    } catch (error) {
      if (!alive.current) return null;
      say(error instanceof ApiError ? SERVER_ERROR : "The drill server did not answer.");
      setScreen({ kind: error instanceof ApiError ? "server error" : "offline" });
      return null;
    }
  }, [show, say]);

  const next = useCallback(() => request(() => api.next(course.id)), [request, api, course.id]);

  /** What to show first: the marking the student left for another view, read again, or else the question to answer. */
  const begin = useCallback(async () => {
    const questionId = marked?.current ?? null;
    if (questionId !== null) {
      const stored = await api.open(course.id, questionId).catch(() => null);
      if (!alive.current) return;
      if (stored?.state === "done") {
        lastTopic.current = stored.block.topic;
        shownId.current = questionId;
        setShownIds((ids) => (ids.includes(questionId) ? ids : [...ids, questionId]));
        setScreen({ kind: "feedback", block: stored.block, feedback: stored.feedback });
        return;
      }
      marked!.current = null;
    }
    void next();
  }, [marked, api, course.id, next]);

  /** A step the student asked for: the notes of the last screen go. */
  const moveOn = (call: () => Promise<NextResult> = () => api.next(course.id)) => {
    leaving.current = marking.current?.questionId ?? null;
    if (marked) marked.current = null;
    setProblem(null);
    setLimitStopped(false);
    void request(call);
  };

  /** Next question on the feedback; `questionId` when the mistakes named in it are to be used. */
  const leave = (questionId?: number) => {
    const here = marking.current?.questionId;
    if (here !== undefined && explaining.current === here) return;
    if (questionId === undefined) return moveOn();
    explaining.current = questionId;
    moveOn(() => api.next(course.id, questionId));
  };

  /** Typed answers, kept for the question being answered so they are there on coming back to it. */
  const enter = (e: Entered) => {
    setEntered(e);
    if (shownId.current !== null) kept.set(shownId.current, e);
  };

  /** The question was closed elsewhere: say so (`lead`), and show what comes next. */
  const closedElsewhere = async (lead = "This question was closed in another tab.") => {
    const result = await next();
    if (!alive.current) return;
    const then = result?.state === "waiting" || result?.state === "mastered" ? ""
      : result?.state === "preparing" ? " The next one is being prepared." : " Here is the next one.";
    setProblem(`${lead}${then}`);
  };

  useEffect(() => {
    alive.current = true;
    void loadMap();
    void begin();
    return () => {
      alive.current = false;
    };
  }, [loadMap, begin]);

  // The marking on the page is the one to come back to; any other screen that has loaded means there is none.
  useEffect(() => {
    if (!marked || screen.kind === "loading") return;
    marked.current = screen.kind === "feedback" && leaving.current !== screen.block.questionId ? screen.block.questionId : null;
  }, [marked, screen]);

  // While a question is being prepared, ask again once a second; not while the tab is hidden.
  useEffect(() => {
    if (screen.kind !== "preparing") return;
    const poll = () => {
      if (document.hidden) document.addEventListener("visibilitychange", poll, { once: true });
      else void next();
    };
    const timer = window.setTimeout(poll, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [screen, next]);

  // A new view takes the place of the one that held focus: focus goes to its heading, at the top of the page.
  const view = screen.kind === "answering" || screen.kind === "feedback" ? `${screen.kind}:${screen.block.questionId}` : screen.kind;
  useEffect(() => {
    if (!heading.current) return;
    heading.current.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [view]);

  const current = screen.kind === "answering" || screen.kind === "feedback" ? screen.block.topic
    : screen.kind === "preparing" ? screen.topic
    : null;
  useEffect(() => {
    document.title = current && screen.kind !== "preparing" ? `${current}: exam drill` : screen.kind === "preparing" ? "Preparing a question: exam drill" : "Exam drill";
  }, [current, screen.kind]);

  const commit = async () => {
    if (screen.kind !== "answering" || busy.current) return;
    const { block } = screen;
    const empty = block.parts.filter((p) => !needed(p) && !filled(p, entered[p.label]));
    if (empty.length > 0) {
      const which = empty.length === 1 ? `Part ${letters(empty.map((p) => p.label))} has` : `Parts ${letters(empty.map((p) => p.label))} have`;
      if (!window.confirm(`${which} no answer and will be marked wrong. Check your answers anyway?`)) return;
    }
    busy.current = true;
    setSending(true);
    setProblem(null);
    say("Checking your answers…");
    try {
      const result = await api.commit(course.id, block.questionId, answersFor(block, entered));
      if (!alive.current) return;
      if (result.state !== "over ceiling") kept.delete(block.questionId);
      if (result.state === "marked") {
        say(`Marked. ${tally(result.feedback)}`);
        // The block as it is on the page now: a chat reply may have arrived while the answers were being checked.
        setScreen((s) => ({ kind: "feedback", block: s.kind === "answering" && s.block.questionId === block.questionId ? s.block : block, feedback: result.feedback }));
        void loadMap();
      } else if (result.state === "over ceiling") {
        const m = await loadMap();
        setProblem(
          `This month’s spending limit is reached${m ? ` (${spentOf(m)})` : ""}, so a typed formula cannot be checked. Your answers are kept here; raise the limit to check them.`,
        );
        setLimitStopped(true);
      } else {
        await closedElsewhere();
      }
    } catch (error) {
      if (alive.current) {
        setProblem(error instanceof ApiError
          ? `${SERVER_ERROR} Your answers are kept here; try again.`
          : "Your answers could not be sent. They are kept here; check them again in a moment.");
      }
    } finally {
      busy.current = false;
      if (alive.current) setSending(false);
    }
  };

  const selfMark = async (label: string, right: boolean) => {
    if (screen.kind !== "feedback") return;
    const { block } = screen;
    const result = await api.selfMark(course.id, block.questionId, label, right);
    if (!alive.current) return;
    if (marking.current?.questionId !== block.questionId) return void loadMap();
    let feedback: FeedbackData;
    if (result.state === "marked") {
      // Of two marks answered in the wrong order the later marking stays: the tally said is the one on the page.
      feedback = laterMarking(marking.current.feedback, result.feedback);
      marking.current = { questionId: block.questionId, feedback };
      say(`Part ${letter(label)} marked ${right ? "right" : "wrong"}. ${tally(feedback)}`);
    } else {
      if (!at(block.questionId)) return void loadMap();
      // Already marked, perhaps in another tab: the stored feedback comes back from a repeated commit.
      const stored = await api.commit(course.id, block.questionId, answersFor(block, entered));
      if (!at(block.questionId)) return;
      if (stored.state !== "marked") {
        if (stored.state === "not current") await closedElsewhere();
        return;
      }
      feedback = stored.feedback;
      setProblem(`Part ${letter(label)} was already marked.`);
    }
    setScreen((s) => (s.kind === "feedback" && s.block.questionId === feedback.questionId ? { ...s, feedback: laterMarking(s.feedback, feedback) } : s));
    void loadMap();
  };

  /** Whether the report was stored. */
  const report = async (): Promise<boolean> => {
    if (screen.kind !== "feedback") return false;
    const { questionId, parts } = screen.block;
    try {
      const { ok } = await api.report(course.id, questionId);
      if (!ok) {
        if (at(questionId)) setProblem("This question could not be reported. It may have been reported already.");
        return false;
      }
    } catch (error) {
      if (at(questionId)) setProblem(error instanceof ApiError ? `${SERVER_ERROR} The report was not saved; try again.` : "The report could not be sent. Try again.");
      return false;
    }
    // Even when the student has left: what was typed for a reported question must not come back.
    kept.delete(questionId);
    dropLines(keptLines, course.id, questionId, parts.map((p) => p.label));
    if (!alive.current) return true;
    void loadMap();
    if (at(questionId)) moveOn();
    return true;
  };

  /**
   * Shows the next hint of one part: one at a time, so a second click cannot spend a hint the student has not read. The
   * hints already shown come back with it, and are read out with the new one's number.
   */
  const hint = async (label: string) => {
    if (screen.kind !== "answering" || busy.current) return;
    busy.current = true;
    setHinting(label);
    setHintFailed(null);
    const { questionId } = screen.block;
    try {
      const result = await api.hint(course.id, questionId, label);
      if (!alive.current) return;
      if (result.state === "not current") return void (await closedElsewhere("This question is no longer open."));
      const hints = { shown: result.shown, left: result.left };
      setScreen((s) => (s.kind === "answering" && s.block.questionId === questionId
        ? { ...s, block: { ...s.block, parts: s.block.parts.map((p) => (p.label === label ? { ...p, hints } : p)) } }
        : s));
      const last = result.shown[result.shown.length - 1];
      say(last === undefined ? `No hint for part ${letter(label)}.`
        : course.mapped && hasMath(last) ? `Hint ${result.shown.length} for part ${letter(label)} has a formula. It is under the part’s answer.`
        : `Hint ${result.shown.length} for part ${letter(label)}: ${last}`);
    } catch {
      if (alive.current) setHintFailed(label);
    } finally {
      busy.current = false;
      if (alive.current) setHinting(null);
    }
  };

  /** The chat of the question on the page, as the server has it after a new message. */
  const setChat = (questionId: number, chat: ChatTurn[]) => setScreen((s) => (
    (s.kind === "answering" || s.kind === "feedback") && s.block.questionId === questionId ? { ...s, block: { ...s.block, chat } } : s
  ));

  const chooseSide = (chosen: Side) => {
    setSide(chosen);
    rememberSide(chosen);
  };

  /** Puts the question aside, unanswered, and shows what comes next. */
  const skip = async () => {
    if (screen.kind !== "answering" || busy.current) return;
    busy.current = true;
    setSkipping(true);
    const { questionId } = screen.block;
    setProblem(null);
    setLimitStopped(false);
    try {
      const result = await api.skip(course.id, questionId);
      if (!alive.current) return;
      kept.delete(questionId);
      // Not current: it was checked, reported or replaced somewhere else, which this page cannot tell apart.
      if (result.state === "not current") return void (await closedElsewhere("This question is no longer open, so it was not skipped."));
      show(result);
      say("Skipped. It is saved under Questions.");
    } catch (error) {
      if (alive.current) setProblem(error instanceof ApiError ? `${SERVER_ERROR} The question was not skipped; try again.` : "The skip could not be sent. Try again.");
    } finally {
      busy.current = false;
      if (alive.current) setSkipping(false);
    }
  };

  /** The topics to drill: shown at once, then as the server stored them; put back if it did not. */
  const changeFocus = async (topicIds: number[]) => {
    setFocusProblem(null);
    const { saved, newest, topics } = await storeFocus(topicIds);
    if (!alive.current) return;
    if (saved) setScreen((s) => (s.kind === "waiting" || s.kind === "mastered" ? { ...s, changed: true } : s));
    if (!newest) return;
    if (saved) say(`${drilling(topics)}.`);
    else setFocusProblem("The focus was not saved. Try again.");
  };

  /** Clears the focus and goes on. The button that does it stays until the server has stored the change. */
  const drillAll = async () => {
    if (busy.current) return;
    const pressed = document.activeElement;
    busy.current = true;
    setProblem(null);
    try {
      const { saved } = await storeFocus([], false);
      if (!alive.current) return;
      if (!saved) return setProblem("The focus was not saved. Try again.");
      setFocusProblem(null);
      await next();
      // The button goes with the topics it cleared. On a new view this is done again, for the heading that appears.
      if (alive.current && (document.activeElement === pressed || document.activeElement === document.body)) heading.current?.focus({ preventScroll: true });
    } finally {
      busy.current = false;
    }
  };

  /** A new limit was saved: the map shows it, and the step it stopped is tried again. */
  const limitSaved = (spend: Spend) => {
    spent(spend);
    if (screen.kind === "answering") {
      setLimitStopped(false);
      setProblem(`The monthly limit is now ${money(spend.ceiling)}. Check your answers again.`);
      checkButton.current?.focus();
    } else {
      moveOn();
    }
  };

  const tryAgain = <button type="button" className="btn" onClick={() => moveOn()}>Try again</button>;
  let body: ReactNode;
  switch (screen.kind) {
    case "loading":
      body = <h1 className="runhead" ref={heading} tabIndex={-1}>Loading…</h1>;
      break;
    case "answering":
      body = (
        <Answering
          api={api} block={screen.block} helpNote={course.mapped ? MAPPED_HELP_NOTE : HELP_NOTE} heading={heading} entered={entered} setEntered={enter} onCommit={() => void commit()}
          onSkip={() => void skip()} onHint={(label) => void hint(label)} hinting={hinting} hintFailed={hintFailed} sending={sending} skipping={skipping} problem={problem} checkButton={checkButton}
          limit={limitStopped ? <SpendLimit api={api} ceiling={map?.ceiling ?? null} onSaved={limitSaved} /> : null}
        />
      );
      break;
    case "feedback":
      body = (
        <>
          <BlockHead api={api} block={screen.block} heading={heading} />
          <Feedback
            block={screen.block} feedback={screen.feedback} onSelfMark={selfMark} onNext={leave} onReport={report}
            why={{ api, courseId: course.id, say, drafts: keptLines }}
          />
          {problem && <p className="problem actions-note" role="alert">{problem}</p>}
        </>
      );
      break;
    case "preparing":
      body = (
        <>
          <Preparing topic={screen.topic} sinceSeconds={screen.sinceSeconds} mapped={course.mapped} heading={heading} />
          {problem && <p className="problem actions-note" role="alert">{problem}</p>}
        </>
      );
      break;
    case "failed":
      body = (
        <Stop
          title={screen.topic ? `No question on ${screen.topic} this time.` : "No question this time."} heading={heading}
          actions={<>
            <button type="button" className="btn secondary" onClick={() => moveOn()}>Try again</button>
            <button type="button" className="btn" onClick={() => moveOn(() => api.skipTopic(course.id))}>Another topic</button>
          </>}
        >
          {screen.reason}
        </Stop>
      );
      break;
    case "over ceiling":
      body = (
        <Stop
          title="This month’s spending limit is reached, so no new question can be prepared." heading={heading}
          form={<SpendLimit api={api} ceiling={map?.ceiling ?? null} onSaved={limitSaved} />}
          actions={<button type="button" className="btn secondary" onClick={() => moveOn()}>Try again</button>}
        >
          {map ? `${spentOf(map)}. ` : ""}
          $1 of it is kept back for checking answers, so new questions stop $1 short of the limit. Raise the limit to go on now, or wait for next month.
        </Stop>
      );
      break;
    case "waiting":
    case "mastered":
      body = (
        <Resting
          screen={screen} focus={map?.focus ?? null} heading={heading} problem={problem} onNext={() => moveOn()} onAllTopics={() => void drillAll()}
        />
      );
      break;
    case "offline":
      body = (
        <Stop title="The drill server did not answer." heading={heading} actions={tryAgain}>
          Check that it is still running (<code translate="no">npm start</code>), then try again.
        </Stop>
      );
      break;
    case "server error":
      body = <Stop title={SERVER_ERROR} heading={heading} actions={tryAgain}>The question could not be loaded. Try again in a moment.</Stop>;
      break;
  }

  const onPage = screen.kind === "answering" || screen.kind === "feedback" ? screen.block : null;
  return (
    <section className="app" aria-label="Exam drill">
      <Bar course={course} status={shownIds.length > 0 ? `Question ${shownIds.length} this session` : undefined} skipTo="question">{nav}</Bar>
      <p className="sr" aria-live="polite">{said}</p>
      <div className="layout">
        <main className="paper" id="question" tabIndex={-1}>
          <div className="measure">
            {note && screen.kind === "answering" && <p className="notice">{note}</p>}
            {screen.kind === "answering" && screen.block.retest && <p className="notice">{RETEST_NOTE}</p>}
            {screen.kind === "answering" && screen.block.followUp && <p className="notice">{FOLLOW_UP_NOTE}</p>}
            {body}
          </div>
        </main>
        {/* Beside the question on a laptop: the topics or the chat, never both, so the question stays the widest thing.
            On a phone the topics are a line above the question and the chat a folded section under it. */}
        <div className={`side on-${side}`}>
          <div className="sidetabs" role="group" aria-label="Beside the question">
            <button type="button" className="sidetab" aria-pressed={side === "topics"} onClick={() => chooseSide("topics")}>Topics</button>
            <button type="button" className="sidetab" aria-pressed={side === "chat"} onClick={() => chooseSide("chat")}>Chat</button>
          </div>
          <SkillMap
            map={map} failed={mapFailed} current={current} currentNote={screen.kind !== "preparing" ? "this question" : course.mapped ? "may be next" : "being prepared"}
            onFocus={(ids) => void changeFocus(ids)} focusProblem={focusProblem}
          />
          {onPage ? (
            <Chat
              key={onPage.questionId} api={api} courseId={course.id} mapped={course.mapped} questionId={onPage.questionId} committed={screen.kind === "feedback"}
              turns={onPage.chat} onTurns={(chat) => setChat(onPage.questionId, chat)} say={say} drafts={chatDrafts ?? ownChatDrafts.current}
              ceiling={map?.ceiling ?? null} onSpend={spent}
            />
          ) : (
            <section className="chat empty" aria-label="Chat about this question">
              <p className="chatnote">The chat is about one question. It opens with the next one.</p>
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
