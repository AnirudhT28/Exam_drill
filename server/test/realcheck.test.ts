import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { gradeBlock } from "../src/drill/grade.js";
import { costOf, makeAsk, type AskRequest, type Reply } from "../src/llm/ask.js";
import { budgetedAsk, BudgetStop, inputBound, OUTPUT_CAPS } from "../src/sim/budget.js";
import { compareMaps, fixtureBlock, JUDGE_TASKS, MAP_INPUT_BYTES, runRealcheck, type Report } from "../src/sim/realcheck.js";
import { realcheckCommand } from "../src/sim/realcheckCommand.js";
import { markdownOf } from "../src/sim/realcheckReport.js";
import { ANGLES, PART_ANGLES } from "./angleFixture.js";
import { DIAGNOSIS_CASES, partOf } from "./diagnosisCases.js";
import { tmpDir } from "./fixtures.js";
import { answer, fakeTransport, reply } from "./realcheckModel.js";

const now = () => new Date(Date.UTC(2026, 11, 23, 12));
const run = (transport: ReturnType<typeof fakeTransport>, budget = 5, saves: Report[] = []) =>
  runRealcheck({ budget, transport, now, save: (r) => saves.push(structuredClone(r)) });
const never = async (): Promise<Reply> => { throw new Error("nothing may be sent"); };

describe("the hand-written cases", () => {
  it("are twenty different wrong answers covering every cause", async () => {
    expect(DIAGNOSIS_CASES).toHaveLength(20);
    expect(new Set(DIAGNOSIS_CASES.map((c) => c.id)).size).toBe(20);
    expect(new Set(DIAGNOSIS_CASES.map((c) => c.cause))).toEqual(new Set(["method", "setup", "slip", "prerequisite", "misread", "unknown"]));
    for (const c of DIAGNOSIS_CASES) {
      const { part } = partOf(c);
      const block = fixtureBlock(c);
      const answers = [{ label: part.label, ...(part.kind === "choice" ? { choice: part.choices!.indexOf(c.answer) } : { text: c.answer }) }];
      if (part.kind === "choice") expect(part.choices, c.id).toContain(c.answer);
      // The judge of written answers says "same" only for the very same text here.
      const ask = async () => ({ equivalent: c.answer === part.answer, reason: "" });
      const graded = await gradeBlock({ block, answers, courseId: 1, ask });
      expect(graded.parts[0], c.id).toMatchObject({ right: false });
      expect(graded.parts[0]!.reason, c.id).not.toMatch(/not read|no answer|could not/);
      expect(c.prerequisite !== null, c.id).toBe(c.cause === "prerequisite");
      if (c.prerequisite) expect(ANGLES.find((a) => a.key === part.angle)!.requires, c.id).toContain(c.prerequisite);
    }
  });

  it("the six blocks have one purpose each, none first, and wrong options that are other mistakes of the fixture", () => {
    expect(JUDGE_TASKS.map((t) => t.purpose).sort()).toEqual(["check", "recheck", "recognise", "setup", "stepback", "variation"]);
    const known = ANGLES.flatMap((a) => a.mistakes);
    for (const t of JUDGE_TASKS) {
      expect(ANGLES.find((a) => a.key === t.angle)!.mistakes).toContain(t.mistake);
      expect(t.others).toHaveLength(3);
      for (const o of t.others) expect(known).toContain(o);
      expect(new Set([t.mistake, ...t.others]).size).toBe(4);
    }
  });
});

