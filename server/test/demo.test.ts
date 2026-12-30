import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { courseByName } from "../src/db/records.js";
import { ceilingOf, setCeiling } from "../src/llm/ask.js";
import { chooseCredential, type DemoDeps, noCredentialMessage, openerFor, parseDemoArgs, runDemo, serverEnv, type ServerExit } from "../src/sim/demo.js";
import { DEMO_LIMIT, prepareDemoData } from "../src/sim/demoCourse.js";
import { COURSE_NAME } from "./angleFixture.js";
import { tmpDir } from "./fixtures.js";

const never = () => {
  throw new Error("ant was asked although the environment held a credential");
};

describe("parseDemoArgs", () => {
  it("defaults to data/demo, port 5180 and opening the browser", () => {
    expect(parseDemoArgs([])).toEqual({ data: "data/demo", port: 5180, open: true });
  });

  it("takes --data, --port and --no-open", () => {
    expect(parseDemoArgs(["--port", "5185", "--no-open", "--data", "data/scratch"])).toEqual({ data: "data/scratch", port: 5185, open: false });
  });

  it("refuses a bad port, a missing value and an unknown option", () => {
    expect(() => parseDemoArgs(["--port", "80"])).toThrow('--port takes a whole number from 1024 to 65535, got "80"');
    expect(() => parseDemoArgs(["--port", "5180x"])).toThrow("--port takes");
    expect(() => parseDemoArgs(["--data"])).toThrow("--data needs a value");
    expect(() => parseDemoArgs(["--open"])).toThrow("unknown option --open");
  });
});

describe("chooseCredential", () => {
  it("prefers ANTHROPIC_API_KEY, without asking ant", () => {
    expect(chooseCredential({ ANTHROPIC_API_KEY: "key", ANTHROPIC_AUTH_TOKEN: "token" }, never)).toEqual({ name: "ANTHROPIC_API_KEY", value: "key", from: "environment" });
  });

  it("then ANTHROPIC_AUTH_TOKEN, without asking ant", () => {
    expect(chooseCredential({ ANTHROPIC_AUTH_TOKEN: "token" }, never)).toEqual({ name: "ANTHROPIC_AUTH_TOKEN", value: "token", from: "environment" });
  });

  it("treats a blank variable as not set", () => {
    expect(chooseCredential({ ANTHROPIC_API_KEY: "  ", ANTHROPIC_AUTH_TOKEN: "token" }, never)?.name).toBe("ANTHROPIC_AUTH_TOKEN");
  });

  it("then the token ant prints, with the space around it removed", () => {
    expect(chooseCredential({}, () => "from-ant\n")).toEqual({ name: "ANTHROPIC_AUTH_TOKEN", value: "from-ant", from: "ant" });
  });

  it("is null when ant is missing, fails or prints nothing", () => {
    expect(chooseCredential({}, () => null)).toBeNull();
    expect(chooseCredential({ ANTHROPIC_API_KEY: "" }, () => " \n")).toBeNull();
  });
});

describe("serverEnv", () => {
  it("leaves the environment as it is when the credential came from it", () => {
    const env = { PATH: "/bin", ANTHROPIC_API_KEY: "key" };
    expect(serverEnv(env, { name: "ANTHROPIC_API_KEY", value: "key", from: "environment" })).toEqual(env);
  });

  it("adds ant's token for the server and drops a blank key, without changing the environment given", () => {
    const env = { PATH: "/bin", ANTHROPIC_API_KEY: "" };
    expect(serverEnv(env, { name: "ANTHROPIC_AUTH_TOKEN", value: "from-ant", from: "ant" })).toEqual({ PATH: "/bin", ANTHROPIC_AUTH_TOKEN: "from-ant" });
    expect(env).toEqual({ PATH: "/bin", ANTHROPIC_API_KEY: "" });
  });
});

describe("openerFor", () => {
  it("is open on macOS, xdg-open on Linux and nothing elsewhere", () => {
    expect(openerFor("darwin")).toBe("open");
    expect(openerFor("linux")).toBe("xdg-open");
    expect(openerFor("win32")).toBeNull();
  });
});

