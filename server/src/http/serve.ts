import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { openDb } from "../db/open.js";
import { makeAsk } from "../llm/ask.js";
import { makeApp } from "./app.js";

const HOST = "127.0.0.1";
const USAGE = "usage: npm start [-- --port <1024-65535>] [--data <dir>]";

class UsageError extends Error {}

function parse(argv: string[]): { data: string; port: number } {
  const args = { data: "data", port: 5175 };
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
    } else throw new UsageError(`unknown option ${arg}`);
  }
  return args;
}

function main(argv: string[]): void {
  const args = parse(argv);
  if (!process.env.ANTHROPIC_API_KEY) throw new UsageError("ANTHROPIC_API_KEY is not set; set it in the environment and start again");
  const dataDir = resolve(args.data);
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, "exam-drill.sqlite"));
  const webDir = resolve("web/dist");
  const app = makeApp(db, makeAsk(db), { webDir: existsSync(webDir) ? webDir : undefined, port: args.port, dataDir });
  serve({ fetch: app.fetch, hostname: HOST, port: args.port }, (info) => {
    console.log(`exam drill is running at http://${HOST}:${info.port}`);
  });
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n${USAGE}`);
  else console.error(error);
  process.exitCode = 1;
}
