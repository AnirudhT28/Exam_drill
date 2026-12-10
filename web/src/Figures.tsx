import { useEffect, useState } from "react";
import type { Api, Course, FigureEntry } from "./api";

/** Wider than this (width over height), a figure is a grid of small pictures: it keeps its size and scrolls in its plate. */
const WIDE = 1.6;

/** A figure on its white plate. A wide figure scrolls inside the plate, never the page. */
export function FigurePlate({ src, alt }: { src: string; alt: string }) {
  const [wide, setWide] = useState(false);
  return (
    <div className="mat">
      <div className={wide ? "plate wide" : "plate"} tabIndex={wide ? 0 : undefined} aria-label={wide ? `${alt}, scrolls sideways` : undefined}>
        <img src={src} alt={alt} onLoad={(e) => setWide(e.currentTarget.naturalWidth > WIDE * e.currentTarget.naturalHeight)} />
      </div>
    </div>
  );
}

const FLAGS: Record<string, string> = {
  two_figures: "Flagged: the crop may hold two figures.",
  unsettled: "Flagged: the crop was not settled.",
  not_a_figure: "Flagged: this may not be a figure. It is never used.",
};

function Row({ api, figure, onChange }: { api: Api; figure: FigureEntry; onChange: (excluded: boolean) => void }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = async (excluded: boolean) => {
    setSaving(true);
    setFailed(false);
    try {
      await api.setExcluded(figure.id, excluded);
      onChange(excluded);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const flag = figure.verdict === null ? "Not checked." : FLAGS[figure.verdict];
  const id = `exclude-${figure.id}`;
  return (
    <li className={figure.excluded ? "figrow excluded" : "figrow"}>
      <FigurePlate src={api.figureUrl(figure.id)} alt={`Figure from paper ${figure.paper}, question ${figure.question}`} />
      <div className="figinfo">
        <p>Paper {figure.paper}, question {figure.question}</p>
        {flag && <p className="flag">{flag}</p>}
        <label className="toggle" htmlFor={id}>
          <input id={id} type="checkbox" checked={figure.excluded} disabled={saving} onChange={(e) => toggle(e.currentTarget.checked)} />
          Exclude
        </label>
        <p className="quiet small">{figure.excluded ? "Not used in new questions." : "Used in new questions."}</p>
        {failed && <p className="problem" role="alert">The change was not saved. Try again.</p>}
      </div>
    </li>
  );
}

/** Every figure of the course, flagged ones first, each with an Exclude toggle. */
export function Figures({ api, course }: { api: Api; course: Course }) {
  const [figures, setFigures] = useState<FigureEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    api.figures(course.id).then((list) => alive && setFigures(list), () => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [api, course.id]);

  const set = (id: number, excluded: boolean) => setFigures((list) => list?.map((f) => (f.id === id ? { ...f, excluded } : f)) ?? null);

  return (
    <article className="paper figures">
      <div className="measure">
        <h1>Figures</h1>
        <p className="intro">
          The figures cut from your past papers. An excluded figure is not used in new questions. Flagged figures come first.
        </p>
        {failed && <p className="problem" role="alert">The figures could not be loaded. Reload the page to try again.</p>}
        {figures === null && !failed && <p className="quiet">Loading the figures.</p>}
        {figures?.length === 0 && <p>This course has no figures.</p>}
        {figures && figures.length > 0 && (
          <ul className="figlist">
            {figures.map((f) => <Row key={f.id} api={api} figure={f} onChange={(excluded) => set(f.id, excluded)} />)}
          </ul>
        )}
      </div>
    </article>
  );
}