describe("prepareDemoData", () => {
  it("stores the made-up course and a $5 limit in a new directory, with no model request", async () => {
    const dir = join(tmpDir(), "demo");
    expect(await prepareDemoData(dir)).toMatchObject({ seeded: true, limitSet: true, limit: DEMO_LIMIT });
    expect(DEMO_LIMIT).toBe(5);
    const db = openDb(join(dir, "exam-drill.sqlite"));
    expect(courseByName(db, COURSE_NAME)).not.toBeNull();
    expect(ceilingOf(db)).toBe(5);
    db.close();
  });

  it("changes nothing the second time", async () => {
    const dir = tmpDir();
    await prepareDemoData(dir);
    expect(await prepareDemoData(dir)).toMatchObject({ seeded: false, limitSet: false, limit: 5 });
  });

  it("keeps a limit that is already stored", async () => {
    const dir = tmpDir();
    const db = openDb(join(dir, "exam-drill.sqlite"));
    setCeiling(db, 12.5);
    db.close();
    expect(await prepareDemoData(dir)).toMatchObject({ seeded: true, limitSet: false, limit: 12.5 });
    // Also when the stored limit happens to be the default the app uses when none is stored.
    const other = tmpDir();
    const db2 = openDb(join(other, "exam-drill.sqlite"));
    setCeiling(db2, 20);
    db2.close();
    expect(await prepareDemoData(other)).toMatchObject({ limitSet: false, limit: 20 });
  });
});

/** Stand-ins for everything `runDemo` does outside the process, recording what was asked of them in order. */
function fakes(over: Partial<DemoDeps> = {}) {
  const calls: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  let exit: (e: ServerExit) => void = () => {};
  const exited = new Promise<ServerExit>((done) => (exit = done));
  let onSignal: (signal: NodeJS.Signals) => void = () => {};
  let serverEnvSeen: NodeJS.ProcessEnv | null = null;
  const deps: DemoDeps = {
    env: { ANTHROPIC_API_KEY: "secret-key" },
    platform: "darwin",
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    antToken: () => null,
    portFree: async (port) => (calls.push(`portFree ${port}`), true),
    prepare: async (dir) => (calls.push(`prepare ${dir}`), { seeded: true, limitSet: true, limit: 5, angles: 12, types: 4 }),
    build: async () => (calls.push("build"), 0),
    startServer: (args, env) => {
      calls.push(`start ${args.port} ${args.data}`);
      serverEnvSeen = env;
      return { exited, stop: (signal) => (calls.push(`stop ${signal}`), exit({ code: null, signal })) };
    },
    answers: async (url) => (calls.push(`answers ${url}`), true),
    openBrowser: (command, url) => void calls.push(`${command} ${url}`),
    onSignal: (handler) => void (onSignal = handler),
    sleep: async () => {},
    ...over,
  };
  return { deps, calls, out, err, exit: (e: ServerExit) => exit(e), signal: (s: NodeJS.Signals) => onSignal(s), serverEnv: () => serverEnvSeen };
}

/** Lets the promises already queued run. */
const settle = () => new Promise((done) => setTimeout(done, 0));

