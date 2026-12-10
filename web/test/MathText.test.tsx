import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MathText } from "../src/MathText";

const html = (text: string) => render(<p><MathText text={text} /></p>).container;

describe("MathText", () => {
  it("renders a $ span with KaTeX and the rest as text", () => {
    const el = html("Let $x^2$ be big.");
    expect(el.querySelectorAll(".katex")).toHaveLength(1);
    expect(el.querySelector(".katex annotation")?.textContent).toBe("x^2");
    expect(el.textContent).toMatch(/^Let .* be big\.$/);
  });

  it("plain text is text", () => {
    const el = html("No maths here.");
    expect(el.querySelector(".katex")).toBeNull();
    expect(el.textContent).toBe("No maths here.");
  });

  it("a span KaTeX cannot render is shown as its raw text", () => {
    const el = html("Bad $\\badcommand{$ here.");
    expect(el.querySelector(".katex")).toBeNull();
    expect(el.textContent).toBe("Bad $\\badcommand{$ here.");
  });

  it("an unknown command is shown as raw text, not as a KaTeX error", () => {
    const el = html("Odd $\\notacommand x$.");
    expect(el.querySelector(".katex, .katex-error")).toBeNull();
    expect(el.textContent).toBe("Odd $\\notacommand x$.");
  });

  it("an escaped dollar is a dollar sign", () => {
    const el = html("It costs \\$5 and $y$.");
    expect(el.querySelectorAll(".katex")).toHaveLength(1);
    expect(el.textContent).toMatch(/^It costs \$5 and /);
  });

  it("an unclosed $ is text", () => {
    const el = html("Price $5 only");
    expect(el.querySelector(".katex")).toBeNull();
    expect(el.textContent).toBe("Price $5 only");
  });

  it("markup in the text appears as text", () => {
    const el = html('Look <img src=x onerror="alert(1)"> and $\\text{<b>no</b>}$');
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("b")).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("$$ spans are display maths", () => {
    const el = html("So $$\\int_0^1 x\\,dx$$ holds.");
    expect(el.querySelector(".katex-display")).not.toBeNull();
  });

  it("\\href and other trusted commands are not rendered as links", () => {
    const el = html("$\\href{javascript:alert(1)}{x}$");
    expect(el.querySelector("a")).toBeNull();
  });
});
