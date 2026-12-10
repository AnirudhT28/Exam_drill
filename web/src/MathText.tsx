import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";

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

/**
 * KaTeX's HTML for one TeX span, or null when KaTeX cannot render it. The first call only asks whether the TeX parses:
 * with throwOnError off, KaTeX would set an unknown command in red inside otherwise good output.
 */
function render(tex: string, display: boolean): string | null {
  try {
    katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore" });
    const html = katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: "ignore" });
    return html.includes("katex-error") ? null : html;
  } catch {
    return null;
  }
}

/** Model or student text with its `$` maths set by KaTeX. Everything else, and any span KaTeX cannot set, is plain text. */
export function MathText({ text }: { text: string }) {
  const pieces = useMemo(
    () => splitMath(text).map((p) => (p.kind === "math" ? { ...p, html: render(p.tex, p.display) } : p)),
    [text],
  );
  return (
    <>
      {pieces.map((p, i) => {
        if (p.kind === "text" || p.html === null) return <span key={i}>{p.kind === "text" ? p.text : p.raw}</span>;
        // The only markup placed in the page: KaTeX's own output for one TeX span, rendered with trust off.
        return <span key={i} className={p.display ? "math-display" : "math"} dangerouslySetInnerHTML={{ __html: p.html }} />;
      })}
    </>
  );
}

/** A student's typed formula as maths: used as typed when it has `$` signs, otherwise read as one TeX span. */
export const asMath = (typed: string): string => (typed.includes("$") || typed.trim() === "" ? typed : `$${typed}$`);
