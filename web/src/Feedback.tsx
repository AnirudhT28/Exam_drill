import { useState } from "react";
import type { Feedback as FeedbackData, FeedbackPart, StudentBlock, StudentPart } from "./api";
import { asMath, MathText } from "./MathText";

/** What the student entered for one part, and for every part by label. */
export type EnteredPart = { choice?: number; text?: string };
export type Entered = Record<string, EnteredPart>;

/** "(a)" for a part labelled "a" or "(a)". */
export const letter = (label: string) => `(${label.replace(/^\((.*)\)$/, "$1")})`;

/** "(a)", "(a) and (b)", "(a), (b) and (c)". */
export function letters(labels: string[]): string {
  const shown = labels.map(letter);
  return shown.length <= 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const counted = (n: number) => NUMBER_WORDS[n] ?? String(n);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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

function Working({ label, steps, open: startOpen }: { label: string; steps: string[]; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  if (steps.length === 0) return null;
  if (!open) {
    return (
      <button type="button" className="quietlink working-toggle" aria-label={`Show the working for ${letter(label)}`} onClick={() => setOpen(true)}>
        Show the working
      </button>
    );
  }
  return (
    <section className="working" aria-label={`Working for ${letter(label)}`}>
      <h3>Working</h3>
      <ol>{steps.map((step, i) => <li key={i}><div><MathText text={step} /></div></li>)}</ol>
    </section>
  );
}

/** The student's answer beside the correct one, for a value or formula part. */
function Pair({ part, result }: { part: StudentPart; result: FeedbackPart }) {
  const yours = result.yourAnswer.trim();
  return (
    <dl className="pair">
      <div className="yours">
        <dt>{result.right ? "Your answer" : "Your answer, marked wrong"}</dt>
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
function Choices({ part, result, chosen }: { part: StudentPart; result: FeedbackPart; chosen: number | undefined }) {
  const correct = part.choices.indexOf(result.correctAnswer);
  return (
    <>
      <ul className="optlist" aria-label="Choices">
        {part.choices.map((choice, i) => (
          <li key={i} className={[i === chosen ? "chosen" : "", i === correct ? "key" : ""].join(" ").trim() || undefined}>
            <MathText text={choice} />
            {i === chosen && <span className="tag yourtag">your choice</span>}
            {i === correct && <span className="tag keytag">correct</span>}
          </li>
        ))}
      </ul>
      {chosen === undefined && <p className="none">No choice made.</p>}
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
            <button type="button" className="btn secondary" disabled={sending} onClick={() => mark(true)}>I had this right</button>
            <button type="button" className="btn secondary" disabled={sending} onClick={() => mark(false)}>I had this wrong</button>
          </div>
          {failed && <p className="problem" role="alert">The mark was not saved. Try again.</p>}
        </div>
      )}
    </>
  );
}

function Verdict({ part, result }: { part: StudentPart; result: FeedbackPart }) {
  if (part.kind === "self_marked" && !result.selfMarked) return <p className="verdict open">Not marked yet.</p>;
  const own = part.kind === "self_marked" ? <span className="own"> (your own mark)</span> : null;
  return result.right
    ? <p className="verdict right">Right.{own}</p>
    : <p className="verdict wrong">Wrong.{own}</p>;
}

function PartResult({ part, result, chosen, onSelfMark }: {
  part: StudentPart; result: FeedbackPart; chosen: number | undefined; onSelfMark: (label: string, right: boolean) => Promise<void>;
}) {
  const marked = part.kind !== "self_marked" || result.selfMarked === true;
  return (
    <li className="part" aria-label={`Part ${letter(part.label)}`}>
      <span className="letter">
        {letter(part.label)}
        {marked && <Mark right={result.right} />}
      </span>
      <div className="body">
        <p className="qtext"><MathText text={part.prompt} /></p>
        <div className={result.right ? "marked right" : "marked"}>
          <Verdict part={part} result={result} />
          {part.kind === "choice" && <Choices part={part} result={result} chosen={chosen} />}
          {(part.kind === "value" || part.kind === "expression") && <Pair part={part} result={result} />}
          {part.kind === "self_marked" && <SelfMarked result={result} onSelfMark={(right) => onSelfMark(part.label, right)} />}
          <Working label={part.label} steps={result.steps} open={!result.right && part.kind !== "self_marked"} />
        </div>
      </div>
    </li>
  );
}

function tally(feedback: FeedbackData): string {
  const wrong = feedback.parts.filter((p) => !p.right).map((p) => p.label);
  const n = feedback.parts.length;
  if (wrong.length === 0) return n === 1 ? "The part is right." : `All ${counted(n)} parts right.`;
  return `${capital(counted(wrong.length))} part${wrong.length === 1 ? "" : "s"} to revisit: ${letters(wrong)}.`;
}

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

/** The marked block: each part with its verdict, then the tally, the level line and what to do next. */
export function Feedback({ block, answers, feedback, onSelfMark, onNext, onReport }: {
  block: StudentBlock; answers: Entered; feedback: FeedbackData; onSelfMark: (label: string, right: boolean) => Promise<void>;
  onNext: () => void; onReport: () => void;
}) {
  const report = () => {
    if (window.confirm("Report this question as wrong? It is taken out of your level and not shown again.")) onReport();
  };
  return (
    <>
      <ol className="parts">
        {block.parts.map((part) => {
          const result = feedback.parts.find((r) => r.label === part.label);
          return result
            ? <PartResult key={part.label} part={part} result={result} chosen={answers[part.label]?.choice} onSelfMark={onSelfMark} />
            : null;
        })}
      </ol>
      <div className="tally">
        <p>{tally(feedback)}</p>
        <LevelLine level={feedback.level} />
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={onNext}>Next question</button>
        <button type="button" className="quietlink" onClick={report}>This question is wrong</button>
      </div>
    </>
  );
}
