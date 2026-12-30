import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/open.js";
import type { AskRequest, SendBody } from "../src/llm/ask.js";
import { budgetedAsk, BudgetStop, dollarsFor, inputBound, SaveFailed } from "../src/sim/budget.js";
import { JUDGE_TASKS, leastBudget, runRealcheck, type Report } from "../src/sim/realcheck.js";
import { realcheckCommand } from "../src/sim/realcheckCommand.js";
import { markdownOf } from "../src/sim/realcheckReport.js";
import { ANGLES } from "./angleFixture.js";
import { tmpDir } from "./fixtures.js";
import { fakeTransport, reply } from "./realcheckModel.js";

/* What is on disk while the real-model check runs, when it is killed and when it cannot be written; and what its scores may claim. */

const opened = vi.hoisted(() => [] as Array<{ open: boolean }>);
vi.mock("../src/db/open.js", async (original) => {
  const real = await original<typeof import("../src/db/open.js")>();
  return { ...real, openDb: (...args: Parameters<typeof real.openDb>): Db => { const db = real.openDb(...args); opened.push(db); return db; } };
});
vi.setConfig({ testTimeout: 30_000 }); // every save reaches the disk before the run goes on
beforeEach(() => { opened.length = 0; });

const EACH = 2000 * 4e-6 + 1000 * 20e-6; // what the fake says every request cost
const clock = () => new Date(Date.UTC(2026, 11, 23, 12));
const worstOf = (body: SendBody) => dollarsFor(inputBound(body), body.max_tokens);
const jsonIn = (out: string) => JSON.parse(readFileSync(join(out, "results.json"), "utf8")) as Report;
const mdIn = (out: string) => readFileSync(join(out, "results.md"), "utf8");
const pendingIn = (r: Report) => r.ledger.filter((l) => l.state === "pending");

/** Runs the command into a new directory. `during` is called inside each fake send, `now` whenever the run reads the clock. */
async function command(change: (n: number, body: SendBody, out: string) => void = () => {}, now: (sent: number, out: string) => void = () => {}, budget = "5") {
  const out = join(tmpDir(), "r");
  const lines: string[] = [];
  const transport = fakeTransport((_kind, _n, body) => { change(transport.sent.length, body, out); return undefined; });
  const code = await realcheckCommand(["--budget", budget, "--out", out], {
    env: { ANTHROPIC_API_KEY: "made-up" }, transport, cwd: tmpDir(), log: (l) => lines.push(l), now: () => { now(transport.sent.length, out); return clock(); },
  });
  return { code, out, text: lines.join("\n"), sent: transport.sent.length };
}

describe("the report on disk while a request is in flight", () => {
  it("has every earlier charge and this request at its worst, inside each of the 44 sends", async () => {
    const seen: number[] = [];
    const { code } = await command((n, body, out) => {
      const r = jsonIn(out);
      expect(r.status).toBe("running");
      expect(r.spend.requests).toBe(n);
      expect(r.spend.known).toBeCloseTo((n - 1) * EACH, 8);
      expect(r.spend.atMost).toBeCloseTo((n - 1) * EACH + worstOf(body), 8);
      expect(pendingIn(r)).toEqual([r.ledger.at(-1)]);
      expect(r.ledger.at(-1)).toMatchObject({ dollars: null, reserved: worstOf(body) });
      seen.push(r.spend.known);
    });
    expect(code).toBe(0);
    expect(seen).toHaveLength(44);
    expect(seen[5]).toBeCloseTo(0.14, 8); // was $0
    expect(seen[37]).toBeCloseTo(1.036, 8); // was $0.980
  });

  it("says in words what was under way, and what may have been charged for it", async () => {
    const at = new Map<number, { json: Report; md: string }>();
    await command((n, _body, out) => { at.set(n, { json: jsonIn(out), md: mdIn(out) }); });

    const map = at.get(6)!;
    expect(map.json.map.state).toBe("running");
    expect(map.md).toMatch(/may have been killed/);
    expect(map.md).toMatch(/Requests sent: 5, and one more in flight/);
    expect(map.md).toMatch(/angles request was in flight when this was written.*may or may not have been sent or charged/);
    expect(map.md).toContain("$0.140");
    expect(map.md).toMatch(/map was being built/);

    const diagnosis = at.get(9)!;
    expect(diagnosis.json.diagnosis.map((d) => d.outcome).slice(0, 4)).toEqual(["match", "match", "running", "not run"]);
    expect(diagnosis.md).toMatch(/match: 2 of 2 cases run/);

    const judge = at.get(29)!; // the first block is written and verified, and its judge is being asked
    expect(judge.json.blocks[0]).toMatchObject({ state: "served", judge: null, attempts: [{ outcome: "served" }] });
    expect(judge.json.blocks[1]!.state).toBe("not run");
    expect(judge.md).toContain("Blind judge: no answer on record.");
  });

  it("has each finished try at a block as soon as it ends", async () => {
    const saves: Report[] = [];
    const transport = fakeTransport((kind, n) => (kind === "generate" && n <= 2 ? reply({ setup: "s", parts: [] }) : undefined));
    await runRealcheck({ budget: 5, transport, now: clock, save: (r) => saves.push(structuredClone(r)) });
    for (const tries of [1, 2, 3]) {
      const first = saves.find((s) => s.blocks[0]!.attempts.length === tries)!;
      expect(pendingIn(first), `try ${tries}`).toEqual([]); // before the next request is even booked
      expect(first.blocks[0]!.state).toBe(tries < 3 ? "running" : "served");
    }
  });

  it("is saved after each reply, before the next request is booked", async () => {
    const saves: Report[] = [];
    await runRealcheck({ budget: 5, transport: fakeTransport(), now: clock, save: (r) => saves.push(structuredClone(r)) });
    for (let n = 1; n <= 44; n++) {
      const booked = saves.findIndex((s) => s.spend.requests === n);
      expect(pendingIn(saves[booked]!)).toHaveLength(1);
      expect(pendingIn(saves[booked + 1]!)).toHaveLength(0);
      expect(saves[booked + 1]!.spend).toMatchObject({ requests: n, known: expect.closeTo(n * EACH, 8) });
    }
  });
});

