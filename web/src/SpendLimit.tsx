import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError, type Api, type Spend } from "./api";

/** Dollars to the cent: "$19.42". */
export const money = (n: number) => `$${n.toFixed(2)}`;

const OUT_OF_RANGE = "Enter an amount from $1 to $500, to the cent.";

/** The monthly spend limit, as a field the student can raise; `onSaved` gets the new limit and the month's spend. */
export function SpendLimit({ api, ceiling, onSaved }: { api: Api; ceiling: number | null; onSaved: (spend: Spend) => void }) {
  const [text, setText] = useState(ceiling === null ? "" : String(ceiling));
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /** The field can be on the page twice: under the answers and in the chat. */
  const id = useId();

  // The limit can arrive after the field is shown; it fills the field only while nothing has been typed.
  useEffect(() => {
    if (ceiling !== null) setText((typed) => (typed === "" ? String(ceiling) : typed));
  }, [ceiling]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      onSaved(await api.setCeiling(Number(text)));
    } catch (error) {
      setProblem(error instanceof ApiError && error.status === 400 ? OUT_OF_RANGE : "The limit was not saved. Try again.");
      field.current?.focus();
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="limit" onSubmit={(e) => void save(e)} noValidate>
      <label className="alabel" htmlFor={id}>Monthly limit ($)</label>
      <div className="limitrow">
        <input
          ref={field} id={id} name="spend-limit" className="write limitfield" type="number" inputMode="decimal" min={1} max={500} step={0.01}
          autoComplete="off" value={text} onChange={(e) => setText(e.currentTarget.value)}
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : undefined}
        />
        <button type="submit" className="btn" aria-disabled={sending}>Save limit</button>
      </div>
      {problem && <p className="problem" id={`${id}-problem`} role="alert">{problem}</p>}
    </form>
  );
}
