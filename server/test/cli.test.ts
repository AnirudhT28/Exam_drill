import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "./fixtures.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tsx = join(root, "node_modules", ".bin", "tsx");

/** Runs the command with no API key, from `cwd`; these runs never reach a model request. */
function cli(cwd: string, ...args: string[]) {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const r = spawnSync(tsx, [join(root, "server", "src", "cli.ts"), ...args], { cwd, env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("cli", () => {
  it("ingest reports a paper that fails, exits 1, and export writes the spike shape", () => {
    const dir = tmpDir();
    writeFileSync(join(dir, "notes.pdf"), "not a PDF");
    const ingest = cli(dir, "ingest", "--course", "C", "notes.pdf", "--data", "store");
    expect(ingest.code).toBe(1);
    const report = JSON.parse(ingest.out.slice(ingest.out.indexOf("{\n")));
    expect(report).toMatchObject({ requests: 0, dollars: 0, stopped: null, papers: [{ stem: "notes", questions: 0 }] });
    expect(report.papers[0].error).toMatch(/notes\.pdf/);

    const exported = cli(dir, "export", "--course", "C", "--out", "out/c.json", "--data", "store");
    expect(exported.code).toBe(0);
    const papers = JSON.parse(readFileSync(join(dir, "out", "c.json"), "utf8"));
    expect(papers).toEqual([{ paper: "notes", questions: [], error: report.papers[0].error }]);
  }, 30_000);

  it("prints usage and exits 1 without a course, and export names a missing course", () => {
    const dir = tmpDir();
    const bare = cli(dir, "ingest", "a.pdf");
    expect(bare.code).toBe(1);
    expect(bare.err).toMatch(/--course is required/);
    expect(bare.err).toMatch(/usage:/);
    const missing = cli(dir, "export", "--course", "Nope", "--out", "x.json");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no course named "Nope"/);
  }, 30_000);

  it("gentest names a missing course and exits 1, and rejects a bad number", () => {
    const dir = tmpDir();
    const missing = cli(dir, "gentest", "--course", "Nope", "--data", "store");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no course named "Nope"/);
    const bad = cli(dir, "gentest", "--course", "Nope", "--per-type", "x");
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/--per-type/);
    const ids = cli(dir, "gentest", "--course", "Nope", "--type-ids", "3,x");
    expect(ids.code).toBe(1);
    expect(ids.err).toMatch(/--type-ids/);
  }, 30_000);
});
