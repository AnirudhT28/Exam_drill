import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { type DemoDeps, runDemo, type ServerExit } from "./demo.js";
import { prepareDemoData } from "./demoCourse.js";

/**
 * `npm run demo [-- --port <n>] [--data <dir>] [--no-open]`: stores the made-up course, finds a credential, builds the page,
 * starts the drill on it and opens the browser. Seeding makes no model request; the drill, once used, does and spends.
 */

const root = fileURLToPath(new URL("../../..", import.meta.url));
const serveFile = fileURLToPath(new URL("../http/serve.ts", import.meta.url));

/** Resolves with the exit code of `command`, 1 when it cannot be run or is killed. Its output is shown only when it fails. */
function run(command: string, args: string[]): Promise<number> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    const output: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
    child.on("error", () => done(1));
    child.on("close", (code) => {
      if (code !== 0) process.stderr.write(Buffer.concat(output));
      done(code ?? 1);
    });
  });
}

const deps: DemoDeps = {
  env: process.env,
  platform: process.platform,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  // Only the standard output is read, into memory; what ant writes to its error stream is dropped, not shown.
  antToken: () => {
    const r = spawnSync("ant", ["auth", "print-credentials", "--access-token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 });
    return r.error || r.status !== 0 ? null : r.stdout;
  },
  portFree: (port) =>
    new Promise((done) => {
      const probe = createServer();
      probe.once("error", () => done(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
    }),
  prepare: prepareDemoData,
  build: () => run("npm", ["run", "build:web"]),
  startServer: (args, env) => {
    // The credential reaches the server in its environment only, never on its command line.
    const child = spawn(process.execPath, ["--import", "tsx", serveFile, "--port", String(args.port), "--data", args.data], { cwd: root, env, stdio: "inherit" });
    const exited = new Promise<ServerExit>((done) => {
      child.on("error", () => done({ code: 1, signal: null }));
      child.on("exit", (code, signal) => done({ code, signal }));
    });
    return { exited, stop: (signal) => void child.kill(signal) };
  },
  answers: async (url) => {
    try {
      return (await fetch(url, { signal: AbortSignal.timeout(2_000) })).ok;
    } catch {
      return false;
    }
  },
  openBrowser: (command, url) => {
    const child = spawn(command, [url], { stdio: "ignore", detached: true });
    child.on("error", () => {}); // no such command: nothing to open with
    child.unref();
  },
  onSignal: (handler) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => handler(signal));
  },
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
};

runDemo(process.argv.slice(2), deps).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
