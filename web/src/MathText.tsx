import katex, { type KatexOptions } from "katex";
import "katex/dist/katex.min.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Piece = { kind: "text"; text: string } | { kind: "math"; tex: string; display: boolean; raw: string };

/** Where the maths opened at `from` closes: the index of the closing `$` (or `$$`), or -1. A backslash escapes the next character. */
function closing(text: string, from: number, display: boolean): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "$" && (!display || text[i + 1] === "$")) return i;
  }
  return -1;
}

/** Splits text on unescaped `$` (inline) and `$$` (display); `\$` outside maths is a dollar sign; an unclosed `$` is text. */
export function splitMath(text: string): Piece[] {
  const pieces: Piece[] = [];
  let plain = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\" && text[i + 1] === "$") {
      plain += "$";
      i += 2;
      continue;
    }
    if (text[i] !== "$") {
      plain += text[i];
      i++;
      continue;
    }
    const display = text[i + 1] === "$";
    const open = display ? 2 : 1;
    const end = closing(text, i + open, display);
    if (end < 0) {
      plain += text.slice(i, i + open);
      i += open;
      continue;
    }
    if (plain !== "") pieces.push({ kind: "text", text: plain });
    plain = "";
    pieces.push({ kind: "math", tex: text.slice(i + open, end), display, raw: text.slice(i, end + open) });
    i = end + open;
  }
  if (plain !== "") pieces.push({ kind: "text", text: plain });
  return pieces;
}

/** Whether text has maths in it, which read out as typed would be its TeX. */
export const hasMath = (text: string): boolean => splitMath(text).some((p) => p.kind === "math");

/** Limits on every render, so model text cannot draw a huge rule or expand macros without end. */
const LIMITS: KatexOptions = { strict: "ignore", maxSize: 20, maxExpand: 1000 };

class Blocked extends Error {}

/**
 * KaTeX's HTML for one TeX span, or null when KaTeX cannot render it. The first call only asks whether the TeX parses and
 * uses no command that needs trust: with throwOnError and trust off, KaTeX would instead set such a command in red inside
 * otherwise good output. The HTML placed in the page is from the second call.
 */
function render(tex: string, display: boolean): string | null {
  try {
    katex.renderToString(tex, {
      ...LIMITS, displayMode: display, throwOnError: true,
      trust: () => {
        throw new Blocked();
      },
    });
    return katex.renderToString(tex, { ...LIMITS, displayMode: display, throwOnError: false, trust: false });
  } catch {
    return null;
  }
}

/**
 * A box that scrolls sideways when its content is wider than it; only then is it a named, keyboard-focusable region.
 * `inline` keeps it in the line of text.
 */
export function Scroller({ label, className, inline, children, html }: {
  label: string; className?: string; inline?: boolean; children?: ReactNode; html?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [html, children]);
  const props = {
    ref: (el: HTMLElement | null) => {
      ref.current = el;
    },
    className: ["scroller", inline ? "inline" : "", className ?? ""].join(" ").trim(),
    translate: html === undefined ? undefined : ("no" as const),
    ...(wide ? { tabIndex: 0, role: "region", "aria-label": `${label}, scrolls sideways` } : {}),
    // The only markup placed in the page: KaTeX's own output for one TeX span, rendered with trust off.
    ...(html === undefined ? { children } : { dangerouslySetInnerHTML: { __html: html } }),
  };
  return inline ? <span {...props} /> : <div {...props} />;
}

/** A Scroller for one KaTeX span; always a span, since maths sits inside paragraphs. */
function MathSpan({ html, display }: { html: string; display: boolean }) {
  return <Scroller label="Formula" inline className={display ? "math-display" : "math"} html={html} />;
}

/**
 * Model or student text with its `$` maths set by KaTeX. Everything else, and any span KaTeX cannot set, is plain text.
 * `flat` sets the maths straight into the line, with no sideways scroll box, for text inside a button.
 */
export function MathText({ text, flat }: { text: string; flat?: boolean }) {
  const pieces = useMemo(
    () => splitMath(text).map((p) => (p.kind === "math" ? { ...p, html: render(p.tex, p.display) } : p)),
    [text],
  );
  return (
    <>
      {pieces.map((p, i) => {
        if (p.kind === "text" || p.html === null) return <span key={i}>{p.kind === "text" ? p.text : p.raw}</span>;
        // The only markup placed in the page: KaTeX's own output for one TeX span, rendered with trust off.
        if (flat) return <span key={i} className="math flat" translate="no" dangerouslySetInnerHTML={{ __html: p.html }} />;
        return <MathSpan key={i} html={p.html} display={p.display} />;
      })}
    </>
  );
}

/** A student's typed formula as maths: used as typed when it has `$` signs, otherwise read as one TeX span. */
export const asMath = (typed: string): string => (typed.includes("$") || typed.trim() === "" ? typed : `$${typed}$`);