describe("the hard budget", () => {
  const request = (more: Partial<AskRequest> = {}): AskRequest => ({ step: "judge", courseId: null, content: [{ type: "text", text: "é".repeat(500) }], schema: { type: "object" }, maxTokens: 1000, ...more });
  const guard = (budget: number, send: (body: never) => Promise<Reply>, attempts = 1) => budgetedAsk(openDb(":memory:"), { budget, transport: { send: send as never, attempts }, now });

  it("counts every byte as an input token, caps the output, and books what a reply cost", async () => {
    let bytes = 0;
    let cap = 0;
    const g = guard(5, async (body: { max_tokens: number }) => {
      bytes = Buffer.byteLength(JSON.stringify(body));
      cap = body.max_tokens;
      expect(g.spend().atMost).toBeCloseTo(costOf({ text: "", stopReason: "", tokensIn: inputBound(body as never), tokensOut: cap }), 10);
      return reply({ ok: true }, { tokensIn: 100, tokensOut: 50 });
    });
    await g.ask(request({ step: "verify", maxTokens: undefined as never }));
    expect(cap).toBe(OUTPUT_CAPS.verify);
    expect(bytes).toBeGreaterThan(1000);
    expect(g.spend()).toMatchObject({ requests: 1, known: 100 * 4e-6 + 50 * 20e-6 });
    expect(g.spend().atMost).toBeCloseTo(g.spend().known, 12);
  });

  it("refuses a request that could pass the budget before it is sent, and everything after it", async () => {
    // Known spend of $4.99; the next judge request could cost more than the cent that is left.
    let n = 0;
    const g = guard(5, async () => { n++; return reply({}, { tokensIn: 800, tokensOut: 1000 }); });
    for (let i = 0; i < 1000 && !g.stopped(); i++) await g.ask(request()).catch(() => {});
    expect(g.stopped()).toMatch(/budget|ceiling/);
    expect(g.spend().atMost).toBeLessThanOrEqual(5);
    const before = n;
    await expect(g.ask(request())).rejects.toBeInstanceOf(BudgetStop);
    expect(n).toBe(before);
  });

  it("the ordinary ceiling stops it too, a dollar short of the budget for anything but a judge", async () => {
    const g = guard(1, never);
    await expect(g.ask(request({ step: "diagnose" }))).rejects.toThrow(/ceiling/);
    expect(g.stopped()).toMatch(/ceiling/);
    expect(g.spend()).toEqual({ requests: 0, known: 0, atMost: 0 });
  });

  it.each<[string, () => Reply]>([
    ["a failed request", () => { throw new Error("connection lost"); }],
    ["a reply without usage", () => ({ text: "{}", stopReason: "end_turn" }) as Reply],
    ["a reply with usage that is not a count", () => reply({}, { tokensOut: Number.NaN })],
    ["a reply over its output cap", () => reply({}, { tokensOut: 1001 })],
  ])("%s keeps its worst cost booked and ends the run", async (_name, act) => {
    let n = 0;
    const g = guard(5, async () => { n++; return act(); });
    await expect(g.ask(request())).rejects.toBeInstanceOf(BudgetStop);
    expect(g.spend().atMost).toBeGreaterThanOrEqual(1000 * 20e-6);
    expect(g.stopped()).toMatch(/charge/);
    await expect(g.ask(request())).rejects.toBeInstanceOf(BudgetStop);
    expect(n).toBe(1);
  });

  it("a cut-short reply or one that is not JSON has a known charge and does not end the run", async () => {
    let n = 0;
    const g = guard(5, async () => (n++ === 0 ? reply({}, { stopReason: "max_tokens" }) : reply({}, { text: "nope" })));
    await expect(g.ask(request())).rejects.toThrow(/max_tokens/);
    await expect(g.ask(request())).rejects.toThrow(/not JSON/);
    expect(g.stopped()).toBeNull();
    expect(g.spend().requests).toBe(2);
  });

  it("a transport that may repeat a request by itself is reserved every repeat, and keeps the unseen ones booked", async () => {
    let worst = 0;
    const g = guard(5, async (body) => {
      worst = costOf({ text: "", stopReason: "", tokensIn: inputBound(body), tokensOut: 1000 });
      expect(g.spend().atMost).toBeCloseTo(3 * worst, 10);
      return reply({});
    }, 3);
    await g.ask(request());
    expect(g.spend().atMost).toBeCloseTo(2 * worst + g.spend().known, 10);
  });

  it("refuses a picture, whose size in tokens it cannot bound, and a step it has no cap for", async () => {
    const g = guard(5, never);
    await expect(g.ask(request({ content: [{ type: "image", path: "/nowhere.png" }] }))).rejects.toThrow(/picture/);
    await expect(guard(5, never).ask(request({ step: "extract" }))).rejects.toThrow(/no output cap/);
  });
});