describe("replacing the files", () => {
  it("puts a whole new file in place of each, so an earlier one is never cut short", async () => {
    const held: number[] = [];
    await command((n, _body, out) => {
      if (n === 3) for (const f of ["results.json", "results.md"]) held.push(openSync(join(out, f), "r"));
      if (n !== 5) return;
      expect(fstatSync(held[0]!).ino).not.toBe(statSync(join(out, "results.json")).ino);
      expect(fstatSync(held[1]!).ino).not.toBe(statSync(join(out, "results.md")).ino);
      expect((JSON.parse(readFileSync(held[0]!, "utf8")) as Report).spend.requests).toBe(3);
      expect(readFileSync(held[1]!, "utf8")).toMatch(/Requests sent: 2, .*does not show/s);
      expect(readdirSync(out).sort()).toEqual(["results.json", "results.md"]);
    });
    held.forEach((fd) => closeSync(fd));
    expect(held).toHaveLength(2);
  });

  it("leaves other files in the directory alone, whatever they are called", async () => {
    const others = ["results.json.tmp", ".results.json.tmp", "results.md.tmp", "notes.txt"];
    const { code, out } = await command((n, _body, dir) => { if (n === 1) for (const f of others) writeFileSync(join(dir, f), "theirs"); });
    expect(code).toBe(0);
    expect(readdirSync(out).sort()).toEqual([...others, "results.json", "results.md"].sort());
    for (const f of others) expect(readFileSync(join(out, f), "utf8")).toBe("theirs");
  });

  it("a results file that appears before the first save is kept, and nothing is sent or left behind", async () => {
    const { code, out, sent, text } = await command(undefined, (_n, dir) => {
      if (existsSync(dir)) return;
      mkdirSync(dir);
      writeFileSync(join(dir, "results.md"), "theirs");
    });
    expect({ code, sent }).toEqual({ code: 1, sent: 0 });
    expect(text).toMatch(/could not be saved.*nothing was sent/is);
    expect(readdirSync(out)).toEqual(["results.md"]);
    expect(readFileSync(join(out, "results.md"), "utf8")).toBe("theirs");
    expect(opened.map((db) => db.open)).toEqual([false]);
  });
});

