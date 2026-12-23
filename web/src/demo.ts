/**
 * Demo fixture mode, for looking at the page without a server: `?demo=answering|feedback|waiting|failed|over|due|mastered` (add `#figures` for the figure list,
 * `#questions` for the question list), plus `&grid` for a six-picture figure, `&written` for a self-marked part, `&hints=2` for hints already shown, `&chat` for a chat with two messages in it, `&followup` for a follow-up with its reason after the check `&focus` for
 * three focused topics and `&mapped` for a course with an angle map (add `#set` or `#mistakes`). Made-up content from the design brief only.
 */
import type { Api, ChatTurn, Feedback, ListedQuestion, ListedType, NextResult, Progress, QuestionList, StudentBlock } from "./api";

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
  /** Every hint of each part; the page is given them one at a time, as the server would. `&hints=2` starts with two shown. */
  const rungs: Record<string, string[]> = {
    a: [
      "Look at $\\mathbf{F}$ and at the two surfaces that bound $E$.",
      "A triple integral of a function of $z$ over a solid with a circular cross-section.",
      "Cylindrical coordinates, with $dV = r\\,dz\\,dr\\,d\\theta$.",
      "Start by computing $\\operatorname{div}\\mathbf{F}$ from the three components of $\\mathbf{F}$.",
    ],
    b: [
      "Look at the height of the top disc and the direction of its normal.",
      "A surface integral over a flat piece of surface.",
      "Flux through a surface: $\\iint \\mathbf{F}\\cdot\\mathbf{n}\\,dS$.",
      "Write the unit normal of the disc and take its dot product with $\\mathbf{F}$.",
    ],
    c: [
      "Look at where the paraboloid meets the plane.",
      "Setting up the limits of a triple integral.",
      "Cylindrical coordinates: $x^2 + y^2 = r^2$.",
      "Find the radius of the circle where $z = r^2$ meets $z = 4$.",
    ],
  };
  const shownCount: Record<string, number> = { a: Math.min(4, Number(params.get("hints") ?? 0) || 0) };
  const hintsOf = (label: string) => {
    const all = rungs[label] ?? [];
    const shown = all.slice(0, shownCount[label] ?? 0);
    return { shown, left: all.length - shown.length };
  };
  const block: StudentBlock = {
    questionId: 7, topic: "Flux, Stokes and Divergence", type: "Flux through a capped surface", difficulty: "exam",
    figure: { id: 1 },
    setup: "Let $E$ be the solid bounded below by the paraboloid $z = x^2 + y^2$ and above by the plane $z = 4$, and let $\\mathbf{F} = \\langle x z,\\; y z,\\; 3 \\rangle$. The surface $S$ is the curved part of the boundary of $E$, oriented outward.",
    parts: [
      { label: "a", kind: "value", prompt: "Compute $\\displaystyle\\iiint_E \\operatorname{div}\\mathbf{F}\\,dV$.", choices: [], unit: "", hints: hintsOf("a") },
      { label: "b", kind: "choice", prompt: "The flux of $\\mathbf{F}$ through the top disc, with upward normal, is:", choices: ["$-12\\pi$", "$0$", "$12\\pi$", "$48\\pi$"], unit: "", hints: hintsOf("b") },
      { label: "c", kind: "expression", prompt: "Write an iterated integral in cylindrical coordinates for the volume of $E$.", choices: [], unit: "", hints: hintsOf("c") },
      ...(written ? [{ label: "d", kind: "self_marked" as const, prompt: "Explain why the flux through $S$ is the difference of the two answers above.", choices: [], unit: "", hints: hintsOf("d") }] : []),
    ],
    retest: params.has("retest"), ...(params.has("followup") ? { followUp: true } : {}), chat: [],
  };
  /** The chat of the sample question; a canned reply is added to it for every message. */
  let chat: ChatTurn[] = params.has("chat") ? [
    { role: "student", text: "What does oriented outward mean here?", beforeCommit: true },
    { role: "tutor", text: "It says which way the normal $\\mathbf{n}$ of $S$ points: away from the solid $E$. The sign of a flux $\\iint_S \\mathbf{F}\\cdot\\mathbf{n}\\,dS$ depends on that choice.", beforeCommit: true },
  ] : [];
  let committed = false;
  const common = { reason: "", mistake: null, decidingStep: "", correctChoice: null, yourChoice: null };
  const feedback: Feedback = {
    questionId: 7, evidence: "neutral", level: { topic: "Flux, Stokes and Divergence", before: 2, after: 2 }, retestQueued: true,
    ...(params.has("followup") ? { retestQueued: false, blockReason: "You missed \"Flux through a flat piece\" because it was set up wrong, so this question is about the set-up. Last time: \"took $\\mathbf{F}\\cdot\\mathbf{k}$ to be zero on the disc\"." } : {}),
    ...(params.has("hints") ? { hint: { rung: Math.max(1, shownCount.a ?? 0), label: "a" } } : {}),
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
    due: { state: "waiting", until: new Date(Date.UTC(2026, 11, 13, 15, 10)).toISOString() },
    mastered: { state: "mastered" },
  };
  if (state === "feedback") answerSoon();
  let ceiling = 20;
  let focus = params.has("focus") ? [5, 9, 10] : [];
  const day = (d: number, h = 9) => new Date(Date.UTC(2026, 11, d, h)).toISOString();
  const q = (questionId: number, status: ListedQuestion["status"], preview: string, d: number, over: Partial<ListedQuestion> = {}): ListedQuestion => ({
    questionId, status, difficulty: "exam", preview, createdAt: day(d), committedAt: status === "done" ? day(d, 10) : null, evidence: null, ...over,
  });
  const type = (typeId: number, name: string, questions: ListedQuestion[] = [], why: ListedType["why"] = null): ListedType => ({
    typeId, name, canGenerate: why === null, why, retest: questions.some((q) => q.evidence === "miss"), questions,
  });
  /** Sample questions for two topics; the other topics have types with no questions yet. */
  const listed: Record<string, ListedType[]> = {
    "Flux, Stokes and Divergence": [
      type(101, "Flux through a capped surface", [
        q(7, "current", "Let $E$ be the solid bounded below by the paraboloid $z = x^2 + y^2$ and above by the plane $z = 4$, and let…", 11),
        q(6, "done", "A cone $z = \\sqrt{x^2 + y^2}$ is cut off by the plane $z = 3$. Find the flux of $\\mathbf{F} = \\langle x, y, z \\rangle$ out of the closed solid.", 10, { evidence: "miss" }),
        q(5, "done", "Use the divergence theorem to find the outward flux of $\\mathbf{F} = \\langle x^3, y^3, z^3 \\rangle$ through the unit sphere.", 9, { evidence: "correct", difficulty: "easy" }),
      ]),
      type(102, "Stokes on a hemisphere", [q(4, "reported", "Let $S$ be the upper half of the sphere $x^2 + y^2 + z^2 = 9$ with upward normal.", 8)]),
      type(103, "Divergence from a field plot", [], "no usable figure"),
    ],
    "Multiple integrals": [
      type(111, "Volume between surfaces", [
        q(9, "new", "Find the volume of the solid under $z = 4 - x^2 - y^2$ and above the square $[0,1] \\times [0,1]$.", 11, { difficulty: "stretch" }),
        q(8, "skipped", "Reverse the order of integration in $\\displaystyle\\int_0^2 \\int_{x^2}^{4} f(x, y)\\,dy\\,dx$.", 10),
      ]),
      type(112, "Polar regions"),
    ],
  };
  const questions = (): QuestionList => ({
    preparing: state === "waiting" ? { typeId: 161, topicId: 6 } : null,
    topics: topics
      .map(([name, level, share], i) => ({
        topicId: i + 1, name, level, share: share / 100, focused: focus.includes(i + 1),
        types: listed[name] ?? [type(100 + 10 * (i + 1) + 1, `${name.split(" ")[0]} problems`), type(100 + 10 * (i + 1) + 2, "Reading a figure", [], i % 4 === 0 ? "excluded" : null)],
      }))
      .sort((a, b) => b.share - a.share || a.topicId - b.topicId),
  });
  /** Where a student of the sample course might stand: on four angles, or on four question types without `&mapped`. */
  const progress = (): Progress => {
    const mapped = params.has("mapped");
    const answering = !committed && results[state] === undefined;
    const rows: Array<[string, Progress["angles"][number]["state"], number, number]> = [
      ["Setting up a volume", "mastered", 4, 0], ["Choosing the direction of the normal", "learning", 5, 1],
      ["Closing an open surface", "shaky", 6, 1], ["Flux through a flat piece", "unseen", 0, 0],
    ];
    return {
      mapped, answering, focus, mastered: 1, total: rows.length,
      next: !mapped || answering ? null
        : state === "due" ? { state: "waiting", until: new Date(Date.UTC(2026, 11, 13, 15, 10)).toISOString() }
        : state === "over" ? { state: "over ceiling" }
        : { state: "question", followUp: true },
      lastReason: !mapped || answering ? null : "This is your first question on \"Choosing the direction of the normal\".",
      angles: rows.map(([name, at, attempts, recurring], i) => ({
        angleId: i + 1, name, topicId: i === 0 ? 5 : 10, topic: i === 0 ? "Multiple integrals" : "Flux, Stokes and Divergence", typeId: i === 0 ? 111 : 101,
        type: i === 0 ? "Volume between surfaces" : "Flux through a capped surface", share: 0.15, state: at, attempts, recurring: answering ? null : recurring,
      })),
      mistakes: answering ? null : !mapped ? [] : [
        { angleId: 3, angle: rows[2]![0], cause: "setup", description: "Leaves out the flux through the disc that closes $S$.", count: 3 },
        { angleId: 2, angle: rows[1]![0], cause: "slip", description: "Takes $\\mathbf{n}$ to point inward.", count: 2 },
      ],
      mistakesPartial: false,
      lowerBound: { blocks: 5, needTwo: 2, needOne: 1, needNone: 1 },
    };
  };
  return {
    courses: async () => [{ id: 1, name: "Multivariable calculus", topics: topics.length, questions: 120, mapped: params.has("mapped") }],
    map: async () => ({
      topics: topics.map(([name, level, share], i) => ({ topicId: i + 1, name, level, share: share / 100 })), spentThisMonth: 19.42, ceiling, focus,
    }),
    next: async () => results[state] ?? {
      state: "block",
      block: { ...block, chat, figure: params.has("nofigure") ? null : block.figure, parts: block.parts.map((p) => ({ ...p, hints: hintsOf(p.label) })) },
    },
    chat: async (_c, _q, message) => {
      const reply = committed
        ? "On the top disc the normal is $\\mathbf{k}$, so only the third component of $\\mathbf{F}$ counts, and that is $3$, not $0$."
        : "I can’t say that before you check your answers. I can explain what a term or a rule means.";
      chat = [...chat, { role: "student", text: message, beforeCommit: !committed }, { role: "tutor", text: reply, beforeCommit: !committed }];
      return { state: "replied", reply, exchanges: chat };
    },
    hint: async (_c, _q, label) => {
      shownCount[label] = Math.min(rungs[label]?.length ?? 0, (shownCount[label] ?? 0) + 1);
      return { state: "shown", label, ...hintsOf(label) };
    },
    skipTopic: async () => ({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }),
    commit: async () => {
      committed = true;
      return { state: "marked", feedback: { ...feedback, ...(chat.some((t) => t.beforeCommit) ? { chat: true as const } : {}) } };
    },
    selfMark: async (_c, _q, label, right) => ({
      state: "marked", feedback: { ...feedback, parts: feedback.parts.map((p) => (p.label === label ? { ...p, right, selfMarked: true } : p)) },
    }),
    // The sample course has no angle map, so nothing asks why a part was missed.
    diagnose: async () => ({ state: "not allowed" }),
    declineDiagnosis: async () => ({ state: "not allowed" }),
    report: async () => ({ ok: true }),
    skip: async () => ({ state: "preparing", topic: "Multiple integrals", sinceSeconds: 0 }),
    setFocus: async (_c, topicIds) => {
      focus = topicIds;
      return {
        topics: topics.map(([name, level, share], i) => ({ topicId: i + 1, name, level, share: share / 100 })), spentThisMonth: 19.42, ceiling, focus,
      };
    },
    questions: async () => questions(),
    open: async (_c, questionId) => (questionId === 6 || questionId === 5 ? { state: "done", block: { ...block, chat }, feedback } : { state: "block", block: { ...block, chat } }),
    request: async () => ({ state: "block", block }),
    progress: async () => progress(),
    set: async () => ({
      set: state === "waiting"
        ? { id: 2, stage: "writing", asked: 20, planned: 20, ready: 0, dropped: 0, startedAt: day(11, 20), finishedAt: null }
        : { id: 1, stage: "done", asked: 20, planned: 20, ready: 17, dropped: 3, startedAt: day(10, 20), finishedAt: day(10, 21) },
      max: 40, fits: 7, likelyEach: 0.06,
    }),
    startSet: async (_c, count) => ({
      state: "started",
      info: { set: { id: 2, stage: "writing", asked: count, planned: count, ready: 0, dropped: 0, startedAt: new Date().toISOString(), finishedAt: null }, max: 40, fits: 7, likelyEach: 0.06 },
    }),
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
