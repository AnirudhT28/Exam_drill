import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { NOT_READ } from "../../server/src/drill/number";
import type { Feedback as FeedbackData, FeedbackPart, StudentBlock, StudentPart } from "./api";
import { useDiagnosis, WhyPart, WhySubmit, type Why } from "./Diagnosis";
import { letter, letters } from "./letters";
import { asMath, MathText } from "./MathText";

/** What the student entered for one part, and for every part by label. */
export type EnteredPart = { choice?: number; text?: string };
export type Entered = Record<string, EnteredPart>;

/** "2 parts to revisit: (b) and (d)." or "All 3 parts right." */
export function tally(feedback: FeedbackData): string {
  const wrong = feedback.parts.filter((p) => !p.right).map((p) => p.label);
  const n = feedback.parts.length;
  if (wrong.length === 0) return n === 1 ? "The part is right." : `All ${n} parts right.`;
  return `${wrong.length} part${wrong.length === 1 ? "" : "s"} to revisit: ${letters(wrong)}.`;
}

const ownMarks = (feedback: FeedbackData) => feedback.parts.filter((p) => p.selfMarked).length;
/** Of two views of one question's marking, the later: the student's own marks are only ever added, whichever reply arrives last. */
export const laterMarking = (now: FeedbackData, reply: FeedbackData): FeedbackData => (ownMarks(reply) >= ownMarks(now) ? reply : now);