describe("the whole check on the fake model", () => {
  it("builds the map, diagnoses twenty cases, and writes, verifies and judges six blocks", async () => {
    const t = fakeTransport();
    const saves: Report[] = [];
    const report = await run(t, 5, saves);
    expect(report).toMatchObject({ status: "complete", stopReason: null, budget: 5 });
    expect(report.map).toMatchObject({ state: "done", comparison: { parts: { same: PART_ANGLES.length, of: PART_ANGLES.length }, links: { found: ANGLES.flatMap((a) => a.requires).length, missing: [], extra: [] } } });
    expect(report.diagnosis).toHaveLength(20);
    expect(report.diagnosis.every((c) => c.outcome === "match")).toBe(true);
    expect(report.blocks).toHaveLength(6);
    expect(report.blocks.every((b) => b.state === "served" && b.judge?.matched === true)).toBe(true);
    const count = (kind: string) => t.sent.filter((s) => s.kind === kind).length;
    expect({ angles: count("angles"), diagnose: count("diagnose"), generate: count("generate"), verify: count("verify"), blind: count("blind") })
      .toEqual({ angles: 6, diagnose: 20, generate: 6, verify: 6, blind: 6 });
    expect(report.spend).toMatchObject({ requests: 44 });
    expect(report.spend.known).toBeCloseTo(44 * (2000 * 4e-6 + 1000 * 20e-6), 8);
    expect(saves.length).toBeGreaterThan(20);
    expect(saves[0]!.status).toBe("running");
    // The size assumed for the map before the first request holds for every request it makes.
    for (const s of t.sent.filter((x) => x.kind === "angles")) expect(inputBound(s.body)).toBeLessThanOrEqual(MAP_INPUT_BYTES);
  });

  it("the judge is not told the purpose, the logged mistake, the key or its steps, and the right option moves", async () => {
    const t = fakeTransport();
    await run(t);
    const blind = t.sent.filter((s) => s.kind === "blind");
    const places = new Set<number>();
    JUDGE_TASKS.forEach((task, i) => {
      const { text } = blind[i]!;
      const data = JSON.parse(/^<judge_data>\n(.*)$/m.exec(text)![1]!);
      expect(Object.keys(data)).toEqual(["question", "options"]);
      expect(Object.keys(data.question)).toEqual(["setup", "parts"]);
      for (const p of data.question.parts) expect(Object.keys(p)).toEqual(["label", "prompt", "choices"]);
      expect(text).not.toMatch(/KEY-ONLY|purpose|logged|student_mistakes/i);
      expect(text).not.toMatch(new RegExp(`\\b${task.purpose}\\b.*purpose`, "i"));
      expect(text).not.toContain(ANGLES.find((a) => a.key === task.angle)!.name);
      const at = data.options.findIndex((o: { mistake: string }) => o.mistake === task.mistake);
      expect(data.options.map((o: { mistake: string }) => o.mistake).sort()).toEqual([task.mistake, ...task.others].sort());
      places.add(at);
    });
    expect(places.size).toBeGreaterThan(1);
  });

  it("the writer is given the purpose and the mistake; the verifier neither", async () => {
    const t = fakeTransport();
    await run(t);
    JUDGE_TASKS.forEach((task, i) => {
      expect(t.sent.filter((s) => s.kind === "generate")[i]!.text).toContain(task.mistake);
      expect(t.sent.filter((s) => s.kind === "verify")[i]!.text).not.toMatch(/KEY-ONLY/);
    });
  });

  it("a map that is refused is reported and the rest still runs", async () => {
    const t = fakeTransport((kind, n) => (kind === "angles" && n === 1 ? reply({ angles: [], parts: [] }) : undefined));
    const report = await run(t);
    expect(report.map).toMatchObject({ state: "failed", error: expect.stringMatching(/no angles/) });
    expect(report.status).toBe("complete");
    expect(report.blocks.filter((b) => b.state === "served")).toHaveLength(6);
  });

  it("reports wrong causes, unusable replies, rejected blocks and wrong guesses as they are", async () => {
    const t = fakeTransport((kind, n) => {
      if (kind === "diagnose" && n === 1) return reply({ parts: [{ label: "b", cause: "slip", description: "Slipped.", confident: false, prerequisite: null }] });
      if (kind === "diagnose" && n === 2) return reply({ parts: [] });
      if (kind === "generate" && n <= 3) return reply({ setup: "s", parts: [] });
      if (kind === "blind" && n === 1) return reply({ option: "none", reason: "Nothing fits." });
      if (kind === "blind" && n === 2) return reply({ option: "Z", reason: "" });
      return undefined;
    });
    const report = await run(t);
    expect(report.diagnosis[0]).toMatchObject({ outcome: "different", got: "slip" });
    expect(report.diagnosis[1]).toMatchObject({ outcome: "no result", got: null });
    expect(report.blocks[0]).toMatchObject({ state: "not served", judge: null });
    expect(report.blocks[0]!.attempts).toHaveLength(3);
    expect(report.blocks[1]!.judge).toMatchObject({ matched: false, picked: null });
    expect(report.blocks[2]!.judge).toMatchObject({ matched: null, problem: expect.any(String) });
    const text = markdownOf(report);
    expect(text).toMatch(/18 of 20/);
    expect(text).toMatch(/3 of 6/);
    expect(text).toContain("the block has no parts");
  });

  it("an unclear charge in a diagnosis ends the run there, though diagnosis hides its errors", async () => {
    const t = fakeTransport((kind, n) => { if (kind === "diagnose" && n === 3) throw new Error("socket closed"); return undefined; });
    const report = await run(t);
    expect(report.status).toBe("stopped");
    expect(report.stopReason).toMatch(/socket closed/);
    expect(t.sent.filter((s) => s.kind === "diagnose")).toHaveLength(3);
    expect(t.sent.filter((s) => s.kind === "generate")).toHaveLength(0);
    expect(report.diagnosis.map((c) => c.outcome).slice(0, 4)).toEqual(["match", "match", "not run", "not run"]);
    expect(report.blocks.every((b) => b.state === "not run")).toBe(true);
    expect(report.spend.atMost).toBeGreaterThan(report.spend.known);
    expect(markdownOf(report)).toMatch(/2 of 2/);
  });

  it("replies at their caps stop it before the budget, keeping the blocks and attempts already paid for", async () => {
    for (const budget of [4, 4.5, 5]) {
      const t = fakeTransport((kind, _n, body) => (kind === "generate" || kind === "verify" ? reply(answer(body), { tokensIn: inputBound(body), tokensOut: body.max_tokens }) : undefined));
      const report = await run(t, budget);
      expect(report.status).toBe("stopped");
      expect(report.spend.atMost).toBeLessThanOrEqual(budget);
      expect(report.blocks[0]!.state).toBe("served");
      expect(report.blocks.at(-1)!.state).toBe("not run");
      expect(report.spend.known).toBeCloseTo(report.spend.atMost, 8);
    }
  });

  it("refuses before any request when the map could not be paid for in full", async () => {
    const poor = fakeTransport();
    const report = await run(poor, 2);
    expect(report).toMatchObject({ status: "refused", stopReason: expect.stringMatching(/\$2\.00/) });
    expect(poor.sent).toHaveLength(0);
    const repeats = fakeTransport(undefined, 3);
    expect((await run(repeats, 5)).stopReason).toMatch(/3 times/);
    expect(repeats.sent).toHaveLength(0);
  });
});

