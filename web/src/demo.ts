/**
 * Demo fixture mode, for looking at the page without a server: `?demo=answering|feedback|waiting|failed|over` (add `#figures` for the figure list),
 * plus `&grid` for a six-picture figure and `&written` for a self-marked part. Made-up content from the design brief only.
 */
import type { Api, Feedback, NextResult, StudentBlock } from "./api";

const bowl = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 250" width="600" height="500"><rect width="300" height="250" fill="#fff"/>
<g fill="none" stroke="#000" stroke-width="1.4"><path d="M60 60 Q150 340 240 60"/><ellipse cx="150" cy="60" rx="90" ry="18"/>
<path d="M150 200 V18" stroke-dasharray="4 4" stroke-width="1"/><path d="M150 200 L75 238" stroke-width="1"/><path d="M150 200 L268 222" stroke-width="1"/></g>
<g font-family="serif" font-style="italic" font-size="16"><text x="157" y="22">z</text><text x="62" y="243">x</text><text x="272" y="228">y</text></g></svg>`;

const grid = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 300" width="1440" height="600"><rect width="720" height="300" fill="#fff"/>
${["A", "B", "C", "D", "E", "F"].map((l, i) => {
  const x = (i % 3) * 240 + 120;
  const y = Math.floor(i / 3) * 150 + 70;
  const rings = [1, 2, 3].map((r) => `<ellipse cx="${x}" cy="${y}" rx="${r * (14 + i * 3)}" ry="${r * (20 - i * 2)}" fill="none" stroke="#000"/>`).join("");
  return `${rings}<text x="${x - 105}" y="${y + 70}" font-family="serif" font-size="16">${l}</text>`;
}).join("")}</svg>`;

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const topics: Array<[string, number, number]> = [
  ["Vectors and planes", 3, 6], ["Limits and continuity", 2, 5], ["Partial derivatives and the chain rule", 2, 8], ["Optimization", 1, 6],
  ["Multiple integrals", 2, 14], ["Change of variables", 2, 7], ["Parametric curves and line integrals", 3, 8],
  ["Conservative fields and Green’s theorem", 2, 10], ["Parametric surfaces", 1, 9], ["Flux, Stokes and Divergence", 2, 15],
  ["Vector field plots", 4, 5], ["Graphs and level sets", 3, 4], ["Contour maps", 2, 3],
];

