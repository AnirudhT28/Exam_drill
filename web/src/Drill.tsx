import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Answer, Api, Course, CourseMap, Feedback as FeedbackData, NextResult, StudentBlock, StudentPart } from "./api";
import { Feedback, letter, letters, type Entered, type EnteredPart } from "./Feedback";
import { FigurePlate } from "./Figures";
import { asMath, MathText } from "./MathText";
import { SkillMap } from "./SkillMap";

/** About how long a question takes to prepare when none is ready, in seconds. */
const USUAL_SECONDS = 30;
const POLL_MS = 1000;

type Screen =
  | { kind: "loading" }
  | { kind: "answering"; block: StudentBlock }
  | { kind: "feedback"; block: StudentBlock; feedback: FeedbackData }
  | { kind: "preparing"; topic: string; sinceSeconds: number }
  | { kind: "failed"; reason: string; topic: string | null }
  | { kind: "over ceiling" }
  | { kind: "offline" };

const money = (n: number) => `$${n.toFixed(2)}`;

/** The running head of the page: the course, where the student is, and the other view. */
export function Bar({ course, status, children }: { course: Course; status?: string; children?: ReactNode }) {
  return (
    <header className="bar">
      <span><strong>{course.name}</strong> <span className="course">exam drill</span></span>
      <span className="barright">
        {status && <span>{status}</span>}
        {children}
      </span>
    </header>
  );
}