describe("comparing the maps", () => {
  it("counts parts on the matching angle and links by what they join", () => {
    const parts = [{ question: "q", part: "a", angle: "x" }, { question: "q", part: "b", angle: "y" }, { question: "q", part: "c", angle: "y" }].map((p, i) => ({ ...p, partId: i + 1 }));
    const hand = [{ key: "x", type: "T", requires: [] }, { key: "y", type: "T", requires: ["x"] }];
    // y is split in two; its second half has no counterpart.
    const built = [
      { id: 10, type: "T", name: "ten", description: "", requires: [] }, { id: 11, type: "T", name: "eleven", description: "", requires: [] },
      { id: 12, type: "T", name: "twelve", description: "", requires: [10] },
    ];
    const got = compareMaps(hand, parts, built, new Map([[1, 10], [2, 11], [3, 12]]));
    expect(got.parts).toEqual({ same: 2, of: 3 });
    expect(got.angles).toEqual([
      expect.objectContaining({ name: "ten", matches: "x" }), expect.objectContaining({ name: "eleven", matches: "y" }), expect.objectContaining({ name: "twelve", matches: null }),
    ]);
    expect(got.links).toEqual({ found: 0, missing: ["y needs x"], extra: ["twelve (no counterpart) needs x"] });
  });
});

