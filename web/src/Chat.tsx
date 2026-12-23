import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, type Api, type ChatTurn, type Spend } from "./api";
import { hasMath, MathText } from "./MathText";
import { money, SpendLimit } from "./SpendLimit";

/** Said beside the chat box while the question is still being answered. */
export const CHAT_NOTE = "Asking before you answer counts as help: the question will come back later. The chat explains wording and rules; it gives no answers until yours are checked.";
/** The same in a course with an angle map, where help keeps an answer from counting and brings no question back by itself. */
export const MAPPED_CHAT_NOTE = "Asking before you answer counts as help: right answers to this question will not count toward mastery. The chat explains wording and rules; it gives no answers until yours are checked.";
/** Said beside the chat box once the answers are checked. */
export const CHAT_OPEN_NOTE = "Your answers are checked, so the chat can discuss the solution and your marking. Asking now does not count as help.";
/** The longest message the server takes. */
const MAX_MESSAGE = 1000;

/**
 * The side chat of one question: what was asked and answered so far, and a box to ask more. Before the answers are checked
 * it says that asking counts as help. The typed text is kept in `drafts` by question id until it is sent, and stays in the
 * box (and goes back into `drafts`) when a message fails. A reply is said through `say` and never takes the focus.
 */
export function Chat({ api, courseId, mapped, questionId, committed, turns, onTurns, say, drafts, ceiling = null, onSpend }: {
  api: Api; courseId: number;
  /** Whether the course has an angle map. */
  mapped: boolean;
  questionId: number;
  /** Whether the question's answers have been checked. */
  committed: boolean;
  turns: ChatTurn[]; onTurns: (turns: ChatTurn[]) => void;
  /** Writes into the page's polite live region. */
  say: (words: string) => void;
  drafts?: Map<number, string>;
  /** The monthly spend limit, for the field shown when the limit stops a message; `onSpend` is told when it is raised. */
  ceiling?: number | null; onSpend?: (spend: Spend) => void;
}) {
  const [text, setText] = useState(() => drafts?.get(questionId) ?? "");
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  /** On a phone the chat is folded under the question until it is opened or has something in it. */
  const [open, setOpen] = useState(turns.length > 0 || text !== "");
  /** Set the moment a message is sent, before the page re-renders, so Enter twice sends once. */
  const busy = useRef(false);
  const alive = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const type = (typed: string) => {
    setText(typed);
    if (typed === "") drafts?.delete(questionId);
    else drafts?.set(questionId, typed);
  };

  const fail = (words: string, limit = false) => {
    setProblem(words);
    setOverLimit(limit);
  };

  const send = async () => {
    const message = text.trim();
    if (message === "" || busy.current) return;
    busy.current = true;
    setWaiting(true);
    setProblem(null);
    setOverLimit(false);
    say("The chat is thinking…");
    // Sent text is no draft: if the chat goes away while the reply is on its way, it must not come back as unsent.
    drafts?.delete(questionId);
    const sent = text;
    let replied = false;
    try {
      const result = await api.chat(courseId, questionId, message);
      replied = result.state === "replied";
      if (!alive.current) return;
      switch (result.state) {
        case "replied":
          onTurns(result.exchanges);
          type("");
          say(mapped && hasMath(result.reply) ? "The chat replied. The reply has a formula and is in the chat." : `The chat replied: ${result.reply}`);
          break;
        case "over ceiling":
          fail("This month’s spending limit is reached, so the chat cannot answer. Your message is kept; raise the monthly limit below, then send it again.", true);
          break;
        case "not allowed":
          fail("The chat cannot take a message for this question just now: another one is being answered, or the question is closed. Your message is kept.");
          break;
        case "no reply":
          fail("The chat’s reply could not be read. Your message is kept; send it again.");
          break;
      }
    } catch (error) {
      if (alive.current) {
        fail(error instanceof ApiError
          ? "Something went wrong on the server. Your message is kept; send it again."
          : "The drill server did not answer. Your message is kept; send it again in a moment.");
      }
    } finally {
      // Not answered: the message is the draft again, whether or not the chat is still on the page.
      if (!replied) drafts?.set(questionId, sent);
      busy.current = false;
      if (alive.current) setWaiting(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  /** Enter sends; Shift+Enter makes a new line; Enter that confirms a composed character does neither. */
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };

  const limitSaved = (spend: Spend) => {
    onSpend?.(spend);
    setOverLimit(false);
    setProblem(`The monthly limit is now ${money(spend.ceiling)}. Send your message again.`);
    box.current?.focus();
  };

  const empty = text.trim() === "";
  return (
    <section className="chat" aria-labelledby={`${id}-title`}>
      <div className="chathead">
        <h2 id={`${id}-title`}>Chat about this question</h2>
        <button type="button" className="quietlink chattoggle" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}<span className="sr"> the chat</span>
        </button>
      </div>
      <div id={`${id}-body`} className={open ? "chatbody open" : "chatbody"}>
        <p className="chatnote" id={`${id}-note`}>{committed ? CHAT_OPEN_NOTE : mapped ? MAPPED_CHAT_NOTE : CHAT_NOTE}</p>
        {turns.length > 0 && (
          <ol className="chatlog" role="list" aria-label="Messages so far">
            {turns.map((turn, i) => (
              <li key={i} className={`turn ${turn.role}`}>
                <span className="who">{turn.role === "student" ? "You" : "Chat"}</span>
                {/* Both are placed as text: the reply is model text, and MathText sets only its TeX. */}
                {turn.role === "student" ? <p className="said">{turn.text}</p> : <div className="said"><MathText text={turn.text} /></div>}
              </li>
            ))}
          </ol>
        )}
        {waiting && <p className="chatwait">Thinking…</p>}
        <form onSubmit={submit}>
          <label className="alabel" htmlFor={`${id}-box`}>Your message</label>
          <textarea
            ref={box} id={`${id}-box`} name="chat-message" className="chatbox" rows={2} maxLength={MAX_MESSAGE} value={text} readOnly={waiting}
            aria-describedby={`${id}-note ${id}-keys`} onChange={(e) => type(e.currentTarget.value)} onKeyDown={onKey}
          />
          <div className="chatrow">
            <button type="submit" className="btn secondary small-btn" aria-disabled={waiting || empty}>Send</button>
            <span className="quiet" id={`${id}-keys`}>Enter sends. Shift+Enter makes a new line.</span>
          </div>
        </form>
        {problem && <p className="problem" role="alert">{problem}</p>}
        {overLimit && <SpendLimit api={api} ceiling={ceiling} onSaved={limitSaved} />}
      </div>
    </section>
  );
}