/** The line above the block: topic, question type and difficulty, separated by commas. */
const quietLine = (block: StudentBlock) => [block.topic, block.type, `${block.difficulty} level`].filter((s) => s.trim() !== "").join(", ");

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
              <input type="radio" name={id} checked={entered?.choice === i} onChange={() => onChange({ choice: i })} />
              <MathText text={choice} />
            </label>
          ))}
        </div>
      );
    case "value":
      return (
        <div className="answer">
          <div className="aline">
            {name}
            <input
              className="write" id={id} type="text" autoComplete="off" spellCheck={false} aria-describedby={`${id}-hint`}
              value={entered?.text ?? ""} onChange={(e) => onChange({ text: e.currentTarget.value })}
            />
            {part.unit.trim() !== "" && <span className="unit"><MathText text={part.unit} /></span>}
          </div>
          <p className="hint" id={`${id}-hint`}>Write π as pi. Fractions are fine.</p>
        </div>
      );
    case "expression": {
      const text = entered?.text ?? "";
      return (
        <div className="answer">
          <div className="aline">
            {name}
            <textarea
              className="write wide" id={id} rows={1} spellCheck={false} autoComplete="off" value={text}
              onChange={(e) => {
                grow(e.currentTarget);
                onChange({ text: e.currentTarget.value });
              }}
            />
          </div>
          {text.trim() !== "" && (
            <div className="preview"><span className="lab">Reads as</span><MathText text={asMath(text)} /></div>
          )}
        </div>
      );
    }
    case "self_marked":
      return (
        <div className="answer">
          {name}
          <textarea
            className="writebox" id={id} rows={4} value={entered?.text ?? ""} aria-describedby={`${id}-hint`}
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

const filled = (part: StudentPart, e: EnteredPart | undefined) => (part.kind === "choice" ? e?.choice !== undefined : (e?.text ?? "").trim() !== "");

function answersFor(block: StudentBlock, entered: Entered): Answer[] {
  return block.parts.map((part): Answer => {
    const e = entered[part.label];
    if (part.kind === "choice") return e?.choice === undefined ? { label: part.label } : { label: part.label, choice: e.choice };
    if (part.kind === "self_marked") return { label: part.label, text: e?.text ?? "", selfMark: false };
    return { label: part.label, text: e?.text ?? "" };
  });
}

/** The setup and figure of a block, set like the top of a printed question. */
function BlockHead({ api, block }: { api: Api; block: StudentBlock }) {
  return (
    <>
      <p className="runhead">{quietLine(block)}</p>
      <div className="setup"><p><MathText text={block.setup} /></p></div>
      {block.figure && (
        <figure className="fig">
          <FigurePlate src={api.figureUrl(block.figure.id)} alt="The figure for this question" />
        </figure>
      )}
    </>
  );
}

function Answering({ api, block, entered, setEntered, onCommit, sending, problem }: {
  api: Api; block: StudentBlock; entered: Entered; setEntered: (e: Entered) => void; onCommit: () => void; sending: boolean; problem: string | null;
}) {
  const ready = block.parts.every((p) => (p.kind === "choice" || p.kind === "value" ? filled(p, entered[p.label]) : true));
  return (
    <>
      <BlockHead api={api} block={block} />
      <ol className="parts">
        {block.parts.map((part) => (
          <li className="part" key={part.label} aria-label={`Part ${letter(part.label)}`}>
            <span className="letter">{letter(part.label)}</span>
            <div className="body">
              <p className="qtext" id={`prompt-${part.label}`}><MathText text={part.prompt} /></p>
              <AnswerControl part={part} entered={entered[part.label]} onChange={(e) => setEntered({ ...entered, [part.label]: e })} />
            </div>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" className="btn" disabled={!ready || sending} onClick={onCommit}>Check answers</button>
        {sending && <span className="quiet" role="status">Checking your answers.</span>}
        {!ready && !sending && <span className="quiet small">Answer every choice and number part to check.</span>}
      </div>
      {problem && <p className="problem actions-note" role="alert">{problem}</p>}
    </>
  );
}

function Preparing({ topic, sinceSeconds }: { topic: string; sinceSeconds: number }) {
  const filledShare = Math.min(1, sinceSeconds / USUAL_SECONDS);
  return (
    <div className="waiting">
      <div aria-live="polite">
        <p className="lead">Writing a question on {topic}, then solving it a second time to check the answer.</p>
      </div>
      <p className="explain">A question is shown only when both solutions agree. If they do not, it is thrown away.</p>
      <div className="track" aria-hidden="true"><span style={{ width: `${filledShare * 100}%` }} /></div>
      <p className="timing">
        {sinceSeconds === 1 ? "1 second" : `${sinceSeconds} seconds`} so far. This usually takes about {USUAL_SECONDS}.
      </p>
    </div>
  );
}

function Failed({ reason, topic, onRetry, onSkip }: { reason: string; topic: string | null; onRetry: () => void; onSkip: () => void }) {
  return (
    <div className="waiting" role="alert">
      <p className="lead">{topic ? `No question on ${topic} this time.` : "No question this time."}</p>
      <p className="explain">{reason}</p>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={onRetry}>Try again</button>
        <button type="button" className="btn" onClick={onSkip}>Another topic</button>
      </div>
    </div>
  );
}

function OverCeiling({ map, onRetry }: { map: CourseMap | null; onRetry: () => void }) {
  return (
    <div className="waiting" role="alert">
      <p className="lead">This month's spending limit is reached, so no new question can be prepared.</p>
      <p className="explain">
        {map ? `${money(map.spentThisMonth)} of ${money(map.ceiling)} spent this month. ` : ""}
        New questions can be prepared again next month, or once the limit is raised.
      </p>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}

/** The drill: one block at a time, its feedback, and the wait for the next one, with the skill map beside it. */
export function Drill({ api, course, nav }: { api: Api; course: Course; nav?: ReactNode }) {
  const [screen, setScreen] = useState<Screen>({ kind: "loading" });
  const [map, setMap] = useState<CourseMap | null>(null);
  const [entered, setEntered] = useState<Entered>({});
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shownIds, setShownIds] = useState<number[]>([]);
  const lastTopic = useRef<string | null>(null);
  const shownId = useRef<number | null>(null);
  const alive = useRef(true);

  const loadMap = useCallback(async () => {
    try {
      const m = await api.map(course.id);
      if (alive.current) setMap(m);
      return m;
    } catch {
      return null;
    }
  }, [api, course.id]);

  const show = useCallback((result: NextResult) => {
    if (!alive.current) return;
    setProblem(null);
    switch (result.state) {
      case "block":
        lastTopic.current = result.block.topic;
        setShownIds((ids) => (ids.includes(result.block.questionId) ? ids : [...ids, result.block.questionId]));
        // Typed answers stay while the same block is shown again, for instance after a failed commit.
        if (shownId.current !== result.block.questionId) setEntered({});
        shownId.current = result.block.questionId;
        setScreen({ kind: "answering", block: result.block });
        break;
      case "preparing":
        lastTopic.current = result.topic;
        setScreen({ kind: "preparing", topic: result.topic, sinceSeconds: result.sinceSeconds });
        break;
      case "failed":
        setScreen({ kind: "failed", reason: result.reason, topic: lastTopic.current });
        break;
      case "over ceiling":
        void loadMap();
        setScreen({ kind: "over ceiling" });
        break;
    }
  }, [loadMap]);

  const request = useCallback(async (call: () => Promise<NextResult>) => {
    try {
      show(await call());
    } catch {
      if (alive.current) setScreen({ kind: "offline" });
    }
  }, [show]);

  const next = useCallback(() => request(() => api.next(course.id)), [request, api, course.id]);

  useEffect(() => {
    alive.current = true;
    void loadMap();
    void next();
    return () => {
      alive.current = false;
    };
  }, [loadMap, next]);

  // While a question is being prepared, ask again once a second; not while the tab is hidden.
  useEffect(() => {
    if (screen.kind !== "preparing") return;
    let timer: number | undefined;
    const poll = () => {
      if (document.hidden) document.addEventListener("visibilitychange", poll, { once: true });
      else void next();
    };
    timer = window.setTimeout(poll, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [screen, next]);

  const commit = async () => {
    if (screen.kind !== "answering" || sending) return;
    const { block } = screen;
    const empty = block.parts.filter((p) => (p.kind === "expression" || p.kind === "self_marked") && !filled(p, entered[p.label]));
    if (empty.length > 0) {
      const which = empty.length === 1 ? `Part ${letters(empty.map((p) => p.label))} has` : `Parts ${letters(empty.map((p) => p.label))} have`;
      if (!window.confirm(`${which} no answer and will be marked wrong. Check your answers anyway?`)) return;
    }
    setSending(true);
    setProblem(null);
    try {
      const result = await api.commit(course.id, block.questionId, answersFor(block, entered));
      if (!alive.current) return;
      if (result.state === "marked") {
        setScreen({ kind: "feedback", block, feedback: result.feedback });
        void loadMap();
      } else if (result.state === "over ceiling") {
        const m = await loadMap();
        setProblem(
          `This month's spending limit is reached${m ? ` (${money(m.spentThisMonth)} of ${money(m.ceiling)})` : ""}, so a typed formula cannot be checked. Your answers are kept here.`,
        );
      } else {
        await next();
      }
    } catch {
      if (alive.current) setProblem("Your answers could not be sent. They are kept here; check them again in a moment.");
    } finally {
      if (alive.current) setSending(false);
    }
  };

  const selfMark = async (label: string, right: boolean) => {
    if (screen.kind !== "feedback") return;
    const feedback = await api.selfMark(course.id, screen.block.questionId, label, right);
    if (!alive.current) return;
    setScreen((s) => (s.kind === "feedback" && s.block.questionId === feedback.questionId ? { ...s, feedback } : s));
    void loadMap();
  };

  const report = async () => {
    if (screen.kind !== "feedback") return;
    try {
      await api.report(course.id, screen.block.questionId);
    } catch {
      setProblem("The report could not be sent. Try again.");
      return;
    }
    void loadMap();
    await next();
  };

  const current = screen.kind === "answering" || screen.kind === "feedback" ? screen.block.topic
    : screen.kind === "preparing" ? screen.topic
    : null;
  const status = shownIds.length > 0 ? `Question ${shownIds.length} this session` : undefined;

  let body: ReactNode;
  switch (screen.kind) {
    case "loading":
      body = <p className="quiet">Loading.</p>;
      break;
    case "answering":
      body = <Answering api={api} block={screen.block} entered={entered} setEntered={setEntered} onCommit={commit} sending={sending} problem={problem} />;
      break;
    case "feedback":
      body = (
        <>
          <BlockHead api={api} block={screen.block} />
          <Feedback block={screen.block} answers={entered} feedback={screen.feedback} onSelfMark={selfMark} onNext={() => void next()} onReport={() => void report()} />
          {problem && <p className="problem actions-note" role="alert">{problem}</p>}
        </>
      );
      break;
    case "preparing":
      body = (
        <>
          <p className="runhead">Next: {screen.topic}</p>
          <Preparing topic={screen.topic} sinceSeconds={screen.sinceSeconds} />
        </>
      );
      break;
    case "failed":
      body = <Failed reason={screen.reason} topic={screen.topic} onRetry={() => void next()} onSkip={() => void request(() => api.skipTopic(course.id))} />;
      break;
    case "over ceiling":
      body = <OverCeiling map={map} onRetry={() => void next()} />;
      break;
    case "offline":
      body = (
        <div className="waiting" role="alert">
          <p className="lead">The drill server did not answer.</p>
          <p className="explain">Check that it is still running (npm start), then try again.</p>
          <div className="actions"><button type="button" className="btn" onClick={() => void next()}>Try again</button></div>
        </div>
      );
      break;
  }

  return (
    <section className="app" aria-label="Exam drill">
      <Bar course={course} status={status}>{nav}</Bar>
      <div className="layout">
        <SkillMap map={map} current={current} currentNote={screen.kind === "preparing" ? "being prepared" : "this question"} />
        <main className="paper"><div className="measure">{body}</div></main>
      </div>
    </section>
  );
}
