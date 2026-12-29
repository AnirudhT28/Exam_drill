import { existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { openDb } from "../db/open.js";
import { makeSets } from "../drill/sets.js";
import { makeAsk, sendBatch } from "../llm/ask.js";
import { makeApp } from "./app.js";

const HOST = "127.0.0.1";
const SET_CHECK_MS = 60_000;
const USAGE = "usage: npm start [-- --port <1024-65535>] [--data <dir>] [--api-only]";

class UsageError extends Error {}
/** A reason not to start that needs no usage text. */
class CannotStart extends Error {}

type Args = { data: string; port: number; apiOnly: boolean };

function parse(argv: string[]): Args {
  const args: Args = { data: "data", port: 5175, apiOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new UsageError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--data") args.data = value();
    else if (arg === "--port") {
      const text = value();
      const port = Number(text);
      if (!/^\d+$/.test(text) || port < 1024 || port > 65535) throw new UsageError(`--port takes a whole number from 1024 to 65535, got "${text}"`);
      args.port = port;
    } else if (arg === "--api-only") args.apiOnly = true; // `npm run dev`: Vite serves the page
    else throw new UsageError(`unknown option ${arg}`);
  }
  return args;
}

function main(argv: string[]): void {
  const args = parse(argv);
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) throw new UsageError("ANTHROPIC_API_KEY is not set; set it in the environment and start again");
  const webDir = resolve("web/dist");
  if (!args.apiOnly && !existsSync(join(webDir, "index.html"))) {
    throw new CannotStart(
      `the page is not built: ${relative(process.cwd(), webDir)} is missing. Run npm run build:web, or start with npm start, which builds it first.`,
    );
  }
  const dataDir = resolve(args.data);
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, "exam-drill.sqlite"));
  const ask = makeAsk(db);
  const sets = makeSets(db, ask, sendBatch, () => new Date(), (line) => console.error(line));
  const app = makeApp(db, ask, { webDir: args.apiOnly ? undefined : webDir, port: args.port, dataDir, sets });
  // A set in progress is looked at once a minute, starting now, so one left open by an earlier run is picked up.
  void sets.tick();
  setInterval(() => void sets.tick(), SET_CHECK_MS).unref();
  const server = serve({ fetch: app.fetch, hostname: HOST, port: args.port }, (info) => {
    console.log(`exam drill is running at http://${HOST}:${info.port}`);
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE" ? `port ${args.port} is already in use` : `the server could not start: ${error.message}`);
    process.exit(1);
  });
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n${USAGE}`);
  else if (error instanceof CannotStart) console.error(error.message);
  else console.error(error);
  process.exitCode = 1;
}