/** The marker's tick or cross, drawn in the margin under the part letter. */
function Mark({ right }: { right: boolean }) {
  return (
    <svg className="tick" viewBox="0 0 34 30" aria-hidden="true">
      {right
        ? <path d="M4 16 L13 25 L31 4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        : <path d="M7 5 L27 25 M27 5 L7 25" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />}
    </svg>
  );
}

/** The worked steps, behind a button that stays in place and says whether they are shown. */
function Working({ label, steps, open: startOpen }: { label: string; steps: string[]; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  if (steps.length === 0) return null;
  return (
    <div className="working">
      <button
        type="button" className="quietlink working-toggle" aria-expanded={open} aria-controls={id}
        aria-label={`${open ? "Hide" : "Show"} the working for ${letter(label)}`} onClick={() => setOpen(!open)}
      >
        {open ? "Hide the working" : "Show the working"}
      </button>
      <section id={id} hidden={!open} aria-label={`Working for ${letter(label)}`}>
        <h2>Working</h2>
        <ol role="list">{steps.map((step, i) => <li key={i}><div><MathText text={step} /></div></li>)}</ol>
      </section>
    </div>
  );
}

/** The student's answer beside the correct one, for a value or formula part. */
function Pair({ part, result }: { part: StudentPart; result: FeedbackPart }) {
  const yours = result.yourAnswer.trim();
  return (
    <dl className="pair">
      <div className="yours">
        <dt>{result.right ? "Your answer" : result.reason === NOT_READ ? `Your answer, ${NOT_READ}` : "Your answer, marked wrong"}</dt>
        <dd>
          {yours === "" ? <span className="none">No answer</span>
            : part.kind === "expression" ? <MathText text={asMath(result.yourAnswer)} />
            : <span className="typed">{result.yourAnswer}</span>}
        </dd>
      </div>
      <div className="correct">
        <dt>Correct answer</dt>
        <dd><MathText text={result.correctAnswer} /></dd>
      </div>
    </dl>
  );
}

/** Every choice in the order shown, tagged with the student's choice and the correct one. */
function Choices({ part, result }: { part: StudentPart; result: FeedbackPart }) {
  // Feedback stored before the indexes were added has only the texts: match those.
  const byText = (text: string) => (text === "" ? null : part.choices.indexOf(text) < 0 ? null : part.choices.indexOf(text));
  const chosen = result.yourChoice !== undefined ? result.yourChoice : byText(result.yourAnswer);
  const correct = result.correctChoice !== undefined ? result.correctChoice : byText(result.correctAnswer);
  return (
    <>
      <ul className="optlist" role="list" aria-label="Choices">
        {part.choices.map((choice, i) => (
          <li key={i} className={[i === chosen ? "chosen" : "", i === correct ? "key" : ""].join(" ").trim() || undefined}>
            <MathText text={choice} />
            {i === chosen && <span className="tag yourtag">your choice</span>}
            {i === correct && <span className="tag keytag">correct</span>}
          </li>
        ))}
      </ul>
      {chosen === null && <p className="none">No choice made.</p>}
      {result.mistake && (
        <p className="because"><b>This answer can come from:</b> <MathText text={result.mistake} /></p>
      )}
    </>
  );
}

/** A written part: the student's text, the model answer, and his own mark for it, given once. */
function SelfMarked({ result, onSelfMark }: { result: FeedbackPart; onSelfMark: (right: boolean) => Promise<void> }) {
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const mark = async (right: boolean) => {
    if (sending) return;
    setSending(true);
    setFailed(false);
    try {
      await onSelfMark(right);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  return (
    <>
      <dl className="pair stacked">
        <div className="yours">
          <dt>Your answer</dt>
          <dd>{result.yourAnswer.trim() === "" ? <span className="none">No answer</span> : <span className="written"><MathText text={result.yourAnswer} /></span>}</dd>
        </div>
        <div className="model">
          <dt>Model answer</dt>
          <dd><MathText text={result.correctAnswer} /></dd>
        </div>
      </dl>
      {!result.selfMarked && (
        <div className="selfmark">
          <p>Compare your answer with the model answer, then mark it. It counts as wrong until you do.</p>
          <div className="selfmark-buttons">
            <button type="button" className="btn secondary" aria-disabled={sending} onClick={() => void mark(true)}>I had this right</button>
            <button type="button" className="btn secondary" aria-disabled={sending} onClick={() => void mark(false)}>I had this wrong</button>
          </div>
          {failed && <p className="problem" role="alert">The mark was not saved. Try again.</p>}
        </div>
      )}
    </>
  );
}

function PartResult({ part, result, onSelfMark, why }: {
  part: StudentPart; result: FeedbackPart; onSelfMark: (label: string, right: boolean) => Promise<void>;
  /** Why the part was missed, or the field that asks. */
  why: ReactNode;
}) {
  const selfMarked = part.kind === "self_marked";
  const marked = !selfMarked || result.selfMarked === true;
  const verdict = useRef<HTMLParagraphElement>(null);
  const wasMarked = useRef(marked);
  // The mark buttons go away once used; focus moves to the new verdict rather than falling to the page.
  useEffect(() => {
    if (marked && !wasMarked.current) verdict.current?.focus();
    wasMarked.current = marked;
  }, [marked]);
  const own = selfMarked ? <span className="own"> (your own mark)</span> : null;
  return (
    <li className="part" aria-label={`Part ${letter(part.label)}`}>
      <span className="letter">
        {letter(part.label)}
        {marked && <Mark right={result.right} />}
      </span>
      <div className="body">
        <p className="qtext"><MathText text={part.prompt} /></p>
        <div className={result.right ? "marked right" : "marked"}>
          <p ref={verdict} tabIndex={-1} className={!marked ? "verdict open" : result.right ? "verdict right" : "verdict wrong"}>
            {!marked ? "Not marked yet." : result.right ? "Right." : "Wrong."}
            {marked && own}
          </p>
          {part.kind === "choice" && <Choices part={part} result={result} />}
          {(part.kind === "value" || part.kind === "expression") && <Pair part={part} result={result} />}
          {selfMarked && <SelfMarked result={result} onSelfMark={(right) => onSelfMark(part.label, right)} />}
          {why}
          <Working label={part.label} steps={result.steps} open={!result.right && !selfMarked} />
        </div>
      </div>
    </li>
  );
}

/** Said after a question that put its type on the retest queue. */
export const RETEST_QUEUED = "A new question of this type will come back later.";

/** From this hint on, a question counts as answered with help: the rule's name, then the first step. */
export const HELP_RUNG = 3;

/** "You used hints up to step 3 on part (b), which counts as help." The first two hints do not count. */
export function hintLine(hint: NonNullable<FeedbackData["hint"]>): string {
  const used = hint.rung === 1 ? `You used the first hint on part ${letter(hint.label)}` : `You used hints up to step ${hint.rung} on part ${letter(hint.label)}`;
  return hint.rung >= HELP_RUNG ? `${used}, which counts as help.` : `${used}.`;
}

/** Said after a question the student asked the chat about before answering. */
export const CHAT_LINE = "You asked the chat before answering, which counts as help.";

function LevelLine({ level }: { level: FeedbackData["level"] }) {
  const change = level.after > level.before ? `goes up from ${level.before} to ${level.after}`
    : level.after < level.before ? `goes down from ${level.before} to ${level.after}`
    : `stays at ${level.after}`;
  return (
    <p className={level.after === level.before ? "levelline" : "levelline moved"}>
      Your level in <b>{level.topic}</b> {change}.
    </p>
  );
}

/**
 * The marked block: each part with its verdict, then the tally, the level line and what to do next: "Next question" and
 * the report, or `actions` in their place. With `why`, and when the feedback carries a diagnosis, each missed part asks
 * what the student did and shows what came of it.
 */
export function Feedback(props: FeedbackProps) {
  // Typed lines and replies belong to one question: another one starts with none.
  return <MarkedBlock key={props.block.questionId} {...props} />;
}
type FeedbackProps = {
  block: StudentBlock; feedback: FeedbackData; onSelfMark: (label: string, right: boolean) => Promise<void>;
  /** `leaving` is the question's id when its named mistakes are to be used, as the page has then said. */
  onNext?: (leaving?: number) => void;
  /** Answers whether the report was stored. */
  onReport?: () => Promise<boolean>; actions?: ReactNode; why?: Why;
};

/** The missed parts with a named mistake that going on would have looked at, with no line typed. */
function explainable(feedback: FeedbackData, why: ReturnType<typeof useDiagnosis>): string[] {
  if (feedback.blockReason === undefined || !why.untouched) return [];
  const named = feedback.parts.filter((p) => !p.right && (p.mistake ?? "").trim() !== "").map((p) => p.label);
  return why.open.map((p) => p.label).filter((label) => named.includes(label));
}

function MarkedBlock({ block, feedback, onSelfMark, onNext, onReport, actions, why }: FeedbackProps) {
  const diagnosis = useDiagnosis(why, block.questionId, feedback.diagnosis);
  const [reporting, setReporting] = useState(false);
  const noteId = useId();
  // A question reported, or being reported, is not looked at: its marking may be wrong.
  const used = actions || reporting ? [] : explainable(feedback, diagnosis);
  const report = async () => {
    if (!window.confirm("Report this question as wrong? It is taken out of your level and not shown again.")) return;
    setReporting(true);
    if (!(await onReport?.())) setReporting(false);
  };
  return (
    <>
      <ol className="parts" role="list">
        {block.parts.map((part) => {
          const result = feedback.parts.find((r) => r.label === part.label);
          return result ? (
            <PartResult key={part.label} part={part} result={result} onSelfMark={onSelfMark} why={<WhyPart label={part.label} why={diagnosis} named={result.mistake} />} />
          ) : null;
        })}
      </ol>
      <WhySubmit why={diagnosis} />
      <div className="tally">
        <p>{tally(feedback)}</p>
        <LevelLine level={feedback.level} />
        {feedback.blockReason && <p>Why this question: <MathText text={feedback.blockReason} /></p>}
        {feedback.hint && <p className="quiet small">{hintLine(feedback.hint)}</p>}
        {feedback.chat && <p className="quiet small">{CHAT_LINE}</p>}
        {feedback.retestQueued && <p className="quiet small">{RETEST_QUEUED}</p>}
      </div>
      <div className="actions">
        {actions ?? (
          <>
            <button
              type="button" className="btn" aria-describedby={used.length > 0 ? noteId : undefined}
              onClick={() => (used.length > 0 ? onNext?.(block.questionId) : onNext?.())}
            >
              Next question
            </button>
            <button type="button" className="quietlink" onClick={() => void report()}>This question is wrong</button>
          </>
        )}
      </div>
      {used.length > 0 && (
        <p className="quiet small actions-note" id={noteId}>
          You left every line empty. Next question still works out why you missed {used.length === 1 ? "part" : "parts"} {letters(used)},
          from the mistake named for your {used.length === 1 ? "answer" : "answers"}. This may cost money.
        </p>
      )}
    </>
  );
}
