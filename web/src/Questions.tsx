import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError, type Api, type ChatTurn, type Course, type Feedback as FeedbackData, type ListedQuestion, type ListedTopic, type ListedType, type QuestionList,
  type StudentBlock,
} from "./api";
import { Chat } from "./Chat";
import type { LineDrafts } from "./Diagnosis";
import { BlockHead } from "./Drill";
import { Feedback, laterMarking, tally } from "./Feedback";
import { focusAnswered, focusOrder, storeFocus } from "./focusOrder";
import { letter } from "./letters";
import { MathText } from "./MathText";
import { PrepareSet } from "./PrepareSet";
import { drilling, FocusBox, FocusLine, percent } from "./SkillMap";

const MAX_LEVEL = 5;
const NBSP = " ";
/** How often the list is fetched again while a question is being prepared. */
const POLL_MS = 3000;

const WHY: Record<NonNullable<ListedType["why"]>, string> = {
  excluded: "This type is excluded.",
  "no reference questions": "No past-paper questions of this type.",
  "no usable figure": "No usable figure for this type.",
  "every figure used": "Every figure of this type already has a question. Another on the same figures would repeat one.",
  "could not produce a question just now": "No question of this type could be prepared just now. It can be tried again after the drill server restarts.",
};

const DONE: Record<NonNullable<ListedQuestion["evidence"]>, string> = { correct: "right", neutral: "partly", miss: "missed" };