describe("when the report cannot be saved", () => {
  it("a request whose booking is not on disk is not sent: failed, exit 2, database closed", async () => {
    let broken = "";
    const got = await command(undefined, (n, out) => {
      // Reply 8 and the case it answers are on disk, and request 9 is about to be booked.
      if (n === 8 && broken === "" && jsonIn(out).diagnosis[1]!.outcome === "match") { chmodSync(out, 0o555); broken = readFileSync(join(out, "results.json"), "utf8"); }
    });
    chmodSync(got.out, 0o755);
    expect(broken).not.toBe("");
    expect(got).toMatchObject({ code: 2, sent: 8 });
    expect(got.text).toMatch(/failed: .*could not be saved.*was not sent/);
    expect(got.text).toMatch(/files are out of date/);
    expect(got.text).not.toMatch(/^wrote/m);
    expect(got.text).toContain("8 requests, $0.224 charged, at most $0.224 of $5.00");
    expect(readFileSync(join(got.out, "results.json"), "utf8")).toBe(broken); // whole, as last saved
    expect(readdirSync(got.out).sort()).toEqual(["results.json", "results.md"]);
    expect(opened.map((db) => db.open)).toEqual([false]);
  });

  it("a reply that cannot be saved is counted and nothing more is sent", async () => {
    const got = await command((n, _body, out) => { if (n === 7) chmodSync(out, 0o555); });
    chmodSync(got.out, 0o755);
    expect(got).toMatchObject({ code: 2, sent: 7 });
    expect(got.text).toContain("7 requests, $0.196 charged, at most $0.196 of $5.00");
    expect(pendingIn(jsonIn(got.out))).toHaveLength(1); // the last save that worked books request 7 at its worst
    expect(opened.map((db) => db.open)).toEqual([false]);
  });

  it.each([1, 7, 27, 28, 29, 44])("is a failure at booking %i, wherever in the run that is, and unbooks what was not sent", async (n) => {
    const transport = fakeTransport();
    let last: Report | undefined;
    let threw = false;
    const report = await runRealcheck({
      budget: 5, transport, now: clock, save: (r) => {
        if (!threw && r.spend.requests === n) { threw = true; throw new Error("disk full"); }
        last = structuredClone(r);
      },
    });
    expect(report).toMatchObject({ status: "failed", stopReason: expect.stringMatching(/disk full/) });
    expect(transport.sent).toHaveLength(n - 1);
    expect(report.spend.requests).toBe(n - 1);
    expect(report.spend.atMost).toBeCloseTo((n - 1) * EACH, 8);
    expect(pendingIn(report)).toEqual([]);
    expect(last).toEqual(report); // the disk came back, so the last save tells it all
    expect(opened.map((db) => db.open)).toEqual([false]);
  });

  it("a failed save after the very last reply is not reported as complete, and its answer is kept", async () => {
    let threw = false;
    const report = await runRealcheck({
      budget: 5, transport: fakeTransport(), now: clock,
      save: (r) => { if (!threw && r.spend.requests === 44 && pendingIn(r).length === 0) { threw = true; throw new Error("disk full"); } },
    });
    expect(report.status).toBe("failed");
    expect(report.blocks[5]!.judge?.matched).toBe(true);
  });

  it("the guard itself refuses for good after a failed save", async () => {
    const { openDb } = await import("../src/db/open.js");
    let sent = 0;
    const g = budgetedAsk(openDb(":memory:"), { budget: 5, now: clock, save: () => { throw new Error("disk full"); }, transport: { attempts: 1, send: async () => { sent++; return reply({}); } } });
    const request: AskRequest = { step: "judge", courseId: null, content: [{ type: "text", text: "x" }], schema: {} };
    for (let i = 0; i < 2; i++) await expect(g.ask(request)).rejects.toBeInstanceOf(SaveFailed);
    expect(sent).toBe(0);
    expect(g.spend()).toEqual({ requests: 0, known: 0, atMost: 0 });
    expect(new SaveFailed("")).not.toBeInstanceOf(BudgetStop);
  });
});

describe("how a run ends", () => {
  it("an unexpected error is failed, with exit 2, a report of what was paid for and the database closed", async () => {
    let at = 0;
    const got = await command(undefined, (n) => { if (n === 10 && at++ === 0) throw new TypeError("the clock broke"); });
    // Diagnosis hides an error that is not a stop, so it is put down to the case and the run goes on.
    expect(got.code).toBe(0);
    at = 0;
    const inBlocks = await command(undefined, (n) => { if (n === 27 && at++ === 0) throw new TypeError("the clock broke"); });
    expect(inBlocks.code).toBe(2);
    expect(jsonIn(inBlocks.out)).toMatchObject({ status: "failed", stopReason: "the clock broke", spend: { requests: 27, known: expect.closeTo(27 * EACH, 8) } });
    expect(jsonIn(inBlocks.out).blocks[0]!.state).toBe("stopped");
    expect(mdIn(inBlocks.out)).toMatch(/Failed: the clock broke/);
    expect(opened.every((db) => !db.open)).toBe(true);
  });

  it("a request with an unknown charge is told apart from one in flight", async () => {
    const got = await command((n) => { if (n === 7) throw new Error("socket closed"); });
    expect(got.code).toBe(2);
    const r = jsonIn(got.out);
    expect(r.status).toBe("stopped");
    expect(r.ledger.map((l) => l.state)).toEqual([...Array(6).fill("charged"), "unknown"]);
    expect(r.diagnosis[0]!.outcome).toBe("stopped");
    const md = mdIn(got.out);
    expect(md).not.toMatch(/in flight/);
    expect(md).toMatch(/diagnose request was sent and its charge is not known/);
    expect(opened.map((db) => db.open)).toEqual([false]);
  });
});