describe("runDemo", () => {
  it("prepares the data, builds, starts, waits, says where and what it costs, opens the page and passes the exit code on", async () => {
    const f = fakes();
    const running = runDemo([], f.deps);
    await settle();
    expect(f.calls).toEqual([
      "portFree 5180",
      `prepare ${join(process.cwd(), "data", "demo")}`,
      "build",
      `start 5180 ${join(process.cwd(), "data", "demo")}`,
      "answers http://127.0.0.1:5180/api/courses",
      "open http://127.0.0.1:5180",
    ]);
    const text = f.out.join("\n");
    expect(text).toContain("http://127.0.0.1:5180");
    expect(text).toContain("Questions are written by the real model, roughly 10 cents each, up to the $5.00 monthly limit");
    expect(f.serverEnv()).toEqual({ ANTHROPIC_API_KEY: "secret-key" });
    f.exit({ code: 3, signal: null });
    expect(await running).toBe(3);
  });

  it("never prints the credential", async () => {
    const f = fakes({ env: {}, antToken: () => "secret-token\n" });
    const running = runDemo(["--no-open"], f.deps);
    await settle();
    expect(f.serverEnv()).toEqual({ ANTHROPIC_AUTH_TOKEN: "secret-token" });
    f.exit({ code: 0, signal: null });
    expect(await running).toBe(0);
    expect([...f.out, ...f.err, ...f.calls].join("\n")).not.toContain("secret-token");
  });

  it("with --no-open, or where there is nothing to open with, opens nothing", async () => {
    for (const [argv, platform] of [[["--no-open"], "darwin"], [[], "win32"]] as const) {
      const f = fakes({ platform });
      const running = runDemo([...argv], f.deps);
      await settle();
      expect(f.calls.some((c) => c.startsWith("open"))).toBe(false);
      f.exit({ code: 0, signal: null });
      await running;
    }
  });

  it("uses --port and --data", async () => {
    const f = fakes();
    const running = runDemo(["--port", "5185", "--data", "/tmp/elsewhere", "--no-open"], f.deps);
    await settle();
    expect(f.calls).toContain("portFree 5185");
    expect(f.calls).toContain("start 5185 /tmp/elsewhere");
    f.exit({ code: 0, signal: null });
    await running;
  });

  it("without a credential says the two ways to give one and does nothing else", async () => {
    const f = fakes({ env: {} });
    expect(await runDemo([], f.deps)).toBe(1);
    expect(f.err).toEqual([noCredentialMessage]);
    expect(noCredentialMessage).toContain("ANTHROPIC_API_KEY");
    expect(noCredentialMessage).toContain("ant auth login");
    expect(f.calls.filter((c) => !c.startsWith("portFree"))).toEqual([]);
  });

  it("stops before anything else when the port is taken", async () => {
    const f = fakes({ portFree: async () => false });
    expect(await runDemo([], f.deps)).toBe(1);
    expect(f.err.join("\n")).toContain("port 5180 is already in use");
    expect(f.calls).toEqual([]);
  });

  it("prints the usage for a bad option", async () => {
    const f = fakes();
    expect(await runDemo(["--nope"], f.deps)).toBe(1);
    expect(f.err.join("\n")).toContain("unknown option --nope");
    expect(f.err.join("\n")).toContain("usage: npm run demo");
    expect(f.calls).toEqual([]);
  });

  it("does not start the server when the page does not build", async () => {
    const f = fakes({ build: async () => 2 });
    expect(await runDemo([], f.deps)).toBe(2);
    expect(f.calls.some((c) => c.startsWith("start"))).toBe(false);
  });

  it("passes the exit code on when the server stops before it answers", async () => {
    const f = fakes({ answers: async () => false, sleep: () => settle().then(() => {}) });
    const running = runDemo([], f.deps);
    await settle();
    f.exit({ code: 1, signal: null });
    expect(await running).toBe(1);
    expect(f.out.join("\n")).not.toContain("Questions are written");
    expect(f.calls.some((c) => c.startsWith("open"))).toBe(false);
  });

  it("stops the server and exits 1 when it never answers", async () => {
    const f = fakes({ answers: async () => false });
    expect(await runDemo(["--no-open"], f.deps)).toBe(1);
    expect(f.calls.at(-1)).toBe("stop SIGTERM");
    expect(f.err.join("\n")).toContain("did not answer");
  });

  it("on Ctrl-C passes the signal to the server and exits 0", async () => {
    const f = fakes();
    const running = runDemo(["--no-open"], f.deps);
    await settle();
    f.signal("SIGINT");
    expect(await running).toBe(0);
    expect(f.calls.at(-1)).toBe("stop SIGINT");
  });

  it("exits 1 when the server is killed by a signal nobody here sent", async () => {
    const f = fakes();
    const running = runDemo(["--no-open"], f.deps);
    await settle();
    f.exit({ code: null, signal: "SIGKILL" });
    expect(await running).toBe(1);
  });
});