export function demoApi(state: string): Api {
  const params = new URLSearchParams(location.search);
  const written = params.has("written");
  const block: StudentBlock = {
    questionId: 7, topic: "Flux, Stokes and Divergence", type: "Flux through a capped surface", difficulty: "exam",
    figure: { id: 1 },
    setup: "Let $E$ be the solid bounded below by the paraboloid $z = x^2 + y^2$ and above by the plane $z = 4$, and let $\\mathbf{F} = \\langle x z,\\; y z,\\; 3 \\rangle$. The surface $S$ is the curved part of the boundary of $E$, oriented outward.",
    parts: [
      { label: "a", kind: "value", prompt: "Compute $\\displaystyle\\iiint_E \\operatorname{div}\\mathbf{F}\\,dV$.", choices: [], unit: "" },
      { label: "b", kind: "choice", prompt: "The flux of $\\mathbf{F}$ through the top disc, with upward normal, is:", choices: ["$-12\\pi$", "$0$", "$12\\pi$", "$48\\pi$"], unit: "" },
      { label: "c", kind: "expression", prompt: "Write an iterated integral in cylindrical coordinates for the volume of $E$.", choices: [], unit: "" },
      ...(written ? [{ label: "d", kind: "self_marked" as const, prompt: "Explain why the flux through $S$ is the difference of the two answers above.", choices: [], unit: "" }] : []),
    ],
  };
  const common = { reason: "", mistake: null, decidingStep: "", correctChoice: null, yourChoice: null };
  const feedback: Feedback = {
    questionId: 7, evidence: "neutral", level: { topic: "Flux, Stokes and Divergence", before: 2, after: 2 },
    parts: [
      { ...common, label: "a", right: true, yourAnswer: "128pi/3", correctAnswer: "134.041", steps: ["$\\operatorname{div}\\mathbf{F} = 2z$.", "$\\displaystyle\\int_0^{2\\pi}\\!\\int_0^2\\!\\int_{r^2}^4 2z\\,r\\,dz\\,dr\\,d\\theta = \\frac{128\\pi}{3}$."] },
      {
        ...common, label: "b", right: false, yourAnswer: "$0$", correctAnswer: "$12\\pi$", correctChoice: 2, yourChoice: 1, mistake: "taking $\\mathbf{F}\\cdot\\mathbf{k}$ to be zero on the disc",
        steps: [
          "On the top disc $z = 4$ and the upward normal is $\\mathbf{k}$, so only the third component of $\\mathbf{F}$ counts: $$\\mathbf{F}\\cdot\\mathbf{k} = 3.$$",
          "The disc is where the plane meets the paraboloid: $x^2 + y^2 \\le 4$, a disc $D$ of radius $2$.",
          "The flux is the constant $3$ times the area of $D$: $$\\iint_D 3\\,dA = 3\\cdot \\pi (2)^2 = 12\\pi.$$",
        ],
      },
      { ...common, label: "c", right: true, yourAnswer: "\\int_0^{2\\pi}\\int_0^2\\int_{r^2}^4 r\\,dz\\,dr\\,d\\theta", correctAnswer: "$\\displaystyle\\int_0^{2\\pi}\\!\\int_0^2\\!\\int_{r^2}^4 r\\,dz\\,dr\\,d\\theta$", steps: ["The bowl is $r^2 \\le z \\le 4$ over $0 \\le r \\le 2$."] },
      ...(written ? [{
        ...common, label: "d", right: false, reason: "marked wrong by the student", selfMarked: false,
        yourAnswer: "The divergence theorem gives the flux out of the closed surface, so take away the top disc.",
        correctAnswer: "By the divergence theorem the flux out of $S$ plus the disc is $\\tfrac{128\\pi}{3}$, so the flux through $S$ is $\\tfrac{128\\pi}{3} - 12\\pi = \\tfrac{92\\pi}{3}$.",
        steps: [],
      }] : []),
    ],
  };
  const results: Record<string, NextResult> = {
    waiting: { state: "preparing", topic: "Change of variables", sinceSeconds: 14 },
    failed: { state: "failed", reason: "The question could not be prepared." },
    over: { state: "over ceiling" },
  };
  if (state === "feedback") answerSoon();
  let ceiling = 20;
  return {
    courses: async () => [{ id: 1, name: "Multivariable calculus", topics: topics.length, questions: 120 }],
    map: async () => ({
      topics: topics.map(([name, level, share], i) => ({ topicId: i + 1, name, level, share: share / 100 })), spentThisMonth: 19.42, ceiling,
    }),
    next: async () => results[state] ?? { state: "block", block: { ...block, figure: params.has("nofigure") ? null : block.figure } },
    skipTopic: async () => ({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }),
    commit: async () => ({ state: "marked", feedback }),
    selfMark: async (_c, _q, label, right) => ({
      state: "marked", feedback: { ...feedback, parts: feedback.parts.map((p) => (p.label === label ? { ...p, right, selfMarked: true } : p)) },
    }),
    report: async () => ({ ok: true }),
    figures: async () => [
      { id: 2, paper: "sample-b", question: "4", verdict: "two_figures", excluded: false },
      { id: 1, paper: "sample-a", question: "2", verdict: "ok", excluded: true },
    ],
    setExcluded: async () => {},
    setCeiling: async (dollars) => {
      ceiling = dollars;
      return { ceiling, spentThisMonth: 19.42 };
    },
    figureUrl: (id) => svgUrl(params.has("grid") || id === 2 ? grid : bowl),
  };
}

/** For `?demo=feedback`: types the sample answers into the page and checks them, as a student would. */
function answerSoon(): void {
  const type = (id: string, value: string) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el) return;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  let tries = 0;
  const step = () => {
    if (!document.getElementById("answer-a")) return void (++tries < 100 && setTimeout(step, 50));
    type("answer-a", "128pi/3");
    document.getElementById("answer-b-1")?.click();
    type("answer-c", "\\int_0^{2\\pi}\\int_0^2\\int_{r^2}^4 r\\,dz\\,dr\\,d\\theta");
    type("answer-d", "The divergence theorem gives the flux out of the closed surface, so take away the top disc.");
    setTimeout(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Check answers")?.click(), 50);
  };
  step();
}