describe("what it says of the budget", () => {
  it("starts at the least budget it names and refuses a cent less, naming it", async () => {
    expect(leastBudget(1)).toBe(3.4);
    expect((await command(undefined, undefined, "3.40")).sent).toBeGreaterThan(6);
    const poor = await command(undefined, undefined, "3.39");
    expect(poor).toMatchObject({ code: 1, sent: 0 });
    expect(poor.text).toMatch(/\$3\.40/);
    expect(poor.text).toMatch(/\$1\.00 .*kept back/);
    expect((await command(undefined, undefined, "0")).text).toMatch(/usage:.*about \$3\.40.*\$1/s);
  });

  it("a partial run says to take the most it can have cost off $5 first, on screen and in the file", async () => {
    const got = await command((n) => { if (n === 7) throw new Error("socket closed"); });
    const { atMost } = jsonIn(got.out).spend;
    const left = (Math.floor((5 - atMost) * 100) / 100).toFixed(2);
    for (const text of [got.text, mdIn(got.out)]) {
      expect(text).toContain(`$${atMost.toFixed(3)}, off the $5.00`);
      expect(text).toContain(`at most $${left} is left`);
      expect(text).toMatch(/Nothing resumes by itself/);
    }
    const whole = await command((n, _b, out) => { if (n === 20) expect(mdIn(out)).toMatch(/Nothing resumes by itself/); });
    expect(whole.text).not.toMatch(/Nothing resumes/);
    expect(mdIn(whole.out)).not.toMatch(/Nothing resumes/);
  });

  it("says when too little is left for another run", async () => {
    const got = await command((n) => { if (n === 44) throw new Error("socket closed"); });
    const report = jsonIn(got.out);
    expect(got.text).not.toMatch(/another would not start/);
    expect(markdownOf({ ...report, spend: { ...report.spend, atMost: 1.61 } })).toMatch(/at most \$3\.39 is left.*another would not start/);
  });
});

describe("what the judge's score may claim", () => {
  const judged = (pick: (task: (typeof JUDGE_TASKS)[number]) => string) => {
    const transport = fakeTransport((kind, n, body) => {
      if (kind !== "blind") return undefined;
      const { options } = JSON.parse(/^<judge_data>\n(.*)$/m.exec(String(body.messages[0]!.content[0]!.text))![1]!) as { options: Array<{ option: string; mistake: string }> };
      for (const o of options) expect(Object.keys(o)).toEqual(["option", "mistake"]); // nothing says which share an angle
      return reply({ option: options.find((o) => o.mistake === pick(JUDGE_TASKS[n - 1]!))?.option ?? "none", reason: "" });
    });
    return runRealcheck({ budget: 5, transport, now: clock });
  };
  const sameAngle = (t: (typeof JUDGE_TASKS)[number]) => t.others.filter((o) => ANGLES.find((a) => a.key === t.angle)!.mistakes.includes(o));

  it("every task has two choices on its angle, so knowing the angle alone is right half the time", () => {
    for (const t of JUDGE_TASKS) expect(sameAngle(t), t.purpose).toHaveLength(1);
  });

  it("tells a wrong pick on the same angle from one on another, and from none", async () => {
    const same = await judged((t) => sameAngle(t)[0]!);
    expect(same.blocks.map((b) => b.judge)).toEqual(JUDGE_TASKS.map(() => expect.objectContaining({ matched: false, pickedFrom: "same angle" })));
    const text = markdownOf(same);
    expect(text).toMatch(/Wrong picks: 6 the other mistake of the same angle, 0 a mistake of another angle, 0 none of the four/);
    expect(text).toMatch(/not the logged mistake but the other one of the same angle/);

    const mixed = await judged((t) => (t.purpose === "recognise" ? t.mistake : t.purpose === "setup" ? t.others.find((o) => !sameAngle(t).includes(o))! : "nothing"));
    expect(mixed.blocks.map((b) => b.judge!.pickedFrom)).toEqual(["logged mistake", "another angle", "none", "none", "none", "none"]);
    expect(markdownOf(mixed)).toMatch(/Wrong picks: 0 .*, 1 a mistake of another angle, 4 none/);
  });

  it("gives both baselines beside the score and claims no targeting, even at 6 of 6", async () => {
    const report = await judged((t) => t.mistake);
    const section = markdownOf(report).split("## 3.")[1]!.split("###")[0]!;
    expect(section).toMatch(/6 of 6/);
    expect(section).toMatch(/1 in 4/);
    expect(section).toMatch(/only the angle.*1 in 2/);
    expect(section).toMatch(/does not show that a question targets the logged mistake/);
  });
});