describe("the command", () => {
  const call = async (args: string[], more: { env?: Record<string, string>; transport?: ReturnType<typeof fakeTransport>; cwd?: string } = {}) => {
    const lines: string[] = [];
    const transport = more.transport ?? fakeTransport();
    const code = await realcheckCommand(args, { env: more.env ?? { ANTHROPIC_API_KEY: "made-up" }, transport, cwd: more.cwd ?? tmpDir(), now, log: (l) => lines.push(l) });
    return { code, text: lines.join("\n"), sent: transport.sent.length };
  };

  it("writes the results a person reads and the full record, and leaves nothing else", async () => {
    const dir = tmpDir();
    const got = await call(["--budget", "5", "--out", "result"], { cwd: dir });
    expect(got.code).toBe(0);
    expect(readdirSync(join(dir, "result")).sort()).toEqual(["results.json", "results.md"]);
    const text = readFileSync(join(dir, "result", "results.md"), "utf8");
    for (const t of JUDGE_TASKS) expect(text).toContain(t.mistake);
    for (const c of DIAGNOSIS_CASES) expect(text).toContain(c.id);
    expect(text).toContain("KEY-ONLY the situation calls for the second rule.");
    expect(text).toMatch(/does not show/i);
    expect(JSON.parse(readFileSync(join(dir, "result", "results.json"), "utf8"))).toMatchObject({ status: "complete" });
    expect(text).not.toContain("made-up\"");
    // A second run does not write over the first.
    const again = await call(["--budget", "5", "--out", "result"], { cwd: dir });
    expect(again).toMatchObject({ code: 1, sent: 0, text: expect.stringMatching(/not empty/) });
    expect(readFileSync(join(dir, "result", "results.md"), "utf8")).toBe(text);
  });

  it("a stopped run exits 2 with a partial report", async () => {
    const dir = tmpDir();
    const transport = fakeTransport((kind, n) => { if (kind === "verify" && n === 2) throw new Error("gone"); return undefined; });
    const got = await call(["--budget", "5", "--out", "r"], { cwd: dir, transport });
    expect(got.code).toBe(2);
    expect(readFileSync(join(dir, "r", "results.md"), "utf8")).toMatch(/Stopped early/);
  });

  it.each(["0", "0.99", "5.01", "500", "-1", "abc", "5e0", "1.234", "", "Infinity"])("rejects the budget %j", async (budget) => {
    expect(await call([`--budget=${budget}`, "--out", "r"])).toMatchObject({ code: 1, sent: 0, text: expect.stringMatching(/--budget/) });
  });

  it("rejects missing, repeated and unknown options", async () => {
    for (const args of [[], ["--budget", "5"], ["--out", "r"], ["--budget", "5", "--out", "r", "--out", "s"], ["--budget", "5", "--out", "r", "--course", "x"], ["--budget", "5", "--out", "r", "extra"], ["--budget", "5", "--out", ""]]) {
      expect(await call(args)).toMatchObject({ code: 1, sent: 0, text: expect.stringMatching(/usage/) });
    }
  });

  it("rejects unsafe places and creates nothing", async () => {
    const dir = tmpDir();
    mkdirSync(join(dir, "data"));
    mkdirSync(join(dir, "full"));
    writeFileSync(join(dir, "full", "kept"), "kept");
    writeFileSync(join(dir, "file"), "kept");
    symlinkSync(join(dir, "data"), join(dir, "link"));
    symlinkSync(join(dir, "gone"), join(dir, "dangling"));
    for (const out of ["data", "data/x", "DATA/x", "papers/x", "x/../data/y", ".git/x", "node_modules/x", "link", "link/x", "dangling", "full", "file", "missing/x", "."]) {
      expect(await call(["--budget", "5", "--out", out], { cwd: dir }), out).toMatchObject({ code: 1, sent: 0 });
    }
    expect(readdirSync(dir).sort()).toEqual(["dangling", "data", "file", "full", "link"]);
    expect(readdirSync(join(dir, "data"))).toEqual([]);
    expect(readFileSync(join(dir, "full", "kept"), "utf8")).toBe("kept");
  });

  it("refuses without a key, or when the budget cannot cover the map, before anything is sent or written", async () => {
    const dir = tmpDir();
    for (const env of [{}, { ANTHROPIC_API_KEY: "" }, { ANTHROPIC_API_KEY: "  " }] as Array<Record<string, string>>) {
      expect(await call(["--budget", "5", "--out", "r"], { cwd: dir, env })).toMatchObject({ code: 1, sent: 0, text: expect.stringMatching(/ANTHROPIC_API_KEY is not set/) });
    }
    expect(await call(["--budget", "2", "--out", "r"], { cwd: dir })).toMatchObject({ code: 1, sent: 0, text: expect.stringMatching(/refused/i) });
    expect(existsSync(join(dir, "r"))).toBe(false);
  });

  it("npm run realcheck refuses to start with the key removed", () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const dir = tmpDir();
    const script = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.realcheck as string;
    expect(script).toBe("tsx server/src/sim/realcheckMain.ts");
    // An environment of its own: nothing of this process's but where to find node. The address cannot resolve, should the refusal ever fail.
    const r = spawnSync("env", ["-u", "ANTHROPIC_API_KEY", "npm", "run", "realcheck", "--", "--budget", "5", "--out", join(dir, "r")], {
      cwd: root, env: { PATH: process.env.PATH, HOME: dir, ANTHROPIC_BASE_URL: "https://model.invalid", npm_config_update_notifier: "false" }, encoding: "utf8",
    });
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/ANTHROPIC_API_KEY is not set/);
    expect(existsSync(join(dir, "r"))).toBe(false);
  }, 30_000);
});


it("spend is recorded in the database as for any other request", async () => {
  const plain = openDb(":memory:");
  await makeAsk(plain, async () => reply({}), now)({ step: "judge", courseId: null, content: [{ type: "text", text: "x" }], schema: {}, maxTokens: 10 });
  const guarded = openDb(":memory:");
  await budgetedAsk(guarded, { budget: 5, transport: { send: async () => reply({}), attempts: 1 }, now })
    .ask({ step: "judge", courseId: null, content: [{ type: "text", text: "x" }], schema: {}, maxTokens: 1000 });
  const rows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT step, tokens_in, tokens_out, dollars FROM spend").all();
  expect(rows(guarded)).toEqual(rows(plain));
});