function statusWord(q: ListedQuestion): string {
  switch (q.status) {
    case "new": return "New";
    case "skipped": return "Skipped";
    case "current": return "In progress";
    case "reported": return "Reported";
    case "done": return `Done: ${q.evidence ? DONE[q.evidence] : "partly"}`;
  }
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const answeredLine = (iso: string | null) => (iso ? `Answered on ${dateOf(iso)}.` : "Answered earlier.");

/** One question as a row: what state it is in, its level and date, and the start of its text. */
function Row({ q, onOpen, busy }: { q: ListedQuestion; onOpen: (q: ListedQuestion) => void; busy: boolean }) {
  const content = (
    <>
      <span className="qmeta">
        <b className={`qstatus ${q.status}`}>{statusWord(q)}</b> {q.difficulty} level, {dateOf(q.committedAt ?? q.createdAt)}
      </span>
      <span className="qprev"><MathText text={q.preview} flat /></span>
    </>
  );
  return (
    <li className={q.status === "reported" ? "qitem reported" : "qitem"}>
      {q.status === "reported"
        ? <div className="qrow">{content}</div>
        : <button type="button" className="qrow" aria-disabled={busy} onClick={() => !busy && onOpen(q)}>{content}</button>}
    </li>
  );
}

function TypeBlock({ type, preparing, onOpen, onAsk, busy }: {
  type: ListedType; preparing: boolean; onOpen: (q: ListedQuestion) => void; onAsk: (t: ListedType) => void; busy: boolean;
}) {
  const reasonId = `why-${type.typeId}`;
  return (
    <section className="qtype" aria-labelledby={`type-${type.typeId}`}>
      <div className="qtypehead">
        <h3 id={`type-${type.typeId}`}>{type.name}</h3>
        <button
          type="button" className="btn secondary small-btn" disabled={!type.canGenerate} aria-disabled={busy || undefined}
          aria-describedby={type.why ? reasonId : undefined} onClick={() => !busy && onAsk(type)}
        >
          New question<span className="sr"> of this type</span>
        </button>
      </div>
      {type.why && <p className="quiet small" id={reasonId}>{WHY[type.why]}</p>}
      {type.retest && <p className="quiet small">A retest of this type is waiting.</p>}
      {preparing && <p className="quiet small">A question of this type is being prepared.</p>}
      {type.questions.length > 0 && (
        <ul className="qlist" role="list">
          {type.questions.map((q) => <Row key={q.questionId} q={q} onOpen={onOpen} busy={busy} />)}
        </ul>
      )}
    </section>
  );
}

function TopicBlock({ topic, focus, onFocus, ...rest }: {
  topic: ListedTopic; focus: number[]; onFocus: (ids: number[]) => void; preparing: QuestionList["preparing"];
  onOpen: (q: ListedQuestion) => void; onAsk: (topic: ListedTopic, t: ListedType) => void; busy: boolean;
}) {
  return (
    <section className="qtopic" aria-labelledby={`topic-${topic.topicId}`}>
      <div className="qtopichead">
        <h2 id={`topic-${topic.topicId}`}>{topic.name}</h2>
        <p className="qtopicmeta">
          <span>
            <span className="bars" aria-hidden="true">
              {Array.from({ length: MAX_LEVEL }, (_, i) => <i key={i} className={i < topic.level ? "on" : undefined} />)}
            </span>
            Level {topic.level} of {MAX_LEVEL}
          </span>
          <span>{percent(topic.share)} of the exam</span>
          <FocusBox topic={topic} focus={focus} onFocus={onFocus}><span>Focus</span></FocusBox>
        </p>
      </div>
      {topic.types.map((t) => (
        <TypeBlock
          key={t.typeId} type={t} preparing={rest.preparing?.typeId === t.typeId} onOpen={rest.onOpen}
          onAsk={(type) => rest.onAsk(topic, type)} busy={rest.busy}
        />
      ))}
    </section>
  );
}

/**
 * Every question prepared for the course, by topic in exam-share order and by question type, newest first. A question is
 * opened from here: to answer on the drill screen, or, once done, read back here with its marking. `onDrill` goes to the
 * drill screen, with words for it to say when the student asked for a question while answering another.
 */
export function Questions({ api, course, onDrill, chatDrafts, lineDrafts }: {
  api: Api; course: Course; onDrill: (notice: string | null) => void;
  /** Typed, unsent chat messages by question id, kept by the caller. */
  chatDrafts?: Map<number, string>;
  /** Typed, unsent lines on why a part was missed, kept by the caller. */
  lineDrafts?: LineDrafts;
}) {
  const [list, setList] = useState<QuestionList | null>(null);
  const [failed, setFailed] = useState(false);
  /** A done question read back, with when it was answered. */
  const [review, setReview] = useState<{ block: StudentBlock; feedback: FeedbackData; answered?: string | null } | null>(null);
  /** The question read back and its marking, for a reply that may come once it is closed. */
  const reading = useRef<{ questionId: number; feedback: FeedbackData } | null>(null);
  reading.current = review && { questionId: review.block.questionId, feedback: review.feedback };
  const [problem, setProblem] = useState<string | null>(null);
  const [focusProblem, setFocusProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Counts finished loads, so polling goes on even when a load returns the same list. */
  const [loads, setLoads] = useState(0);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);

  const say = useCallback((words: string) => setSaid((old) => (old === words ? `${words}${NBSP}` : words)), []);

  /** Which focus to show, as the list carries it too and is read again while a change of it may be on its way. */
  const [order] = useState(focusOrder);
  /** The number of the request the list on the page is from. */
  const listAt = useRef(0);
  const withFocus = useCallback((l: QuestionList): QuestionList => (
    { ...l, topics: l.topics.map((t) => ({ ...t, focused: order.focus().includes(t.topicId) })) }
  ), [order]);
  const showFocus = () => setList((l) => l && withFocus(l));

  const load = useCallback(async () => {
    const at = order.ask();
    try {
      const fresh = await api.questions(course.id);
      if (!alive.current) return;
      order.read(at, fresh.topics.filter((t) => t.focused).map((t) => t.topicId));
      if (at > listAt.current) {
        listAt.current = at;
        setList(withFocus(fresh));
      }
      setLoads((n) => n + 1);
    } catch {
      if (alive.current) setFailed(true);
    }
  }, [api, course.id, order, withFocus]);

  useEffect(() => {
    alive.current = true;
    void load();
    // A change of focus asked for on a view the student has left may be stored after this list was read.
    void focusAnswered(api, course.id)?.then(() => {
      if (alive.current) void load();
    });
    return () => {
      alive.current = false;
    };
  }, [api, course.id, load]);

  // While a question is being prepared, the list is fetched again every few seconds so it shows up; not while the tab is
  // hidden, and not while a done question is read back.
  const preparing = list?.preparing ?? null;
  useEffect(() => {
    if (preparing === null || review) return;
    const poll = () => {
      if (document.hidden) document.addEventListener("visibilitychange", poll, { once: true });
      else void load();
    };
    const timer = window.setTimeout(poll, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loads, preparing, review, load]);

  // The list and a question read back are two views: focus goes to the heading of the one that appears.
  const view = review ? `review:${review.block.questionId}` : "list";
  useEffect(() => {
    document.title = review ? `${review.block.topic}: exam drill` : "Questions: exam drill";
    heading.current?.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [view]);

  const setReady = useCallback((words: string) => {
    say(words);
    void load();
  }, [say, load]);

  const failure = (error: unknown, what: string) =>
    setProblem(error instanceof ApiError ? `Something went wrong on the server. ${what}` : `The drill server did not answer. ${what}`);

  const open = async (q: ListedQuestion) => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await api.open(course.id, q.questionId);
      if (!alive.current) return;
      if (result.state === "block") return onDrill(null);
      if (result.state === "done") {
        setReview({ block: result.block, feedback: result.feedback, answered: q.committedAt });
        say(`${answeredLine(q.committedAt)} Read back only.`);
        return;
      }
      setProblem(result.state === "not found"
        ? "This question can no longer be opened. The list is up to date again."
        : "Your answers to the question in progress are being checked. Open this one when they are marked.");
      void load();
    } catch (error) {
      if (alive.current) failure(error, "The question was not opened; try again.");
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const ask = async (topic: ListedTopic, type: ListedType) => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await api.request(course.id, type.typeId);
      if (!alive.current) return;
      if (result.state === "waiting" || result.state === "mastered") {
        // Nothing came of the request. The drill screen would only say that nothing is due, which is why the student is here.
        setProblem(`No new question on ${type.name} could be prepared just now. Open one from the list, or ask for another type.`);
        void load();
        return;
      }
      onDrill(result.state === "block" ? `Your question on ${topic.name} is being prepared. It will come next.` : null);
    } catch (error) {
      if (alive.current) failure(error, "No question was asked for; try again.");
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const focus = list?.topics.filter((t) => t.focused).map((t) => t.topicId).sort((a, b) => a - b) ?? [];
  const changeFocus = async (ids: number[]) => {
    const at = order.want(ids);
    showFocus();
    setFocusProblem(null);
    try {
      const stored = await storeFocus(api, course.id, ids);
      const newest = order.done(at, stored.focus);
      if (!alive.current) return;
      showFocus();
      if (newest) say(`${drilling(stored.focus.length)}.`);
    } catch {
      const newest = order.done(at, null);
      if (!alive.current) return;
      showFocus();
      if (newest) setFocusProblem("The focus was not saved. Try again.");
    }
  };

  const selfMark = async (label: string, right: boolean) => {
    if (!review) return;
    const { questionId } = review.block;
    /** The reply may come after the student went back to the list, which it must not close again. */
    const here = () => (alive.current && reading.current?.questionId === questionId ? reading.current : null);
    const result = await api.selfMark(course.id, questionId, label, right);
    const now = here();
    if (!now) {
      // The list was read when the student went back to it, perhaps before the mark was stored.
      if (alive.current && !reading.current) void load();
      return;
    }
    if (result.state === "marked") {
      // Of two marks answered in the wrong order the later marking stays: the tally said is the one on the page.
      const feedback = laterMarking(now.feedback, result.feedback);
      reading.current = { questionId, feedback };
      setReview((r) => r && { ...r, feedback: laterMarking(r.feedback, feedback) });
      say(`Part ${letter(label)} marked ${right ? "right" : "wrong"}. ${tally(feedback)}`);
      return;
    }
    // Already marked, perhaps in another tab: the stored marking is read again.
    const stored = await api.open(course.id, questionId);
    if (!here()) return;
    if (stored.state === "done") setReview((r) => r && { ...r, block: stored.block, feedback: laterMarking(r.feedback, stored.feedback) });
    setProblem(`Part ${letter(label)} was already marked.`);
  };

  /** The chat of the question read back, as the server has it after a new message. */
  const setChat = (questionId: number, chat: ChatTurn[]) =>
    setReview((r) => (r && r.block.questionId === questionId ? { ...r, block: { ...r.block, chat } } : r));

  const back = () => {
    setReview(null);
    setProblem(null);
    void load();
  };

  let body;
  if (review) {
    body = (
      <>
        <p className="reviewline">
          <span>{answeredLine(review.answered ?? null)} Read back only.</span>
          <button type="button" className="quietlink" onClick={back}>Back to questions</button>
        </p>
        <BlockHead api={api} block={review.block} heading={heading} />
        <Feedback
          block={review.block} feedback={review.feedback} onSelfMark={selfMark} why={{ api, courseId: course.id, say, drafts: lineDrafts }}
          actions={<button type="button" className="btn secondary" onClick={back}>Back to questions</button>}
        />
        {problem && <p className="problem actions-note" role="alert">{problem}</p>}
        <Chat
          key={review.block.questionId} api={api} courseId={course.id} mapped={course.mapped} questionId={review.block.questionId} committed turns={review.block.chat}
          onTurns={(chat) => setChat(review.block.questionId, chat)} say={say} drafts={chatDrafts}
        />
      </>
    );
  } else {
    const usable = list?.topics.some((t) => t.types.some((ty) => ty.canGenerate)) ?? true;
    body = (
      <>
        <h1 ref={heading} tabIndex={-1}>Questions</h1>
        <p className="intro">
          Every question prepared for you, by topic and question type. Open one to answer it, or to read back one you have done.
        </p>
        {failed && <p className="problem" role="alert">The questions could not be loaded. Reload the page to try again.</p>}
        {list === null && !failed && <p className="quiet">Loading the questions…</p>}
        {list && <FocusLine focus={focus} onFocus={(ids) => void changeFocus(ids)} problem={focusProblem} />}
        {list && usable && <PrepareSet api={api} courseId={course.id} focused={focus.length} onReady={setReady} />}
        {problem && <p className="problem" role="alert">{problem}</p>}
        {list && !usable && <p>No question type in this course can produce a question.</p>}
        {list?.topics.map((t) => (
          <TopicBlock
            key={t.topicId} topic={t} focus={focus} onFocus={(ids) => void changeFocus(ids)} preparing={list.preparing}
            onOpen={(q) => void open(q)} onAsk={(topic, type) => void ask(topic, type)} busy={busy}
          />
        ))}
      </>
    );
  }

  return (
    <>
      <p className="sr" aria-live="polite">{said}</p>
      <main className="paper questions" id="questions-list" tabIndex={-1}>
        <div className="measure">{body}</div>
      </main>
    </>
  );
}
