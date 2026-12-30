import { resolve } from "node:path";
import type { Prepared } from "./demoCourse.js";

/**
 * The logic of `npm run demo`, with everything outside the process (the `ant` command, the build, the server, the browser)
 * passed in, so it runs in tests with no network and no server. `demoMain.ts` supplies the real ones.
 */

const HOST = "127.0.0.1";
const USAGE = "usage: npm run demo [-- --port <1024-65535>] [--data <dir>] [--no-open]";
/** How often and how many times the new server is asked whether it is up: 30 seconds in all. */
const WAIT_MS = 200;
const WAIT_TRIES = 150;

export class DemoUsageError extends Error {}

export type DemoArgs = { data: string; port: number; open: boolean };

export function parseDemoArgs(argv: string[]): DemoArgs {
  const args: DemoArgs = { data: "data/demo", port: 5180, open: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new DemoUsageError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--data") args.data = value();
    else if (arg === "--port") {
      const text = value();
      const port = Number(text);
      if (!/^\d+$/.test(text) || port < 1024 || port > 65535) throw new DemoUsageError(`--port takes a whole number from 1024 to 65535, got "${text}"`);
      args.port = port;
    } else if (arg === "--no-open") args.open = false;
    else throw new DemoUsageError(`unknown option ${arg}`);
  }
  return args;
}

/** What the server signs in with. `value` is secret: it goes into the server's environment and nowhere else. */
export type Credential = { name: "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN"; value: string; from: "environment" | "ant" };

/**
 * The credential to use: ANTHROPIC_API_KEY from the environment, else ANTHROPIC_AUTH_TOKEN from it, else what `antToken`
 * returns (the output of `ant auth print-credentials --access-token`, or null when that cannot be had). Null when none.
 */
export function chooseCredential(env: NodeJS.ProcessEnv, antToken: () => string | null): Credential | null {
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const) {
    const value = env[name]?.trim();
    if (value) return { name, value, from: "environment" };
  }
  const token = antToken()?.trim();
  return token ? { name: "ANTHROPIC_AUTH_TOKEN", value: token, from: "ant" } : null;
}

export const noCredentialMessage =
  "no credential for the model was found. Either set ANTHROPIC_API_KEY in the environment, or install the ant CLI, run `ant auth login`, and start again.";

/** The environment for the server process: the one given, with the credential in it and blank credential variables left out. */
export function serverEnv(env: NodeJS.ProcessEnv, credential: Credential): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const) if (!out[name]?.trim()) delete out[name];
  out[credential.name] = credential.value;
  return out;
}

/** The command that opens a URL in the browser on this platform, or null where there is none we know. */
export function openerFor(platform: NodeJS.Platform): string | null {
  return platform === "darwin" ? "open" : platform === "linux" ? "xdg-open" : null;
}

export type ServerExit = { code: number | null; signal: NodeJS.Signals | null };
export type RunningServer = { exited: Promise<ServerExit>; stop: (signal: NodeJS.Signals) => void };

export type DemoDeps = {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  log: (line: string) => void;
  error: (line: string) => void;
  /** The output of `ant auth print-credentials --access-token`, or null when ant is not installed or fails. */
  antToken: () => string | null;
  portFree: (port: number) => Promise<boolean>;
  /** Seeds the course and sets the limit where needed; see `prepareDemoData`. */
  prepare: (dataDir: string) => Promise<Prepared>;
  /** Builds the page; resolves with the build's exit code. */
  build: () => Promise<number>;
  startServer: (args: { port: number; data: string }, env: NodeJS.ProcessEnv) => RunningServer;
  /** Whether a GET of `url` succeeds right now. */
  answers: (url: string) => Promise<boolean>;
  /** Runs `command url`; a command that does not exist is passed over in silence. */
  openBrowser: (command: string, url: string) => void;
  /** Calls `handler` when this process is asked to stop (Ctrl-C or a termination request). */
  onSignal: (handler: (signal: NodeJS.Signals) => void) => void;
  sleep: (ms: number) => Promise<void>;
};

/** Runs the demo to the end and resolves with the exit code for this process. */
export async function runDemo(argv: string[], deps: DemoDeps): Promise<number> {
  let args: DemoArgs;
  try {
    args = parseDemoArgs(argv);
  } catch (error) {
    if (!(error instanceof DemoUsageError)) throw error;
    deps.error(`${error.message}\n${USAGE}`);
    return 1;
  }
  if (!(await deps.portFree(args.port))) {
    deps.error(`port ${args.port} is already in use; choose another with npm run demo -- --port <number>`);
    return 1;
  }
  const credential = chooseCredential(deps.env, deps.antToken);
  if (credential === null) {
    deps.error(noCredentialMessage);
    return 1;
  }
  deps.log(credential.from === "ant" ? "signing in with a token from the ant command (it lasts about eight hours)" : `signing in with ${credential.name} from the environment`);

  const dataDir = resolve(args.data);
  const prepared = await deps.prepare(dataDir);
  deps.log(prepared.seeded ? `stored the made-up course in ${dataDir}; no model request was made` : `using the course already in ${dataDir}`);
  if (prepared.limitSet) deps.log(`monthly spend limit for this directory set to $${prepared.limit.toFixed(2)}`);

  deps.log("building the page");
  const built = await deps.build();
  if (built !== 0) {
    deps.error("the page could not be built, so the demo was not started");
    return built;
  }

  let stopping = false;
  let ended: ServerExit | null = null;
  const server = deps.startServer({ port: args.port, data: dataDir }, serverEnv(deps.env, credential));
  const exited = server.exited.then((exit) => (ended = exit));
  deps.onSignal((signal) => {
    stopping = true;
    server.stop(signal);
  });
  // A stop we asked for is a clean one; a server killed by anything else is a failure.
  const codeOf = (exit: ServerExit) => exit.code ?? (stopping ? 0 : 1);

  const url = `http://${HOST}:${args.port}`;
  let up = false;
  for (let i = 0; i < WAIT_TRIES && ended === null && !up; i++) {
    up = await deps.answers(`${url}/api/courses`);
    if (!up) await deps.sleep(WAIT_MS);
  }
  if (ended !== null) return codeOf(ended);
  if (!up) {
    deps.error(`the server did not answer at ${url} within ${(WAIT_TRIES * WAIT_MS) / 1000} seconds; stopping it`);
    server.stop("SIGTERM");
    await exited;
    return 1;
  }

  deps.log(`\nExam Drill is ready at ${url}`);
  deps.log(`Questions are written by the real model, roughly 10 cents each, up to the $${prepared.limit.toFixed(2)} monthly limit. Ctrl-C stops it.\n`);
  const opener = args.open ? openerFor(deps.platform) : null;
  if (opener !== null) deps.openBrowser(opener, url);
  return codeOf(await exited);
}
